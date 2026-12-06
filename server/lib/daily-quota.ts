import { getRedis } from "#server/lib/redis";

/**
 * 按「客户端 IP + 功能桶」的每日调用配额。
 *
 * 目的：验证码未配置或第三方验证码不可用时，仍能给高成本接口兜底，
 * 避免单个 IP 无限消耗网盘账号配额与大模型费用。
 *
 * Redis 可用时多实例共享；Redis 不可用时退回进程内计数（fail-safe，不是 fail-open）。
 */

const KEY_PREFIX = "daily-quota:";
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

export interface DailyQuotaResult {
  allowed: boolean;
  count: number;
  limit: number;
}

function dayKey(now: number): string {
  const date = new Date(now);
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}${m}${d}`;
}

function secondsUntilTomorrow(now: number): number {
  const date = new Date(now);
  const tomorrow = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate() + 1,
    0,
    0,
    0,
  );
  return Math.max(60, Math.ceil((tomorrow.getTime() - now) / 1000) + 300);
}

function sweepMemory(now: number): void {
  if (now - lastSweep < MEMORY_SWEEP_INTERVAL_MS) return;
  lastSweep = now;
  for (const [key, entry] of memory) {
    if (entry.expireAt <= now) memory.delete(key);
  }
  // 仍超上限时按过期时间淘汰最旧的一批，避免内存无限增长
  if (memory.size > MEMORY_MAX_ENTRIES) {
    const sorted = [...memory.entries()].sort(
      (a, b) => a[1].expireAt - b[1].expireAt,
    );
    for (const [key] of sorted.slice(0, memory.size - MEMORY_MAX_ENTRIES)) {
      memory.delete(key);
    }
  }
}

function consumeMemory(key: string, limit: number, now: number): DailyQuotaResult {
  sweepMemory(now);
  const current = memory.get(key);
  const count = (current && current.expireAt > now ? current.count : 0) + 1;
  memory.set(key, {
    count,
    expireAt: now + secondsUntilTomorrow(now) * 1000,
  });
  return { allowed: count <= limit, count, limit };
}

/**
 * 消费一次配额。
 * identity 为空时不做限制（宁可放行，也不要把所有匿名用户塞进同一个桶）。
 */
export async function consumeDailyQuota(
  bucket: string,
  identity: string,
  limit: number,
  now: number = Date.now(),
): Promise<DailyQuotaResult> {
  if (!identity) return { allowed: true, count: 0, limit };
  if (!Number.isFinite(limit) || limit <= 0) {
    return { allowed: false, count: 0, limit };
  }

  const key = `${KEY_PREFIX}${bucket}:${dayKey(now)}:${identity}`;

  try {
    const client = await getRedis();
    if (!client) return consumeMemory(key, limit, now);

    const count = Number(
      await client.eval(
        INCR_EXPIRE_LUA,
        1,
        key,
        String(secondsUntilTomorrow(now)),
      ),
    );
    if (!Number.isFinite(count)) return consumeMemory(key, limit, now);
    return { allowed: count <= limit, count, limit };
  } catch (error) {
    console.error("[quota] Redis 计数失败，退回进程内计数", error);
    return consumeMemory(key, limit, now);
  }
}
