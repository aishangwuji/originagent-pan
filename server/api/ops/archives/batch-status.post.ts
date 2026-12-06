/**
 * 批量启停搜索存档；支持 dryRun 预检，单次最多 200 条。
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

const MAX_IDS = 200;

export default defineOpsHandler(
  { scope: "search:write", action: "archives.batch-status" },
  async (event) => {
    const body = await readJsonBody(event);
    const ids = parseBatchIds(body.ids, "ids", MAX_IDS);
    const status = requiredInt(body.status, "status", { min: 0, max: 1 });
    const dryRun = optionalBoolean(body.dryRun, "dryRun");

    const rows = await prisma.searchArchive.findMany({
      where: { id: { in: ids } },
      select: { id: true, status: true, invalidNum: true },
    });

    const found = new Set(rows.map((row) => row.id));
    const affected = rows.filter(
      (row) => row.status !== status || (status === 1 && row.invalidNum > 0),
    ).length;
    const missing = ids.filter((id) => !found.has(id)).length;

    if (!dryRun && affected > 0) {
      await prisma.searchArchive.updateMany({
        where: { id: { in: ids } },
        data: {
          status,
          ...(status === 1 ? { invalidNum: 0 } : {}),
        },
      });
    }

    setAuditDraft(event, {
      targetType: "search-archive",
      targetId: `${ids.length} ids`,
      after: { status, dryRun, affected, missing },
    });

    if (!dryRun && rows.length === 0) {
      throw new OpsError(404, "not_found", "没有找到任何指定存档");
    }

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
