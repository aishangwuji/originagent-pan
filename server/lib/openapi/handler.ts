/**
 * 开放 API 的统一入口包装。
 *
 * 每个 /api/open/v1/* 请求都会经过：
 * 1. Bearer Token 鉴权（401 / 403）
 * 2. 按 Key 的固定窗口限速（429 + Retry-After）
 * 3. 作用域校验
 * 4. 按 Key 的每日调用配额
 * 5. 统一响应信封与调用流水（成功、越权、超额都落库）
 */
import {
  defineEventHandler,
  getRequestURL,
  setHeader,
  setResponseStatus,
  type H3Event,
} from "h3";
import { getClientIp } from "#server/lib/client-ip";
import { consumeDailyQuota } from "#server/lib/daily-quota";
import {
  authenticateOpenApiKey,
  requireOpenApiScope,
  type OpenApiIdentity,
} from "./auth";
import { OpenApiError, toOpenApiError } from "./errors";
import { consumeRateLimit } from "./rate-limit";
import type { OpenApiScope } from "./scopes";
import { recordOpenApiCall } from "./usage";

export interface OpenApiHandlerSpec {
  /** 稳定动作名：search / resolve / check / meta */
  action: string;
  scope: OpenApiScope;
}

export type OpenApiHandler = (
  event: H3Event,
  identity: OpenApiIdentity,
) => Promise<unknown>;

const countResults = (data: unknown): number => {
  if (Array.isArray(data)) return data.length;
  const value = data as {
    items?: unknown;
    data?: unknown;
    statuses?: unknown;
  };
  if (Array.isArray(value?.items)) return value.items.length;
  if (Array.isArray(value?.data)) return value.data.length;
  if (value?.statuses && typeof value.statuses === "object") {
    return Object.keys(value.statuses).length;
  }
  return 0;
};

export const defineOpenApiHandler = (
  spec: OpenApiHandlerSpec,
  handler: OpenApiHandler,
): ReturnType<typeof defineEventHandler> =>
  defineEventHandler(async (event) => {
    const startedAt = Date.now();
    const path = getRequestURL(event).pathname;
    let identity: OpenApiIdentity | null = null;
    let statusCode = 200;
    let errorCode = "";
    let errorMessage = "";
    let resultCount = 0;

    try {
      identity = await authenticateOpenApiKey(event);
      event.context.openApi = identity;

      // 限速先于作用域：越权尝试同样消耗调用频率，避免拿 403 探测接口。
      if (identity.rateLimit > 0) {
        const limit = await consumeRateLimit(
          identity.keyId,
          identity.rateLimit,
          60,
        );
        if (!limit.allowed) {
          setHeader(event, "Retry-After", limit.retryAfter);
          throw new OpenApiError(
            429,
            "rate_limited",
            "请求过于频繁，请稍后重试",
          );
        }
      }

      requireOpenApiScope(identity, spec.scope);

      if (identity.dailyQuota > 0) {
        const quota = await consumeDailyQuota(
          "openapi",
          identity.keyId,
          identity.dailyQuota,
        );
        if (!quota.allowed) {
          setHeader(event, "Retry-After", 3600);
          throw new OpenApiError(
            429,
            "quota_exceeded",
            "今日调用额度已用完，请明天再试",
          );
        }
      }

      const data = await handler(event, identity);
      resultCount = countResults(data);

      return {
        success: true,
        data,
        meta: {
          action: spec.action,
          duration_ms: Date.now() - startedAt,
        },
      };
    } catch (err) {
      const mapped = toOpenApiError(err);
      statusCode = mapped.statusCode;
      errorCode = mapped.code;
      errorMessage = mapped.message;

      setResponseStatus(event, statusCode);
      return {
        success: false,
        error: { code: errorCode, message: errorMessage },
      };
    } finally {
      const audit =
        identity ||
        (event.context.openApi as OpenApiIdentity | undefined) ||
        null;
      if (audit) {
        await recordOpenApiCall({
          keyId: audit.keyId,
          tenantId: audit.tenantId,
          action: spec.action,
          method: event.method,
          path,
          statusCode,
          durationMs: Date.now() - startedAt,
          resultCount,
          ip: getClientIp(event as never) || null,
          error: errorMessage,
        });
      }
    }
  });
