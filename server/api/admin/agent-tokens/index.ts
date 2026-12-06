/**
 * Agent 令牌管理（管理员专用，受后台登录保护）。
 *
 * - GET  列表：永不返回令牌哈希与盐
 * - POST 创建：明文令牌只在本响应出现一次
 */
import { prisma } from "#server/lib/prisma";
import { generateAgentToken } from "#server/lib/ops/token";
import { isOpsScope, type OpsScope } from "#server/lib/ops/scopes";

const MAX_NAME = 100;
const DEFAULT_EXPIRE_DAYS = 90;
const MAX_EXPIRE_DAYS = 365;
const MAX_BODY_BYTES = 64 * 1024;

const bad = (message: string) =>
  createError({ statusCode: 400, message });

const parseScopes = (value: unknown): OpsScope[] => {
  if (!Array.isArray(value) || value.length === 0) {
    throw bad("请至少选择一个作用域");
  }
  const unknown = value.filter((item) => !isOpsScope(item));
  if (unknown.length > 0) {
    throw bad(`包含未知的作用域：${unknown.join(" / ").slice(0, 100)}`);
  }
  return [...new Set(value as OpsScope[])];
};

export default defineEventHandler(async (event) => {
  if (event.method === "GET") {
    const rows = await prisma.agentToken.findMany({
      select: {
        id: true,
        name: true,
        tokenPrefix: true,
        scopes: true,
        expiresAt: true,
        revokedAt: true,
        lastUsedAt: true,
        createdBy: true,
        createdAt: true,
      },
      orderBy: { createdAt: "desc" },
    });

    const now = Date.now();
    return {
      data: rows.map((row) => ({
        ...row,
        state: row.revokedAt
          ? "revoked"
          : row.expiresAt && row.expiresAt.getTime() <= now
            ? "expired"
            : "active",
      })),
    };
  }

  if (event.method === "POST") {
    const declared = Number(getHeader(event, "content-length") ?? 0);
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
      throw createError({ statusCode: 413, message: "请求体过大" });
    }
    const body = await readBody(event);
    const name =
      typeof body?.name === "string" ? body.name.trim().slice(0, MAX_NAME) : "";
    if (!name) throw bad("令牌名称不能为空");

    const scopes = parseScopes(body?.scopes);

    let expiresInDays = DEFAULT_EXPIRE_DAYS;
    if (body?.expiresInDays !== undefined && body.expiresInDays !== null) {
      const parsed = Number(body.expiresInDays);
      if (
        !Number.isInteger(parsed) ||
        parsed < 1 ||
        parsed > MAX_EXPIRE_DAYS
      ) {
        throw bad(`有效期必须是 1–${MAX_EXPIRE_DAYS} 天`);
      }
      expiresInDays = parsed;
    }

    const generated = generateAgentToken();
    const expiresAt = new Date(Date.now() + expiresInDays * 86400_000);

    const token = await prisma.agentToken.create({
      data: {
        name,
        tokenPrefix: generated.tokenPrefix,
        tokenHash: generated.tokenHash,
        tokenSalt: generated.tokenSalt,
        scopes,
        expiresAt,
        createdBy: String(event.context.user?.username || "").slice(0, 50),
      },
    });

    return {
      id: token.id,
      name: token.name,
      scopes: token.scopes,
      expiresAt: token.expiresAt,
      token: generated.plaintext,
      warning: "令牌只显示这一次，请立即保存；丢失后只能吊销重签。",
    };
  }

  throw createError({ statusCode: 405, message: "不支持的请求方法" });
});
