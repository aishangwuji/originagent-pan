import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getAdminSecret, MIN_ADMIN_SECRET_LENGTH } from "./secret";

const originalNodeEnv = process.env.NODE_ENV;
const originalSecret = process.env.ADMIN_SECRET;

function setEnv(nodeEnv: string, secret: string | undefined) {
  process.env.NODE_ENV = nodeEnv;
  if (secret === undefined) {
    delete process.env.ADMIN_SECRET;
  } else {
    process.env.ADMIN_SECRET = secret;
  }
}

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  setEnv(originalNodeEnv || "test", originalSecret);
  vi.restoreAllMocks();
});

describe("getAdminSecret", () => {
  it("缺失时抛错", () => {
    setEnv("test", undefined);
    expect(() => getAdminSecret()).toThrow(/ADMIN_SECRET/);
  });

  it("生产环境拒绝过短或示例值", () => {
    setEnv("production", "change-me-in-production");
    expect(() => getAdminSecret()).toThrow(/随机密钥/);
    setEnv("production", "short");
    expect(() => getAdminSecret()).toThrow(/随机密钥/);
  });

  it("生产环境接受足够长的随机值", () => {
    const strong = "a".repeat(MIN_ADMIN_SECRET_LENGTH);
    setEnv("production", strong);
    expect(getAdminSecret()).toBe(strong);
  });

  it("非生产环境对弱密钥只告警一次", () => {
    setEnv("test", "short");
    expect(getAdminSecret()).toBe("short");
    expect(console.warn).toHaveBeenCalled();
  });
});
