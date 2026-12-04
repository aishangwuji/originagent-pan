import { ALL_PROVIDERS } from "./providers";
import type { ProviderMeta, SearchProvider } from "./types";

const registry = new Map<string, SearchProvider>();

/** 注册一个线路类型；key 全局唯一，重复注册直接报错 */
export const registerProvider = (provider: SearchProvider): void => {
  const key = provider.meta.key.trim().toLowerCase();
  if (!key) throw new Error("搜索线路类型 key 不能为空");
  if (registry.has(key)) {
    throw new Error(`搜索线路类型重复注册：${key}`);
  }
  registry.set(key, provider);
};

// 由注册表显式引用 providers，普通「仅副作用导入」在生产构建里会被摇树掉
for (const provider of ALL_PROVIDERS) {
  registerProvider(provider);
}

/** 按 key 取 provider；未知类型回落到通用 API 线路，兼容历史配置 */
export const getProvider = (key?: string | null): SearchProvider => {
  const normalized = String(key || "").trim().toLowerCase();
  const provider = registry.get(normalized) || registry.get("api");
  if (!provider) {
    throw new Error("搜索线路注册表为空，请检查 providers 是否已加载");
  }
  return provider;
};

export const hasProvider = (key?: string | null): boolean =>
  registry.has(String(key || "").trim().toLowerCase());

export const listProviders = (): ProviderMeta[] =>
  Array.from(registry.values()).map((provider) => provider.meta);

export const listProviderKeys = (): string[] =>
  Array.from(registry.keys());
