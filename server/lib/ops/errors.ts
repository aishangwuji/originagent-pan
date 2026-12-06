/**
 * Agent 运维接口的统一错误类型。
 *
 * 所有可预期的失败（鉴权、越权、参数、限流、资源不存在）都用它表达，
 * 由 defineOpsHandler 统一转成 { success:false, error:{ code, message } }。
 * 未识别的异常统一收敛为 500，避免把数据库/上游细节泄漏给调用方。
 */

export class OpsError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly retryAfter?: number;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    retryAfter?: number,
  ) {
    super(message);
    this.name = "OpsError";
    this.statusCode = statusCode;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

const STATUS_TO_CODE: Record<number, string> = {
  400: "invalid_input",
  401: "unauthorized",
  403: "forbidden",
  404: "not_found",
  409: "conflict",
  413: "payload_too_large",
  423: "conflict",
  429: "rate_limited",
  502: "upstream_error",
};

/** 对外错误码只允许这组固定值，不把数据库/运行时内部码透传出去 */
const PUBLIC_CODES = new Set([
  "invalid_input",
  "payload_too_large",
  "unauthorized",
  "forbidden",
  "not_found",
  "conflict",
  "rate_limited",
  "upstream_error",
  "internal_error",
]);

/** 把任意异常归一化为 OpsError；h3/createError 抛出的错误也在这里兼容。 */
export const toOpsError = (err: unknown): OpsError => {
  if (err instanceof OpsError) return err;

  const anyErr = err as {
    statusCode?: number;
    status?: number;
    message?: string;
    code?: string;
  };
  const status = Number(anyErr?.statusCode || anyErr?.status || 500);
  const safeStatus = Number.isFinite(status) ? status : 500;
  const mapped = STATUS_TO_CODE[safeStatus];
  const rawCode =
    typeof anyErr?.code === "string" && PUBLIC_CODES.has(anyErr.code)
      ? anyErr.code
      : "";
  const code =
    mapped || rawCode || (safeStatus >= 500 ? "internal_error" : "invalid_input");
  const message =
    safeStatus >= 500
      ? "服务端处理失败，请稍后重试"
      : String(anyErr?.message || "请求失败").slice(0, 200);

  return new OpsError(safeStatus, code, message);
};
