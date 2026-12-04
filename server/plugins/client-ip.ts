import { normalizeClientIp } from "#server/lib/request-guard";

/**
 * 让 nuxt-api-shield 使用真实客户端 IP 计数。
 *
 * Cloudflare 会把客户端自带的 X-Forwarded-For 原样保留并追加真实 IP，
 * h3 默认取最左值，攻击者换一个伪造值就能拿到新的限流桶。
 * CF-Connecting-IP 是 Cloudflare 写入的单值地址，且源站只接受 Cloudflare 回源，
 * 所以在 request 钩子里提前覆盖 clientAddress，优先级高于 shield 里的 XFF 解析。
 */
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook("request", (event) => {
    const clientIp = normalizeClientIp(getHeader(event, "cf-connecting-ip"));
    if (clientIp) {
      event.context.clientAddress = clientIp;
    }
  });
});
