/**
 * 当前令牌自己的调用审计。
 *
 * 只按 tokenId 过滤，Agent 看不到其它令牌的活动。
 */
import { prisma } from "#server/lib/prisma";
import { defineOpsHandler } from "#server/lib/ops/handler";
import { OpsError } from "#server/lib/ops/errors";
import { pageResult, parsePage, queryString } from "#server/lib/ops/validate";

export default defineOpsHandler(
  { scope: "audit:read", action: "audit.list" },
  async (event, agent) => {
    const query = getQuery(event);
    const page = parsePage(query);
    const statusText = queryString(query, "statusCode", 3);

    const where: Record<string, unknown> = { tokenId: agent.id };
    if (statusText) {
      const status = Number(statusText);
      if (!Number.isInteger(status) || status < 100 || status > 599) {
        throw new OpsError(400, "invalid_input", "statusCode 必须是 100–599 的整数");
      }
      where.statusCode = status;
    }
    for (const key of ["from", "to"] as const) {
      const value = queryString(query, key, 40);
      if (!value) continue;
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) {
        throw new OpsError(400, "invalid_input", `${key} 必须是 ISO 时间`);
      }
      where.createdAt = {
        ...(where.createdAt as Record<string, unknown> | undefined),
        [key === "from" ? "gte" : "lte"]: date,
      };
    }

    const [rows, total] = await Promise.all([
      prisma.agentAuditLog.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: page.skip,
        take: page.pageSize,
      }),
      prisma.agentAuditLog.count({ where }),
    ]);

    return pageResult(
      rows.map((row) => ({
        ...row,
        createdAt: row.createdAt.toISOString(),
      })),
      total,
      page,
    );
  },
);
