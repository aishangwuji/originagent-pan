/** 管理端主密钥的最小长度 */
export const MIN_ADMIN_SECRET_LENGTH = 32;

const PLACEHOLDER_PATTERNS = [
  /change[-_ ]?me/i,
  /placeholder/i,
  /example/i,
  /^secret$/i,
  /^password$/i,
  /^admin$/i,
  /^test/i,
];

let warned = false;

/**
 * 读取并校验 ADMIN_SECRET。
 *
 * - 缺失：任何环境都直接抛错，避免用空密钥签名。
 * - 过短 / 示例值：生产环境拒绝启动；开发环境仅告警一次。
 */
export function getAdminSecret(): string {
  const secret = (process.env.ADMIN_SECRET || "").trim();

  if (!secret) {
    throw new Error(
      "[security] ADMIN_SECRET 环境变量未设置，请在 .env 或部署环境中配置",
    );
  }

  const weak =
    secret.length < MIN_ADMIN_SECRET_LENGTH ||
    PLACEHOLDER_PATTERNS.some((pattern) => pattern.test(secret));

  if (weak) {
    const message =
      "[security] ADMIN_SECRET 过短或仍是示例值，请改用至少 32 位的随机密钥" +
      "（例如 openssl rand -hex 32）";
    if (process.env.NODE_ENV === "production") {
      throw new Error(message);
    }
    if (!warned) {
      console.warn(message);
      warned = true;
    }
  }

  return secret;
}
