import type { SearchProvider, RawSearchResult } from "../types";
import {
  getByPath,
  extractList,
  interpolate,
  interpolateString,
  parseJsonObject,
} from "../mapping";
import {
  buildBaseHeaders,
  collectCookies,
  requestForm,
  requestJson,
  requestSse,
} from "../http";
import { resolveEnvRefs } from "../env";
import { getStorageType } from "#shared/utils";
import { getRedis, getRedisCache, setRedisCache } from "#server/lib/redis";
import { createHash } from "node:crypto";

/** fixed_params 里只给本进程看、不发给第三方的控制项 */
const CONTROL_KEYS = new Set([
  "response_mode",
  "sse",
  "resolve",
  "line_timeout_ms",
  "session",
  "max_resolve",
  "defer_ttl_sec",
  "defer_per_minute",
]);

/** 延迟换链结果的前缀：用户点击时再由服务端向第三方换链 */
const DEFERRED_PREFIX = "defer:";
/** 每次搜索最多预换链多少条；其余留给用户点击时再换 */
const DEFAULT_MAX_RESOLVE = 3;
/** 延迟换链上下文的缓存时长，默认 3 小时（略长于搜索结果缓存） */
const DEFAULT_DEFER_TTL_SEC = 3 * 60 * 60;
/** 单条线路每分钟最多处理多少次点击换链 */
const DEFAULT_DEFER_PER_MINUTE = 30;
/** 已换好的延迟结果在 Redis 中保留 30 分钟，避免重复点击重复消耗额度 */
const DEFER_RESOLVED_TTL_SEC = 30 * 60;
/** 点击换链整体超时 */
const DEFER_RESOLVE_TIMEOUT_MS = 30_000;

const searchCooldowns = new Map<string, number>();

const cooldownKey = (config: any) =>
  `search:cooldown:${config.id || config.url}`;

const isCoolingDown = (config: any): boolean =>
  (searchCooldowns.get(cooldownKey(config)) || 0) > Date.now();

const assertNotCoolingDown = (config: any) => {
  const until = searchCooldowns.get(cooldownKey(config)) || 0;
  if (until > Date.now()) {
    const seconds = Math.ceil((until - Date.now()) / 1000);
    throw new Error(`线路限流冷却中，约 ${seconds} 秒后重试`);
  }
};

const startCooldown = (config: any, ms: number) => {
  searchCooldowns.set(cooldownKey(config), Date.now() + Math.max(1000, ms));
};

/** 4xx/5xx 统一转成可读错误，并识别限流 / 人机验证 */
const assertResponseOk = (config: any, status: number, data: any) => {
  if (status === 429) {
    const retryAfter =
      Number(getByPath(data, "retryAfter") ?? getByPath(data, "retry_after")) ||
      60;
    startCooldown(config, retryAfter * 1000);
    throw new Error(`线路限流，${retryAfter} 秒后重试`);
  }
  if (status === 403 && getByPath(data, "code") === "CAPTCHA_REQUIRED") {
    startCooldown(config, 5 * 60 * 1000);
    throw new Error("线路要求人机验证，已暂停 5 分钟");
  }
  if (status >= 400) {
    const message =
      getByPath(data, "message") || getByPath(data, "statusMessage") || "";
    throw new Error(`HTTP ${status}${message ? `：${message}` : ""}`);
  }
};

const extractImage = (item: any, fieldMap: any): string | undefined => {
  const imageField = fieldMap?.fields?.image;
  const imagesField = fieldMap?.fields?.images;
  if (imageField) {
    const image = getByPath(item, imageField);
    if (image) return String(image);
  }
  if (imagesField) {
    const images = getByPath(item, imagesField);
    if (Array.isArray(images) && images.length > 0) {
      const first = images[0];
      return String(
        typeof first === "string" ? first : first?.url || first?.src || "",
      );
    }
  }
  return undefined;
};

const appendQuery = (url: string, params: Record<string, unknown>): string => {
  const entries = Object.entries(params).filter(
    ([, value]) => value !== undefined && value !== null,
  );
  if (!entries.length) return url;

  const search = new URLSearchParams();
  for (const [key, value] of entries) {
    if (Array.isArray(value)) {
      for (const item of value) search.append(key, String(item));
    } else {
      search.append(key, String(value));
    }
  }
  const glue = url.includes("?") ? "&" : "?";
  return `${url}${glue}${search.toString()}`;
};

/** 异步任务换链：提交后拿 task_id 轮询，直到拿到真实链接 */
interface PollConfig {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  params?: unknown;
  body?: unknown;
  /** 提交响应里 task_id 的位置，默认 data.task_id */
  task_id_path?: string;
  /** 轮询响应里任务状态的位置，默认 data.status */
  status_path?: string;
  /** 任务完成且携带链接的状态值，默认 success */
  success_values?: string[];
  /** 任务失败的状态值，默认 failed */
  failed_values?: string[];
  /** 轮询响应里链接的位置，未配置时沿用 resolve.result_path */
  result_path?: string;
  /** 失败原因的位置，默认 data.message */
  message_path?: string;
  /** 轮询间隔，默认 800ms */
  interval_ms?: number;
  /** 单个任务的轮询总时长，默认 20s */
  timeout_ms?: number;
}

interface ResolveConfig {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  params?: unknown;
  body?: unknown;
  result_path?: string;
  concurrency?: number;
  timeout_ms?: number;
  cache_ttl_sec?: number;
  /** 默认只对"看起来不是网盘链接"的占位串做二次换链 */
  force?: boolean;
  /** 这些字段在发出前做一次 encodeURIComponent（第三方要求整体转义时用） */
  encode_fields?: string[];
  /** 以 multipart/form-data 提交，字段取自 body */
  form?: boolean;
  /** 提交体里需要额外附带的 cookie（会话令牌等） */
  cookies?: string;
  /** 配置后按「提交任务 → 轮询状态」的异步流程换链 */
  poll?: PollConfig;
}

/** 会话初始化：先拿 cookie，再带 cookie 请求真正的接口 */
interface SessionConfig {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  /** 从响应头里提取并回填到后续请求的 cookie 名 */
  cookies?: string[];
  /** 复用会话的时长，默认 5 分钟（与常见 Max-Age 对齐） */
  ttl_sec?: number;
  /** 同一进程内复用同一份 cookie，避免每次搜索都重新握手 */
  reuse?: boolean;
}

const mapLimit = async <T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> => {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const size = Math.max(1, Math.min(limit, items.length));
  await Promise.all(
    Array.from({ length: size }, async () => {
      while (true) {
        const index = cursor++;
        if (index >= items.length) return;
        results[index] = await worker(items[index]!);
      }
    }),
  );
  return results;
};

interface MappedItem extends RawSearchResult {
  /** 原始条目，供二次换链按字段取值；不会出现在最终结果里 */
  __raw: unknown;
}

const resolveCacheKey = (resolveUrl: string, rawUrl: string) =>
  `search:resolve:${createHash("sha1")
    .update(`${resolveUrl}|${rawUrl}`)
    .digest("hex")}`;

const stripRaw = (item: MappedItem): RawSearchResult => {
  const { __raw, ...rest } = item;
  return rest;
};

/**
 * 会话 Cookie 缓存。
 *
 * 带会话签发的站点要求先握手拿 cookie，且同一份 cookie 可以复用一段时间。
 * 按「线路 id + 会话地址」隔离，避免不同线路互相覆盖；握手失败不写缓存，
 * 下次搜索会重新尝试，不会把坏状态固定下来。
 */
interface CachedSession {
  cookie: string;
  expireAt: number;
}

const sessionCache = new Map<string, CachedSession>();

const sessionKey = (config: any, session: SessionConfig) =>
  `session:${config.id || config.url}|${session.url}`;

const ensureSession = async (
  config: any,
  session: SessionConfig,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<string> => {
  const key = sessionKey(config, session);
  const cached = sessionCache.get(key);
  if (session.reuse !== false && cached && cached.expireAt > Date.now()) {
    return cached.cookie;
  }

  const response = await requestJson({
    url: resolveEnvRefs(session.url),
    method: session.method || "GET",
    headers: {
      ...buildBaseHeaders(session.headers),
      "X-Requested-With": "XMLHttpRequest",
      "Cache-Control": "no-cache",
    },
    timeoutMs,
    signal,
  });
  assertResponseOk(config, response.status, response.data);

  const cookie = collectCookies(
    response.headers,
    session.cookies?.length ? session.cookies : ["search_token"],
  );
  if (!cookie) throw new Error("会话未签发 Cookie");

  const ttl = Math.max(30, Number(session.ttl_sec) || 300);
  sessionCache.set(key, { cookie, expireAt: Date.now() + ttl * 1000 });
  return cookie;
};

/** 按字段名对请求体做 encodeURIComponent，模板插值本身不转义 */
const encodeFields = (value: unknown, fields?: string[]): unknown => {
  if (!fields?.length || !value || typeof value !== "object") return value;
  if (Array.isArray(value)) return value;
  const out: Record<string, unknown> = { ...(value as Record<string, unknown>) };
  for (const field of fields) {
    if (typeof out[field] === "string") {
      out[field] = encodeURIComponent(out[field] as string);
    }
  }
  return out;
};

/** 可被 abort 打断的等待：客户端断开后立刻退出轮询 */
const sleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("已取消"));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("已取消"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });

/** 提交换链任务，必要时轮询状态，返回真实链接 */
const resolveOnce = async (
  resolve: ResolveConfig,
  item: MappedItem,
  ctx: {
    keyword: string;
    signal?: AbortSignal;
    timeoutMs: number;
    config: any;
  },
): Promise<string> => {
  const resultPath = resolve.result_path || "url";
  const vars = { keyword: ctx.keyword, kw: ctx.keyword, item: item.__raw };

  const rawParams = resolve.params
    ? (encodeFields(
        interpolate(resolve.params, vars),
        resolve.encode_fields,
      ) as Record<string, unknown>)
    : undefined;
  const rawBody =
    resolve.body === undefined
      ? undefined
      : encodeFields(interpolate(resolve.body, vars), resolve.encode_fields);

  const headers: Record<string, string> = { ...(resolve.headers || {}) };
  if (resolve.cookies) headers.Cookie = resolve.cookies;

  const response = resolve.form
    ? await requestForm({
        url: interpolateString(resolve.url, vars),
        method: resolve.method || "POST",
        headers,
        fields: (rawBody || {}) as Record<string, unknown>,
        timeoutMs: ctx.timeoutMs,
        signal: ctx.signal,
      })
    : await requestJson({
        url: interpolateString(resolve.url, vars),
        method: resolve.method || "POST",
        headers,
        params: rawParams,
        body: rawBody,
        timeoutMs: ctx.timeoutMs,
        signal: ctx.signal,
      });
  assertResponseOk(ctx.config, response.status, response.data);

  const direct = String(getByPath(response.data, resultPath) || "");
  if (direct) return direct;
  if (!resolve.poll) throw new Error("未解析到链接");

  const poll = resolve.poll;
  const taskId = String(
    getByPath(response.data, poll.task_id_path || "data.task_id") || "",
  );
  if (!taskId) throw new Error("换链任务未受理");

  const pollPath = poll.result_path || resultPath;
  const statusPath = poll.status_path || "data.status";
  const messagePath = poll.message_path || "data.message";
  const successValues = (poll.success_values || ["success"]).map((v) =>
    v.toLowerCase(),
  );
  const failedValues = (poll.failed_values || ["failed"]).map((v) =>
    v.toLowerCase(),
  );
  const interval = Math.max(200, Number(poll.interval_ms) || 800);
  const budget = Math.min(
    Math.max(1000, Number(poll.timeout_ms) || 20_000),
    Math.max(1000, ctx.timeoutMs),
  );
  const deadline = Date.now() + budget;
  const pollVars = { keyword: ctx.keyword, kw: ctx.keyword, extra: { task_id: taskId } };

  while (Date.now() < deadline) {
    await sleep(interval, ctx.signal);

    const statusResponse = await requestJson({
      url: interpolateString(poll.url, pollVars),
      method: poll.method || "GET",
      headers: poll.headers,
      params: poll.params
        ? (interpolate(poll.params, pollVars) as Record<string, unknown>)
        : undefined,
      body:
        poll.body === undefined ? undefined : interpolate(poll.body, pollVars),
      timeoutMs: Math.min(10_000, Math.max(1000, deadline - Date.now())),
      signal: ctx.signal,
    });
    assertResponseOk(ctx.config, statusResponse.status, statusResponse.data);

    const link = String(getByPath(statusResponse.data, pollPath) || "");
    if (link) return link;

    const status = String(
      getByPath(statusResponse.data, statusPath) || "",
    ).toLowerCase();
    if (failedValues.includes(status)) {
      const message = String(
        getByPath(statusResponse.data, messagePath) || "",
      );
      throw new Error(message || "换链任务失败");
    }
    if (successValues.includes(status)) {
      throw new Error("换链任务完成但未返回链接");
    }
  }

  throw new Error("换链任务超时");
};

/**
 * 按原始占位串换链，返回「原始 URL → 换链结果」的映射。
 *
 * 保留原始键是为了在结果里按原顺序回填，同时方便把预换链和延迟换链混排。
 */
const resolveLinkMap = async (
  items: MappedItem[],
  resolve: ResolveConfig,
  ctx: { keyword: string; signal?: AbortSignal; config: any },
): Promise<Map<string, RawSearchResult>> => {
  const concurrency = Math.max(1, Number(resolve.concurrency) || 3);
  const timeoutMs = Math.max(1000, Number(resolve.timeout_ms) || 15_000);
  const ttl = Math.max(60, Number(resolve.cache_ttl_sec) || 6 * 3600);
  const resolved = new Map<string, RawSearchResult>();
  let failed = 0;

  await mapLimit(items, concurrency, async (item) => {
    if (!item.url) return;
    // 前一条已经撞上限流 / 验证码时，不再继续消耗第三方额度
    if (isCoolingDown(ctx.config)) return;
    if (!resolve.force && getStorageType(item.url) !== "other") {
      resolved.set(item.url, stripRaw(item));
      return;
    }

    const key = resolveCacheKey(resolve.url, item.url);
    const cached = await getRedisCache<string>(key);
    if (cached) {
      resolved.set(item.url, { ...stripRaw(item), url: cached });
      return;
    }

    try {
      const link = await resolveOnce(resolve, item, {
        keyword: ctx.keyword,
        signal: ctx.signal,
        timeoutMs,
        config: ctx.config,
      });
      await setRedisCache(key, link, ttl);
      resolved.set(item.url, { ...stripRaw(item), url: link });
    } catch (err: any) {
      failed++;
    }
  });

  if (failed > 0) {
    console.warn(
      `[搜索线路 ${ctx.config.name}] 换链失败 ${failed}/${items.length}`,
    );
  }
  return resolved;
};

interface DeferredContext {
  apiId: string;
  keyword: string;
  /** 第三方搜索返回的原始占位串，换链缓存按它做键 */
  originUrl: string;
  raw: unknown;
  title: string;
  image?: string;
}

/** 延迟换链完成后返回给调用方的上下文，用于继续转存与归档 */
export interface DeferredResolveResult {
  url: string;
  title: string;
  image?: string;
  keyword: string;
  source: string;
}

const deferredInflight = new Map<
  string,
  Promise<DeferredResolveResult | null>
>();

const deferredContextKey = (token: string) => `search:defer:${token}`;
const deferredResolvedKey = (token: string) => `search:defer:resolved:${token}`;

const rawFingerprint = (raw: unknown): string => {
  try {
    return JSON.stringify(raw) ?? "";
  } catch {
    return "";
  }
};

export const isDeferredSearchUrl = (url: string): boolean =>
  String(url || "").trim().startsWith(DEFERRED_PREFIX);

const deferredTokenOf = (url: string): string => {
  const value = String(url || "").trim();
  if (!value.startsWith(DEFERRED_PREFIX)) return "";
  const token = value.slice(DEFERRED_PREFIX.length);
  return /^[a-f0-9]{32,64}$/i.test(token) ? token : "";
};

/** 把一条待换链结果改成延迟结果：只缓存上下文，先给前端一个占位地址 */
const createDeferredResult = async (
  config: any,
  keyword: string,
  item: MappedItem,
  ttlSeconds: number,
): Promise<RawSearchResult> => {
  const token = createHash("sha1")
    .update(
      `${config.id}|${keyword}|${item.url}|${rawFingerprint(item.__raw)}`,
    )
    .digest("hex");

  const context: DeferredContext = {
    apiId: String(config.id),
    keyword,
    originUrl: item.url,
    raw: item.__raw,
    title: item.title,
    image: item.image,
  };
  await setRedisCache(deferredContextKey(token), context, ttlSeconds);

  return {
    title: item.title,
    image: item.image,
    url: `${DEFERRED_PREFIX}${token}`,
  };
};

/** 线路级点击换链预算：限制每分钟真正打第三方的次数 */
const assertDeferBudget = async (config: any, fixed: any): Promise<void> => {
  const limit = Math.max(
    1,
    Math.floor(Number(fixed?.defer_per_minute) || DEFAULT_DEFER_PER_MINUTE),
  );
  const client = await getRedis();
  if (!client) return;

  const minute = Math.floor(Date.now() / 60_000);
  const key = `search:defer:rate:${config.id || config.url}:${minute}`;
  let count: number;
  try {
    count = await client.incr(key);
    if (count === 1) await client.expire(key, 120);
  } catch {
    // Redis 故障时不阻断用户取链，只放弃预算控制
    return;
  }
  if (count > limit) {
    const error = new Error("获取链接过于频繁，请稍后再试") as Error & {
      statusCode?: number;
    };
    error.statusCode = 429;
    throw error;
  }
};

const resolveDeferredToken = async (
  token: string,
): Promise<DeferredResolveResult | null> => {
  const finished = await getRedisCache<DeferredResolveResult>(
    deferredResolvedKey(token),
  );
  if (finished?.url) return finished;

  const context = await getRedisCache<DeferredContext>(
    deferredContextKey(token),
  );
  if (!context?.apiId) return null;

  // 动态引入，避免普通搜索路径在模块加载时就拉起 Prisma
  const { prisma } = await import("#server/lib/prisma");
  const config = await prisma.apiList.findUnique({
    where: { id: context.apiId },
  });
  if (!config || config.status !== 1) return null;

  const fixed = resolveEnvRefs(parseJsonObject(config.fixed_params));
  const resolveConfig = fixed.resolve as ResolveConfig | undefined;
  if (!resolveConfig) return null;

  await assertDeferBudget(config, fixed);
  assertNotCoolingDown(config);

  // 部分站点换链与搜索共用同一份会话，点击时也要先握手
  const session = fixed.session as SessionConfig | undefined;
  let sessionCookie = "";
  if (session?.url) {
    try {
      sessionCookie = await ensureSession(
        config,
        session,
        DEFER_RESOLVE_TIMEOUT_MS,
      );
    } catch (err: any) {
      console.warn(
        `[搜索线路 ${config.name}] 点击换链会话初始化失败：${err?.message || err}`,
      );
    }
  }

  const runtimeResolve: ResolveConfig = { ...resolveConfig };
  if (sessionCookie && !runtimeResolve.cookies) {
    runtimeResolve.cookies = sessionCookie;
  }

  const item: MappedItem = {
    title: context.title,
    url: context.originUrl,
    image: context.image,
    __raw: context.raw,
  };

  const link = await resolveOnce(runtimeResolve, item, {
    keyword: context.keyword,
    timeoutMs: DEFER_RESOLVE_TIMEOUT_MS,
    config,
  });

  const result: DeferredResolveResult = {
    url: link,
    title: context.title,
    image: context.image,
    keyword: context.keyword,
    source: config.name,
  };

  await setRedisCache(deferredResolvedKey(token), result, DEFER_RESOLVED_TTL_SEC);
  const ttl = Math.max(60, Number(resolveConfig.cache_ttl_sec) || 6 * 3600);
  await setRedisCache(
    resolveCacheKey(runtimeResolve.url, context.originUrl),
    link,
    ttl,
  );
  return result;
};

/**
 * 用户点击「获取链接」时，把延迟结果真正换成网盘链接。
 *
 * 返回 null 表示上下文已过期或线路已删除；换链失败会抛错，由调用方转成
 * 用户可读的提示。同一 token 的并发点击共享一次换链。
 */
export const resolveDeferredSearchUrl = async (
  url: string,
): Promise<DeferredResolveResult | null> => {
  const token = deferredTokenOf(url);
  if (!token) return null;

  const existing = deferredInflight.get(token);
  if (existing) return existing;

  const pending = resolveDeferredToken(token).finally(() => {
    deferredInflight.delete(token);
  });
  deferredInflight.set(token, pending);
  return pending;
};

const searchViaJson = async (
  ctx: any,
  fieldMap: Record<string, any>,
  url: string,
  headers: Record<string, string>,
  params: Record<string, unknown>,
  method: string,
) => {
  const response = await requestJson({
    url,
    method,
    headers,
    params: method === "get" ? params : undefined,
    body: method === "get" ? undefined : params,
    timeoutMs: ctx.timeoutMs,
    signal: ctx.signal,
  });
  assertResponseOk(ctx.config, response.status, response.data);
  return extractList(response.data, fieldMap.list_path);
};

const searchViaSse = async (
  ctx: any,
  fixed: Record<string, any>,
  url: string,
  headers: Record<string, string>,
  params: Record<string, unknown>,
  method: string,
) => {
  const options = {
    item_path: "data",
    event_path: "type",
    event_value: "result",
    done_event: "done",
    idle_timeout_ms: 12_000,
    /** 按 SSE 事件名取结果帧（部分站点不带 type 字段，只靠 event 名区分） */
    event_names: [] as string[],
    /** 只保留真正带链接的结果帧，过滤掉心跳 / 统计帧 */
    require_url: false,
    ...(fixed.sse || {}),
  };

  const eventNames: string[] = Array.isArray(options.event_names)
    ? options.event_names.map((name: string) => String(name))
    : [];

  const requestUrl = method === "get" ? appendQuery(url, params) : url;
  const sseOptions = {
    url: requestUrl,
    method,
    headers,
    body: method === "get" ? undefined : params,
    timeoutMs: ctx.timeoutMs,
    idleTimeoutMs: Math.max(100, Number(options.idle_timeout_ms) || 12_000),
    signal: ctx.signal,
    shouldStop: (payload: unknown, eventName: string) =>
      Boolean(
        (options.done_event && eventName === options.done_event) ||
          (options.done_event &&
            getByPath(payload, options.event_path) === options.done_event),
      ),
  };

  // 事件名模式与普通模式返回结构不同，分支调用以便类型收窄
  const events: any[] = eventNames.length
    ? await requestSse({ ...sseOptions, withEventName: true })
    : await requestSse({ ...sseOptions, withEventName: false });

  const frames = eventNames.length
    ? events
        .filter((frame) => eventNames.includes(frame.event))
        .map((frame) => frame.payload)
    : events;

  return frames
    .filter(
      (event) =>
        !options.event_value ||
        getByPath(event, options.event_path) === options.event_value,
    )
    .map((event) => getByPath(event, options.item_path))
    .filter(
      (item) =>
        item &&
        typeof item === "object" &&
        (!options.require_url || Boolean((item as any).url)),
    );
};

export const apiProvider: SearchProvider = {
  meta: {
    key: "api",
    label: "API接口",
    description:
      "通用 HTTP 接口：可按 JSON 或 SSE 取结果，必要时逐条二次换链。大多数第三方站点用这一种即可接入，无需改代码。",
    configMode: "json",
  },

  async search({ keyword, config, signal, timeoutMs, eagerResolve }) {
    assertNotCoolingDown(config);

    const fixed = resolveEnvRefs(parseJsonObject(config.fixed_params));
    const fieldMap = parseJsonObject(config.field_map);
    const method = (config.method || "GET").toLowerCase();
    const count = Math.max(1, Number(config.count) || 10);

    const requestParams = Object.fromEntries(
      Object.entries(fixed).filter(([key]) => !CONTROL_KEYS.has(key)),
    ) as Record<string, unknown>;

    const vars = {
      keyword,
      kw: keyword,
      // 部分站点要求带毫秒时间戳做防缓存参数
      extra: { ts: Date.now(), timestamp: Date.now() },
    };
    const url = interpolateString(resolveEnvRefs(config.url), vars);
    const params = interpolate(requestParams, vars) as Record<string, unknown>;
    const baseHeaders = buildBaseHeaders(
      resolveEnvRefs(parseJsonObject(config.headers)) as any,
    );
    const ctx = { keyword, config, signal, timeoutMs };

    // 会话握手：拿到的 cookie 同时用于搜索与换链，两者必须共用同一份
    const session = fixed.session as SessionConfig | undefined;
    let sessionCookie = "";
    if (session?.url) {
      try {
        sessionCookie = await ensureSession(config, session, timeoutMs, signal);
      } catch (err: any) {
        console.warn(
          `[搜索线路 ${config.name}] 会话初始化失败：${err?.message || err}`,
        );
      }
    }
    const headers: Record<string, string> = sessionCookie
      ? { ...baseHeaders, Cookie: sessionCookie }
      : baseHeaders;

    const rawItems =
      fixed.response_mode === "sse"
        ? await searchViaSse(ctx, fixed, url, headers, params, method)
        : await searchViaJson(
            ctx,
            fieldMap,
            url,
            headers,
            params,
            method,
          );

    const mapped: MappedItem[] = rawItems
      .slice(0, count)
      .map((item) => ({
        title: String(getByPath(item, fieldMap.fields?.title || "title") || ""),
        url: String(getByPath(item, fieldMap.fields?.url || "url") || ""),
        image: extractImage(item, fieldMap),
        __raw: item,
      }))
      .filter((item) => item.title && item.url);

    if (fixed.resolve) {
      const resolveConfig = fixed.resolve as ResolveConfig;
      if (sessionCookie && !resolveConfig.cookies) {
        resolveConfig.cookies = sessionCookie;
      }

      const shouldResolve = (item: MappedItem): boolean =>
        Boolean(resolveConfig.force) || getStorageType(item.url) === "other";

      // 延迟换链依赖 Redis 保存原始条目；没有持久 id、Redis 不可用或调用方
      // 明确要求直接返回可用链接时，退回全量预换链
      const deferAvailable =
        Boolean(config.id) && !eagerResolve && Boolean(await getRedis());
      const requestedMax =
        fixed.max_resolve === undefined || fixed.max_resolve === null
          ? DEFAULT_MAX_RESOLVE
          : Number(fixed.max_resolve);
      const maxResolve = deferAvailable
        ? Math.max(
            0,
            Math.min(
              Number.isFinite(requestedMax)
                ? Math.floor(requestedMax)
                : DEFAULT_MAX_RESOLVE,
              mapped.length,
            ),
          )
        : mapped.length;
      const deferTtl = Math.max(
        300,
        Math.min(
          Math.floor(Number(fixed.defer_ttl_sec) || DEFAULT_DEFER_TTL_SEC),
          24 * 3600,
        ),
      );

      const eager: MappedItem[] = [];
      const deferred: MappedItem[] = [];
      let resolveCount = 0;
      for (const item of mapped) {
        if (!shouldResolve(item)) continue;
        if (resolveCount < maxResolve) {
          eager.push(item);
          resolveCount += 1;
        } else {
          deferred.push(item);
        }
      }

      const resolvedMap = await resolveLinkMap(eager, resolveConfig, ctx);

      const deferredResults = new Map<string, RawSearchResult>();
      if (deferred.length > 0) {
        const settled = await Promise.allSettled(
          deferred.map((item) =>
            createDeferredResult(config, keyword, item, deferTtl),
          ),
        );
        settled.forEach((result, index) => {
          if (result.status === "fulfilled") {
            deferredResults.set(deferred[index]!.url, result.value);
          }
        });
      }

      // 按原始顺序回填：直链原样返回，预换链用换链结果，其余用延迟占位
      const output: RawSearchResult[] = [];
      for (const item of mapped) {
        if (!shouldResolve(item)) {
          output.push(stripRaw(item));
          continue;
        }
        const value = resolvedMap.get(item.url) || deferredResults.get(item.url);
        if (value) output.push(value);
      }
      return output;
    }
    return mapped.map(stripRaw);
  },
};
