/**
 * 单条用户反馈详情。
 */
import { prisma } from "#server/lib/prisma";
import { defineOpsHandler } from "#server/lib/ops/handler";
import { OpsError } from "#server/lib/ops/errors";

export default defineOpsHandler(
  { scope: "feedback:read", action: "feedback.detail" },
  async (event) => {
    const id = getRouterParam(event, "id");
    if (!id) throw new OpsError(400, "invalid_input", "缺少反馈 ID");

    const row = await prisma.feedback.findUnique({ where: { id } });
    if (!row) throw new OpsError(404, "not_found", "反馈不存在");

    return {
      ...row,
      resolvedAt: row.resolvedAt?.toISOString() || null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt?.toISOString() || null,
    };
  },
);
