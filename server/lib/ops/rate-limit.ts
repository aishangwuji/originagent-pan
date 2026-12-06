/**
 * Agent 调用频率限制。
 *
 * 优先使用 Redis（多实例共享），不可用时退化为进程内固定窗口。
 * 两套都按「令牌 ID + 桶名」隔离，高成本动作（线路实测、重建索引等）另设小额度。
 */
import { getRedis } from "#server/lib/redis";
import { OpsError } from "./errors";

interface Bucket {
  count: number;
  resetAt: number;
}

const memoryBuckets = new Map<string, Bucket>();
const MEMORY_SWEEP_INTERVAL_MS = 60_000;
let lastSweepAt = 0;

const sweepMemoryBuckets = (now: number): void => {
  if (now - lastSweepAt < MEMORY_SWEEP_INTERVAL_MS) return;
  lastSweepAt = now;
  for (const [key, bucket] of memoryBuckets) {
    if (bucket.resetAt <= now) memoryBuckets.delete(key);
  }
};

const limited = (retryAfter: number): OpsError =>
  new OpsError(
    429,
    "rate_limited",
    "调用过于频繁，请按 Retry-After 退避后重试",
    Math.max(1, retryAfter),
  );

const enforceMemory = (key: string, limit: number, windowSec: number): void => {
  const now = Date.now();
  sweepMemoryBuckets(now);

  const existing = memoryBuckets.get(key);
  if (!existing || existing.resetAt <= now) {
    memoryBuckets.set(key, { count: 1, resetAt: now + windowSec * 1000 });
    return;
  }

  existing.count += 1;
  if (existing.count > limit) {
    throw limited(Math.ceil((existing.resetAt - now) / 1000));
  }
};

/**
 * @param name 桶名，如 call / line-test / rebuild
 * @param subject 令牌 ID
 */
export const enforceRateLimit = async (
  name: string,
  subject: string,
  limit: number,
  windowSec: number,
): Promise<void> => {
  const key = `agentops:rl:${name}:${subject}`;
  const redis = await getRedis().catch(() => null);

  if (redis) {
    try {
      // INCR 与 EXPIRE 必须在同一段 Lua 里完成：
      // 分两条命令时若进程在中间退出，key 会没有 TTL，该桶将永久限流。
      const count = Number(
        await redis.eval(
          "local c = redis.call('INCR', KEYS[1]) " +
            "if c == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end " +
            "return c",
          1,
          key,
          String(windowSec),
        ),
      );
      if (count > limit) {
        const ttl = await redis.ttl(key);
        throw limited(ttl > 0 ? ttl : windowSec);
      }
      return;
    } catch (err) {
      if (err instanceof OpsError) throw err;
      // Redis 抖动时退化为进程内限流，不因为限流组件故障放大请求
    }
  }

  enforceMemory(key, limit, windowSec);
};

/** 仅用于测试：清空进程内计数 */
export const resetMemoryRateLimitForTest = (): void => {
  memoryBuckets.clear();
  lastSweepAt = 0;
};
