/**
 * 搜索存档详情。
 *
 * 只返回运维排查需要的字段：不含 urlHash（内部去重指纹）与 shareKey（换链凭据）。
 */
import { prisma } from "#server/lib/prisma";
import { defineOpsHandler } from "#server/lib/ops/handler";
import { OpsError } from "#server/lib/ops/errors";

const ARCHIVE_DETAIL_SELECT = {
  id: true,
  title: true,
  url: true,
  image: true,
  keywords: true,
  source: true,
  panType: true,
  sourceKind: true,
  status: true,
  invalidNum: true,
  hitCount: true,
  lastSeenAt: true,
  lastCheckedAt: true,
  lastAttemptAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

export default defineOpsHandler(
  { scope: "search:read", action: "archives.detail" },
  async (event) => {
    const id = getRouterParam(event, "id");
    if (!id) throw new OpsError(400, "invalid_input", "缺少存档 ID");

    const row = await prisma.searchArchive.findUnique({
      where: { id },
      select: ARCHIVE_DETAIL_SELECT,
    });
    if (!row) throw new OpsError(404, "not_found", "存档不存在");

    return {
      ...row,
      lastSeenAt: row.lastSeenAt.toISOString(),
      lastCheckedAt: row.lastCheckedAt?.toISOString() || null,
      lastAttemptAt: row.lastAttemptAt?.toISOString() || null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt?.toISOString() || null,
    };
  },
);
