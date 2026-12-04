import { beforeEach, describe, expect, it, vi } from "vitest";

// 换链结果缓存放内存，避免测试触达 ioredis
const { resolveCache } = vi.hoisted(() => ({
  resolveCache: new Map<string, unknown>(),
}));

vi.mock("#server/lib/redis", () => ({
  getRedisCache: vi.fn(async (key: string) => resolveCache.get(key) ?? null),
  setRedisCache: vi.fn(async (key: string, value: unknown) => {
    resolveCache.set(key, value);
  }),
}));
vi.mock("axios", () => ({ default: vi.fn() }));
// 避免测试加载 prisma 等无关依赖
vi.mock("#server/utils/source", () => ({
  getRandomUA: () => "test-agent",
  getRandomIp: () => "1.2.3.4",
  removeUrlsStrict: (value: string) => value,
  limitUnicodeString: (value: string) => value,
}));

import axios from "axios";
import { apiProvider } from "./api";
import type { SearchConfig } from "../types";

const mockedAxios = axios as unknown as ReturnType<typeof vi.fn>;

const baseConfig = (overrides: Partial<SearchConfig> = {}): SearchConfig => ({
  name: "demo",
  type: "api",
  url: "https://demo.test/search?q={keyword}",
  method: "GET",
  headers: "{}",
  count: 10,
  fixed_params: "{}",
  field_map: "{}",
  ...overrides,
});

describe("api 线路：通用 JSON 接口", () => {
  beforeEach(() => {
    mockedAxios.mockReset();
    resolveCache.clear();
    vi.unstubAllGlobals();
    delete process.env.DEMO_API_TOKEN;
  });

  it("按字段映射取列表，控制项不会发给第三方", async () => {
    mockedAxios.mockResolvedValue({
      status: 200,
      data: { data: [{ name: "电影A", id: "a" }, { name: "电影B", id: "b" }] },
      headers: {},
    });

    const config = baseConfig({
      field_map: JSON.stringify({
        list_path: "data",
        fields: { title: "name", url: "id" },
      }),
      fixed_params: JSON.stringify({ page: 2 }),
    });

    const results = await apiProvider.search({
      keyword: "凡人",
      config,
      timeoutMs: 5000,
    });

    expect(results).toEqual([
      { title: "电影A", url: "a" },
      { title: "电影B", url: "b" },
    ]);

    const call = mockedAxios.mock.calls[0]![0];
    expect(call.params).toEqual({ page: 2 });
    expect(call.url).toBe("https://demo.test/search?q=凡人");
  });

  it("支持 ${ENV} 形式的凭证引用，缺失时快速报错", async () => {
    process.env.DEMO_API_TOKEN = "secret";

    mockedAxios.mockResolvedValue({
      status: 200,
      data: { data: [] },
      headers: {},
    });

    const config = baseConfig({
      headers: JSON.stringify({ Authorization: "Bearer ${DEMO_API_TOKEN}" }),
      field_map: JSON.stringify({
        list_path: "data",
        fields: { title: "name", url: "url" },
      }),
    });

    await apiProvider.search({ keyword: "x", config, timeoutMs: 5000 });
    expect(mockedAxios.mock.calls[0]![0].headers.Authorization).toBe(
      "Bearer secret",
    );

    delete process.env.DEMO_API_TOKEN;
    await expect(
      apiProvider.search({ keyword: "x", config, timeoutMs: 5000 }),
    ).rejects.toThrow(/缺少环境变量/);
  });

  it("配置 resolve 后逐条把占位串换成真实网盘链接", async () => {
    mockedAxios.mockImplementation(async (options: any) => {
      if (String(options.url).includes("/search")) {
        return {
          status: 200,
          data: { data: [{ name: "A", id: "id-A" }, { name: "B", id: "id-B" }] },
          headers: {},
        };
      }
      const body =
        typeof options.data === "string" ? JSON.parse(options.data) : options.data;
      return {
        status: 200,
        data: { url: `https://pan.quark.cn/s/${body.id}` },
        headers: {},
      };
    });

    const config = baseConfig({
      fixed_params: JSON.stringify({
        resolve: {
          url: "https://demo.test/resolve",
          method: "POST",
          body: { id: "{item.id}" },
          result_path: "url",
        },
      }),
      field_map: JSON.stringify({
        list_path: "data",
        fields: { title: "name", url: "id" },
      }),
    });

    const results = await apiProvider.search({
      keyword: "x",
      config,
      timeoutMs: 5000,
    });

    expect(results.map((item) => item.url)).toEqual([
      "https://pan.quark.cn/s/id-A",
      "https://pan.quark.cn/s/id-B",
    ]);
    // 第二次开始都是换链接口，且带上了原始条目的 id
    expect(mockedAxios.mock.calls[1]![0].data).toEqual({ id: "id-A" });
  });

  it("已是网盘链接的结果不会重复换链", async () => {
    mockedAxios.mockResolvedValue({
      status: 200,
      data: {
        data: [{ name: "A", url: "https://pan.quark.cn/s/already" }],
      },
      headers: {},
    });

    const config = baseConfig({
      fixed_params: JSON.stringify({
        resolve: { url: "https://demo.test/resolve" },
      }),
      field_map: JSON.stringify({
        list_path: "data",
        fields: { title: "name", url: "url" },
      }),
    });

    const results = await apiProvider.search({
      keyword: "x",
      config,
      timeoutMs: 5000,
    });

    expect(results).toEqual([
      { title: "A", url: "https://pan.quark.cn/s/already" },
    ]);
    expect(mockedAxios).toHaveBeenCalledTimes(1);
  });

  it("429 触发线路冷却，后续请求快速失败", async () => {
    mockedAxios.mockResolvedValue({
      status: 429,
      data: { retryAfter: 30 },
      headers: {},
    });

    const config = baseConfig({ url: "https://rate.test/search?q={keyword}" });

    await expect(
      apiProvider.search({ keyword: "x", config, timeoutMs: 5000 }),
    ).rejects.toThrow(/限流/);

    await expect(
      apiProvider.search({ keyword: "x", config, timeoutMs: 5000 }),
    ).rejects.toThrow(/冷却/);
  });
});

describe("api 线路：SSE 接口", () => {
  beforeEach(() => {
    mockedAxios.mockReset();
    resolveCache.clear();
    vi.unstubAllGlobals();
    delete process.env.DEMO_API_TOKEN;
  });

  it("解析 result 事件，并对每条结果二次换链", async () => {
    const sse = [
      'data: {"type":"start","keyword":"后会有期"}',
      "",
      'data: {"type":"result","data":{"title":"A","url":"token-A"}}',
      "",
      'data: {"type":"result","data":{"title":"B","url":"token-B"}}',
      "",
      'data: {"type":"done"}',
      "",
    ].join("\n");

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(sse, {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      })),
    );

    mockedAxios.mockImplementation(async (options: any) => {
      const body =
        typeof options.data === "string" ? JSON.parse(options.data) : options.data;
      return {
        status: 200,
        data: { url: `https://pan.quark.cn/s/${body.url}` },
        headers: {},
      };
    });

    const config = baseConfig({
      url: "https://sse.test/search?q={keyword}",
      fixed_params: JSON.stringify({
        response_mode: "sse",
        sse: { idle_timeout_ms: 100 },
        resolve: {
          url: "https://sse.test/resolve",
          method: "POST",
          body: { url: "{item.url}" },
          result_path: "url",
        },
      }),
      field_map: JSON.stringify({
        fields: { title: "title", url: "url" },
      }),
    });

    const results = await apiProvider.search({
      keyword: "后会有期",
      config,
      timeoutMs: 5000,
    });

    expect(results.map((item) => item.url)).toEqual([
      "https://pan.quark.cn/s/token-A",
      "https://pan.quark.cn/s/token-B",
    ]);
  });
});
