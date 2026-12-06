/**
 * Agent 状态概览：一次返回核心计数与健康信号，供 Agent 决定下一步查什么。
 */
import { prisma } from "#server/lib/prisma";
import { getConfigValues } from "#server/lib/configCache";
import { defineOpsHandler } from "#server/lib/ops/handler";

const MB = 1024 * 1024;
const round1 = (value: number) => Math.round(value * 10) / 10;

export default defineOpsHandler(
  { scope: "status:read", action: "overview.read" },
  async () => {
    const now = Date.now();
    const dayAgo = new Date(now - 24 * 3600_000);
    const dbStartedAt = Date.now();

    const [
      feedbackPending,
      feedbackTotal,
      linesTotal,
      linesEnabled,
      archiveActive,
      archiveInvalid,
      archiveTotal,
      musicTotal,
      musicDisabled,
      announcementsActive,
      callsTotal,
      callsSuccess,
      callsAgg,
      redisCfg,
    ] = await Promise.all([
      prisma.feedback.count({ where: { status: "PENDING" } }),
      prisma.feedback.count(),
      prisma.apiList.count(),
      prisma.apiList.count({ where: { status: 1 } }),
      prisma.searchArchive.count({ where: { status: 1 } }),
      prisma.searchArchive.count({ where: { status: 0 } }),
      prisma.searchArchive.count(),
      prisma.music.count(),
      prisma.music.count({ where: { status: 0 } }),
      prisma.announcement.count({ where: { status: "ACTIVE" } }),
      prisma.searchCallLog.count({ where: { createdAt: { gte: dayAgo } } }),
      prisma.searchCallLog.count({
        where: { createdAt: { gte: dayAgo }, success: true },
      }),
      prisma.searchCallLog.aggregate({
        where: { createdAt: { gte: dayAgo } },
        _avg: { durationMs: true },
      }),
      getConfigValues(["redis_host"]),
    ]);

    await prisma.$queryRaw`SELECT 1`;
    const dbLatencyMs = Date.now() - dbStartedAt;

    const memory = process.memoryUsage();
    const successRate =
      callsTotal > 0 ? round1((callsSuccess / callsTotal) * 100) : null;

    return {
      generatedAt: new Date(now).toISOString(),
      revision: process.env.APP_REVISION || "",
      health: {
        db: { ok: true, latencyMs: dbLatencyMs },
        redis: { configured: Boolean(redisCfg.redis_host) },
        memory: {
          rssMB: round1(memory.rss / MB),
          heapUsedMB: round1(memory.heapUsed / MB),
        },
      },
      counts: {
        feedback: {
          pending: feedbackPending,
          total: feedbackTotal,
        },
        searchLines: {
          enabled: linesEnabled,
          disabled: Math.max(0, linesTotal - linesEnabled),
          total: linesTotal,
        },
        archives: {
          active: archiveActive,
          invalid: archiveInvalid,
          total: archiveTotal,
        },
        music: {
          disabled: musicDisabled,
          total: musicTotal,
        },
        announcements: {
          active: announcementsActive,
        },
      },
      search24h: {
        calls: callsTotal,
        success: callsSuccess,
        successRate,
        avgDurationMs:
          callsAgg._avg.durationMs === null
            ? null
            : Math.round(callsAgg._avg.durationMs),
      },
    };
  },
);
