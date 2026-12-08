import { afterEach, describe, expect, it, vi } from "vitest";
import {
  escapeTelegramHtml,
  redactTelegramToken,
  sendTelegramMessage,
} from "./telegram";

const BOT_TOKEN = "123456789:AAFakeTokenForTests_only-1234567890";
const CHAT_ID = "7715515124";

const jsonResponse = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("telegram", () => {
  it("转义 Telegram HTML 特殊字符", () => {
    expect(escapeTelegramHtml('<b>a & "b"</b>')).toBe(
      '&lt;b&gt;a &amp; "b"&lt;/b&gt;',
    );
  });

  it("日志脱敏会移除 Bot Token", () => {
    expect(redactTelegramToken(`POST /bot${BOT_TOKEN}/sendMessage failed`)).toBe(
      "POST /bot<redacted>/sendMessage failed",
    );
  });

  it("未配置时直接返回失败且不发请求", async () => {
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "");
    vi.stubEnv("TELEGRAM_CHAT_ID", "");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const result = await sendTelegramMessage("hello");

    expect(result.sent).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("按 API 基址发送 HTML 消息并截断超长内容", async () => {
    vi.stubEnv("TELEGRAM_BOT_TOKEN", BOT_TOKEN);
    vi.stubEnv("TELEGRAM_CHAT_ID", CHAT_ID);
    vi.stubEnv("TELEGRAM_API_BASE", "https://tg.example.com/");

    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { ok: true }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await sendTelegramMessage("x".repeat(5000));

    expect(result).toEqual({ sent: true });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      `https://tg.example.com/bot${BOT_TOKEN}/sendMessage`,
    );
    const body = JSON.parse(String(init.body));
    expect(body.chat_id).toBe(CHAT_ID);
    expect(body.parse_mode).toBe("HTML");
    expect(body.text).toHaveLength(4001);
    expect(body.text.endsWith("…")).toBe(true);
  });

  it("截断不会切在 HTML 实体中间", async () => {
    vi.stubEnv("TELEGRAM_BOT_TOKEN", BOT_TOKEN);
    vi.stubEnv("TELEGRAM_CHAT_ID", CHAT_ID);

    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { ok: true }));
    vi.stubGlobal("fetch", fetchMock);

    await sendTelegramMessage(`${"a".repeat(3996)}&amp;tail`);

    const body = JSON.parse(
      String((fetchMock.mock.calls[0] as [string, RequestInit])[1].body),
    );
    expect(body.text.endsWith("…")).toBe(true);
    expect(body.text).not.toMatch(/&[a-z]*…$/);
  });

  it("接口报错时返回脱敏后的失败原因", async () => {
    vi.stubEnv("TELEGRAM_BOT_TOKEN", BOT_TOKEN);
    vi.stubEnv("TELEGRAM_CHAT_ID", CHAT_ID);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse(401, {
          ok: false,
          description: `Unauthorized token ${BOT_TOKEN}`,
        }),
      ),
    );

    const result = await sendTelegramMessage("hello");

    expect(result.sent).toBe(false);
    expect(result.error).toContain("HTTP 401");
    expect(result.error).not.toContain(BOT_TOKEN);
  });
});
