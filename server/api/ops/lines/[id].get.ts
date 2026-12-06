/**
 * 单条搜索线路详情。
 */
import { prisma } from "#server/lib/prisma";
import { defineOpsHandler } from "#server/lib/ops/handler";
import { OpsError } from "#server/lib/ops/errors";
import { LINE_VIEW_SELECT, toLineView } from "#server/lib/ops/search-line";

export default defineOpsHandler(
  { scope: "search:read", action: "lines.detail" },
  async (event) => {
    const id = getRouterParam(event, "id");
    if (!id) throw new OpsError(400, "invalid_input", "缺少线路 ID");

    const row = await prisma.apiList.findUnique({
      where: { id },
      select: LINE_VIEW_SELECT,
    });
    if (!row) throw new OpsError(404, "not_found", "线路不存在");

    return toLineView(row);
  },
);
