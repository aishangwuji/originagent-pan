import { createHash } from "node:crypto";
import { prisma } from "#server/lib/prisma";
import { checkLinkStatuses } from "#server/lib/pan-check";
import type { LinkMode } from "#server/lib/search";

/** 单次最多向用户回放多少条归档结果 */
export const ARCHIVE_SERVE_LIMIT = 200;

const TITLE_MAX = 500;
const KEYWORD_MAX = 64;
const SOURCE_MAX = 80;
const SHARE_KEY_MAX = 160;
const PAN_TYPE_MAX = 20;

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/**
 * 内部归档策略：不同来源形态的可信窗口。
 *
 * 这些标签只在服务端流转，不进入接口响应。resolve 型线路的分享往往依赖
 * 对方转存，寿命短，只保留很短的时间；direct 型是聚合索引里的公开链接，
 * 可以放宽，但仍要定期复检。
 */
const ARCHIVE_FRESH_MS: Record<LinkMode, number> = {
  direct: 7 * DAY_MS,
  resolve: 24 * HOUR_MS,
  unknown: 24 * HOUR_MS,
};

/** 复检节奏：resolve 型更频繁，direct 型按天抽检 */
const REVALIDATE_STALE_MS: Record<LinkMode, number> = {
  direct: 24 * HOUR_MS,
  resolve: 2 * HOUR_MS,
  unknown: 2 * HOUR_MS,
};

/** 连续多少次明确失效后才判定为死链，避免检测服务抖动误杀 */
const MAX_CHECK_FAILURES = 3;
/** 单轮复检最多检查多少条，控制第三方检测服务压力 */
export const REVALIDATE_BATCH_SIZE = 80;
/** 定时任务与 Agent 手动触发共用同一把分布式锁，避免并发重复累计失效次数 */
export const REVALIDATE_LOCK_KEY = "lock:cron:revalidate-search-archive";
/**
 * 同一分享在别处刚验证过时，可在这段时间内直接复用结果，避免重复检测。
 * 超过窗口必须重新检测，不能把历史结论当永久有效。
 */
const KNOWN_VALID_REUSE_MS = 6 * HOUR_MS;

export interface ArchiveCandidate {
  title: string;
  url: string;
  image?: string;
  source: string;
  type?: string;
  /** 内部标签，来自线路层，不会写入响应 */
  mode?: LinkMode;
}

export interface ArchivedRow {
  id: string;
  title: string;
  url: string;
  image: string;
  source: string;
  panType: string;
  lastSeenAt: Date;
}

/** 归档键：去空白、统一大小写，避免同一查询反复落库 */
export const normalizeKeyword = (keyword: string): string =>
  String(keyword || "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase()
    .slice(0, KEYWORD_MAX);

const PAN_HOST_RULES: Array<[RegExp, string]> = [
  [/^pan\.quark\.cn$/i, "quark"],
  [/^pan\.baidu\.com$/i, "baidu"],
  [/^(www\.)?(alipan|aliyundrive)\.com$/i, "ali"],
  [/^(fast|drive)\.uc\.cn$/i, "uc"],
  [/^pan\.xunlei\.com$/i, "xunlei"],
  [/^(www\.)?guangyapan\.com$/i, "guangya"],
  [/^(yun|caiyun)\.139\.com$/i, "139"],
];

const SHARE_PATH = /^\/s\/([A-Za-z0-9_-]+)\/?$/;

/**
 * 提取网盘分享的稳定标识，用于跨线路、跨关键词去重。
 * 拿不到时返回空串，由调用方回退到规范化 URL。
 */
export const extractShareKey = (url: string): string => {
  const value = String(url || "").trim();
  if (!value) return "";

  if (value.startsWith("magnet:")) {
    const match = value.match(/btih:([a-zA-Z0-9]+)/);
    return match ? `magnet:${match[1]!.toLowerCase()}` : "";
  }

  try {
    const parsed = new URL(value);
    const host = parsed.hostname.toLowerCase();
    for (const [pattern, pan] of PAN_HOST_RULES) {
      if (!pattern.test(host)) continue;
      const match = parsed.pathname.match(SHARE_PATH);
      if (match) return `${pan}:${match[1]}`;
    }
  } catch {
    return "";
  }
  return "";
};

/** 规范化 URL：去锚点、去无关参数，百度保留 pwd */
const normalizeUrl = (url: string): string => {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname.replace(/\/+$/, "");
    const pwd = host.endsWith("baidu.com") ? parsed.searchParams.get("pwd") : "";
    return `${parsed.protocol}//${host}${path}${pwd ? `?pwd=${pwd}` : ""}`.toLowerCase();
  } catch {
    return String(url || "").trim().toLowerCase();
  }
};

/** 流内去重键：优先网盘分享 ID，否则用规范化 URL */
export const resultKey = (url: string): string =>
  extractShareKey(url) || `url:${normalizeUrl(url)}`;

const sha1 = (value: string): string =>
  createHash("sha1").update(value).digest("hex");

const toRecord = (keyword: string, item: ArchiveCandidate) => {
  const shareKey = extractShareKey(item.url);
  const now = new Date();
  return {
    keywords: [keyword],
    urlHash: sha1(resultKey(item.url)),
    title: String(item.title || "").trim().slice(0, TITLE_MAX),
    url: String(item.url || "").trim(),
    image: String(item.image || "").trim(),
    shareKey: shareKey.slice(0, SHARE_KEY_MAX),
    source: String(item.source || "").trim().slice(0, SOURCE_MAX),
    panType: String(item.type || "other").trim().slice(0, PAN_TYPE_MAX),
    sourceKind: item.mode || "unknown",
    status: 1,
    // 写库前刚刚通过一次有效性检测
    lastCheckedAt: now,
    lastAttemptAt: now,
    lastSeenAt: now,
  };
};

/**
 * 读取命中该关键词、且仍在可信窗口内的归档结果。
 *
 * 是否新鲜由内部标签决定：换链型来源只看最近 24 小时，直链型放宽到 7 天。
 * 旧数据没有 lastCheckedAt 时回退到 lastSeenAt，并按保守窗口过滤。
 */
export const getArchivedResults = async (
  keyword: string,
  limit = ARCHIVE_SERVE_LIMIT,
): Promise<ArchivedRow[]> => {
  const now = Date.now();
  const directCutoff = new Date(now - ARCHIVE_FRESH_MS.direct);
  const shortCutoff = new Date(now - ARCHIVE_FRESH_MS.resolve);

  return prisma.searchArchive.findMany({
    where: {
      keywords: { has: keyword },
      status: 1,
      // 一旦出现一次明确失效就先停止回放，后续复检恢复有效时自动重新开放
      invalidNum: 0,
      OR: [
        { sourceKind: "direct", lastCheckedAt: { gte: directCutoff } },
        {
          sourceKind: { in: ["resolve", "unknown"] },
          lastCheckedAt: { gte: shortCutoff },
        },
        { lastCheckedAt: null, lastSeenAt: { gte: shortCutoff } },
      ],
    },
    orderBy: [{ lastSeenAt: "desc" }, { hitCount: "desc" }],
    take: Math.max(1, Math.min(limit, ARCHIVE_SERVE_LIMIT)),
    select: {
      id: true,
      title: true,
      url: true,
      image: true,
      source: true,
      panType: true,
      lastSeenAt: true,
    },
  });
};

/** 回放归档时累加热度，供排序与淘汰使用 */
export const touchArchived = (ids: string[]): void => {
  if (ids.length === 0) return;
  void prisma.searchArchive
    .updateMany({
      where: { id: { in: ids } },
      data: { hitCount: { increment: 1 } },
    })
    .catch((err: unknown) => {
      console.warn("[搜索归档] 更新热度失败：", err);
    });
};

const mergeKeyword = (current: string[], term: string): string[] =>
  current.includes(term) ? current : [...current, term];

const upsertBatch = async (
  keyword: string,
  items: ArchiveCandidate[],
  batchSize = 10,
): Promise<number> => {
  let failed = 0;
  for (let i = 0; i < items.length; i += batchSize) {
    const batch = items.slice(i, i + batchSize);
    const results = await Promise.allSettled(
      batch.map(async (item) => {
        const record = toRecord(keyword, item);
        if (!record.title || !record.url) return;

        const meta = {
          title: record.title,
          url: record.url,
          image: record.image,
          shareKey: record.shareKey,
          source: record.source,
          panType: record.panType,
          sourceKind: record.sourceKind,
          status: 1,
          invalidNum: 0,
          lastCheckedAt: record.lastCheckedAt,
          lastAttemptAt: record.lastAttemptAt,
          lastSeenAt: record.lastSeenAt,
        };

        // 一条分享全局只存一行：已存在时只补充关键词并刷新元信息
        const existing = await prisma.searchArchive.findUnique({
          where: { urlHash: record.urlHash },
          select: { id: true, keywords: true, sourceKind: true },
        });
        if (existing) {
          await prisma.searchArchive.update({
            where: { id: existing.id },
            data: {
              ...meta,
              // 同一分享同时出现在直链源与换链源时，按更宽松的直链策略保存
              sourceKind:
                existing.sourceKind === "direct"
                  ? "direct"
                  : record.sourceKind,
              keywords: mergeKeyword(existing.keywords, keyword),
            },
          });
          return;
        }

        try {
          await prisma.searchArchive.create({ data: record });
        } catch (err) {
          // 并发写入同一分享：重新读取后再补关键词，避免唯一键冲突丢数据
          const again = await prisma.searchArchive.findUnique({
            where: { urlHash: record.urlHash },
            select: { id: true, keywords: true, sourceKind: true },
          });
          if (!again) throw err;
          await prisma.searchArchive.update({
            where: { id: again.id },
            data: {
              ...meta,
              sourceKind:
                again.sourceKind === "direct" ? "direct" : record.sourceKind,
              keywords: mergeKeyword(again.keywords, keyword),
            },
          });
        }
      }),
    );
    failed += results.filter((result) => result.status === "rejected").length;
  }
  return failed;
};

/**
 * 把一次网络搜索的结果异步沉淀下来。
 * 失败只记录日志，绝不影响已经发给用户的结果。
 */
export const archiveSearchResults = async (
  keyword: string,
  items: ArchiveCandidate[],
): Promise<void> => {
  const term = normalizeKeyword(keyword);
  if (!term || items.length === 0) return;

  const unique = new Map<string, ArchiveCandidate>();
  for (const item of items) {
    const key = resultKey(item.url);
    if (!key || !item.title || !item.url) continue;
    if (!unique.has(key)) unique.set(key, item);
  }

  // 只归档可核验的网盘分享：磁力与未知站点无法判断有效性，不落库
  const candidates = Array.from(unique.entries())
    .filter(([key]) => !key.startsWith("url:") && !key.startsWith("magnet:"))
    .map(([key, item]) => ({ item, urlHash: sha1(key) }));
  if (candidates.length === 0) return;

  // 同一分享可能已在其他关键词下验证过，直接复用结果，避免重复检测
  let knownValid = new Set<string>();
  try {
    const rows = await prisma.searchArchive.findMany({
      where: {
        urlHash: { in: candidates.map((candidate) => candidate.urlHash) },
        status: 1,
        lastCheckedAt: {
          gte: new Date(Date.now() - KNOWN_VALID_REUSE_MS),
        },
      },
      select: { urlHash: true },
    });
    knownValid = new Set(rows.map((row) => row.urlHash));
  } catch (err) {
    console.warn("[搜索归档] 查询已归档链接失败：", err);
  }

  const unchecked = candidates.filter(
    (candidate) => !knownValid.has(candidate.urlHash),
  );
  const outcome = await checkLinkStatuses(
    unchecked.map((candidate) => candidate.item.url.trim()),
  );
  if (!outcome.available) {
    console.warn(`[搜索归档] ${term} PanCheck 不可用，本轮不落库`);
    return;
  }

  // 只有明确有效的链接才写库
  const valid = candidates.filter(
    (candidate) =>
      knownValid.has(candidate.urlHash) ||
      outcome.statuses.get(candidate.item.url.trim()) === "valid",
  );
  if (valid.length < candidates.length) {
    console.warn(
      `[搜索归档] ${term} 跳过无效/未确认链接 ${candidates.length - valid.length}/${candidates.length}`,
    );
  }
  if (valid.length === 0) return;

  try {
    const failed = await upsertBatch(
      term,
      valid.map((candidate) => candidate.item),
    );
    if (failed > 0) {
      console.warn(`[搜索归档] ${term} 写入失败 ${failed}/${valid.length}`);
    }
  } catch (err) {
    console.warn(`[搜索归档] ${term} 归档异常：`, err);
  }
};

export interface RevalidateSummary {
  checked: number;
  valid: number;
  invalid: number;
  unknown: number;
  /** 检测服务不可用，本轮未做任何判定 */
  skipped: boolean;
}

/**
 * 本轮需要复检的归档条件（复检任务与运维预检共用，避免两处条件漂移）。
 */
const buildRevalidateWhere = (now: Date) => {
  const resolveCutoff = new Date(now.getTime() - REVALIDATE_STALE_MS.resolve);
  const directCutoff = new Date(now.getTime() - REVALIDATE_STALE_MS.direct);

  return {
    status: 1,
    invalidNum: { lt: MAX_CHECK_FAILURES },
    OR: [
      {
        sourceKind: { in: ["resolve", "unknown"] },
        OR: [
          { lastAttemptAt: null },
          { lastAttemptAt: { lt: resolveCutoff } },
        ],
      },
      {
        sourceKind: "direct",
        OR: [{ lastAttemptAt: null }, { lastAttemptAt: { lt: directCutoff } }],
      },
    ],
  };
};

/** 当前待复检的归档数量（dryRun 预检用）。 */
export const countPendingRevalidations = async (): Promise<number> =>
  prisma.searchArchive.count({ where: buildRevalidateWhere(new Date()) });

/**
 * 滚动复检最久未核验的归档链接。
 *
 * 只更新内部状态，不对外暴露；连续失效达到阈值后把记录降级为不可回放。
 * 检测服务不可用时整轮跳过，不能凭一次失败就把链接判死。
 */
export const revalidateArchivedLinks = async (
  options: { limit?: number } = {},
): Promise<RevalidateSummary> => {
  const limit = Math.max(
    1,
    Math.min(options.limit ?? REVALIDATE_BATCH_SIZE, REVALIDATE_BATCH_SIZE),
  );
  const now = new Date();

  const rows = await prisma.searchArchive.findMany({
    where: buildRevalidateWhere(now),
    orderBy: [{ lastAttemptAt: { sort: "asc", nulls: "first" } }],
    take: limit,
    select: { id: true, url: true },
  });

  const summary: RevalidateSummary = {
    checked: 0,
    valid: 0,
    invalid: 0,
    unknown: 0,
    skipped: false,
  };
  if (rows.length === 0) return summary;

  const outcome = await checkLinkStatuses(rows.map((row) => row.url.trim()));
  if (!outcome.available) {
    return { ...summary, skipped: true };
  }

  const validIds: string[] = [];
  const invalidIds: string[] = [];
  const unknownIds: string[] = [];

  for (const row of rows) {
    const state = outcome.statuses.get(row.url.trim()) ?? "unknown";
    if (state === "valid") validIds.push(row.id);
    else if (state === "invalid") invalidIds.push(row.id);
    else unknownIds.push(row.id);
  }

  const updates: Promise<unknown>[] = [];
  if (validIds.length > 0) {
    updates.push(
      prisma.searchArchive.updateMany({
        where: { id: { in: validIds } },
        data: {
          lastCheckedAt: now,
          lastAttemptAt: now,
          invalidNum: 0,
          status: 1,
        },
      }),
    );
  }
  if (unknownIds.length > 0) {
    // 检测服务给不出结论时不累加失败次数，只推迟到下一轮
    updates.push(
      prisma.searchArchive.updateMany({
        where: { id: { in: unknownIds } },
        // 不给结论就不延长可信期，只记录尝试时间，避免无法核验的链接被永久回放
        data: { lastAttemptAt: now },
      }),
    );
  }
  await Promise.all(updates);

  // 失效计数必须先落库，再按新值判断是否降级，两个 update 不能并发
  if (invalidIds.length > 0) {
    await prisma.searchArchive.updateMany({
      where: { id: { in: invalidIds } },
      data: { lastAttemptAt: now, invalidNum: { increment: 1 } },
    });
    await prisma.searchArchive.updateMany({
      where: {
        id: { in: invalidIds },
        invalidNum: { gte: MAX_CHECK_FAILURES },
      },
      data: { status: 0 },
    });
  }

  summary.checked = rows.length;
  summary.valid = validIds.length;
  summary.invalid = invalidIds.length;
  summary.unknown = unknownIds.length;
  return summary;
};
