/**
 * Agent 运维接口的统一入口包装。
 *
 * 每个 /api/ops 处理器都必须经由本函数创建，保证：
 * 1. 独立令牌鉴权 + 作用域检查（401 / 403）
 * 2. 按令牌限流（429 + Retry-After）
 * 3. 统一响应信封与错误码
 * 4. 已识别令牌的调用全部写审计（成功、越权、业务失败都记）
 */
import {
  defineEventHandler,
  getRequestURL,
  getRouterParam,
  setHeader,
  setResponseStatus,
  type H3Event,
} from "h3";
import { authenticateAgent, requireScope, type AgentIdentity } from "./auth";
import { recordAudit, clientIpOf, readTaskGoal } from "./audit";
import { toOpsError } from "./errors";
import { enforceRateLimit } from "./rate-limit";
import type { OpsScope } from "./scopes";

export interface OpsAuditDraft {
  targetType?: string;
  targetId?: string;
  before?: unknown;
  after?: unknown;
  /** 业务内软失败（如线路实测失败）需要额外写入的错误摘要 */
  error?: string;
}

export interface OpsHandlerSpec {
  scope: OpsScope;
  /** 审计里的动作名，如 search-lines.status */
  action: string;
  /** 该令牌每分钟最多调用次数，默认 120 */
  limit?: number;
  windowSec?: number;
}

export type OpsHandler = (
  event: H3Event,
  agent: AgentIdentity,
) => Promise<unknown>;

const DEFAULT_LIMIT = 120;
const DEFAULT_WINDOW_SEC = 60;

export const setAuditDraft = (event: H3Event, draft: OpsAuditDraft): void => {
  const current = (event.context.opsAudit as OpsAuditDraft | undefined) || {};
  event.context.opsAudit = { ...current, ...draft };
};

export const defineOpsHandler = (
  spec: OpsHandlerSpec,
  handler: OpsHandler,
): ReturnType<typeof defineEventHandler> =>
  defineEventHandler(async (event) => {
    const startedAt = Date.now();
    const path = getRequestURL(event).pathname;
    let agent: AgentIdentity | null = null;
    let statusCode = 200;
    let errorMessage = "";

    try {
      agent = await authenticateAgent(event);
      event.context.agent = agent;

      // 先计令牌总额度，再做作用域检查：
      // 低权限令牌反复调用越权接口时也会消耗额度，不能靠 403 绕过限流。
      await enforceRateLimit(
        "call",
        agent.id,
        spec.limit ?? DEFAULT_LIMIT,
        spec.windowSec ?? DEFAULT_WINDOW_SEC,
      );

      requireScope(agent, spec.scope);

      const data = await handler(event, agent);
      return { success: true, data };
    } catch (err) {
      const opsError = toOpsError(err);
      statusCode = opsError.statusCode;
      errorMessage = opsError.message;

      setResponseStatus(event, opsError.statusCode);
      if (opsError.retryAfter) {
        setHeader(event, "Retry-After", opsError.retryAfter);
      }

      return {
        success: false,
        error: { code: opsError.code, message: opsError.message },
      };
    } finally {
      // 吊销/过期令牌会在鉴权阶段抛出，但身份已挂到上下文，仍要记录取证。
      const auditAgent =
        agent || (event.context.agent as AgentIdentity | undefined) || null;
      // 429 不写审计：否则攻击者可以用被限流的请求把审计表当写放大目标。
      if (auditAgent && statusCode !== 429) {
        const draft =
          (event.context.opsAudit as OpsAuditDraft | undefined) || {};
        await recordAudit({
          tokenId: auditAgent.id,
          tokenName: auditAgent.name,
          method: event.method,
          path,
          scope: spec.scope,
          action: spec.action,
          statusCode,
          durationMs: Date.now() - startedAt,
          ip: clientIpOf(event),
          taskGoal: readTaskGoal(event),
          targetType: draft.targetType,
          targetId: draft.targetId || getRouterParam(event, "id") || "",
          before: draft.before,
          after: draft.after,
          error: errorMessage || draft.error || "",
        });
      }
    }
  });
