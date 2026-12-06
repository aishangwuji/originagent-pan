import { createError, getHeader } from "h3";

/** 默认请求体上限：2MB（公开 JSON 接口另有 64KB 的严格上限） */
const DEFAULT_BODY_LIMIT = 2 * 1024 * 1024;

/** 管理端大请求的独立上限 */
const PATH_BODY_LIMITS: Array<{ prefix: string; limit: number }> = [
  // 图床文件上传（base64 JSON 或原始二进制）
  { prefix: "/api/admin/storage/files/", limit: 120 * 1024 * 1024 },
  // xlsx 批量导入
  { prefix: "/api/admin/source/import", limit: 64 * 1024 * 1024 },
];

/** URL 与查询串的长度上限，避免超长 key 进入路由与缓存 */
const MAX_URL_LENGTH = 4096;
const MAX_QUERY_LENGTH = 2048;

function bodyLimitFor(pathname: string): number {
  for (const item of PATH_BODY_LIMITS) {
    if (pathname.startsWith(item.prefix)) return item.limit;
  }
  return DEFAULT_BODY_LIMIT;
}

/**
 * 请求级硬限制：
 * 1. 超长 URL / 查询串直接 414，防止缓存键与日志被撑爆。
 * 2. 带 Content-Length 的请求体超限直接 413。
 *    没有 Content-Length 的公开接口由 readJsonBodyLimited 逐字节兜底。
 */
export default defineEventHandler((event) => {
  const rawUrl = event.node.req.url || "";
  if (rawUrl.length > MAX_URL_LENGTH) {
    throw createError({ statusCode: 414, message: "请求地址过长" });
  }
  const queryIndex = rawUrl.indexOf("?");
  if (queryIndex >= 0 && rawUrl.length - queryIndex > MAX_QUERY_LENGTH) {
    throw createError({ statusCode: 414, message: "查询参数过长" });
  }

  const method = (event.method || "GET").toUpperCase();
  if (method !== "POST" && method !== "PUT" && method !== "PATCH") return;

  const pathname = rawUrl.split("?")[0] || "";
  const limit = bodyLimitFor(pathname);
  const contentLength = Number(getHeader(event, "content-length") || "");

  if (Number.isFinite(contentLength) && contentLength > limit) {
    throw createError({ statusCode: 413, message: "请求体过大" });
  }
});
