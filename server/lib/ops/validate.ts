/**
 * Agent 运维接口的入参校验。
 *
 * 不引入额外依赖：只覆盖本模块实际需要的几种类型，所有失败都抛 OpsError(400)。
 * 原则是「先限长、再限类型、最后限枚举」，不让异常输入进入业务或数据库。
 */
import type { IncomingMessage } from "node:http";
import { readRawBody } from "h3";
import { OpsError } from "./errors";

export const MAX_BODY_BYTES = 32 * 1024;
export const MAX_PAGE_SIZE = 100;
export const MAX_PAGE = 10_000;
export const DEFAULT_PAGE_SIZE = 20;
export const MAX_BATCH_IDS = 200;

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

export const invalid = (message: string): OpsError =>
  new OpsError(400, "invalid_input", message);

const payloadTooLarge = (maxBytes: number): OpsError =>
  new OpsError(
    413,
    "payload_too_large",
    `请求体不能超过 ${Math.round(maxBytes / 1024)} KB`,
  );

/**
 * 在读取过程中累计字节数，超限立即断开连接。
 * 不能先整包缓冲再判断长度：那样大请求体仍会先把内存吃满。
 */
const readCappedBody = (
  req: IncomingMessage,
  maxBytes: number,
): Promise<string> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;

    const declared = Number(req.headers["content-length"] ?? 0);
    if (Number.isFinite(declared) && declared > maxBytes) {
      // 不读取正文，直接让上层返回 413；响应结束后 Node 会关闭连接。
      settled = true;
      reject(payloadTooLarge(maxBytes));
      return;
    }

    const fail = (err: unknown): void => {
      if (settled) return;
      settled = true;
      req.destroy();
      reject(err);
    };

    req.on("data", (chunk: Buffer | string) => {
      if (settled) return;
      const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
      size += buf.length;
      if (size > maxBytes) {
        fail(payloadTooLarge(maxBytes));
        return;
      }
      chunks.push(buf);
    });
    req.on("end", () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    req.on("error", (err) => fail(err));
    req.on("aborted", () => fail(invalid("请求体传输中断")));
  });

export const readJsonBody = async (
  event: unknown,
  maxBytes = MAX_BODY_BYTES,
): Promise<Record<string, unknown>> => {
  const req = (event as { node?: { req?: IncomingMessage } }).node?.req;
  const raw = req
    ? await readCappedBody(req, maxBytes)
    : await readRawBody(event as never, "utf8");
  if (!raw) return {};
  if (raw.length > maxBytes) {
    throw payloadTooLarge(maxBytes);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw invalid("请求体必须是合法 JSON");
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw invalid("请求体必须是 JSON 对象");
  }
  return parsed as Record<string, unknown>;
};

interface StringRule {
  min?: number;
  max?: number;
  trim?: boolean;
}

export const requiredString = (
  value: unknown,
  field: string,
  rule: StringRule = {},
): string => {
  const { min = 1, max = 200, trim = true } = rule;
  if (typeof value !== "string") throw invalid(`${field}必须是字符串`);
  const text = trim ? value.trim() : value;
  if (text.length < min) throw invalid(`${field}不能为空`);
  if (text.length > max) throw invalid(`${field}不能超过 ${max} 个字符`);
  if (CONTROL_CHARS.test(text)) throw invalid(`${field}包含非法字符`);
  return text;
};

export const optionalString = (
  value: unknown,
  field: string,
  rule: StringRule = {},
): string | undefined => {
  if (value === undefined || value === null || value === "") return undefined;
  return requiredString(value, field, rule);
};

export const requiredEnum = <T extends string>(
  value: unknown,
  field: string,
  allowed: readonly T[],
): T => {
  if (typeof value !== "string" || !(allowed as readonly string[]).includes(value)) {
    throw invalid(`${field}必须是以下值之一：${allowed.join(" / ")}`);
  }
  return value as T;
};

export const requiredInt = (
  value: unknown,
  field: string,
  rule: { min: number; max: number },
): number => {
  // 只接受 JSON 数字：避免 null / "" / false / [] 被 Number() 悄悄转成 0
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < rule.min ||
    value > rule.max
  ) {
    throw invalid(`${field}必须是 ${rule.min}–${rule.max} 之间的整数`);
  }
  return value;
};

export const optionalBoolean = (value: unknown, field: string): boolean => {
  if (value === undefined || value === null) return false;
  if (typeof value === "boolean") return value;
  if (value === "true") return true;
  if (value === "false") return false;
  throw invalid(`${field}必须是布尔值`);
};

export const parseBatchIds = (
  value: unknown,
  field: string,
  max = MAX_BATCH_IDS,
): string[] => {
  if (!Array.isArray(value) || value.length === 0) {
    throw invalid(`${field}不能为空`);
  }
  if (value.length > max) throw invalid(`单次最多操作 ${max} 条`);

  const ids = [
    ...new Set(
      value.filter(
        (id): id is string =>
          typeof id === "string" &&
          id.length > 0 &&
          id.length <= 64 &&
          !CONTROL_CHARS.test(id),
      ),
    ),
  ];
  if (ids.length === 0) throw invalid(`${field}没有合法 ID`);
  return ids;
};

export interface PageParams {
  page: number;
  pageSize: number;
  skip: number;
}

export const parsePage = (
  query: Record<string, unknown>,
  options: { defaultPageSize?: number; maxPageSize?: number } = {},
): PageParams => {
  const defaultPageSize = options.defaultPageSize ?? DEFAULT_PAGE_SIZE;
  const maxPageSize = options.maxPageSize ?? MAX_PAGE_SIZE;
  const parsedPage = parseInt(String(query.page ?? ""), 10) || 1;
  if (parsedPage > MAX_PAGE) {
    throw invalid(`page 不能超过 ${MAX_PAGE}`);
  }
  const page = Math.max(1, parsedPage);
  const pageSize = Math.min(
    maxPageSize,
    Math.max(1, parseInt(String(query.pageSize ?? ""), 10) || defaultPageSize),
  );
  return { page, pageSize, skip: (page - 1) * pageSize };
};

export const queryString = (
  query: Record<string, unknown>,
  key: string,
  max = 100,
): string | undefined => {
  const value = query[key];
  if (value === undefined || value === null) return undefined;
  const text = String(value).trim();
  if (!text) return undefined;
  if (text.length > max) throw invalid(`${key}不能超过 ${max} 个字符`);
  if (CONTROL_CHARS.test(text)) throw invalid(`${key}包含非法字符`);
  return text;
};

export const pageResult = <T>(
  items: T[],
  total: number,
  { page, pageSize }: PageParams,
) => ({
  items,
  total,
  page,
  pageSize,
  totalPages: Math.ceil(total / pageSize),
});
