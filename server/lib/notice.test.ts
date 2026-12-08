import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const telegramMock = vi.hoisted(() => ({
  isTelegramConfigured: vi.fn((): boolean => true),
  sendTelegramMessage: vi.fn(
    async (): Promise<{ sent: boolean; error?: string }> => ({ sent: true }),
  ),
}));

const axiosMock = vi.hoisted(() => ({
  get: vi.fn(async () => ({ status: 200 })),
}));

vi.mock("#server/lib/telegram", async () => {
  const actual = await vi.importActual<typeof import("./telegram")>(
    "./telegram",
  );
  return { ...actual, ...telegramMock };
});

vi.mock("#server/lib/configCache", () => ({
  getConfigValue: vi.fn(async () => null),
}));

vi.mock("axios", () => ({ default: axiosMock }));

const { sendAdminNotice } = await import("./notice");

beforeEach(() => {
  telegramMock.isTelegramConfigured.mockReturnValue(true);
  telegramMock.sendTelegramMessage.mockResolvedValue({ sent: true });
  axiosMock.get.mockResolvedValue({ status: 200 });
  vi.stubEnv("SMTP_FROM_NAME", "下歌吧");
  vi.stubEnv("MEOW_API", "https://meow.example.com/push?title={title}&content={content}");
});

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

describe("sendAdminNotice", () => {
  it("优先发送 Telegram，成功后不再走 MEOW", async () => {
    const result = await sendAdminNotice("账号失效", "夸克网盘");

    expect(result.channel).toBe("telegram");
    expect(telegramMock.sendTelegramMessage).toHaveBeenCalledWith(
      "<b>下歌吧 · 账号失效</b>\n夸克网盘",
    );
    expect(axiosMock.get).not.toHaveBeenCalled();
  });

  it("Telegram 失败时回落到 MEOW", async () => {
    telegramMock.sendTelegramMessage.mockResolvedValue({
      sent: false,
      error: "network down",
    });

    const result = await sendAdminNotice("账号失效", "夸克网盘");

    expect(result.channel).toBe("meow");
    expect(result.errors[0]).toContain("telegram: network down");
    expect(axiosMock.get).toHaveBeenCalledTimes(1);
  });

  it("两个渠道都不可用时返回 none 并保留原因", async () => {
    telegramMock.isTelegramConfigured.mockReturnValue(false);
    telegramMock.sendTelegramMessage.mockResolvedValue({ sent: false });
    axiosMock.get.mockRejectedValue(new Error("ECONNREFUSED"));

    const result = await sendAdminNotice("账号失效", "夸克网盘");

    expect(result.channel).toBe("none");
    expect(result.errors.join("; ")).toContain("ECONNREFUSED");
  });

  it("转义标题和正文中的 HTML", async () => {
    await sendAdminNotice("<b>标题</b>", "a & b");

    expect(telegramMock.sendTelegramMessage).toHaveBeenCalledWith(
      "<b>下歌吧 · &lt;b&gt;标题&lt;/b&gt;</b>\na &amp; b",
    );
  });
});
