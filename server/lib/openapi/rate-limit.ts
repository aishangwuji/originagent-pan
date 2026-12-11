/**
 * 开放 API 的固定窗口限速（默认 60 秒）。
 *
 * Redis 可用时多实例共享计数；不可用时退回进程内计数（fail-safe：宁可限流，也不放行）。
 * 限速按 Key 维度，不看 IP —— 租户可能从任意机器发起调用。
 */
import { getRedis } from "#server/lib/redis";

const MEMORY_MAX_ENTRIES = 20_000;
const MEMORY_SWEEP_INTERVAL_MS = 60_000;

const memory = new Map<string, { count: number; expireAt: number }>();
let lastSweep = 0;

const INCR_EXPIRE_LUA = `
  local current = redis.call('INCR', KEYS[1])
  if tonumber(current) == 1 then
    redis.call('EXPIRE', KEYS[1], ARGV[1])
  end
  return current
`;

export interface RateLimitResult {
  allowed: boolean;
  count: number;
  limit: number;
  retryAfter: number;
}

function sweepMemory(now: number): void {
  if (now - lastSweep < MEMORY_SWEEP_INTERVAL_MS) return;
  lastSweep = now;
  for (const [key, entry] of memory) {
    if (entry.expireAt <= now) memory.delete(key);
  }
  if (memory.size > MEMORY_MAX_ENTRIES) {
    const sorted = [...memory.entries()].sort(
      (a, b) => a[1].expireAt - b[1].expireAt,
    );
    for (const [key] of sorted.slice(0, memory.size - MEMORY_MAX_ENTRIES)) {
      memory.delete(key);
    }
  }
}

function consumeMemory(
  key: string,
  limit: number,
  now: number,
  windowSec: number,
): RateLimitResult {
  sweepMemory(now);
  const current = memory.get(key);
  const count = (current && current.expireAt > now ? current.count : 0) + 1;
  memory.set(key, { count, expireAt: now + windowSec * 1000 });
  return {
    allowed: count <= limit,
    count,
    limit,
    retryAfter: Math.max(1, Math.ceil((memory.get(key)!.expireAt - now) / 1000)),
  };
}

/**
 * 消费一次限速配额。
 * limit <= 0 视为不限制；返回的 retryAfter 可直接写入 Retry-After 头。
 */
export async function consumeRateLimit(
  keyId: string,
  limit: number,
  windowSec = 60,
  now: number = Date.now(),
): Promise<RateLimitResult> {
  if (limit <= 0) {
    return { allowed: true, count: 0, limit, retryAfter: 0 };
  }

  const window = Math.max(1, Math.floor(windowSec));
  const bucket = Math.floor(now / (window * 1000));
  const key = `openapi:rate:${bucket}:${keyId}`;
  const retryAfter = Math.max(
    1,
    Math.ceil((bucket + 1) * window - now / 1000),
  );

  try {
    const client = await getRedis();
    if (!client) return consumeMemory(key, limit, now, window);

    const count = Number(
      await client.eval(INCR_EXPIRE_LUA, 1, key, String(window)),
    );
    if (!Number.isFinite(count)) {
      return consumeMemory(key, limit, now, window);
    }
    return {
      allowed: count <= limit,
      count,
      limit,
      retryAfter,
    };
  } catch (error) {
    console.error("[openapi] Redis 限速计数失败，退回进程内计数", error);
    return consumeMemory(key, limit, now, window);
  }
}
