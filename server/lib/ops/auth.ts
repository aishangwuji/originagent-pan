/**
 * Agent 请求鉴权与作用域检查。
 *
 * 与后台管理员登录完全隔离：只认 Authorization: Bearer token_...，
 * 不读取 Cookie / Web Session，也不接受后台 access token。
 */
import { getHeader } from "h3";
import { prisma } from "#server/lib/prisma";
import { extractBearerToken } from "#server/lib/internal-search-auth";
import { OpsError } from "./errors";
import { parseAgentToken, verifyAgentTokenHash } from "./token";
import type { OpsScope } from "./scopes";

/** lastUsedAt 最多每分钟写一次，避免每个请求都产生一次 UPDATE */
const LAST_USED_WRITE_INTERVAL_MS = 60_000;

export interface AgentIdentity {
  id: string;
  name: string;
  scopes: OpsScope[];
  expiresAt: Date | null;
  lastUsedAt: Date | null;
}

const unauthorized = (message: string): OpsError =>
  new OpsError(401, "unauthorized", message);

export const authenticateAgent = async (event: unknown): Promise<AgentIdentity> => {
  const raw = extractBearerToken(getHeader(event as never, "authorization"));
  if (!raw) throw unauthorized("缺少 Agent 令牌");

  const parsed = parseAgentToken(raw);
  if (!parsed) throw unauthorized("Agent 令牌格式无效");

  const record = await prisma.agentToken.findUnique({
    where: { tokenPrefix: parsed.tokenPrefix },
    select: {
      id: true,
      name: true,
      tokenHash: true,
      tokenSalt: true,
      scopes: true,
      expiresAt: true,
      revokedAt: true,
      lastUsedAt: true,
    },
  });

  // 无论「查找 ID 不存在」还是「哈希不匹配」都返回同一文案，避免枚举令牌。
  if (!record || !verifyAgentTokenHash(raw, record.tokenSalt, record.tokenHash)) {
    throw unauthorized("Agent 令牌无效");
  }

  const identity: AgentIdentity = {
    id: record.id,
    name: record.name,
    scopes: record.scopes as OpsScope[],
    expiresAt: record.expiresAt,
    lastUsedAt: record.lastUsedAt,
  };

  // 已识别但失效的令牌仍要留下审计：先挂到上下文，处理器 finally 才能归属。
  const attachIdentity = (): void => {
    const context = (event as { context?: Record<string, unknown> }).context;
    if (context) context.agent = identity;
  };

  if (record.revokedAt) {
    attachIdentity();
    throw new OpsError(403, "token_revoked", "Agent 令牌已被吊销");
  }
  if (record.expiresAt && record.expiresAt.getTime() <= Date.now()) {
    attachIdentity();
    throw new OpsError(403, "token_expired", "Agent 令牌已过期");
  }
  if (record.scopes.length === 0) {
    attachIdentity();
    throw new OpsError(403, "forbidden", "Agent 令牌未授权任何作用域");
  }

  const now = Date.now();
  if (
    !record.lastUsedAt ||
    now - record.lastUsedAt.getTime() >= LAST_USED_WRITE_INTERVAL_MS
  ) {
    prisma.agentToken
      .update({ where: { id: record.id }, data: { lastUsedAt: new Date(now) } })
      .catch((err: unknown) => {
        console.error("[agent-auth] 更新 lastUsedAt 失败", err);
      });
  }

  return identity;
};

export const requireScope = (
  agent: AgentIdentity,
  scope: OpsScope,
): void => {
  if (!agent.scopes.includes(scope)) {
    throw new OpsError(403, "forbidden", `缺少作用域：${scope}`);
  }
};
