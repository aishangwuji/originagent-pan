/**
 * 用户反馈列表。
 */
import { prisma } from "#server/lib/prisma";
import { defineOpsHandler } from "#server/lib/ops/handler";
import {
  pageResult,
  parsePage,
  queryString,
  requiredEnum,
} from "#server/lib/ops/validate";

const STATUSES = ["PENDING", "DONE"] as const;
const TYPES = [
  "BROKEN_LINK",
  "WRONG_CONTENT",
  "WRONG_CODE",
  "WRONG_QUALITY",
  "WRONG_INFO",
] as const;

export default defineOpsHandler(
  { scope: "feedback:read", action: "feedback.list" },
  async (event) => {
    const query = getQuery(event);
    const page = parsePage(query);
    const statusText = queryString(query, "status", 10);
    const typeText = queryString(query, "type", 20);

    const where: Record<string, unknown> = {};
    if (statusText) where.status = requiredEnum(statusText, "status", STATUSES);
    if (typeText) where.type = requiredEnum(typeText, "type", TYPES);

    const [rows, total] = await Promise.all([
      prisma.feedback.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: page.skip,
        take: page.pageSize,
      }),
      prisma.feedback.count({ where }),
    ]);

    return pageResult(
      rows.map((row) => ({
        ...row,
        resolvedAt: row.resolvedAt?.toISOString() || null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt?.toISOString() || null,
      })),
      total,
      page,
    );
  },
);
