/**
 * 为指定租户签发开放 API Key。
 *
 * 明文只在本次响应出现一次；数据库保存 SHA-256(完整令牌 + 盐)。
 * 同一租户可签发多个 Key，便于按环境或应用分别吊销。
 */
import { prisma } from "#server/lib/prisma";
import { generateOpenApiKey } from "#server/lib/openapi/token";
import {
  OPEN_API_SCOPES,
  OPEN_API_WILDCARD,
  isOpenApiScope,
  type OpenApiScope,
} from "#server/lib/openapi/scopes";

const MAX_NAME = 100;
const DEFAULT_EXPIRE_DAYS = 365;
const MAX_EXPIRE_DAYS = 3650;
const MAX_DAILY_QUOTA = 1_000_000;
const MAX_RATE_LIMIT = 10_000;

const bad = (message: string) => createError({ statusCode: 400, message });

const parseScopes = (value: unknown): string[] => {
  if (!Array.isArray(value) || value.length === 0) {
    throw bad("请至少选择一个作用域");
  }
  const unique = [...new Set(value)];
  for (const scope of unique) {
    if (scope === OPEN_API_WILDCARD) continue;
    if (!isOpenApiScope(scope)) {
      throw bad(`包含未知的作用域：${String(scope).slice(0, 100)}`);
    }
  }
  // 全选四项时存成 *，后续追加 scope 自动覆盖。
  if (unique.length === OPEN_API_SCOPES.length) {
    const all = OPEN_API_SCOPES.every((scope) =>
      unique.includes(scope as OpenApiScope),
    );
    if (all) return [OPEN_API_WILDCARD];
  }
  return unique as string[];
};

const parseIntInRange = (
  value: unknown,
  fallback: number,
  min: number,
  max: number,
  label: string,
): number => {
  if (value === undefined || value === null || value === "") return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw bad(`${label}必须是 ${min}–${max} 的整数`);
  }
  return parsed;
};

export default defineEventHandler(async (event) => {
  if (event.method !== "POST") {
    throw createError({ statusCode: 405, message: "不支持的请求方法" });
  }

  const tenantId = getRouterParam(event, "id");
  if (!tenantId) throw bad("缺少租户 ID");

  const tenant = await prisma.apiTenant.findUnique({
    where: { id: tenantId },
    select: { id: true, name: true, status: true },
  });
  if (!tenant) throw createError({ statusCode: 404, message: "租户不存在" });

  const body = await readBody(event);
  const name =
    typeof body?.name === "string" ? body.name.trim().slice(0, MAX_NAME) : "";
  if (!name) throw bad("Key 名称不能为空");

  const scopes = parseScopes(body?.scopes);
  const dailyQuota = parseIntInRange(
    body?.dailyQuota,
    2000,
    0,
    MAX_DAILY_QUOTA,
    "每日配额",
  );
  const rateLimit = parseIntInRange(
    body?.rateLimit,
    120,
    0,
    MAX_RATE_LIMIT,
    "每分钟限速",
  );
  const expiresInDays = parseIntInRange(
    body?.expiresInDays,
    DEFAULT_EXPIRE_DAYS,
    0,
    MAX_EXPIRE_DAYS,
    "有效期（天）",
  );

  const generated = generateOpenApiKey();
  const expiresAt =
    expiresInDays === 0
      ? null
      : new Date(Date.now() + expiresInDays * 86400_000);

  const key = await prisma.apiTenantKey.create({
    data: {
      tenantId: tenant.id,
      name,
      keyPrefix: generated.keyPrefix,
      keyHash: generated.keyHash,
      keySalt: generated.keySalt,
      scopes,
      dailyQuota,
      rateLimit,
      expiresAt,
      createdBy: String(event.context.user?.username || "").slice(0, 50),
    },
    select: {
      id: true,
      name: true,
      keyPrefix: true,
      scopes: true,
      dailyQuota: true,
      rateLimit: true,
      expiresAt: true,
      createdAt: true,
    },
  });

  return {
    ...key,
    tenant: { id: tenant.id, name: tenant.name, status: tenant.status },
    token: generated.plaintext,
    warning: "Token 只显示这一次，请立即保存；丢失后只能吊销重签。",
  };
});
