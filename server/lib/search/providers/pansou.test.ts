import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("axios", () => ({ default: vi.fn() }));
vi.mock("#server/utils/source", () => ({
  getRandomUA: () => "test-agent",
  getRandomIp: () => "1.2.3.4",
  removeUrlsStrict: (value: string) => value,
  limitUnicodeString: (value: string) => value,
}));

import axios from "axios";
import { pansouProvider } from "./pansou";
import type { SearchConfig } from "../types";

const mockedAxios = axios as unknown as ReturnType<typeof vi.fn>;

const baseConfig = (overrides: Partial<SearchConfig> = {}): SearchConfig => ({
  name: "PanSou",
  type: "pansou",
  url: "https://pansou.test/api/search",
  method: "POST",
  headers: "{}",
  count: 10,
  fixed_params: "{}",
  field_map: "{}",
  ...overrides,
});

describe("pansou 线路", () => {
  beforeEach(() => {
    mockedAxios.mockReset();
  });

  it("按类型轮流取结果，并请求本站支持的全部网盘类型", async () => {
    mockedAxios.mockResolvedValue({
      status: 200,
      data: {
        data: {
          merged_by_type: {
            quark: [
              { note: "Q1", url: "https://pan.quark.cn/s/q1" },
              { note: "Q2", url: "https://pan.quark.cn/s/q2" },
              { note: "Q3", url: "https://pan.quark.cn/s/q3" },
            ],
            baidu: [
              { note: "B1", url: "https://pan.baidu.com/s/b1" },
              { note: "B2", url: "https://pan.baidu.com/s/b2" },
            ],
            "123": [{ note: "N1", url: "https://www.123pan.com/s/n1" }],
          },
        },
      },
      headers: {},
    });

    const results = await pansouProvider.search({
      keyword: "测试",
      config: baseConfig({ count: 4 }),
      timeoutMs: 5000,
    });

    // 数字型键（123）在 JS 对象里排在最前，随后按类型轮流各取一条
    expect(results.map((item) => item.title)).toEqual(["N1", "Q1", "B1", "Q2"]);

    const request = mockedAxios.mock.calls[0]![0];
    const cloudTypes = request.data.cloud_types as string[];
    expect(cloudTypes).toEqual(
      expect.arrayContaining([
        "quark",
        "baidu",
        "aliyun",
        "115",
        "123",
        "tianyi",
        "xunlei",
        "guangya",
      ]),
    );
    expect(cloudTypes).not.toContain("magnet");
    expect(request.data.src).toBe("all");
    expect(request.data.res).toBe("merged_by_type");
  });

  it("达到上限后停止，并跳过缺少标题或链接的条目", async () => {
    mockedAxios.mockResolvedValue({
      status: 200,
      data: {
        data: {
          merged_by_type: {
            quark: [
              { note: "Q1", url: "https://pan.quark.cn/s/q1" },
              { note: "无链接" },
            ],
            baidu: [
              { note: "B1", url: "https://pan.baidu.com/s/b1" },
              { note: "B2", url: "https://pan.baidu.com/s/b2" },
            ],
          },
        },
      },
      headers: {},
    });

    const results = await pansouProvider.search({
      keyword: "测试",
      config: baseConfig({ count: 3 }),
      timeoutMs: 5000,
    });

    expect(results).toEqual([
      { title: "Q1", url: "https://pan.quark.cn/s/q1", image: undefined },
      { title: "B1", url: "https://pan.baidu.com/s/b1", image: undefined },
      { title: "B2", url: "https://pan.baidu.com/s/b2", image: undefined },
    ]);
  });

  it("配置令牌时使用 Bearer 鉴权", async () => {
    mockedAxios.mockResolvedValue({
      status: 200,
      data: { data: { merged_by_type: {} } },
      headers: {},
    });

    await pansouProvider.search({
      keyword: "测试",
      config: baseConfig({
        fixed_params: JSON.stringify({ token: "demo-token" }),
      }),
      timeoutMs: 5000,
    });

    expect(mockedAxios.mock.calls[0]![0].headers.Authorization).toBe(
      "Bearer demo-token",
    );
  });
});
