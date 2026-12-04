import { describe, expect, it } from "vitest";

import {
  MAX_SEARCH_KEYWORD_LENGTH,
  isAllowedRequestSource,
  normalizeClientIp,
  normalizeHostname,
  validateSearchKeyword,
} from "./request-guard";

describe("normalizeHostname", () => {
  it("去除端口并转小写", () => {
    expect(normalizeHostname("Pan.OriginAgent.CN:443")).toBe("pan.originagent.cn");
  });

  it("支持 IPv6 方括号形式", () => {
    expect(normalizeHostname("[::1]:3000")).toBe("[::1]");
  });

  it("空值或非法值返回 null", () => {
    expect(normalizeHostname(undefined)).toBeNull();
    expect(normalizeHostname("   ")).toBeNull();
    expect(normalizeHostname("http://bad host")).toBeNull();
  });
});

describe("isAllowedRequestSource", () => {
  const host = "pan.originagent.cn";

  it("同源 Origin 与 Referer 放行", () => {
    expect(
      isAllowedRequestSource({
        host,
        origin: "https://pan.originagent.cn",
        referer: "https://pan.originagent.cn/search?q=1",
      }),
    ).toBe(true);
  });

  it("缺少来源头时放行（浏览器同源 EventSource 不带 Origin）", () => {
    expect(isAllowedRequestSource({ host })).toBe(true);
  });

  it("跨站 Origin 拒绝", () => {
    expect(
      isAllowedRequestSource({
        host,
        origin: "https://evil.example.com",
      }),
    ).toBe(false);
  });

  it("跨站 Referer 拒绝", () => {
    expect(
      isAllowedRequestSource({
        host,
        referer: "https://evil.example.com/embed",
      }),
    ).toBe(false);
  });

  it("Origin 为 null 拒绝", () => {
    expect(isAllowedRequestSource({ host, origin: "null" })).toBe(false);
  });

  it("缺少 Host 拒绝", () => {
    expect(isAllowedRequestSource({ host: null })).toBe(false);
  });

  it("Host 带端口时仍可与无端口的 Origin 匹配", () => {
    expect(
      isAllowedRequestSource({
        host: "pan.originagent.cn:443",
        origin: "https://pan.originagent.cn",
      }),
    ).toBe(true);
  });
});

describe("normalizeClientIp", () => {
  it("返回去空白的单值 IP", () => {
    expect(normalizeClientIp(" 203.0.113.9 ")).toBe("203.0.113.9");
    expect(normalizeClientIp("2001:db8::1")).toBe("2001:db8::1");
  });

  it("拒绝缺失、多值或带空白的值", () => {
    expect(normalizeClientIp(undefined)).toBeNull();
    expect(normalizeClientIp("")).toBeNull();
    expect(normalizeClientIp("203.0.113.9, 198.51.100.1")).toBeNull();
    expect(normalizeClientIp("bad ip")).toBeNull();
  });
});

describe("validateSearchKeyword", () => {
  it("返回去除双引号并 trim 后的关键词", () => {
    expect(validateSearchKeyword('  "庆余年"  ')).toEqual({
      ok: true,
      keyword: "庆余年",
    });
  });

  it("空关键词拒绝", () => {
    expect(validateSearchKeyword("   ")).toEqual({
      ok: false,
      message: "缺少 title 参数",
    });
  });

  it("非字符串拒绝", () => {
    expect(validateSearchKeyword(undefined).ok).toBe(false);
    expect(validateSearchKeyword(["a", "b"]).ok).toBe(false);
  });

  it("超长关键词拒绝", () => {
    const tooLong = "a".repeat(MAX_SEARCH_KEYWORD_LENGTH + 1);
    expect(validateSearchKeyword(tooLong)).toEqual({
      ok: false,
      message: "关键词过长",
    });
  });

  it("恰好达到上限时放行", () => {
    const atLimit = "a".repeat(MAX_SEARCH_KEYWORD_LENGTH);
    expect(validateSearchKeyword(atLimit).ok).toBe(true);
  });

  it("包含控制字符拒绝", () => {
    expect(validateSearchKeyword("bad\u0000word")).toEqual({
      ok: false,
      message: "关键词包含非法字符",
    });
  });
});
