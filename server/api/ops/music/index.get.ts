/**
 * 音乐内容列表。
 */
import { prisma } from "#server/lib/prisma";
import { defineOpsHandler } from "#server/lib/ops/handler";
import { OpsError } from "#server/lib/ops/errors";
import { pageResult, parsePage, queryString } from "#server/lib/ops/validate";

const MUSIC_SELECT = {
  id: true,
  title: true,
  artist: true,
  album: true,
  cover: true,
  viewCount: true,
  status: true,
  createdAt: true,
  updatedAt: true,
} as const;

export default defineOpsHandler(
  { scope: "music:read", action: "music.list" },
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
        { title: { contains: keyword, mode: "insensitive" } },
        { artist: { contains: keyword, mode: "insensitive" } },
        { album: { contains: keyword, mode: "insensitive" } },
      ];
    }

    const [rows, total] = await Promise.all([
      prisma.music.findMany({
        where,
        select: MUSIC_SELECT,
        orderBy: { createdAt: "desc" },
        skip: page.skip,
        take: page.pageSize,
      }),
      prisma.music.count({ where }),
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
