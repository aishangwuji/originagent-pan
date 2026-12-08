/**
 * Telegram Bot 消息推送。
 *
 * 默认直连 api.telegram.org；如果部署网络无法直连（例如境内节点），
 * 可通过 TELEGRAM_API_BASE 指向自建反代，反代只需把 /bot<token>/... 原样转发。
 *
 * 🔒 Token 位于请求路径中，任何错误日志都必须先经过 redact。
 */

const DEFAULT_API_BASE = "https://api.telegram.org";
/** 推送超时：告警链路不能拖住定时任务或用户请求 */
const REQUEST_TIMEOUT_MS = 10_000;
/** Telegram 单条消息上限 4096 字符，预留截断标记空间 */
const MAX_MESSAGE_LENGTH = 4000;

const TOKEN_PATTERN = /\d{6,}:[A-Za-z0-9_-]+/g;

export interface TelegramOptions {
  botToken?: string;
  chatId?: string;
  apiBase?: string;
}

export interface TelegramResult {
  sent: boolean;
  /** 失败原因（已脱敏），成功时为空 */
  error?: string;
}

/** 从任意文本中抹掉 Bot Token，避免异常信息经日志外泄 */
export const redactTelegramToken = (text: string): string =>
  String(text ?? "").replace(TOKEN_PATTERN, "<redacted>");

/** Telegram HTML 模式只识别少量标签，所有插值内容必须先转义 */
export const escapeTelegramHtml = (value: unknown): string =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

export const isTelegramConfigured = (): boolean =>
  Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID);

/**
 * 发送一条 HTML 格式消息。
 * 未配置或发送失败都返回结果而不是抛错，调用方按渠道可用性自行降级。
 */
export const sendTelegramMessage = async (
  text: string,
  options: TelegramOptions = {},
): Promise<TelegramResult> => {
  const botToken = options.botToken ?? process.env.TELEGRAM_BOT_TOKEN ?? "";
  const chatId = options.chatId ?? process.env.TELEGRAM_CHAT_ID ?? "";
  const apiBase = (
    options.apiBase ??
    process.env.TELEGRAM_API_BASE ??
    DEFAULT_API_BASE
  ).replace(/\/+$/, "");

  if (!botToken || !chatId) {
    return { sent: false, error: "Telegram 未配置（缺少 BOT_TOKEN 或 CHAT_ID）" };
  }

  const content = String(text ?? "").trim();
  if (!content) {
    return { sent: false, error: "消息内容为空" };
  }

  const truncated = content.length > MAX_MESSAGE_LENGTH;
  const payload = truncated
    ? // 截断可能切在 HTML 实体中间（如 "&am"），Telegram 会整条拒收
      `${content.slice(0, MAX_MESSAGE_LENGTH).replace(/&[a-zA-Z#0-9]*$/, "")}…`
    : content;

  try {
    const response = await fetch(`${apiBase}/bot${botToken}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: payload,
        parse_mode: "HTML",
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!response.ok) {
      let detail = "";
      try {
        const data = (await response.json()) as { description?: string };
        detail = data.description || "";
      } catch {
        // 响应不是 JSON 时只保留状态码
      }
      return {
        sent: false,
        error: redactTelegramToken(`HTTP ${response.status} ${detail}`.trim()),
      };
    }

    return { sent: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { sent: false, error: redactTelegramToken(message) };
  }
};
