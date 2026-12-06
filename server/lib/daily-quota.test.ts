import { describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  redisImpl: null as null | (() => Promise<any>),
}));

vi.mock("#server/lib/redis", () => ({
  getRedis: async () => (h.redisImpl ? h.redisImpl() : null),
}));

import { consumeDailyQuota } from "./daily-quota";

describe("consumeDailyQuota", () => {
  it("identity 为空时不限制", async () => {
    await expect(consumeDailyQuota("test-empty", "", 1)).resolves.toMatchObject({
      allowed: true,
    });
  });

  it("Redis 不可用时使用进程内计数并限制上限", async () => {
    h.redisImpl = async () => null;
    const bucket = `test-memory-${Date.now()}`;
    const first = await consumeDailyQuota(bucket, "1.2.3.4", 1);
    const second = await consumeDailyQuota(bucket, "1.2.3.4", 1);
    expect(first.allowed).toBe(true);
    expect(second.allowed).toBe(false);
  });

  it("Redis 抛错时退回进程内计数，而不是放行", async () => {
    h.redisImpl = async () => {
      throw new Error("boom");
    };
    const bucket = `test-error-${Date.now()}`;
    const first = await consumeDailyQuota(bucket, "5.6.7.8", 1);
    const second = await consumeDailyQuota(bucket, "5.6.7.8", 1);
    expect(first.allowed).toBe(true);
    expect(second.allowed).toBe(false);
  });
});
