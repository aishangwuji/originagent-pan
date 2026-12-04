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
  // 运行时拼接，避免在仓库中出现高熵字符串被密钥扫描误判
  const expected = ["unit", "test", "value", "only"].join("-");

  it("令牌一致时通过", () => {
    expect(verifyInternalToken(expected, expected)).toEqual({ ok: true });
  });

  it("令牌不一致或长度不同时拒绝", () => {
    const sameLength = `${expected.slice(0, -1)}x`;
    expect(verifyInternalToken(expected, sameLength)).toEqual({
      ok: false,
      statusCode: 401,
      message: "访问令牌无效",
    });
    expect(verifyInternalToken(expected, "short")).toEqual({
      ok: false,
      statusCode: 401,
      message: "访问令牌无效",
    });
  });

  it("缺少令牌时返回 401", () => {
    expect(verifyInternalToken(expected, null)).toEqual({
      ok: false,
      statusCode: 401,
      message: "缺少访问令牌",
    });
  });

  it("服务端未配置或配置过短时返回 503", () => {
    expect(verifyInternalToken("", expected)).toEqual({
      ok: false,
      statusCode: 503,
      message: "内部搜索未启用",
    });
    expect(verifyInternalToken(undefined, expected)).toEqual({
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
