import { resolveClientIp } from "#server/lib/client-ip";

/**
 * 在请求最早期解析客户端 IP，并写入 event.context.clientAddress。
 *
 * h3 的 getRequestIP 与 nuxt-api-shield 都会优先读取这个值。
 * 解析规则见 server/lib/client-ip.ts：
 * - 直连对端不可信时，完全忽略 X-Forwarded-For / CF-Connecting-IP；
 * - 只有对端属于 TRUSTED_PROXY_IPS 时，才从 XFF 右侧取第一个非可信地址；
 * - 不再使用可被客户端伪造的最左值。
 */
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook("request", (event) => {
    const clientIp = resolveClientIp(event);
    if (clientIp) {
      event.context.clientAddress = clientIp;
    }
  });
});
