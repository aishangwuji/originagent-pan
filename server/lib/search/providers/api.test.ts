import { beforeEach, describe, expect, it, vi } from "vitest";

// 换链结果缓存放内存，避免测试触达 ioredis
const { resolveCache, deferRate } = vi.hoisted(() => ({
  resolveCache: new Map<string, unknown>(),
  deferRate: { count: 1 },
}));

vi.mock("#server/lib/redis", () => ({
  getRedisCache: vi.fn(async (key: string) => resolveCache.get(key) ?? null),
  setRedisCache: vi.fn(async (key: string, value: unknown) => {
    resolveCache.set(key, value);
  }),
  getRedis: vi.fn(async () => ({
    incr: vi.fn(async () => deferRate.count),
    expire: vi.fn(async () => 1),
  })),
}));
const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    apiList: { findUnique: vi.fn() },
  },
}));
vi.mock("#server/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("axios", () => ({ default: vi.fn() }));
// 避免测试加载 prisma 等无关依赖
vi.mock("#server/utils/source", () => ({
  getRandomUA: () => "test-agent",
  getRandomIp: () => "1.2.3.4",
  removeUrlsStrict: (value: string) => value,
  limitUnicodeString: (value: string) => value,
}));

import axios from "axios";
import {
  apiProvider,
  isDeferredSearchUrl,
  resolveDeferredSearchUrl,
} from "./api";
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
    deferRate.count = 1;
    prismaMock.apiList.findUnique.mockReset();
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

  it("配置 max_resolve 后只预换前 N 条，其余点击时再换", async () => {
    const rawItems = Array.from({ length: 5 }, (_, i) => ({
      name: `片${i + 1}`,
      id: `id-${i + 1}`,
    }));
    mockedAxios.mockImplementation(async (options: any) => {
      if (String(options.url).includes("/search")) {
        return { status: 200, data: { data: rawItems }, headers: {} };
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
      id: "line-defer",
      count: 5,
      fixed_params: JSON.stringify({
        max_resolve: 2,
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
      keyword: "测试",
      config,
      timeoutMs: 5000,
    });

    expect(results).toHaveLength(5);
    expect(results.slice(0, 2).map((item) => item.url)).toEqual([
      "https://pan.quark.cn/s/id-1",
      "https://pan.quark.cn/s/id-2",
    ]);
    for (const item of results.slice(2)) {
      expect(isDeferredSearchUrl(item.url)).toBe(true);
    }
    // 搜索 1 次 + 预换链 2 次；其余留到点击时再打第三方
    expect(mockedAxios).toHaveBeenCalledTimes(3);

    prismaMock.apiList.findUnique.mockResolvedValue({
      id: "line-defer",
      name: "demo",
      type: "api",
      url: "https://demo.test/search?q={keyword}",
      status: 1,
      fixed_params: config.fixed_params,
    });

    const before = mockedAxios.mock.calls.length;
    const resolved = await resolveDeferredSearchUrl(results[2]!.url);
    expect(resolved?.url).toBe("https://pan.quark.cn/s/id-3");
    expect(resolved?.keyword).toBe("测试");
    expect(resolved?.source).toBe("demo");
    expect(mockedAxios.mock.calls.length).toBe(before + 1);

    // 重复点击直接回放已换好的结果，不再消耗第三方额度
    const again = await resolveDeferredSearchUrl(results[2]!.url);
    expect(again?.url).toBe("https://pan.quark.cn/s/id-3");
    expect(mockedAxios.mock.calls.length).toBe(before + 1);

    // 上下文过期或伪造的 token 返回 null，由接口转成“请重新搜索”
    await expect(
      resolveDeferredSearchUrl(`defer:${"a".repeat(40)}`),
    ).resolves.toBeNull();
  });

  it("点击换链超过线路每分钟预算时快速拒绝", async () => {
    mockedAxios.mockImplementation(async (options: any) => {
      if (String(options.url).includes("/search")) {
        return {
          status: 200,
          data: { data: [{ name: "A", id: "id-A" }] },
          headers: {},
        };
      }
      return {
        status: 200,
        data: { url: "https://pan.quark.cn/s/id-A" },
        headers: {},
      };
    });

    const config = baseConfig({
      id: "line-budget",
      count: 1,
      fixed_params: JSON.stringify({
        max_resolve: 0,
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
      keyword: "预算",
      config,
      timeoutMs: 5000,
    });
    // 预算为 0 时全部延迟，搜索阶段不产生任何换链请求
    expect(isDeferredSearchUrl(results[0]!.url)).toBe(true);
    expect(mockedAxios).toHaveBeenCalledTimes(1);

    prismaMock.apiList.findUnique.mockResolvedValue({
      id: "line-budget",
      name: "demo",
      type: "api",
      url: "https://demo.test/search?q={keyword}",
      status: 1,
      fixed_params: config.fixed_params,
    });
    deferRate.count = 31;

    await expect(
      resolveDeferredSearchUrl(results[0]!.url),
    ).rejects.toThrow(/过于频繁/);
    expect(mockedAxios).toHaveBeenCalledTimes(1);
  });

  it("机器调用要求直接拿链接时不产生延迟占位", async () => {
    mockedAxios.mockImplementation(async (options: any) => {
      if (String(options.url).includes("/search")) {
        return {
          status: 200,
          data: { data: [{ name: "A", id: "id-A" }] },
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
      id: "line-internal",
      count: 1,
      fixed_params: JSON.stringify({
        max_resolve: 0,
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
      keyword: "内部",
      config,
      timeoutMs: 5000,
      eagerResolve: true,
    });

    expect(results).toEqual([
      { title: "A", url: "https://pan.quark.cn/s/id-A" },
    ]);
    expect(mockedAxios).toHaveBeenCalledTimes(2);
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

  it("兼容无 type 字段的 SSE：整帧即结果，按任务轮询换链", async () => {
    const sse = [
      ": connected",
      "",
      'data: {"title":"A","url":"/token/A","is_type":0}',
      "",
      'data: {"title":"B","url":"/token/B","is_type":0}',
      "",
      "data: [DONE]",
      "",
    ].join("\n");

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(sse, {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      })),
    );

    const pollCount = new Map<string, number>();
    mockedAxios.mockImplementation(async (options: any) => {
      if (String(options.url).includes("/save_url_status")) {
        const taskId = String(options.params?.task_id || "");
        const count = (pollCount.get(taskId) || 0) + 1;
        pollCount.set(taskId, count);
        return count < 2
          ? { status: 200, data: { data: { status: "processing" } }, headers: {} }
          : {
              status: 200,
              data: {
                data: { status: "success", url: `https://pan.quark.cn/s/${taskId}` },
              },
              headers: {},
            };
      }
      const body =
        typeof options.data === "string" ? JSON.parse(options.data) : options.data;
      return {
        status: 200,
        data: { data: { task_id: body.url, status: "processing" } },
        headers: {},
      };
    });

    const config = baseConfig({
      url: "https://sse.test/api/other/web_search",
      fixed_params: JSON.stringify({
        title: "{keyword}",
        is_type: 0,
        response_mode: "sse",
        sse: { item_path: "", event_value: "", done_event: "", idle_timeout_ms: 100 },
        resolve: {
          url: "https://sse.test/api/other/save_url",
          method: "POST",
          body: { url: "{item.url}", title: "{item.title}" },
          encode_fields: ["url"],
          result_path: "data.url",
          poll: {
            url: "https://sse.test/api/other/save_url_status",
            params: { task_id: "{task_id}" },
            interval_ms: 200,
            timeout_ms: 3000,
          },
        },
      }),
      field_map: "{}",
    });

    const results = await apiProvider.search({
      keyword: "凡人修仙传",
      config,
      timeoutMs: 8000,
    });

    expect(results.map((item) => item.url)).toEqual([
      "https://pan.quark.cn/s/%2Ftoken%2FA",
      "https://pan.quark.cn/s/%2Ftoken%2FB",
    ]);

    // 提交体里的占位串按 encode_fields 做了整体转义
    const submit = mockedAxios.mock.calls.find((call: any[]) =>
      String(call[0]?.url).includes("/save_url"),
    )![0];
    expect(submit.data).toEqual({ url: "%2Ftoken%2FA", title: "A" });
    expect(submit.params).toBeUndefined();
    // 搜索参数只发送 title 与 is_type，控制项不下发
    const searchFetch = (globalThis.fetch as any).mock.calls[0][0];
    expect(String(searchFetch)).toContain("title=%E5%87%A1%E4%BA%BA%E4%BF%AE%E4%BB%99%E4%BC%A0");
    expect(String(searchFetch)).toContain("is_type=0");
  });

  it("换链任务失败时丢弃该条结果，不影响其他条目", async () => {
    const sse = [
      'data: {"title":"A","url":"/token/A"}',
      "",
      'data: {"title":"B","url":"/token/B"}',
      "",
      "data: [DONE]",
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
      if (String(options.url).includes("/save_url_status")) {
        const taskId = String(options.params?.task_id || "");
        const failed = taskId === "/token/A";
        return {
          status: 200,
          data: {
            data: failed
              ? { status: "failed", message: "资源已被取消" }
              : { status: "success", url: "https://pan.quark.cn/s/ok" },
          },
          headers: {},
        };
      }
      const body =
        typeof options.data === "string" ? JSON.parse(options.data) : options.data;
      return {
        status: 200,
        data: { data: { task_id: body.url } },
        headers: {},
      };
    });

    const config = baseConfig({
      url: "https://sse.test/api/other/web_search",
      fixed_params: JSON.stringify({
        response_mode: "sse",
        sse: { item_path: "", event_value: "", done_event: "", idle_timeout_ms: 100 },
        resolve: {
          url: "https://sse.test/api/other/save_url",
          body: { url: "{item.url}" },
          result_path: "data.url",
          poll: {
            url: "https://sse.test/api/other/save_url_status",
            params: { task_id: "{task_id}" },
            interval_ms: 200,
            timeout_ms: 2000,
          },
        },
      }),
      field_map: "{}",
    });

    const results = await apiProvider.search({
      keyword: "x",
      config,
      timeoutMs: 8000,
    });

    expect(results).toEqual([
      { title: "B", url: "https://pan.quark.cn/s/ok" },
    ]);
  });
});

describe("api 线路：会话握手与事件名", () => {
  beforeEach(() => {
    mockedAxios.mockReset();
    resolveCache.clear();
    vi.unstubAllGlobals();
  });

  it("先握手拿 cookie，再带着同一份 cookie 搜索与换链", async () => {
    const sse = [
      "event: meta",
      'data: {"code":0,"data":{"line_count":1}}',
      "",
      "event: item",
      'data: {"title":"喜羊羊","url":"ENCRYPTED_A","disk_type":"baidu"}',
      "",
      "event: item_check",
      'data: {"item_id":"x","valid":true}',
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
      if (String(options.url).includes("/api/search/session")) {
        return {
          status: 200,
          data: { success: true },
          headers: {
            "set-cookie": [
              "search_token=tok-123; Path=/; Max-Age=600; HttpOnly",
              "search_device_id=dev-456; Path=/; Max-Age=2592000",
            ],
          },
        };
      }
      const body =
        typeof options.data === "string" ? JSON.parse(options.data) : options.data;
      return {
        status: 200,
        data: {
          success: true,
          data: { share_url: `https://pan.baidu.com/s/${body.link}` },
        },
        headers: {},
      };
    });

    const config = baseConfig({
      url: "https://sse.test/api/search/stream",
      fixed_params: JSON.stringify({
        keyword: "{keyword}",
        type: "all",
        response_mode: "sse",
        session: {
          url: "https://sse.test/api/search/session",
          cookies: ["search_token", "search_device_id"],
        },
        sse: {
          item_path: "",
          event_path: "type",
          event_value: "",
          done_event: "done",
          event_names: ["item"],
          idle_timeout_ms: 100,
        },
        resolve: {
          url: "https://sse.test/api/transfer",
          method: "POST",
          body: { link: "{item.url}", type: "{item.disk_type}" },
          result_path: "data.share_url",
        },
      }),
      field_map: "{}",
    });

    const results = await apiProvider.search({
      keyword: "喜羊羊",
      config,
      timeoutMs: 8000,
    });

    expect(results).toEqual([
      { title: "喜羊羊", url: "https://pan.baidu.com/s/ENCRYPTED_A" },
    ]);

    // 会话接口只握手一次，cookie 拼装成标准请求头
    const sessionCall = mockedAxios.mock.calls.find((call: any[]) =>
      String(call[0]?.url).includes("/api/search/session"),
    )![0];
    expect(sessionCall.headers["X-Requested-With"]).toBe("XMLHttpRequest");

    // 搜索请求带上了 cookie
    const searchCall = (globalThis.fetch as any).mock.calls[0][1];
    expect(searchCall.headers.Cookie).toBe(
      "search_token=tok-123; search_device_id=dev-456",
    );

    // 换链请求复用同一份 cookie
    const transferCall = mockedAxios.mock.calls.find((call: any[]) =>
      String(call[0]?.url).includes("/api/transfer"),
    )![0];
    expect(transferCall.headers.Cookie).toBe(
      "search_token=tok-123; search_device_id=dev-456",
    );
  });

  it("会话握手失败时仍继续搜索（不因握手阻断整条线路）", async () => {
    const sse = [
      "event: item",
      'data: {"title":"A","url":"https://pan.quark.cn/s/plain"}',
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
      if (String(options.url).includes("/api/search/session")) {
        return { status: 500, data: {}, headers: {} };
      }
      return { status: 200, data: {}, headers: {} };
    });

    const config = baseConfig({
      url: "https://sse.test/api/search/stream",
      fixed_params: JSON.stringify({
        response_mode: "sse",
        session: { url: "https://sse.test/api/search/session" },
        sse: {
          item_path: "",
          event_path: "type",
          event_value: "",
          done_event: "done",
          event_names: ["item"],
          idle_timeout_ms: 100,
        },
      }),
      field_map: "{}",
    });

    const results = await apiProvider.search({
      keyword: "x",
      config,
      timeoutMs: 5000,
    });

    expect(results).toEqual([
      { title: "A", url: "https://pan.quark.cn/s/plain" },
    ]);
  });
});
