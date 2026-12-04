import { prisma } from "#server/lib/prisma";
import { buildLineMetrics } from "#server/lib/searchMetrics";

/** 单次最多读取的调用记录数，防止异常流量把响应拖垮 */
const MAX_ROWS = 100_000;

export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const rangeHours = Math.min(
    168,
    Math.max(1, parseInt(String(query.hours || "")) || 24),
  );
  const now = Date.now();
  const cutoff = new Date(now - rangeHours * 3600_000);

  const [lines, samples] = await Promise.all([
    prisma.apiList.findMany({
      select: { id: true, name: true, type: true, status: true },
      orderBy: [{ weight: "desc" }, { createdAt: "desc" }],
    }),
    prisma.searchCallLog.findMany({
      where: { createdAt: { gte: cutoff } },
      select: {
        apiId: true,
        success: true,
        durationMs: true,
        resultCount: true,
        error: true,
        createdAt: true,
      },
      take: MAX_ROWS,
    }),
  ]);

  return {
    rangeHours,
    generatedAt: new Date(now).toISOString(),
    data: buildLineMetrics(samples, lines, { rangeHours, now }),
  };
});
