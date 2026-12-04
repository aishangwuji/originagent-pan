import { describe, expect, it, vi } from "vitest";

// 线路注册表会连带加载各 provider，屏蔽掉外部依赖，只验证注册行为
vi.mock("#server/lib/redis", () => ({
  getRedisCache: vi.fn(async () => null),
  setRedisCache: vi.fn(async () => undefined),
}));
vi.mock("axios", () => ({ default: vi.fn() }));
// source.ts 会加载 prisma 客户端，测试里裁掉无关依赖
vi.mock("#server/utils/source", () => ({
  getRandomUA: () => "test-agent",
  getRandomIp: () => "1.2.3.4",
  removeUrlsStrict: (value: string) => value,
  limitUnicodeString: (value: string) => value,
}));

import {
  getProvider,
  hasProvider,
  listProviderKeys,
  listProviders,
} from "./index";

describe("搜索线路注册表", () => {
  it("内置线路已全部注册", () => {
    expect(listProviderKeys().sort()).toEqual(["api", "html", "pansou"]);
  });

  it("每个线路都有完整的元信息", () => {
    for (const meta of listProviders()) {
      expect(meta.key).toBeTruthy();
      expect(meta.label).toBeTruthy();
      expect(meta.description).toBeTruthy();
      expect(["json", "html"]).toContain(meta.configMode);
    }
  });

  it("公开的元数据里不出现真实第三方地址", () => {
    // 仓库是公开的，provider 元数据会直接进入仓库；真实地址只能放数据库
    expect(JSON.stringify(listProviders())).not.toMatch(/https?:\/\//);
  });

  it("按 key 取到对应实现", () => {
    expect(getProvider("api").meta.key).toBe("api");
    expect(getProvider("HTML").meta.key).toBe("html");
    expect(getProvider("pansou").meta.key).toBe("pansou");
  });

  it("未知类型回落到通用 api 线路（兼容历史配置）", () => {
    expect(getProvider("not-exist").meta.key).toBe("api");
    expect(getProvider(undefined).meta.key).toBe("api");
  });

  it("hasProvider 区分已注册与未注册", () => {
    expect(hasProvider("api")).toBe(true);
    expect(hasProvider("not-exist")).toBe(false);
  });
});
