/**
 * 各搜索线路最近 N 小时的成功率、延迟与最近错误。
 *
 * 聚合在数据库完成：Agent 令牌可达性更广，不能把整段调用日志读进进程内存。
 */
import { prisma } from "#server/lib/prisma";
import {
  buildLineMetricsFromAggregates,
  type LineCallBucketAggregate,
} from "#server/lib/searchMetrics";
import { defineOpsHandler } from "#server/lib/ops/handler";
import { OpsError } from "#server/lib/ops/errors";
import { enforceRateLimit } from "#server/lib/ops/rate-limit";
import { queryString } from "#server/lib/ops/validate";

const METRICS_LIMIT = 30;
const METRICS_WINDOW_SEC = 60;

export default defineOpsHandler(
  { scope: "status:read", action: "lines.metrics" },
  async (event, agent) => {
    await enforceRateLimit(
      "lines-metrics",
      agent.id,
      METRICS_LIMIT,
      METRICS_WINDOW_SEC,
    );

    const query = getQuery(event);
    const hoursText = queryString(query, "hours", 4);
    const hours = hoursText ? Number(hoursText) : 24;
    if (!Number.isInteger(hours) || hours < 1 || hours > 168) {
      throw new OpsError(400, "invalid_input", "hours 必须是 1–168 的整数");
    }

    const now = Date.now();
    const cutoff = new Date(now - hours * 3600_000);

    const [lines, aggregates] = await Promise.all([
      prisma.apiList.findMany({
        select: { id: true, name: true, type: true, status: true },
        orderBy: [{ weight: "desc" }, { createdAt: "desc" }],
      }),
      prisma.$queryRaw<LineCallBucketAggregate[]>`
        SELECT
          "apiId" AS "apiId",
          to_timestamp(
            (floor(extract(epoch from "createdAt") / 3600) * 3600)::double precision
          ) AS "hour",
          count(*)::int AS "total",
          (count(*) FILTER (WHERE "success"))::int AS "success",
          COALESCE(avg("durationMs"), 0)::float AS "avgDurationMs",
          COALESCE(avg("resultCount"), 0)::float AS "avgResultCount",
          COALESCE(
            (
              array_agg("error" ORDER BY "createdAt" DESC)
              FILTER (WHERE NOT "success" AND "error" <> '')
            )[1],
            ''
          ) AS "lastError",
          max("createdAt") FILTER (WHERE NOT "success") AS "lastErrorAt"
        FROM "SearchCallLog"
        WHERE "createdAt" >= ${cutoff}
        GROUP BY
          "apiId",
          floor(extract(epoch from "createdAt") / 3600)
        ORDER BY "apiId", "hour"
      `,
    ]);

    return {
      rangeHours: hours,
      generatedAt: new Date(now).toISOString(),
      lines: buildLineMetricsFromAggregates(aggregates, lines, {
        rangeHours: hours,
        now,
      }),
    };
  },
);
