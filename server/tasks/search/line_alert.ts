import { prisma } from "#server/lib/prisma";
import { acquireLock } from "#server/lib/lock";
import { getRedis } from "#server/lib/redis";
import {
  DEFAULT_LINE_ALERT_SETTINGS,
  evaluateLineAlerts,
  formatLineAlert,
  type LineAlertStats,
} from "#server/lib/lineAlert";
import { sendAdminNotice } from "#server/lib/notice";

const LOCK_KEY = "lock:cron:line-alert";
/** 任务每 10 分钟触发，TTL 小于周期 */
const LOCK_TTL = 240;
/** 单条线路的告警冷却：持续故障时每小时最多提醒一次 */
const COOLDOWN_SECONDS = 3600;
/** 统计窗口：覆盖最近 30 分钟的调用 */
const WINDOW_MS = 30 * 60_000;

/** Redis 不可用时的进程内冷却兜底（多实例可能各提醒一次） */
const localCooldown = new Map<string, number>();

const acquireCooldown = async (
  apiId: string,
  now: number,
): Promise<boolean> => {
  const client = await getRedis();
  if (client) {
    try {
      const result = await client.set(
        `line-alert:cooldown:${apiId}`,
        "1",
        "EX",
        COOLDOWN_SECONDS,
        "NX",
      );
      return result === "OK";
    } catch (error) {
      console.warn("[line_alert] 冷却写入失败，降级为进程内冷却：", error);
    }
  }

  const previous = localCooldown.get(apiId) ?? 0;
  if (now - previous < COOLDOWN_SECONDS * 1000) return false;
  localCooldown.set(apiId, now);
  return true;
};

const releaseCooldown = async (apiId: string): Promise<void> => {
  localCooldown.delete(apiId);
  try {
    const client = await getRedis();
    await client?.del(`line-alert:cooldown:${apiId}`);
  } catch (error) {
    console.warn("[line_alert] 冷却释放失败：", error);
  }
};

/**
 * 用数据库聚合出每条线路的精确统计。
 *
 * 不能对全表按时间倒序取固定条数：高负载时低流量线路的失败样本会被整体截掉，
 * 而故障线路往往正是流量下滑的那条，最终表现为「越该报警越不报」。
 */
const loadLineStats = async (cutoff: Date): Promise<LineAlertStats[]> => {
  const [totals, failures] = await Promise.all([
    prisma.searchCallLog.groupBy({
      by: ["apiId"],
      where: { createdAt: { gte: cutoff } },
      _count: { _all: true },
    }),
    prisma.searchCallLog.groupBy({
      by: ["apiId"],
      where: { createdAt: { gte: cutoff }, success: false },
      _count: { _all: true },
    }),
  ]);

  const failedMap = new Map(
    failures.map((item) => [item.apiId, item._count._all]),
  );
  const failingIds = [...failedMap.keys()].filter(
    (apiId) => (failedMap.get(apiId) ?? 0) > 0,
  );

  // 只有存在失败的线路才需要回溯尾部序列，查询量随故障线路数增长而非总调用量
  const recentByLine = new Map<string, { success: boolean; error: string; createdAt: Date }[]>();
  await Promise.all(
    failingIds.map(async (apiId) => {
      const rows = await prisma.searchCallLog.findMany({
        where: { apiId, createdAt: { gte: cutoff } },
        select: { success: true, error: true, createdAt: true },
        orderBy: { createdAt: "desc" },
        take: DEFAULT_LINE_ALERT_SETTINGS.minConsecutiveFailures,
      });
      recentByLine.set(apiId, rows);
    }),
  );

  return totals.map((item) => {
    const failed = failedMap.get(item.apiId) ?? 0;
    const rows = recentByLine.get(item.apiId) ?? [];

    let consecutiveFailures = 0;
    for (const row of rows) {
      if (row.success) break;
      consecutiveFailures += 1;
    }
    const lastFailure = rows.find((row) => !row.success);

    return {
      apiId: item.apiId,
      total: item._count._all,
      failed,
      consecutiveFailures,
      lastFailureAt: lastFailure ? lastFailure.createdAt.getTime() : null,
      lastError: lastFailure?.error || "",
    };
  });
};

/**
 * 搜索线路异常巡检。
 *
 * 每 10 分钟统计近 30 分钟每条启用线路的成功率与连续失败，
 * 命中阈值后经统一提醒通道推送（Telegram 优先，MEOW 兜底）。
 */
export default defineTask({
  meta: {
    name: "search:line_alert",
    description: "巡检第三方搜索线路，异常时推送提醒",
  },
  async run(): Promise<{
    result: {
      success: boolean;
      message: string;
      alerts?: number;
      notified?: number;
    };
  }> {
    const lockRes = await acquireLock(LOCK_KEY, { ttlSeconds: LOCK_TTL });
    if (!lockRes.acquired) {
      if (lockRes.reason === "locked") {
        return {
          result: {
            success: true,
            message: "已有线路巡检任务在运行，本次跳过。",
          },
        };
      }
      // 只读统计 + 冷却去重，Redis 不可用时降级为每实例各执行一次
      console.warn(
        "[line_alert] Redis 不可用，无法协调多实例，本次将退化为每实例各执行一次",
      );
    }

    try {
      const now = Date.now();
      const cutoff = new Date(now - WINDOW_MS);

      const [lines, stats] = await Promise.all([
        prisma.apiList.findMany({
          where: { status: 1 },
          select: { id: true, name: true, status: true },
        }),
        loadLineStats(cutoff),
      ]);

      const alerts = evaluateLineAlerts(lines, stats, {
        ...DEFAULT_LINE_ALERT_SETTINGS,
        now,
      });

      let notified = 0;
      for (const alert of alerts) {
        if (!(await acquireCooldown(alert.apiId, now))) continue;

        const notice = await sendAdminNotice(
          `搜索线路异常：${alert.name}`,
          formatLineAlert(alert),
        );
        if (notice.channel === "none") {
          console.error(
            `[line_alert] 线路 ${alert.name} 提醒发送失败：${notice.errors.join("; ")}`,
          );
          // 发送失败不占用冷却，释放后下一轮继续重试
          await releaseCooldown(alert.apiId);
          continue;
        }
        notified += 1;
      }

      return {
        result: {
          success: true,
          message: alerts.length
            ? `发现 ${alerts.length} 条异常线路，已提醒 ${notified} 条`
            : "线路状态正常",
          alerts: alerts.length,
          notified,
        },
      };
    } finally {
      // 锁默认自动续期，不释放会一直续命，导致后续每轮都判定「已有任务在运行」
      if (lockRes.acquired) {
        await lockRes.lock.release();
      }
    }
  },
});
