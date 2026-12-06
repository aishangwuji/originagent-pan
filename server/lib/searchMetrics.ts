import { prisma } from "#server/lib/prisma";

/** 调用记录保留天数；过期记录在写入时按概率清理 */
export const SEARCH_CALL_RETENTION_DAYS = 7;
/** 每次写入有 2% 概率触发一次过期清理，避免请求路径常驻全表删除 */
const PRUNE_CHANCE = 0.02;
const ERROR_MAX = 200;
const HOUR_MS = 3600_000;

export interface SearchCallInput {
  apiId?: string | null;
  name: string;
  type: string;
  success: boolean;
  durationMs: number;
  resultCount?: number;
  error?: unknown;
}

export interface SearchCallSample {
  apiId: string;
  success: boolean;
  durationMs: number;
  resultCount: number;
  error: string;
  createdAt: Date;
}

export interface SearchLineInfo {
  id: string;
  name: string;
  type: string;
  status: number;
}

export interface SearchLineBucket {
  /** 桶起点（毫秒时间戳） */
  start: number;
  total: number;
  success: number;
}

export interface SearchLineMetric extends SearchLineInfo {
  total: number;
  success: number;
  failed: number;
  /** 百分比，0–100；没有调用时为 null */
  successRate: number | null;
  avgDurationMs: number | null;
  avgResultCount: number | null;
  buckets: SearchLineBucket[];
  lastError: { message: string; at: string } | null;
}

const round1 = (value: number): number => Math.round(value * 10) / 10;

const toErrorMessage = (err: unknown): string => {
  const message =
    err instanceof Error ? err.message : String(err ?? "未知错误");
  return message.replace(/\s+/g, " ").trim().slice(0, ERROR_MAX);
};

export const pruneSearchCalls = async (now = Date.now()): Promise<number> => {
  const cutoff = new Date(now - SEARCH_CALL_RETENTION_DAYS * 24 * HOUR_MS);
  const { count } = await prisma.searchCallLog.deleteMany({
    where: { createdAt: { lt: cutoff } },
  });
  return count;
};

/**
 * 记录一次真实的第三方线路调用（缓存命中与在途复用不计）。
 * 统计失败不能影响搜索本身，因此整段异步执行且只记日志。
 */
export const recordSearchCall = (input: SearchCallInput): void => {
  void (async () => {
    try {
      await prisma.searchCallLog.create({
        data: {
          apiId: String(input.apiId || "").slice(0, 32),
          name: String(input.name || "").slice(0, 80),
          type: String(input.type || "").slice(0, 20),
          success: input.success,
          resultCount: Math.max(
            0,
            Math.min(32767, Math.round(input.resultCount || 0)),
          ),
          durationMs: Math.max(0, Math.round(input.durationMs || 0)),
          error: input.success ? "" : toErrorMessage(input.error),
        },
      });
      if (Math.random() < PRUNE_CHANCE) await pruneSearchCalls();
    } catch (err) {
      console.warn("[线路统计] 写入失败：", err);
    }
  })();
};

/** 按线路汇总成功率、平均耗时、平均结果数，并生成逐小时桶供图表使用 */
export const buildLineMetrics = (
  samples: SearchCallSample[],
  lines: SearchLineInfo[],
  options: { rangeHours: number; now: number },
): SearchLineMetric[] => {
  const rangeHours = Math.max(1, Math.round(options.rangeHours));
  const end = Math.floor(options.now / HOUR_MS) * HOUR_MS;
  const start = end - (rangeHours - 1) * HOUR_MS;

  const byLine = new Map<string, SearchCallSample[]>();
  for (const sample of samples) {
    const list = byLine.get(sample.apiId);
    if (list) list.push(sample);
    else byLine.set(sample.apiId, [sample]);
  }

  const metrics = lines.map((line) => {
    const rows = byLine.get(line.id) || [];
    const buckets: SearchLineBucket[] = Array.from(
      { length: rangeHours },
      (_, index) => ({ start: start + index * HOUR_MS, total: 0, success: 0 }),
    );

    let success = 0;
    let durationSum = 0;
    let resultSum = 0;
    let lastError: { message: string; at: string } | null = null;
    let lastErrorAt = 0;

    for (const row of rows) {
      const at = row.createdAt.getTime();
      const index = Math.min(
        rangeHours - 1,
        Math.max(0, Math.floor((at - start) / HOUR_MS)),
      );
      const bucket = buckets[index]!;
      bucket.total += 1;
      if (row.success) {
        bucket.success += 1;
        success += 1;
      } else if (at >= lastErrorAt) {
        lastErrorAt = at;
        lastError = {
          message: row.error || "调用失败",
          at: new Date(at).toISOString(),
        };
      }
      durationSum += row.durationMs;
      resultSum += row.resultCount;
    }

    const total = rows.length;
    return {
      ...line,
      total,
      success,
      failed: total - success,
      successRate: total ? round1((success / total) * 100) : null,
      avgDurationMs: total ? Math.round(durationSum / total) : null,
      avgResultCount: total ? round1(resultSum / total) : null,
      buckets,
      lastError,
    };
  });

  return sortBySuccessRate(metrics);
};

/** 数据库按小时聚合后的一行，供大流量场景避免整表拉进内存 */
export interface LineCallBucketAggregate {
  apiId: string;
  hour: Date;
  total: number;
  success: number;
  avgDurationMs: number;
  avgResultCount: number;
  lastError: string;
  lastErrorAt: Date | null;
}

const sortBySuccessRate = (metrics: SearchLineMetric[]): SearchLineMetric[] =>
  // 有调用的线路按成功率从低到高排，方便先看最不可靠的；没调用的放最后
  metrics.sort((a, b) => {
    if (a.successRate === null && b.successRate === null) return 0;
    if (a.successRate === null) return 1;
    if (b.successRate === null) return -1;
    return a.successRate - b.successRate;
  });

/**
 * 用数据库预聚合结果构造线路指标，语义与 buildLineMetrics 一致。
 * 适用于 Agent 接口这类可达性更广、不能把十万行日志读进内存的入口。
 */
export const buildLineMetricsFromAggregates = (
  aggregates: LineCallBucketAggregate[],
  lines: SearchLineInfo[],
  options: { rangeHours: number; now: number },
): SearchLineMetric[] => {
  const rangeHours = Math.max(1, Math.round(options.rangeHours));
  const end = Math.floor(options.now / HOUR_MS) * HOUR_MS;
  const start = end - (rangeHours - 1) * HOUR_MS;

  const byLine = new Map<string, LineCallBucketAggregate[]>();
  for (const row of aggregates) {
    const list = byLine.get(row.apiId);
    if (list) list.push(row);
    else byLine.set(row.apiId, [row]);
  }

  const metrics = lines.map((line) => {
    const rows = byLine.get(line.id) || [];
    const buckets: SearchLineBucket[] = Array.from(
      { length: rangeHours },
      (_, index) => ({ start: start + index * HOUR_MS, total: 0, success: 0 }),
    );

    let total = 0;
    let success = 0;
    let durationWeighted = 0;
    let resultWeighted = 0;
    let lastError: { message: string; at: string } | null = null;
    let lastErrorAt = 0;

    for (const row of rows) {
      const at = row.hour.getTime();
      const index = Math.min(
        rangeHours - 1,
        Math.max(0, Math.floor((at - start) / HOUR_MS)),
      );
      const bucket = buckets[index]!;
      bucket.total += row.total;
      bucket.success += row.success;

      total += row.total;
      success += row.success;
      durationWeighted += row.avgDurationMs * row.total;
      resultWeighted += row.avgResultCount * row.total;

      const errorAt = row.lastErrorAt ? new Date(row.lastErrorAt).getTime() : 0;
      if (errorAt >= lastErrorAt && (row.lastError || row.lastErrorAt)) {
        lastErrorAt = errorAt;
        lastError = {
          message: row.lastError || "调用失败",
          at: new Date(errorAt).toISOString(),
        };
      }
    }

    return {
      ...line,
      total,
      success,
      failed: total - success,
      successRate: total ? round1((success / total) * 100) : null,
      avgDurationMs: total ? Math.round(durationWeighted / total) : null,
      avgResultCount: total ? round1(resultWeighted / total) : null,
      buckets,
      lastError,
    };
  });

  return sortBySuccessRate(metrics);
};
