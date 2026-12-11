/**
 * 租户开放 API Key 的生成与校验。
 *
 * 格式：`nsk_<查找ID>.<密钥>`
 * - 查找 ID 用于在数据库里定位记录，唯一且可索引；
 * - 密钥部分只在签发时返回一次，库内保存 SHA-256(完整令牌 + 每个 Key 独立盐)；
 * - 校验使用恒定时间比较，避免通过响应耗时侧信道枚举令牌。
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const OPEN_API_KEY_PREFIX = "nsk_";

const LOOKUP_BYTES = 9; // base64url 约 12 字符
const SECRET_BYTES = 32; // base64url 约 43 字符
const SALT_BYTES = 16; // hex 32 字符

/** 超长输入直接拒绝，避免无意义的哈希与数据库查询 */
export const MAX_OPEN_API_KEY_LENGTH = 200;

export interface GeneratedOpenApiKey {
  /** 只在签发成功时返回一次 */
  plaintext: string;
  keyPrefix: string;
  keyHash: string;
  keySalt: string;
}

export interface ParsedOpenApiKey {
  keyPrefix: string;
  raw: string;
}

export const generateOpenApiKey = (): GeneratedOpenApiKey => {
  const keyPrefix = randomBytes(LOOKUP_BYTES).toString("base64url");
  const secret = randomBytes(SECRET_BYTES).toString("base64url");
  const keySalt = randomBytes(SALT_BYTES).toString("hex");
  const plaintext = `${OPEN_API_KEY_PREFIX}${keyPrefix}.${secret}`;

  return {
    plaintext,
    keyPrefix,
    keyHash: hashOpenApiKey(plaintext, keySalt),
    keySalt,
  };
};

export const hashOpenApiKey = (raw: string, salt: string): string =>
  createHash("sha256").update(raw).update(salt).digest("hex");

/** 只校验格式；格式不合法直接返回 null，不查询数据库。 */
export const parseOpenApiKey = (raw: unknown): ParsedOpenApiKey | null => {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (!value || value.length > MAX_OPEN_API_KEY_LENGTH) return null;
  if (!value.startsWith(OPEN_API_KEY_PREFIX)) return null;

  const rest = value.slice(OPEN_API_KEY_PREFIX.length);
  const separator = rest.indexOf(".");
  if (separator <= 0 || separator >= rest.length - 1) return null;

  const keyPrefix = rest.slice(0, separator);
  const secret = rest.slice(separator + 1);
  if (!/^[A-Za-z0-9_-]{8,24}$/.test(keyPrefix)) return null;
  if (!/^[A-Za-z0-9_-]{20,}$/.test(secret)) return null;

  return { keyPrefix, raw: value };
};

/** 恒定时间校验哈希；格式异常一律返回 false，不抛错。 */
export const verifyOpenApiKeyHash = (
  raw: string,
  salt: string,
  expectedHash: string,
): boolean => {
  if (!raw || !salt || !/^[a-f0-9]{64}$/i.test(expectedHash)) return false;

  const actual = Buffer.from(hashOpenApiKey(raw, salt), "hex");
  const expected = Buffer.from(expectedHash, "hex");
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
};
