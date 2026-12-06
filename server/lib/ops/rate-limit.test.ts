import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("#server/lib/redis", () => ({
  getRedis: async () => null,
}));

const { enforceRateLimit, resetMemoryRateLimitForTest } = await import(
  "./rate-limit"
);

beforeEach(() => {
  resetMemoryRateLimitForTest();
});

describe("Agent 限流（无 Redis 退化）", () => {
  it("额度内放行，超限返回 429 与 Retry-After", async () => {
    await enforceRateLimit("call", "tok_1", 2, 60);
    await enforceRateLimit("call", "tok_1", 2, 60);

    try {
      await enforceRateLimit("call", "tok_1", 2, 60);
      throw new Error("预期被限流");
    } catch (err: any) {
      expect(err.statusCode).toBe(429);
      expect(err.code).toBe("rate_limited");
      expect(err.retryAfter).toBeGreaterThan(0);
      expect(err.retryAfter).toBeLessThanOrEqual(60);
    }
  });

  it("不同令牌与不同桶互不影响", async () => {
    await enforceRateLimit("call", "tok_1", 1, 60);
    await enforceRateLimit("call", "tok_2", 1, 60);
    await enforceRateLimit("line-test", "tok_1", 1, 60);

    await expect(
      enforceRateLimit("call", "tok_1", 1, 60),
    ).rejects.toMatchObject({ statusCode: 429 });
  });

  it("窗口过期后重新计数", async () => {
    vi.useFakeTimers();
    try {
      await enforceRateLimit("call", "tok_1", 1, 1);
      vi.advanceTimersByTime(1100);
      await expect(
        enforceRateLimit("call", "tok_1", 1, 1),
      ).resolves.toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });
});
