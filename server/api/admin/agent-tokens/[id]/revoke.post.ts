/**
 * 吊销 Agent 令牌（幂等）。
 */
import { prisma } from "#server/lib/prisma";

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, "id");
  if (!id) {
    throw createError({ statusCode: 400, message: "缺少令牌 ID" });
  }

  const token = await prisma.agentToken.findUnique({
    where: { id },
    select: { id: true, name: true, revokedAt: true },
  });
  if (!token) {
    throw createError({ statusCode: 404, message: "令牌不存在" });
  }

  if (token.revokedAt) {
    return {
      success: true,
      changed: false,
      id: token.id,
      revokedAt: token.revokedAt,
    };
  }

  const updated = await prisma.agentToken.update({
    where: { id },
    data: { revokedAt: new Date() },
    select: { id: true, revokedAt: true },
  });

  return {
    success: true,
    changed: true,
    id: updated.id,
    revokedAt: updated.revokedAt,
  };
});
