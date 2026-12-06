import { getAdminSecret } from "#server/lib/secret";

/**
 * 启动即校验主密钥。
 *
 * 生产环境里 ADMIN_SECRET 缺失、过短或仍是示例值时直接拒绝启动，
 * 避免带着可被暴力破解的签名密钥上线。
 */
export default defineNitroPlugin(() => {
  getAdminSecret();
});
