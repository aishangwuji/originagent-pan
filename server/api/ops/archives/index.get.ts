/**
 * 搜索存档列表。
 */
import { prisma } from "#server/lib/prisma";
import { defineOpsHandler } from "#server/lib/ops/handler";
import { OpsError } from "#server/lib/ops/errors";
import { pageResult, parsePage, queryString } from "#server/lib/ops/validate";

const ARCHIVE_SELECT = {
  id: true,
  title: true,
  url: true,
  source: true,
  panType: true,
  status: true,
  invalidNum: true,
  hitCount: true,
  lastSeenAt: true,
  lastCheckedAt: true,
  lastAttemptAt: true,
  createdAt: true,
} as const;

export default defineOpsHandler(
  { scope: "search:read", action: "archives.list" },
  async (event) => {
    const query = getQuery(event);
    const page = parsePage(query);
    const keyword = queryString(query, "keyword", 100);
    const panType = queryString(query, "panType", 20);
    const source = queryString(query, "source", 80);
    const statusText = queryString(query, "status", 1);

    const where: Record<string, unknown> = {};
    if (statusText !== undefined) {
      if (statusText !== "0" && statusText !== "1") {
        throw new OpsError(400, "invalid_input", "status 只能是 0 或 1");
      }
      where.status = Number(statusText);
    }
    if (panType) where.panType = panType;
    if (source) where.source = source;
    if (keyword) {
      where.OR = [
        { title: { contains: keyword, mode: "insensitive" } },
        { url: { contains: keyword, mode: "insensitive" } },
      ];
    }

    const [rows, total] = await Promise.all([
      prisma.searchArchive.findMany({
        where,
        select: ARCHIVE_SELECT,
        orderBy: { lastSeenAt: "desc" },
        skip: page.skip,
        take: page.pageSize,
      }),
      prisma.searchArchive.count({ where }),
    ]);

    return pageResult(
      rows.map((row) => ({
        ...row,
        lastSeenAt: row.lastSeenAt.toISOString(),
        lastCheckedAt: row.lastCheckedAt?.toISOString() || null,
        lastAttemptAt: row.lastAttemptAt?.toISOString() || null,
        createdAt: row.createdAt.toISOString(),
      })),
      total,
      page,
    );
  },
);
