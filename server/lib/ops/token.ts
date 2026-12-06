/**
 * Agent 令牌的生成与校验。
 *
 * 格式：token_<查找ID>.<随机密钥>
 * - 查找 ID 用来在数据库里定位记录（唯一索引），密钥本身不参与查询。
 * - 分隔符用 "."，避免与 base64url 字母表中的 "_" 冲突。
 * - 库内保存 SHA-256(完整令牌 + 每令牌随机盐)，明文只在创建响应里出现一次。
 * - 校验使用恒定时间比较，避免通过响应时间猜测哈希。
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const AGENT_TOKEN_LITERAL_PREFIX = "token_";

const LOOKUP_BYTES = 9; // base64url 后 12 字符
const SECRET_BYTES = 32; // base64url 后 43 字符
const SALT_BYTES = 16; // hex 后 32 字符

/** 令牌总长度上限，防止超长输入进入哈希与比较 */
export const MAX_AGENT_TOKEN_LENGTH = 200;

export interface GeneratedAgentToken {
  /** 只在创建成功时返回一次 */
  plaintext: string;
  tokenPrefix: string;
  tokenHash: string;
  tokenSalt: string;
}

export interface ParsedAgentToken {
  tokenPrefix: string;
  raw: string;
}

export const generateAgentToken = (): GeneratedAgentToken => {
  const tokenPrefix = randomBytes(LOOKUP_BYTES).toString("base64url");
  const secret = randomBytes(SECRET_BYTES).toString("base64url");
  const tokenSalt = randomBytes(SALT_BYTES).toString("hex");
  const plaintext = `${AGENT_TOKEN_LITERAL_PREFIX}${tokenPrefix}.${secret}`;

  return {
    plaintext,
    tokenPrefix,
    tokenHash: hashAgentToken(plaintext, tokenSalt),
    tokenSalt,
  };
};

export const hashAgentToken = (raw: string, salt: string): string =>
  createHash("sha256").update(raw).update(salt).digest("hex");

/** 解析格式不合法的令牌直接返回 null，不触碰数据库。 */
export const parseAgentToken = (raw: unknown): ParsedAgentToken | null => {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (!value || value.length > MAX_AGENT_TOKEN_LENGTH) return null;
  if (!value.startsWith(AGENT_TOKEN_LITERAL_PREFIX)) return null;

  const rest = value.slice(AGENT_TOKEN_LITERAL_PREFIX.length);
  const separator = rest.indexOf(".");
  if (separator <= 0 || separator >= rest.length - 1) return null;

  const tokenPrefix = rest.slice(0, separator);
  const secret = rest.slice(separator + 1);
  if (!/^[A-Za-z0-9_-]{8,24}$/.test(tokenPrefix)) return null;
  if (!/^[A-Za-z0-9_-]{20,}$/.test(secret)) return null;

  return { tokenPrefix, raw: value };
};

/** 恒定时间校验哈希；任一参数异常都按不匹配处理。 */
export const verifyAgentTokenHash = (
  raw: string,
  salt: string,
  expectedHash: string,
): boolean => {
  if (!raw || !salt || !/^[a-f0-9]{64}$/i.test(expectedHash)) return false;

  const actual = Buffer.from(hashAgentToken(raw, salt), "hex");
  const expected = Buffer.from(expectedHash, "hex");
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
};
