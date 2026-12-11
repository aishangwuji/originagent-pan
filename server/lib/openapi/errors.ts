/** 开放 API 的统一错误模型。 */
export class OpenApiError extends Error {
  statusCode: number;
  code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = "OpenApiError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

const STATUS_CODES: Record<number, string> = {
  400: "invalid_input",
  401: "unauthorized",
  403: "forbidden",
  404: "not_found",
  405: "method_not_allowed",
  409: "conflict",
  413: "payload_too_large",
  429: "rate_limited",
  502: "upstream_error",
  504: "timeout",
};

/** 把 h3 createError 与业务异常收敛成稳定的 code/message。 */
export function toOpenApiError(err: unknown): OpenApiError {
  if (err instanceof OpenApiError) return err;

  const candidate = err as {
    statusCode?: unknown;
    status?: unknown;
    message?: unknown;
    data?: { error?: { code?: unknown; message?: unknown } };
  };
  const statusCode =
    typeof candidate?.statusCode === "number"
      ? candidate.statusCode
      : typeof candidate?.status === "number"
        ? candidate.status
        : 500;

  const explicitCode =
    typeof candidate?.data?.error?.code === "string"
      ? candidate.data.error.code
      : "";
  const message =
    typeof candidate?.message === "string" && candidate.message.trim()
      ? candidate.message.trim()
      : "internal server error";

  if (statusCode >= 500) {
    return new OpenApiError(
      statusCode,
      explicitCode || "upstream_error",
      message,
    );
  }
  return new OpenApiError(
    statusCode,
    explicitCode || STATUS_CODES[statusCode] || "invalid_input",
    message,
  );
}
