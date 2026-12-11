/**
 * 开放 API 租户管理（管理员专用，受后台登录保护）。
 *
 * - GET  列表：租户与其下 Key，永不返回哈希与盐
 * - POST 创建：只建租户；Key 由 [id]/keys 单独签发
 */
import { prisma } from "#server/lib/prisma";

const MAX_NAME = 100;
const MAX_CONTACT = 200;
const MAX_NOTE = 500;

const bad = (message: string) => createError({ statusCode: 400, message });

const normalizeText = (value: unknown, max: number): string =>
  typeof value === "string" ? value.trim().slice(0, max) : "";

export default defineEventHandler(async (event) => {
  if (event.method === "GET") {
    const rows = await prisma.apiTenant.findMany({
      include: {
        keys: {
          select: {
            id: true,
            name: true,
            keyPrefix: true,
            scopes: true,
            dailyQuota: true,
            rateLimit: true,
            expiresAt: true,
            revokedAt: true,
            lastUsedAt: true,
            createdBy: true,
            createdAt: true,
          },
          orderBy: { createdAt: "desc" },
        },
      },
      orderBy: { createdAt: "desc" },
    });

    const now = Date.now();
    return {
      data: rows.map((tenant) => ({
        id: tenant.id,
        name: tenant.name,
        contact: tenant.contact,
        status: tenant.status,
        note: tenant.note,
        createdAt: tenant.createdAt,
        updatedAt: tenant.updatedAt,
        keys: tenant.keys.map((key) => ({
          ...key,
          state: key.revokedAt
            ? "revoked"
            : key.expiresAt && key.expiresAt.getTime() <= now
              ? "expired"
              : "active",
        })),
      })),
    };
  }

  if (event.method === "POST") {
    const body = await readBody(event);
    const name = normalizeText(body?.name, MAX_NAME);
    if (!name) throw bad("租户名称不能为空");

    const tenant = await prisma.apiTenant.create({
      data: {
        name,
        contact: normalizeText(body?.contact, MAX_CONTACT),
        note: normalizeText(body?.note, MAX_NOTE),
      },
      select: {
        id: true,
        name: true,
        contact: true,
        status: true,
        note: true,
        createdAt: true,
      },
    });

    return tenant;
  }

  throw createError({ statusCode: 405, message: "不支持的请求方法" });
});
