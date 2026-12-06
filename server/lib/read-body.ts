import { createError } from "h3";

/** 公开 JSON 接口的默认请求体上限（64KB） */
export const DEFAULT_JSON_BODY_LIMIT = 64 * 1024;

/** 默认文本请求体上限（微信回调等） */
export const DEFAULT_TEXT_BODY_LIMIT = 256 * 1024;

type HeaderValue = string | string[] | undefined;

/** 仅依赖事件对象的最小结构，便于直接单测 */
export interface BodyEvent {
  node?: {
    req?: AsyncIterable<Buffer | string> & {
      headers?: Record<string, HeaderValue>;
      destroy?: () => void;
    };
  };
  method?: string;
}

function readHeader(event: BodyEvent, name: string): HeaderValue {
  return event.node?.req?.headers?.[name.toLowerCase()];
}

/**
 * 带硬上限地读取请求体。
 *
 * 不能先调用 h3 的 readBody 再检查长度：那时数据已经全部进入内存，
 * 攻击者用 chunked 请求即可绕过 Content-Length 检查。
 * 这里按流累计字节，超限立即停止读取并返回 413。
 */
export async function readRawBodyLimited(
  event: BodyEvent,
  maxBytes: number,
  encoding: BufferEncoding = "utf8",
): Promise<string> {
  const contentLength = Number(readHeader(event, "content-length") || "");
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw createError({ statusCode: 413, message: "请求体过大" });
  }

  const req = event.node?.req;
  if (!req) return "";

  const chunks: Buffer[] = [];
  let total = 0;

  try {
    for await (const chunk of req) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buffer.length;
      if (total > maxBytes) {
        // 不要在这里销毁 socket：那会把 413 变成连接重置。
        // 停止读取并抛错，由 Nitro 返回明确的 413；未读部分由 Node 丢弃。
        throw createError({ statusCode: 413, message: "请求体过大" });
      }
      chunks.push(buffer);
    }
  } catch (error: unknown) {
    if ((error as { statusCode?: number })?.statusCode === 413) throw error;
    throw createError({ statusCode: 400, message: "读取请求体失败" });
  }

  if (chunks.length === 0) return "";
  return Buffer.concat(chunks).toString(encoding);
}

/** 带硬上限地读取并解析 JSON 请求体 */
export async function readJsonBodyLimited<T = unknown>(
  event: BodyEvent,
  maxBytes: number = DEFAULT_JSON_BODY_LIMIT,
): Promise<T> {
  const raw = await readRawBodyLimited(event, maxBytes, "utf8");
  if (!raw.trim()) return {} as T;

  try {
    return JSON.parse(raw) as T;
  } catch {
    throw createError({
      statusCode: 400,
      message: "请求体不是合法的 JSON",
    });
  }
}
