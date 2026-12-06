import { getRedis } from "#server/lib/redis";
import { getClientIp } from "#server/lib/client-ip";

export { getClientIp };

/** 单个 IP 每天转存次数超过该值 直接返回原始 URL */
export const GETURL_DAILY_LIMIT = 10;

/** Redis key 前缀 */
const RECORD_KEY_PREFIX = "geturl:count:";

/** Redis 不可用时的进程内兜底，避免每日配额直接失效 */
const MEMORY_MAX_ENTRIES = 20_000;
const memory = new Map<string, { count: number; expireAt: number }>();
let lastSweep = 0;

/**
 * 高性能 Lua 脚本：原子递增并在首次创建时设置 TTL (1次 RTT)
 * KEYS[1]: record key
 * ARGV[1]: ttl (seconds)
 */
const INCR_EXPIRE_LUA = `
  local current = redis.call('INCR', KEYS[1])
  if tonumber(current) == 1 then
    redis.call('EXPIRE', KEYS[1], ARGV[1])
  end
  return current
`;

/**
 * 格式化当前日期 YYYY-MM-DD (基于系统/TZ时区)
 */
function getTodayString(now: Date): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}${m}${d}`;
}

/**
 * 计算距离次日零点的剩余秒数，加上 300s (5分钟) 冗余缓冲，避免临界点 Key 提前丢弃
 */
function getSecondsUntilTomorrow(now: Date): number {
  const tomorrow = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
    0,
    0,
    0,
  );
  const diffSeconds = Math.ceil((tomorrow.getTime() - now.getTime()) / 1000);
  return Math.max(60, diffSeconds + 300);
}

/** 某网盘类型 + IP 今日的计数 key */
function recordKey(netdiskType: string, ip: string, todayStr: string): string {
  return `${RECORD_KEY_PREFIX}${todayStr}:${netdiskType}:${ip}`;
}

function sweepMemory(now: number): void {
  if (now - lastSweep < 60_000) return;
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

function memoryGet(key: string, now: number): number {
  sweepMemory(now);
  const entry = memory.get(key);
  if (!entry || entry.expireAt <= now) return 0;
  return entry.count;
}

function memoryIncrement(key: string, now: number): number {
  sweepMemory(now);
  const current = memory.get(key);
  const count = (current && current.expireAt > now ? current.count : 0) + 1;
  memory.set(key, {
    count,
    expireAt: now + getSecondsUntilTomorrow(new Date(now)) * 1000,
  });
  return count;
}

/**
 * 查询某 IP 今日某网盘类型的 geturl 次数。
 * Redis 不可用时使用进程内计数，绝不返回 0 放行。
 */
export async function getTodayGeturlCount(
  ip: string,
  netdiskType: string,
): Promise<number> {
  if (!ip || !netdiskType) return 0;

  const now = new Date();
  const key = recordKey(netdiskType, ip, getTodayString(now));

  try {
    const client = await getRedis();
    if (!client) return memoryGet(key, now.getTime());

    const value = await client.get(key);
    if (!value) return 0;

    const count = parseInt(value, 10);
    return Number.isNaN(count) ? 0 : count;
  } catch (err) {
    console.error("查询今日 geturl 次数失败，使用进程内计数", err);
    return memoryGet(key, now.getTime());
  }
}

/**
 * 记录某 IP 今日某网盘类型 geturl 次数 +1。
 * Redis 不可用时退回进程内计数。
 */
export async function incrementTodayGeturlCount(
  ip: string,
  netdiskType: string,
): Promise<number | null> {
  if (!ip || !netdiskType) return null;

  const now = new Date();
  const key = recordKey(netdiskType, ip, getTodayString(now));

  try {
    const client = await getRedis();
    if (!client) return memoryIncrement(key, now.getTime());

    const count = Number(
      await client.eval(
        INCR_EXPIRE_LUA,
        1,
        key,
        String(getSecondsUntilTomorrow(now)),
      ),
    );
    if (!Number.isFinite(count)) return memoryIncrement(key, now.getTime());
    return count;
  } catch (err) {
    console.error("记录 geturl 次数失败，使用进程内计数", err);
    return memoryIncrement(key, now.getTime());
  }
}
