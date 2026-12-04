import { beforeEach, describe, expect, it, vi } from "vitest";
const { postMock, configMock } = vi.hoisted(() => ({
  postMock: vi.fn(),
  configMock: vi.fn(),
}));

vi.mock("axios", () => ({ default: { post: postMock } }));
vi.mock("#server/lib/configCache", () => ({
  getConfigValues: configMock,
}));

import { checkLinksViaApi } from "./link-check";

beforeEach(() => {
  vi.restoreAllMocks();
  postMock.mockReset();
  configMock.mockReset();
  configMock.mockResolvedValue({ link_check_servers: "https://check.test" });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("第三方链接检测", () => {
  it("未配置检测地址时返回 null，不发起请求", async () => {
    configMock.mockResolvedValue({ link_check_servers: "" });

    await expect(checkLinksViaApi(["https://pan.quark.cn/s/a"])).resolves.toBeNull();
    expect(postMock).not.toHaveBeenCalled();
  });

  it("把检测状态映射为有效/失效/未知，并正确转换网盘类型", async () => {
    postMock.mockResolvedValue({
      data: {
        results: [
          { url: "https://pan.quark.cn/s/ok", state: "ok" },
          { url: "https://pan.baidu.com/s/bad?pwd=1", state: "bad" },
          { url: "https://pan.quark.cn/s/locked", state: "locked" },
          { url: "https://pan.quark.cn/s/unsure", state: "uncertain" },
          { url: "https://pan.quark.cn/s/nope", state: "unsupported" },
        ],
      },
    });

    const outcome = await checkLinksViaApi([
      "https://pan.quark.cn/s/ok",
      "https://pan.baidu.com/s/bad?pwd=1",
      "https://pan.quark.cn/s/locked",
      "https://pan.quark.cn/s/unsure",
      "https://pan.quark.cn/s/nope",
      "https://www.alipan.com/s/ali",
      "https://yun.139.com/shareweb/#/w/i/mobile",
      "https://cloud.189.cn/t/tianyi",
      "https://www.123pan.com/s/123",
      "https://115.com/s/115",
      "https://pan.xunlei.com/s/xunlei",
      "https://www.guangyapan.com/s/guangya",
      "magnet:?xt=urn:btih:abcdef",
    ]);

    expect(outcome?.available).toBe(true);
    expect(outcome?.statuses.get("https://pan.quark.cn/s/ok")).toBe("valid");
    expect(outcome?.statuses.get("https://pan.baidu.com/s/bad?pwd=1")).toBe(
      "invalid",
    );
    expect(outcome?.statuses.get("https://pan.quark.cn/s/locked")).toBe(
      "invalid",
    );
    expect(outcome?.statuses.get("https://pan.quark.cn/s/unsure")).toBe(
      "unknown",
    );
    expect(outcome?.statuses.get("https://pan.quark.cn/s/nope")).toBe("unknown");
    // 不支持的类型不发请求，也不参与落库
    expect(outcome?.statuses.get("https://www.guangyapan.com/s/guangya")).toBe(
      "unknown",
    );
    expect(outcome?.statuses.get("magnet:?xt=urn:btih:abcdef")).toBe("unknown");

    const items = postMock.mock.calls.flatMap(
      (call) => call[1].items as { disk_type: string; url: string }[],
    );
    const types = new Map(items.map((item) => [item.url, item.disk_type]));
    expect(types.get("https://pan.quark.cn/s/ok")).toBe("quark");
    expect(types.get("https://pan.baidu.com/s/bad?pwd=1")).toBe("baidu");
    expect(types.get("https://www.alipan.com/s/ali")).toBe("aliyun");
    expect(types.get("https://yun.139.com/shareweb/#/w/i/mobile")).toBe(
      "mobile",
    );
    expect(types.get("https://cloud.189.cn/t/tianyi")).toBe("tianyi");
    expect(types.get("https://www.123pan.com/s/123")).toBe("123");
    expect(types.get("https://115.com/s/115")).toBe("115");
    expect(types.get("https://pan.xunlei.com/s/xunlei")).toBe("xunlei");
    expect(types.has("https://www.guangyapan.com/s/guangya")).toBe(false);
  });

  it("偶发 404/5xx 时重试，成功后仍返回结果", async () => {
    postMock
      .mockRejectedValueOnce(new Error("404"))
      .mockRejectedValueOnce(new Error("502"))
      .mockResolvedValueOnce({
        data: { results: [{ url: "https://pan.quark.cn/s/ok", state: "ok" }] },
      });

    const outcome = await checkLinksViaApi(["https://pan.quark.cn/s/ok"]);

    expect(postMock).toHaveBeenCalledTimes(3);
    expect(outcome?.available).toBe(true);
    expect(outcome?.statuses.get("https://pan.quark.cn/s/ok")).toBe("valid");
  });

  it("全部重试失败时标记为不可用，调用方放弃落库", async () => {
    vi.useFakeTimers();
    try {
      postMock.mockRejectedValue(new Error("502"));

      const pending = checkLinksViaApi(["https://pan.quark.cn/s/ok"]);
      await vi.runAllTimersAsync();
      const outcome = await pending;

      expect(postMock).toHaveBeenCalledTimes(10);
      expect(outcome?.available).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("uncertain 结果会再问一轮，变为 ok 则判定有效", async () => {
    postMock
      .mockResolvedValueOnce({
        data: {
          results: [{ url: "https://pan.quark.cn/s/ok", state: "uncertain" }],
        },
      })
      .mockResolvedValueOnce({
        data: { results: [{ url: "https://pan.quark.cn/s/ok", state: "ok" }] },
      });

    const outcome = await checkLinksViaApi(["https://pan.quark.cn/s/ok"]);

    expect(postMock).toHaveBeenCalledTimes(2);
    expect(outcome?.available).toBe(true);
    expect(outcome?.statuses.get("https://pan.quark.cn/s/ok")).toBe("valid");
  });

  it("unsupported 是明确表态，不做二次询问", async () => {
    postMock.mockResolvedValue({
      data: {
        results: [{ url: "https://pan.quark.cn/s/nope", state: "unsupported" }],
      },
    });

    const outcome = await checkLinksViaApi(["https://pan.quark.cn/s/nope"]);

    expect(postMock).toHaveBeenCalledTimes(1);
    expect(outcome?.statuses.get("https://pan.quark.cn/s/nope")).toBe("unknown");
  });

  it("链接里自带的提取码会作为 password 一并提交", async () => {
    postMock.mockResolvedValue({
      data: {
        results: [
          { url: "https://pan.baidu.com/s/abc?pwd=1234", state: "ok" },
        ],
      },
    });

    await checkLinksViaApi(["https://pan.baidu.com/s/abc?pwd=1234"]);

    const items = postMock.mock.calls[0]?.[1]?.items as {
      disk_type: string;
      url: string;
      password?: string;
    }[];
    expect(items[0]).toEqual({
      disk_type: "baidu",
      url: "https://pan.baidu.com/s/abc?pwd=1234",
      password: "1234",
    });
  });
});
