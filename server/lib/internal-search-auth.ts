import { timingSafeEqual } from "node:crypto";

export interface TokenCheck {
  ok: boolean;
  statusCode?: number;
  message?: string;
}

/** 从 Authorization 头提取 Bearer 令牌 */
export function extractBearerToken(header: string | null | undefined): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : null;
}

/**
 * 校验内部接口令牌。
 *
 * 令牌未配置时一律拒绝（fail closed），避免误把内部接口暴露成公网无鉴权搜索。
 */
export function verifyInternalToken(
  expected: unknown,
  provided: string | null,
): TokenCheck {
  if (typeof expected !== "string" || expected.length < 16) {
    return { ok: false, statusCode: 503, message: "内部搜索未启用" };
  }

  if (!provided) {
    return { ok: false, statusCode: 401, message: "缺少访问令牌" };
  }

  const expectedBuffer = Buffer.from(expected);
  const providedBuffer = Buffer.from(provided);
  const sameLength = expectedBuffer.length === providedBuffer.length;

  if (!sameLength || !timingSafeEqual(expectedBuffer, providedBuffer)) {
    return { ok: false, statusCode: 401, message: "访问令牌无效" };
  }

  return { ok: true };
}
