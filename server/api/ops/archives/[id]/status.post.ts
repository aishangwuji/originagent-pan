/**
 * 启用 / 停用单条搜索存档（幂等）。
 *
 * 重新启用时清空连续失效计数，否则一条被判过 3 次失效的记录
 * 即使人工恢复也会被复检任务永久跳过。
 */
import { prisma } from "#server/lib/prisma";
import { defineOpsHandler, setAuditDraft } from "#server/lib/ops/handler";
import { OpsError } from "#server/lib/ops/errors";
import { readJsonBody, requiredInt } from "#server/lib/ops/validate";

export default defineOpsHandler(
  { scope: "search:write", action: "archives.status" },
  async (event) => {
    const id = getRouterParam(event, "id");
    if (!id) throw new OpsError(400, "invalid_input", "缺少存档 ID");

    const body = await readJsonBody(event);
    const status = requiredInt(body.status, "status", { min: 0, max: 1 });

    const before = await prisma.searchArchive.findUnique({
      where: { id },
      select: { id: true, title: true, status: true, invalidNum: true },
    });
    if (!before) throw new OpsError(404, "not_found", "存档不存在");

    const resetInvalid = status === 1 && before.invalidNum > 0;
    if (before.status !== status || resetInvalid) {
      await prisma.searchArchive.update({
        where: { id },
        data: {
          status,
          ...(status === 1 ? { invalidNum: 0 } : {}),
        },
      });
    }

    const after = {
      status,
      invalidNum: status === 1 ? 0 : before.invalidNum,
    };

    setAuditDraft(event, {
      targetType: "search-archive",
      targetId: id,
      before: { status: before.status, invalidNum: before.invalidNum },
      after,
    });

    return {
      id,
      title: before.title,
      changed: before.status !== status || resetInvalid,
      before: { status: before.status, invalidNum: before.invalidNum },
      after,
    };
  },
);
