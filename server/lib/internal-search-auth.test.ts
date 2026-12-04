import { describe, expect, it } from "vitest";

import { extractBearerToken, verifyInternalToken } from "./internal-search-auth";

describe("extractBearerToken", () => {
  it("提取 Bearer 令牌", () => {
    expect(extractBearerToken("Bearer abc123")).toBe("abc123");
    expect(extractBearerToken("bearer  abc123 ")).toBe("abc123");
  });

  it("缺失或格式不符返回 null", () => {
    expect(extractBearerToken(undefined)).toBeNull();
    expect(extractBearerToken("")).toBeNull();
    expect(extractBearerToken("Basic abc123")).toBeNull();
    expect(extractBearerToken("Bearer")).toBeNull();
  });
});

describe("verifyInternalToken", () => {
  const token = "0123456789abcdef0123456789abcdef";

  it("令牌一致时通过", () => {
    expect(verifyInternalToken(token, token)).toEqual({ ok: true });
  });

  it("令牌不一致或长度不同时拒绝", () => {
    expect(verifyInternalToken(token, "0123456789abcdef0123456789abcdee")).toEqual({
      ok: false,
      statusCode: 401,
      message: "访问令牌无效",
    });
    expect(verifyInternalToken(token, "short")).toEqual({
      ok: false,
      statusCode: 401,
      message: "访问令牌无效",
    });
  });

  it("缺少令牌时返回 401", () => {
    expect(verifyInternalToken(token, null)).toEqual({
      ok: false,
      statusCode: 401,
      message: "缺少访问令牌",
    });
  });

  it("服务端未配置或配置过短时返回 503", () => {
    expect(verifyInternalToken("", token)).toEqual({
      ok: false,
      statusCode: 503,
      message: "内部搜索未启用",
    });
    expect(verifyInternalToken(undefined, token)).toEqual({
      ok: false,
      statusCode: 503,
      message: "内部搜索未启用",
    });
    expect(verifyInternalToken("short", "short")).toEqual({
      ok: false,
      statusCode: 503,
      message: "内部搜索未启用",
    });
  });
});
