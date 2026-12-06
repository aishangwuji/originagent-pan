import { describe, expect, it } from "vitest";

import {
  normalizeIp,
  parseTrustedProxies,
  isTrustedProxy,
  resolveClientIpFrom,
} from "./client-ip";

describe("normalizeIp", () => {
  it("规范化 IPv4 / IPv6 与 IPv4-mapped 地址", () => {
    expect(normalizeIp(" 203.0.113.9 ")).toBe("203.0.113.9");
    expect(normalizeIp("2001:DB8::1")).toBe("2001:db8::1");
    expect(normalizeIp("::ffff:127.0.0.1")).toBe("127.0.0.1");
    expect(normalizeIp("[2001:db8::1]:443")).toBe("2001:db8::1");
    expect(normalizeIp("203.0.113.9:443")).toBe("203.0.113.9");
  });

  it("拒绝非法值", () => {
    expect(normalizeIp("")).toBeNull();
    expect(normalizeIp("bad ip")).toBeNull();
    expect(normalizeIp("1.2.3.4, 5.6.7.8")).toBeNull();
    expect(normalizeIp(null)).toBeNull();
  });
});

describe("trusted proxies", () => {
  it("默认只信任本机回环地址", () => {
    expect(parseTrustedProxies(undefined)).toEqual(["127.0.0.1", "::1"]);
  });

  it("支持 IPv4 CIDR", () => {
    const trusted = ["10.0.0.0/8"];
    expect(isTrustedProxy("10.1.2.3", trusted)).toBe(true);
    expect(isTrustedProxy("11.1.2.3", trusted)).toBe(false);
  });
});

describe("resolveClientIpFrom", () => {
  const trusted = ["127.0.0.1", "10.0.0.5"];

  it("非可信对端完全忽略转发头", () => {
    expect(
      resolveClientIpFrom("198.51.100.7", "1.1.1.1, 2.2.2.2", trusted),
    ).toBe("198.51.100.7");
  });

  it("可信对端从右向左取第一个非可信地址", () => {
    expect(resolveClientIpFrom("127.0.0.1", "1.2.3.4", trusted)).toBe(
      "1.2.3.4",
    );
    // 最左值可被客户端伪造，必须忽略
    expect(
      resolveClientIpFrom("127.0.0.1", "9.9.9.9, 1.2.3.4", trusted),
    ).toBe("1.2.3.4");
  });

  it("跳过链路上的可信代理", () => {
    expect(
      resolveClientIpFrom("127.0.0.1", "1.2.3.4, 10.0.0.5", trusted),
    ).toBe("1.2.3.4");
  });

  it("跳过畸形项", () => {
    expect(
      resolveClientIpFrom("127.0.0.1", "unknown, bad ip, 1.2.3.4", trusted),
    ).toBe("1.2.3.4");
  });

  it("没有可用转发头时回退到对端地址", () => {
    expect(resolveClientIpFrom("127.0.0.1", undefined, trusted)).toBe(
      "127.0.0.1",
    );
  });
});
