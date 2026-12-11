/**
 * 吊销开放 API Key（幂等）。
 */
import { prisma } from "#server/lib/prisma";

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, "id");
  if (!id) {
    throw createError({ statusCode: 400, message: "缺少 Key ID" });
  }

  const key = await prisma.apiTenantKey.findUnique({
    where: { id },
    select: { id: true, name: true, revokedAt: true },
  });
  if (!key) {
    throw createError({ statusCode: 404, message: "Key 不存在" });
  }

  if (key.revokedAt) {
    return {
      success: true,
      changed: false,
      id: key.id,
      revokedAt: key.revokedAt,
    };
  }

  const updated = await prisma.apiTenantKey.update({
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
