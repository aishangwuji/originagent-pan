import type { SearchProvider, RawSearchResult } from "../types";
import {
  getByPath,
  extractList,
  interpolate,
  interpolateString,
  parseJsonObject,
} from "../mapping";
import { buildBaseHeaders, requestJson, requestSse } from "../http";
import { resolveEnvRefs } from "../env";
import { getStorageType } from "#shared/utils";
import { getRedisCache, setRedisCache } from "#server/lib/redis";
import { createHash } from "node:crypto";

/** fixed_params 里只给本进程看、不发给第三方的控制项 */
const CONTROL_KEYS = new Set(["response_mode", "sse", "resolve"]);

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

const resolveLinks = async (
  items: MappedItem[],
  resolve: ResolveConfig,
  ctx: { keyword: string; signal?: AbortSignal; config: any },
): Promise<RawSearchResult[]> => {
  const concurrency = Math.max(1, Number(resolve.concurrency) || 3);
  const timeoutMs = Math.max(1000, Number(resolve.timeout_ms) || 15_000);
  const ttl = Math.max(60, Number(resolve.cache_ttl_sec) || 6 * 3600);
  const resultPath = resolve.result_path || "url";
  let failed = 0;

  const resolved = await mapLimit(items, concurrency, async (item) => {
    if (!item.url) return null;
    // 前一条已经撞上限流 / 验证码时，不再继续消耗第三方额度
    if (isCoolingDown(ctx.config)) return null;
    if (!resolve.force && getStorageType(item.url) !== "other") return stripRaw(item);

    const key = resolveCacheKey(resolve.url, item.url);
    const cached = await getRedisCache<string>(key);
    if (cached) return { ...stripRaw(item), url: cached };

    const vars = { keyword: ctx.keyword, kw: ctx.keyword, item: item.__raw };
    try {
      const response = await requestJson({
        url: interpolateString(resolve.url, vars),
        method: resolve.method || "POST",
        headers: resolve.headers,
        params: resolve.params
          ? (interpolate(resolve.params, vars) as Record<string, unknown>)
          : undefined,
        body:
          resolve.body === undefined ? undefined : interpolate(resolve.body, vars),
        timeoutMs,
        signal: ctx.signal,
      });
      assertResponseOk(ctx.config, response.status, response.data);

      const link = String(getByPath(response.data, resultPath) || "");
      if (!link) throw new Error("未解析到链接");
      await setRedisCache(key, link, ttl);
      return { ...stripRaw(item), url: link };
    } catch (err: any) {
      failed++;
      return null;
    }
  });

  if (failed > 0) {
    console.warn(
      `[搜索线路 ${ctx.config.name}] 换链失败 ${failed}/${items.length}`,
    );
  }
  return resolved.filter((item): item is RawSearchResult => Boolean(item));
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
    ...(fixed.sse || {}),
  };

  const requestUrl = method === "get" ? appendQuery(url, params) : url;
  const events = await requestSse({
    url: requestUrl,
    method,
    headers,
    body: method === "get" ? undefined : params,
    timeoutMs: ctx.timeoutMs,
    idleTimeoutMs: Math.max(100, Number(options.idle_timeout_ms) || 12_000),
    signal: ctx.signal,
    shouldStop: (payload) =>
      Boolean(
        options.done_event &&
          getByPath(payload, options.event_path) === options.done_event,
      ),
  });

  return events
    .filter(
      (event) =>
        !options.event_value ||
        getByPath(event, options.event_path) === options.event_value,
    )
    .map((event) => getByPath(event, options.item_path))
    .filter((item) => item && typeof item === "object");
};

export const apiProvider: SearchProvider = {
  meta: {
    key: "api",
    label: "API接口",
    description:
      "通用 HTTP 接口：可按 JSON 或 SSE 取结果，必要时逐条二次换链。大多数第三方站点用这一种即可接入，无需改代码。",
    configMode: "json",
  },

  async search({ keyword, config, signal, timeoutMs }) {
    assertNotCoolingDown(config);

    const fixed = resolveEnvRefs(parseJsonObject(config.fixed_params));
    const fieldMap = parseJsonObject(config.field_map);
    const method = (config.method || "GET").toLowerCase();
    const count = Math.max(1, Number(config.count) || 10);

    const requestParams = Object.fromEntries(
      Object.entries(fixed).filter(([key]) => !CONTROL_KEYS.has(key)),
    ) as Record<string, unknown>;

    const vars = { keyword, kw: keyword };
    const url = interpolateString(resolveEnvRefs(config.url), vars);
    const params = interpolate(requestParams, vars) as Record<string, unknown>;
    const headers = buildBaseHeaders(
      resolveEnvRefs(parseJsonObject(config.headers)) as any,
    );
    const ctx = { keyword, config, signal, timeoutMs };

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
      return await resolveLinks(mapped, fixed.resolve as ResolveConfig, ctx);
    }
    return mapped.map(stripRaw);
  },
};
