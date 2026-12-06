/**
 * 公告列表（不含正文，避免列表响应过大）。
 */
import { prisma } from "#server/lib/prisma";
import { defineOpsHandler } from "#server/lib/ops/handler";
import { pageResult, parsePage, queryString, requiredEnum } from "#server/lib/ops/validate";

const STATUSES = ["ACTIVE", "ARCHIVED"] as const;

export default defineOpsHandler(
  { scope: "announcement:read", action: "announcements.list" },
  async (event) => {
    const query = getQuery(event);
    const page = parsePage(query);
    const statusText = queryString(query, "status", 10);

    const where: Record<string, unknown> = {};
    if (statusText) {
      where.status = requiredEnum(statusText, "status", STATUSES);
    }

    const [rows, total] = await Promise.all([
      prisma.announcement.findMany({
        where,
        select: {
          id: true,
          title: true,
          displayType: true,
          icon: true,
          status: true,
          sort: true,
          createdAt: true,
          updatedAt: true,
        },
        orderBy: [{ sort: "asc" }, { createdAt: "desc" }],
        skip: page.skip,
        take: page.pageSize,
      }),
      prisma.announcement.count({ where }),
    ]);

    return pageResult(
      rows.map((row) => ({
        ...row,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt?.toISOString() || null,
      })),
      total,
      page,
    );
  },
);
