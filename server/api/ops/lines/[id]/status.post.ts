/**
 * 启停搜索线路（幂等）。
 */
import { prisma } from "#server/lib/prisma";
import { defineOpsHandler, setAuditDraft } from "#server/lib/ops/handler";
import { OpsError } from "#server/lib/ops/errors";
import { readJsonBody, requiredInt } from "#server/lib/ops/validate";

export default defineOpsHandler(
  { scope: "search:write", action: "lines.status" },
  async (event) => {
    const id = getRouterParam(event, "id");
    if (!id) throw new OpsError(400, "invalid_input", "缺少线路 ID");

    const body = await readJsonBody(event);
    const status = requiredInt(body.status, "status", { min: 0, max: 1 });

    const before = await prisma.apiList.findUnique({
      where: { id },
      select: { id: true, name: true, status: true },
    });
    if (!before) throw new OpsError(404, "not_found", "线路不存在");

    if (before.status !== status) {
      await prisma.apiList.update({ where: { id }, data: { status } });
    }

    setAuditDraft(event, {
      targetType: "search-line",
      targetId: id,
      before: { status: before.status },
      after: { status },
    });

    return {
      id,
      name: before.name,
      changed: before.status !== status,
      before: { status: before.status },
      after: { status },
    };
  },
);
