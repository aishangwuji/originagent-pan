import axios from "axios";
import { getRandomIp, getRandomUA } from "#server/utils/source";
import { createSseParser, interpolateString } from "./mapping";

/** 单次响应体上限，防止第三方返回超大内容拖垮进程 */
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

export const buildBaseHeaders = (
  headers?: Record<string, string>,
): Record<string, string> => {
  const randomIp = getRandomIp("14.16.0.0/12");
  const processed: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers || {})) {
    processed[key] = interpolateString(value, {
      keyword: "",
      kw: "",
      extra: { randomip: randomIp },
    });
  }
  return {
    "User-Agent": getRandomUA(),
    ...processed,
  };
};

export interface JsonRequestOptions {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  params?: Record<string, unknown>;
  body?: unknown;
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface JsonResponse {
  status: number;
  data: any;
  headers: Record<string, any>;
}

/** 统一的 JSON 请求：不因 4xx/5xx 抛错，交给调用方判断状态码 */
export const requestJson = async (
  options: JsonRequestOptions,
): Promise<JsonResponse> => {
  const headers = buildBaseHeaders(options.headers);
  if (options.body !== undefined && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }

  const response = await axios({
    method: (options.method || "GET").toLowerCase(),
    url: options.url,
    headers,
    params: options.params,
    data: options.body,
    timeout: options.timeoutMs,
    signal: options.signal,
    validateStatus: () => true,
    maxContentLength: MAX_RESPONSE_BYTES,
    maxBodyLength: MAX_RESPONSE_BYTES,
    responseType: "json",
  });

  let data = response.data;
  // 少数接口把 JSON 当 text/plain 返回
  if (typeof data === "string") {
    try {
      data = JSON.parse(data);
    } catch {
      // 保持原始字符串
    }
  }

  return {
    status: response.status,
    data,
    headers: (response.headers || {}) as Record<string, any>,
  };
};

export interface SseRequestOptions {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
  timeoutMs: number;
  /** 连续多久没有新数据就主动断开（部分站点推完结果不结束连接） */
  idleTimeoutMs: number;
  signal?: AbortSignal;
  /** 返回 true 表示收到结束事件，正常收尾 */
  shouldStop?: (payload: unknown) => boolean;
  /** 兜底的事件数量上限 */
  maxEvents?: number;
}

/**
 * 读取 SSE 响应并返回所有数据帧。
 *
 * 超时 / 空闲断开 / 结束事件都视为正常收尾：已收到的事件照常返回，
 * 这样即使对端不发 done、连接一直挂着，也不会白等。
 */
export const requestSse = async (
  options: SseRequestOptions,
): Promise<unknown[]> => {
  const events: unknown[] = [];
  const maxEvents = Math.max(1, options.maxEvents ?? 500);
  let stopped = false;

  const controller = new AbortController();
  const timeoutSignal = AbortSignal.timeout(options.timeoutMs);
  const signals = [controller.signal, timeoutSignal];
  if (options.signal) signals.push(options.signal);
  const signal = AbortSignal.any(signals);

  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  const resetIdle = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      stopped = true;
      controller.abort(new Error("SSE idle timeout"));
    }, options.idleTimeoutMs);
  };

  const headers = buildBaseHeaders(options.headers);
  if (options.body !== undefined && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }
  if (!headers["Accept"]) headers["Accept"] = "text/event-stream";

  let response: Response;
  try {
    response = await fetch(options.url, {
      method: (options.method || "GET").toUpperCase(),
      headers,
      body:
        options.body === undefined ? undefined : JSON.stringify(options.body),
      signal,
    });
  } catch (err: any) {
    if (events.length) return events;
    throw new Error(`SSE 请求失败：${err?.message || "网络错误"}`);
  }

  if (!response.ok) {
    throw new Error(`SSE 请求失败：HTTP ${response.status}`);
  }
  if (!response.body) return events;

  const parser = createSseParser((payload) => {
    if (stopped) return;
    if (payload === "[DONE]" || options.shouldStop?.(payload)) {
      stopped = true;
      controller.abort(new Error("SSE done"));
      return;
    }
    events.push(payload);
  });

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  resetIdle();

  try {
    while (!stopped && events.length < maxEvents) {
      const { done, value } = await reader.read();
      if (done) break;
      resetIdle();
      if (value) parser.feed(decoder.decode(value, { stream: true }));
    }
    parser.flush();
  } catch {
    // 空闲 / 总超时 / 主动结束：保留已收到的帧
  } finally {
    if (idleTimer) clearTimeout(idleTimer);
    try {
      await reader.cancel();
    } catch {
      // 已关闭时忽略
    }
  }

  return events;
};
