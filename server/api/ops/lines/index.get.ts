/**
 * 搜索线路列表（分页、状态与关键词筛选）。
 */
import { prisma } from "#server/lib/prisma";
import { defineOpsHandler } from "#server/lib/ops/handler";
import { OpsError } from "#server/lib/ops/errors";
import {
  LINE_VIEW_SELECT,
  toLineView,
} from "#server/lib/ops/search-line";
import {
  pageResult,
  parsePage,
  queryString,
} from "#server/lib/ops/validate";

export default defineOpsHandler(
  { scope: "search:read", action: "lines.list" },
  async (event) => {
    const query = getQuery(event);
    const page = parsePage(query);
    const keyword = queryString(query, "keyword", 60);
    const statusText = queryString(query, "status", 1);

    const where: Record<string, unknown> = {};
    if (statusText !== undefined) {
      if (statusText !== "0" && statusText !== "1") {
        throw new OpsError(400, "invalid_input", "status 只能是 0 或 1");
      }
      where.status = Number(statusText);
    }
    if (keyword) {
      where.OR = [
        { name: { contains: keyword, mode: "insensitive" } },
        { url: { contains: keyword, mode: "insensitive" } },
      ];
    }

    const [rows, total] = await Promise.all([
      prisma.apiList.findMany({
        where,
        select: LINE_VIEW_SELECT,
        orderBy: [{ weight: "desc" }, { createdAt: "desc" }],
        skip: page.skip,
        take: page.pageSize,
      }),
      prisma.apiList.count({ where }),
    ]);

    return pageResult(rows.map(toLineView), total, page);
  },
);
