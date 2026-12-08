/**
 * 管理员消息提醒：优先 Telegram，失败时回落到 MEOW_API。
 *
 * 所有提醒都走这里，避免各业务点重复处理渠道降级与格式转义。
 * 发送结果只用于日志/审计，不向用户请求抛出异常。
 */
import axios from "axios";
import { getConfigValue } from "#server/lib/configCache";
import {
  escapeTelegramHtml,
  isTelegramConfigured,
  sendTelegramMessage,
} from "#server/lib/telegram";

/** MEOW_API 推送超时，毫秒 */
const MEOW_TIMEOUT_MS = 10_000;

export type NoticeChannel = "telegram" | "meow" | "none";

export interface NoticeResult {
  channel: NoticeChannel;
  /** 各渠道的失败原因，便于排查而不泄露 Token */
  errors: string[];
}

/** 站点简称的解析顺序与邮件保持一致：环境变量 → 后台配置 → 默认值 */
const getSiteTitle = async (): Promise<string> => {
  const fromEnv = (process.env.SMTP_FROM_NAME || "").trim();
  if (fromEnv) return fromEnv;

  try {
    return (await getConfigValue("site_seo_short_title")) || "下歌吧";
  } catch {
    return "下歌吧";
  }
};

const sendMeowNotice = async (
  title: string,
  content: string,
): Promise<{ sent: boolean; error?: string }> => {
  const api = process.env.MEOW_API;
  if (!api) return { sent: false, error: "MEOW_API 未配置" };

  try {
    const targetUrl = api
      .replace("{title}", encodeURIComponent(title))
      .replace("{content}", encodeURIComponent(content));
    await axios.get(targetUrl, { timeout: MEOW_TIMEOUT_MS });
    return { sent: true };
  } catch (error) {
    return {
      sent: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
};

/**
 * 发送一条管理员提醒。
 *
 * @param title 事件标题，例如「夸克网盘账号失效 (ID: 3)」
 * @param content 正文，支持多行纯文本（内部会自动转义）
 */
export const sendAdminNotice = async (
  title: string,
  content: string,
): Promise<NoticeResult> => {
  const safeTitle = `${await getSiteTitle()} · ${String(title ?? "").trim()}`;
  const safeContent = String(content ?? "").trim();
  const errors: string[] = [];

  if (isTelegramConfigured()) {
    const html = `<b>${escapeTelegramHtml(safeTitle)}</b>${
      safeContent ? `\n${escapeTelegramHtml(safeContent)}` : ""
    }`;
    const result = await sendTelegramMessage(html);
    if (result.sent) return { channel: "telegram", errors };

    const reason = result.error || "未知错误";
    errors.push(`telegram: ${reason}`);
    console.warn(`[提醒] Telegram 发送失败，尝试 MEOW 兜底：${reason}`);
  }

  const meow = await sendMeowNotice(safeTitle, safeContent);
  if (meow.sent) return { channel: "meow", errors };
  errors.push(`meow: ${meow.error || "未知错误"}`);

  return { channel: "none", errors };
};
