/**
 * 单条音乐详情（不返回歌词与下载地址，避免无谓的大字段传输）。
 */
import { prisma } from "#server/lib/prisma";
import { defineOpsHandler } from "#server/lib/ops/handler";
import { OpsError } from "#server/lib/ops/errors";

export default defineOpsHandler(
  { scope: "music:read", action: "music.detail" },
  async (event) => {
    const id = getRouterParam(event, "id");
    if (!id) throw new OpsError(400, "invalid_input", "缺少音乐 ID");

    const row = await prisma.music.findUnique({
      where: { id },
      select: {
        id: true,
        title: true,
        artist: true,
        album: true,
        cover: true,
        viewCount: true,
        status: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    if (!row) throw new OpsError(404, "not_found", "音乐不存在");

    return {
      ...row,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt?.toISOString() || null,
    };
  },
);
