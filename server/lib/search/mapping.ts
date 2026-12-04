/**
 * 搜索线路的通用取值 / 模板填充 / SSE 解析
 *
 * 全部是纯函数，便于单测；provider 只负责编排，不重复实现这些细节。
 */

export const getByPath = (input: unknown, path: string): unknown => {
  if (!path) return input;
  return path.split(".").reduce<unknown>((acc, key) => {
    if (acc === null || acc === undefined) return undefined;
    return (acc as Record<string, unknown>)[key];
  }, input);
};

/** 按 list_path 取结果数组；路径为空时把根当成单条或数组 */
export const extractList = (data: unknown, listPath?: string): unknown[] => {
  if (!listPath) return Array.isArray(data) ? data : [data];
  const list = getByPath(data, listPath);
  return Array.isArray(list) ? list : [];
};

export interface InterpolationVars {
  keyword: string;
  kw?: string;
  /** 二次换链时传入的原始结果条目 */
  item?: unknown;
  extra?: Record<string, unknown>;
}

/** 支持 {keyword}、{kw}、{item.xxx.yyy}；未知占位符原样保留 */
const TOKEN_PATTERN = /\{([a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+)*)\}/g;

export const interpolateString = (
  template: string,
  vars: InterpolationVars,
): string => {
  if (!template) return template;
  return template.replace(TOKEN_PATTERN, (raw, path: string) => {
    let value: unknown;
    if (path === "keyword") value = vars.keyword;
    else if (path === "kw") value = vars.kw ?? vars.keyword;
    else if (path.startsWith("item.")) {
      value = getByPath(vars.item, path.slice("item.".length));
    } else value = getByPath(vars.extra, path);

    if (value === undefined || value === null) return raw;
    return String(value);
  });
};

/** 递归替换对象/数组里的字符串模板 */
export const interpolate = (
  value: unknown,
  vars: InterpolationVars,
): unknown => {
  if (typeof value === "string") return interpolateString(value, vars);
  if (Array.isArray(value)) return value.map((item) => interpolate(item, vars));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [
        key,
        interpolate(item, vars),
      ]),
    );
  }
  return value;
};

/** 安全解析 JSON 对象，非法输入（含数组）回落空对象 */
export const parseJsonObject = (value: unknown): Record<string, any> => {
  if (!value) return {};
  if (typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, any>;
  }
  try {
    const parsed = JSON.parse(String(value));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed
      : {};
  } catch {
    return {};
  }
};

export interface SseParser {
  feed(chunk: string): void;
  flush(): void;
}

/**
 * 增量 SSE 解析器。
 *
 * - 按空行分帧，`data:` 多行会拼成同一帧
 * - 注释行（`:` 开头）与其它字段（id/retry）忽略
 * - 非 JSON 的 data 帧会被跳过，不影响后续帧
 * - 同时把 `event:` 名回调出去：部分站点只靠事件名区分结果帧与心跳帧
 */
export const createSseParser = (
  onPayload: (payload: unknown, eventName: string) => void,
): SseParser => {
  let buffer = "";
  let dataLines: string[] = [];
  let eventName = "";

  const dispatch = () => {
    if (!dataLines.length) return;
    const raw = dataLines.join("\n");
    const name = eventName;
    dataLines = [];
    eventName = "";
    if (raw === "[DONE]") {
      onPayload("[DONE]", name);
      return;
    }
    try {
      onPayload(JSON.parse(raw), name);
    } catch {
      // 单帧解析失败不阻断后续帧
    }
  };

  return {
    feed(chunk: string) {
      buffer += chunk;
      let newlineIndex = buffer.search(/\r?\n/);
      while (newlineIndex >= 0) {
        const line = buffer.slice(0, newlineIndex).replace(/\r$/, "");
        buffer = buffer.slice(newlineIndex).replace(/^\r?\n/, "");
        if (!line) {
          dispatch();
        } else if (line.startsWith("data:")) {
          dataLines.push(line.slice(5).trimStart());
        } else if (line.startsWith("event:")) {
          eventName = line.slice(6).trim();
        }
        newlineIndex = buffer.search(/\r?\n/);
      }
    },
    flush() {
      if (buffer.trim()) {
        // 流被截断时，最后一行也可能有效
        if (buffer.startsWith("data:")) {
          dataLines.push(buffer.slice(5).trimStart());
        }
        buffer = "";
      }
      dispatch();
    },
  };
};
