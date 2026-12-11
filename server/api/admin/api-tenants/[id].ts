/**
 * 修改开放 API 租户的名称、联系人、备注或启停状态。
 */
import { prisma } from "#server/lib/prisma";

const bad = (message: string) => createError({ statusCode: 400, message });

const normalizeText = (value: unknown, max: number): string =>
  typeof value === "string" ? value.trim().slice(0, max) : "";

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, "id");
  if (!id) throw bad("缺少租户 ID");

  const tenant = await prisma.apiTenant.findUnique({
    where: { id },
    select: { id: true },
  });
  if (!tenant) throw createError({ statusCode: 404, message: "租户不存在" });

  if (event.method !== "PATCH" && event.method !== "POST") {
    throw createError({ statusCode: 405, message: "不支持的请求方法" });
  }

  const body = await readBody(event);
  const data: {
    name?: string;
    contact?: string;
    note?: string;
    status?: number;
  } = {};

  if (body?.name !== undefined) {
    const name = normalizeText(body.name, 100);
    if (!name) throw bad("租户名称不能为空");
    data.name = name;
  }
  if (body?.contact !== undefined) {
    data.contact = normalizeText(body.contact, 200);
  }
  if (body?.note !== undefined) {
    data.note = normalizeText(body.note, 500);
  }
  if (body?.status !== undefined) {
    const status = Number(body.status);
    if (status !== 0 && status !== 1) {
      throw bad("status 只能是 0（停用）或 1（启用）");
    }
    data.status = status;
  }

  if (Object.keys(data).length === 0) {
    throw bad("没有需要修改的字段");
  }

  const updated = await prisma.apiTenant.update({
    where: { id },
    data,
    select: {
      id: true,
      name: true,
      contact: true,
      status: true,
      note: true,
      updatedAt: true,
    },
  });

  return updated;
});
