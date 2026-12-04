import { createHash } from "node:crypto";
import { prisma } from "#server/lib/prisma";
import { checkLinkStatuses } from "#server/lib/pan-check";

/** 单次最多向用户回放多少条归档结果 */
export const ARCHIVE_SERVE_LIMIT = 200;
/** 归档命中超过该条数时直接展示归档，不再调用第三方线路 */
export const ARCHIVE_SKIP_NETWORK_THRESHOLD = 60;

const TITLE_MAX = 500;
const KEYWORD_MAX = 64;
const SOURCE_MAX = 80;
const SHARE_KEY_MAX = 160;
const PAN_TYPE_MAX = 20;

export interface ArchiveCandidate {
  title: string;
  url: string;
  image?: string;
  source: string;
  type?: string;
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
  return {
    keywords: [keyword],
    urlHash: sha1(resultKey(item.url)),
    title: String(item.title || "").trim().slice(0, TITLE_MAX),
    url: String(item.url || "").trim(),
    image: String(item.image || "").trim(),
    shareKey: shareKey.slice(0, SHARE_KEY_MAX),
    source: String(item.source || "").trim().slice(0, SOURCE_MAX),
    panType: String(item.type || "other").trim().slice(0, PAN_TYPE_MAX),
    status: 1,
    lastSeenAt: new Date(),
  };
};

/** 读取命中该关键词的归档结果，按热度与新鲜度排序 */
export const getArchivedResults = async (
  keyword: string,
  limit = ARCHIVE_SERVE_LIMIT,
): Promise<ArchivedRow[]> =>
  prisma.searchArchive.findMany({
    where: { keywords: { has: keyword }, status: 1 },
    orderBy: [{ hitCount: "desc" }, { lastSeenAt: "desc" }],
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
          status: 1,
          lastSeenAt: record.lastSeenAt,
        };

        // 一条分享全局只存一行：已存在时只补充关键词并刷新元信息
        const existing = await prisma.searchArchive.findUnique({
          where: { urlHash: record.urlHash },
          select: { id: true, keywords: true },
        });
        if (existing) {
          await prisma.searchArchive.update({
            where: { id: existing.id },
            data: {
              ...meta,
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
            select: { id: true, keywords: true },
          });
          if (!again) throw err;
          await prisma.searchArchive.update({
            where: { id: again.id },
            data: {
              ...meta,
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
