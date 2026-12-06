/**
 * Agent 调用审计。
 *
 * 只记录已经识别到令牌的请求（含越权被拒），不保存原始 IP：
 * 以「IP + 进程随机盐」做 SHA-256 并截断，既可用于关联同一来源，又不可逆。
 * 审计写入失败只记服务端日志，不能影响业务响应。
 */
import { createHash, randomBytes } from "node:crypto";
import { getHeader } from "h3";
import { prisma } from "#server/lib/prisma";
import { normalizeClientIp } from "#server/lib/request-guard";

const IP_PEPPER = randomBytes(16);
export const MAX_TASK_GOAL_LENGTH = 200;

export interface AuditEntry {
  tokenId: string;
  tokenName: string;
  method: string;
  path: string;
  scope: string;
  action: string;
  statusCode: number;
  durationMs: number;
  ip: string | null;
  taskGoal: string;
  targetType?: string;
  targetId?: string;
  before?: unknown;
  after?: unknown;
  error?: string;
}

export const hashIp = (ip: string | null): string => {
  if (!ip) return "";
  return createHash("sha256")
    .update(ip)
    .update(IP_PEPPER)
    .digest("hex")
    .slice(0, 32);
};

export const clientIpOf = (event: {
  node?: { req?: { socket?: { remoteAddress?: string } } };
}): string | null => {
  const fromHeader = normalizeClientIp(getHeader(event as never, "cf-connecting-ip"));
  if (fromHeader) return fromHeader;
  return normalizeClientIp(event.node?.req?.socket?.remoteAddress);
};

/** 把任意值收敛为可写入 JSONB 的结构；过深/循环引用直接丢弃。 */
const toJsonSafe = (value: unknown): unknown => {
  if (value === undefined || value === null) return null;
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return null;
  }
};

export const readTaskGoal = (event: unknown): string => {
  const raw = getHeader(event as never, "x-agent-task-goal");
  if (!raw || typeof raw !== "string") return "";
  return raw.replace(/\s+/g, " ").trim().slice(0, MAX_TASK_GOAL_LENGTH);
};

export const recordAudit = async (entry: AuditEntry): Promise<void> => {
  try {
    await prisma.agentAuditLog.create({
      data: {
        tokenId: entry.tokenId,
        tokenName: entry.tokenName.slice(0, 100),
        method: entry.method.slice(0, 10),
        path: entry.path.slice(0, 200),
        scope: entry.scope.slice(0, 40),
        action: entry.action.slice(0, 60),
        statusCode: entry.statusCode,
        durationMs: Math.max(0, Math.round(entry.durationMs)),
        ipHash: hashIp(entry.ip),
        taskGoal: entry.taskGoal,
        targetType: (entry.targetType || "").slice(0, 40),
        targetId: (entry.targetId || "").slice(0, 64),
        before: toJsonSafe(entry.before) as never,
        after: toJsonSafe(entry.after) as never,
        error: (entry.error || "").slice(0, 300),
      },
    });
  } catch (err) {
    console.error("[agent-audit] 审计写入失败", err);
  }
};
