/**
 * 公告上线 / 归档（幂等）。
 */
import { prisma } from "#server/lib/prisma";
import { defineOpsHandler, setAuditDraft } from "#server/lib/ops/handler";
import { OpsError } from "#server/lib/ops/errors";
import { readJsonBody, requiredEnum } from "#server/lib/ops/validate";

const STATUSES = ["ACTIVE", "ARCHIVED"] as const;

export default defineOpsHandler(
  { scope: "announcement:write", action: "announcements.status" },
  async (event) => {
    const id = getRouterParam(event, "id");
    if (!id) throw new OpsError(400, "invalid_input", "缺少公告 ID");

    const body = await readJsonBody(event);
    const status = requiredEnum(body.status, "status", STATUSES);

    const before = await prisma.announcement.findUnique({
      where: { id },
      select: { id: true, title: true, status: true },
    });
    if (!before) throw new OpsError(404, "not_found", "公告不存在");

    if (before.status !== status) {
      await prisma.announcement.update({ where: { id }, data: { status } });
    }

    setAuditDraft(event, {
      targetType: "announcement",
      targetId: id,
      before: { status: before.status },
      after: { status },
    });

    return {
      id,
      title: before.title,
      changed: before.status !== status,
      before: { status: before.status },
      after: { status },
    };
  },
);
