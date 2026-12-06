import { getHeader, setResponseHeaders } from "h3";

/**
 * 统一安全响应头。
 *
 * CSP 只声明不会误伤 SSR/内联样式的指令：
 * - frame-ancestors 防点击劫持
 * - base-uri / object-src / form-action 收紧危险能力
 * 不设置 default-src / script-src，避免与 Nuxt 的内联脚本冲突。
 */
export default defineEventHandler((event) => {
  setResponseHeaders(event, {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
    "Content-Security-Policy":
      "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'",
  });

  const forwardedProto = getHeader(event, "x-forwarded-proto");
  const isHttps =
    forwardedProto === "https" ||
    Boolean((event.node.req.socket as { encrypted?: boolean })?.encrypted);

  if (isHttps) {
    setResponseHeaders(event, {
      "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
    });
  }
});
