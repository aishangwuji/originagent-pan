import { isIP } from "node:net";

/**
 * 可信代理下的客户端 IP 解析。
 *
 * 安全前提：
 * - 只有「直连对端」属于 TRUSTED_PROXY_IPS 时才读取转发头；否则一律用 TCP 对端地址。
 * - X-Forwarded-For 从右往左取第一个非可信地址。最左值可被客户端伪造，绝不能使用。
 * - CF-Connecting-IP 默认不信任，除非显式设置 TRUST_CF_CONNECTING_IP=1，
 *   且反向代理必须覆盖该头（见 deploy/nginx-xiageba.conf.example）。
 */

const DEFAULT_TRUSTED_PROXIES = "127.0.0.1,::1";
const MAX_IP_LENGTH = 64;

type HeaderValue = string | string[] | undefined;

/** 仅依赖事件对象的最小结构，避免把 h3 带进纯逻辑单测 */
export interface ClientIpEvent {
  node?: {
    req?: {
      headers?: Record<string, HeaderValue>;
      socket?: { remoteAddress?: string };
    };
  };
  context?: { clientAddress?: unknown };
}

let cachedRawTrusted: string | null = null;
let cachedTrusted: string[] = [];

function readHeader(event: ClientIpEvent, name: string): HeaderValue {
  return event.node?.req?.headers?.[name.toLowerCase()];
}

/** 去掉 IPv4-mapped IPv6 前缀、方括号与端口，返回规范化的 IP；非法值返回 null */
export function normalizeIp(value: unknown): string | null {
  if (typeof value !== "string") return null;
  let ip = value.trim();
  if (!ip || ip.length > MAX_IP_LENGTH) return null;

  // "[2001:db8::1]:443" / "[2001:db8::1]"
  if (ip.startsWith("[")) {
    const end = ip.indexOf("]");
    if (end > 0) ip = ip.slice(1, end);
  } else {
    // "203.0.113.9:443"（仅 IPv4 带端口时安全剥离）
    const portMatch = /^(\d{1,3}(?:\.\d{1,3}){3}):\d{1,5}$/.exec(ip);
    if (portMatch) ip = portMatch[1]!;
  }

  // Node 在双栈监听时会把 IPv4 表示为 ::ffff:1.2.3.4
  if (ip.toLowerCase().startsWith("::ffff:")) {
    const mapped = ip.slice(7);
    if (isIP(mapped) === 4) ip = mapped;
  }

  if (isIP(ip) === 0) return null;
  return ip.toLowerCase();
}

/** 解析 TRUSTED_PROXY_IPS（逗号分隔，支持 IPv4 CIDR 与精确 IPv6） */
export function parseTrustedProxies(raw: string | undefined | null): string[] {
  const source = (raw ?? "").trim() || DEFAULT_TRUSTED_PROXIES;
  return source
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

export function getTrustedProxies(): string[] {
  const raw = process.env.TRUSTED_PROXY_IPS ?? DEFAULT_TRUSTED_PROXIES;
  if (raw !== cachedRawTrusted) {
    cachedRawTrusted = raw;
    cachedTrusted = parseTrustedProxies(raw);
  }
  return cachedTrusted;
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let result = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const value = Number(part);
    if (value < 0 || value > 255) return null;
    result = (result << 8) + value;
  }
  return result >>> 0;
}

function matchesIpv4Cidr(ip: string, base: string, bits: number): boolean {
  if (bits < 0 || bits > 32) return false;
  const ipInt = ipv4ToInt(ip);
  const baseInt = ipv4ToInt(base);
  if (ipInt === null || baseInt === null) return false;
  if (bits === 0) return true;
  const mask = (0xffffffff << (32 - bits)) >>> 0;
  return (ipInt & mask) === (baseInt & mask);
}

/** 判断 IP 是否落在可信代理列表中 */
export function isTrustedProxy(
  ip: string | null | undefined,
  trusted: string[],
): boolean {
  const normalized = normalizeIp(ip);
  if (!normalized) return false;

  for (const rule of trusted) {
    if (rule === normalized) return true;

    if (rule.includes("/")) {
      const [base, bitsRaw] = rule.split("/");
      if (!base || !bitsRaw) continue;
      const bits = Number(bitsRaw);
      if (!Number.isInteger(bits)) continue;
      // IPv4 CIDR；IPv6 使用精确匹配，避免引入易错的地址展开逻辑
      if (isIP(normalized) === 4 && isIP(base) === 4) {
        if (matchesIpv4Cidr(normalized, base, bits)) return true;
      }
    }
  }
  return false;
}

/**
 * 纯函数解析：给定直连对端与转发头，返回可信的客户端 IP。
 * 非可信对端直接返回对端地址，完全忽略转发头。
 */
export function resolveClientIpFrom(
  peer: string | null | undefined,
  xForwardedFor: HeaderValue,
  trusted: string[] = getTrustedProxies(),
): string {
  const normalizedPeer = normalizeIp(peer);
  if (!normalizedPeer) return "";
  if (!isTrustedProxy(normalizedPeer, trusted)) return normalizedPeer;

  const rawXff = Array.isArray(xForwardedFor)
    ? xForwardedFor.join(",")
    : (xForwardedFor ?? "");
  if (!rawXff) return normalizedPeer;

  const parts = rawXff.split(",");
  for (let i = parts.length - 1; i >= 0; i--) {
    const candidate = normalizeIp(parts[i]);
    if (!candidate) continue;
    // 跳过可信代理自身，第一个不可信地址就是客户端
    if (!isTrustedProxy(candidate, trusted)) return candidate;
  }

  return normalizedPeer;
}

/** 从请求解析客户端 IP（不使用 event.context，避免递归） */
export function resolveClientIp(event: ClientIpEvent): string {
  const peer = event.node?.req?.socket?.remoteAddress ?? "";
  const xff = readHeader(event, "x-forwarded-for");

  // 可选：仅在反向代理明确覆盖 CF-Connecting-IP 时启用
  if (process.env.TRUST_CF_CONNECTING_IP === "1") {
    const normalizedPeer = normalizeIp(peer);
    if (normalizedPeer && isTrustedProxy(normalizedPeer, getTrustedProxies())) {
      const cf = normalizeIp(readHeader(event, "cf-connecting-ip"));
      if (cf) return cf;
    }
  }

  return resolveClientIpFrom(peer, xff, getTrustedProxies());
}

/** 统一入口：优先使用插件已解析并写入 context 的值 */
export function getClientIp(event: ClientIpEvent): string {
  const fromContext = event.context?.clientAddress;
  if (typeof fromContext === "string" && fromContext) return fromContext;
  return resolveClientIp(event);
}
