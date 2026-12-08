/**
 * 搜索线路异常判定。
 *
 * 只做纯计算：任务侧先按线路聚合出精确的总量/失败量与最近调用，再交给这里判定，
 * 避免用「全局取最新 N 条」的方式在高负载下漏掉低流量线路的失败。
 */

export interface LineAlertLine {
  id: string;
  name: string;
  status: number;
}

/** 单条线路在统计窗口内的聚合结果 */
export interface LineAlertStats {
  apiId: string;
  /** 窗口内调用总数 */
  total: number;
  /** 窗口内失败总数 */
  failed: number;
  /** 尾部连续失败次数（最多统计到阈值条） */
  consecutiveFailures: number;
  /** 最近一次失败时间（毫秒），没有失败时为 null */
  lastFailureAt: number | null;
  lastError: string;
}

export interface LineAlertSettings {
  /** 样本量下限，样本太少不判定，避免偶发失败误报 */
  minCalls: number;
  /** 成功率下限（百分比），低于该值告警 */
  minSuccessRate: number;
  /** 连续失败次数下限，达到即告警 */
  minConsecutiveFailures: number;
  /** 连续失败的新鲜度要求：最近一次失败必须发生在该时长内 */
  streakRecencyMs: number;
  /** 当前时间（毫秒时间戳） */
  now: number;
}

export interface LineAlertItem {
  apiId: string;
  name: string;
  total: number;
  failed: number;
  successRate: number;
  consecutiveFailures: number;
  lastError: string;
}

export const DEFAULT_LINE_ALERT_SETTINGS: Omit<LineAlertSettings, "now"> = {
  minCalls: 5,
  minSuccessRate: 50,
  minConsecutiveFailures: 5,
  /** 任务每 10 分钟触发，两次未再失败即视为已停止活跃 */
  streakRecencyMs: 20 * 60_000,
};

const round1 = (value: number): number => Math.round(value * 10) / 10;

export const evaluateLineAlerts = (
  lines: LineAlertLine[],
  stats: LineAlertStats[],
  settings: LineAlertSettings,
): LineAlertItem[] => {
  const byLine = new Map(stats.map((item) => [item.apiId, item]));
  const alerts: LineAlertItem[] = [];

  for (const line of lines) {
    if (line.status !== 1) continue;

    const item = byLine.get(line.id);
    if (!item || item.total <= 0) continue;

    const successRate =
      round1(((item.total - item.failed) / item.total) * 100);
    const lowRate =
      item.total >= settings.minCalls && successRate < settings.minSuccessRate;
    const recentFailure =
      item.lastFailureAt !== null &&
      settings.now - item.lastFailureAt <= settings.streakRecencyMs;
    const brokeStreak =
      recentFailure &&
      item.consecutiveFailures >= settings.minConsecutiveFailures;
    if (!lowRate && !brokeStreak) continue;

    alerts.push({
      apiId: line.id,
      name: line.name,
      total: item.total,
      failed: item.failed,
      successRate,
      consecutiveFailures: item.consecutiveFailures,
      lastError: item.lastError || "调用失败",
    });
  }

  return alerts.sort((a, b) => a.successRate - b.successRate);
};

/** 生成告警正文，供 Telegram / MEOW 共用 */
export const formatLineAlert = (alert: LineAlertItem): string =>
  [
    `线路：${alert.name}`,
    `近窗口调用：${alert.total} 次，失败 ${alert.failed} 次`,
    `成功率：${alert.successRate}%`,
    `连续失败：${alert.consecutiveFailures} 次`,
    `最近错误：${alert.lastError}`,
  ].join("\n");
