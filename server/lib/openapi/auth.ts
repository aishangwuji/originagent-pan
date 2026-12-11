/**
 * 开放 API 的 Bearer Token 鉴权。
 *
 * 只认 `Authorization: Bearer nsk_...`，与后台管理员会话、Agent 运维令牌完全隔离。
 * 认证失败顺序：缺少/格式错误/查无记录/哈希不匹配 → 401；吊销/过期/租户停用/无作用域 → 403。
 * 已识别但失效的 Key 仍会挂到上下文，便于调用流水留痕。
 */
import { getHeader } from "h3";
import { prisma } from "#server/lib/prisma";
import { extractBearerToken } from "#server/lib/internal-search-auth";
import { OpenApiError } from "./errors";
import { parseOpenApiKey, verifyOpenApiKeyHash } from "./token";
import { openApiScopesAllow, type OpenApiScope } from "./scopes";

/** lastUsedAt 最多每分钟写一次，避免每个请求都产生一次 UPDATE */
const LAST_USED_WRITE_INTERVAL_MS = 60_000;

export interface OpenApiIdentity {
  keyId: string;
  keyName: string;
  tenantId: string;
  tenantName: string;
  scopes: string[];
  dailyQuota: number;
  rateLimit: number;
  expiresAt: Date | null;
  lastUsedAt: Date | null;
}

const unauthorized = (message: string): OpenApiError =>
  new OpenApiError(401, "unauthorized", message);

export const authenticateOpenApiKey = async (
  event: unknown,
): Promise<OpenApiIdentity> => {
  const raw = extractBearerToken(getHeader(event as never, "authorization"));
  if (!raw) throw unauthorized("缺少 Authorization: Bearer 令牌");

  const parsed = parseOpenApiKey(raw);
  if (!parsed) throw unauthorized("API Token 格式无效");

  const record = await prisma.apiTenantKey.findUnique({
    where: { keyPrefix: parsed.keyPrefix },
    select: {
      id: true,
      name: true,
      keyHash: true,
      keySalt: true,
      scopes: true,
      dailyQuota: true,
      rateLimit: true,
      expiresAt: true,
      revokedAt: true,
      lastUsedAt: true,
      tenant: {
        select: { id: true, name: true, status: true },
      },
    },
  });

  // 查无记录与哈希不匹配返回同一文案，避免枚举 Key。
  if (!record || !verifyOpenApiKeyHash(raw, record.keySalt, record.keyHash)) {
    throw unauthorized("API Token 无效");
  }

  const identity: OpenApiIdentity = {
    keyId: record.id,
    keyName: record.name,
    tenantId: record.tenant.id,
    tenantName: record.tenant.name,
    scopes: record.scopes,
    dailyQuota: record.dailyQuota,
    rateLimit: record.rateLimit,
    expiresAt: record.expiresAt,
    lastUsedAt: record.lastUsedAt,
  };

  const attachIdentity = (): void => {
    const context = (event as { context?: Record<string, unknown> })?.context;
    if (context) context.openApi = identity;
  };

  if (record.tenant.status !== 1) {
    attachIdentity();
    throw new OpenApiError(403, "tenant_disabled", "租户已被停用");
  }
  if (record.revokedAt) {
    attachIdentity();
    throw new OpenApiError(403, "token_revoked", "API Token 已被吊销");
  }
  if (record.expiresAt && record.expiresAt.getTime() <= Date.now()) {
    attachIdentity();
    throw new OpenApiError(403, "token_expired", "API Token 已过期");
  }
  if (record.scopes.length === 0) {
    attachIdentity();
    throw new OpenApiError(403, "forbidden", "API Token 未授权任何作用域");
  }

  const now = Date.now();
  if (
    !record.lastUsedAt ||
    now - record.lastUsedAt.getTime() >= LAST_USED_WRITE_INTERVAL_MS
  ) {
    prisma.apiTenantKey
      .update({ where: { id: record.id }, data: { lastUsedAt: new Date(now) } })
      .catch((err: unknown) => {
        console.error("[openapi-auth] 更新 lastUsedAt 失败", err);
      });
  }

  return identity;
};

/** 作用域不足时抛 403；错误文案明确缺少哪一项。 */
export const requireOpenApiScope = (
  identity: OpenApiIdentity,
  scope: OpenApiScope,
): void => {
  if (!openApiScopesAllow(identity.scopes, scope)) {
    throw new OpenApiError(403, "forbidden", `缺少作用域：${scope}`);
  }
};
