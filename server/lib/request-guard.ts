/**
 * 搜索接口的轻量请求防护
 *
 * 目标：挡掉跨站嵌入/盗链与明显的畸形关键词。
 * 说明：Origin/Referer 可被脚本伪造，这里只作为第一道门槛；
 *       真正的频率控制由边缘限流与 nuxt-api-shield 负责。
 */

/** 关键词最大长度（字符数），超过视为异常请求 */
export const MAX_SEARCH_KEYWORD_LENGTH = 100;

/** C0 控制字符与 DEL，正常关键词不会包含 */
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

export interface RequestSource {
  /** 当前请求的 Host（或反向代理透传的 X-Forwarded-Host） */
  host?: string | null;
  origin?: string | null;
  referer?: string | null;
}

export type KeywordCheck =
  | { ok: true; keyword: string }
  | { ok: false; message: string };

/** 从 Host 头取主机名：去端口、转小写、去末尾点 */
export function normalizeHostname(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  // Host 头不应包含空白或路径分隔符，出现即视为畸形值
  if (/[\s/\\]/.test(trimmed)) return null;
  try {
    return new URL(`http://${trimmed}`).hostname.toLowerCase().replace(/\.$/, "");
  } catch {
    return null;
  }
}

/** 从完整 URL 取主机名，解析失败视为无效来源 */
function parseUrlHostname(value: string): string | null {
  try {
    const hostname = new URL(value).hostname.toLowerCase().replace(/\.$/, "");
    return hostname || null;
  } catch {
    return null;
  }
}

/**
 * 允许同源请求；来源头缺失时放行。
 *
 * 浏览器对同源 EventSource 的 GET 请求通常不带 Origin，强制要求会误伤真实用户，
 * 所以只在来源头「存在且不属于本站」时拒绝。
 */
export function isAllowedRequestSource(source: RequestSource): boolean {
  const host = normalizeHostname(source.host);
  if (!host) return false;

  if (source.origin && parseUrlHostname(source.origin) !== host) {
    return false;
  }

  if (source.referer && parseUrlHostname(source.referer) !== host) {
    return false;
  }

  return true;
}

/** 归一化并校验关键词（去除双引号，与原有搜索行为保持一致） */
export function validateSearchKeyword(raw: unknown): KeywordCheck {
  const text = typeof raw === "string" ? raw : "";
  const keyword = text.replace(/"/g, "").trim();

  if (!keyword) {
    return { ok: false, message: "缺少 title 参数" };
  }

  if (keyword.length > MAX_SEARCH_KEYWORD_LENGTH) {
    return { ok: false, message: "关键词过长" };
  }

  if (CONTROL_CHARS.test(keyword)) {
    return { ok: false, message: "关键词包含非法字符" };
  }

  return { ok: true, keyword };
}

/**
 * 取 Cloudflare 写入的单值客户端 IP。
 * X-Forwarded-For 会被 Cloudflare 与 nginx 逐段追加，最左值可被客户端伪造，
 * 因此限流不能依赖它。
 */
export function normalizeClientIp(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const ip = value.trim();
  if (!ip || ip.length > 64 || /[\s,;]/.test(ip)) return null;
  return ip;
}
