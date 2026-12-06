/**
 * 批量启停音乐内容；支持 dryRun 预检，单次最多 100 条。
 */
import { prisma } from "#server/lib/prisma";
import { defineOpsHandler, setAuditDraft } from "#server/lib/ops/handler";
import { OpsError } from "#server/lib/ops/errors";
import {
  optionalBoolean,
  parseBatchIds,
  readJsonBody,
  requiredInt,
} from "#server/lib/ops/validate";

const MAX_IDS = 100;

export default defineOpsHandler(
  { scope: "music:write", action: "music.batch-status" },
  async (event) => {
    const body = await readJsonBody(event);
    const ids = parseBatchIds(body.ids, "ids", MAX_IDS);
    const status = requiredInt(body.status, "status", { min: 0, max: 1 });
    const dryRun = optionalBoolean(body.dryRun, "dryRun");

    const rows = await prisma.music.findMany({
      where: { id: { in: ids } },
      select: { id: true, status: true },
    });

    const found = new Set(rows.map((row) => row.id));
    const affected = rows.filter((row) => row.status !== status).length;
    const missing = ids.filter((id) => !found.has(id)).length;

    if (!dryRun && affected > 0) {
      await prisma.music.updateMany({
        where: { id: { in: ids } },
        data: { status },
      });
    }

    if (!dryRun && rows.length === 0) {
      throw new OpsError(404, "not_found", "没有找到任何指定音乐");
    }

    setAuditDraft(event, {
      targetType: "music",
      targetId: `${ids.length} ids`,
      after: { status, dryRun, affected, missing },
    });

    return {
      dryRun,
      requested: ids.length,
      found: rows.length,
      missing,
      affected,
      status,
    };
  },
);
