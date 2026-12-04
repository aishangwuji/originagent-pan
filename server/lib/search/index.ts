/**
 * 搜索线路统一入口
 *
 * 外部只需要 import { runProviderSearch, listProviders, hasProvider }。
 * 注意：本模块会触发 providers 的注册副作用，请勿绕过它直接 import registry。
 */
import "./providers";
import { getProvider } from "./registry";
import { getStorageType } from "#shared/utils";
import type { RawSearchResult, SearchConfig } from "./types";

export {
  getProvider,
  hasProvider,
  listProviders,
  listProviderKeys,
  registerProvider,
} from "./registry";
export type {
  ProviderMeta,
  RawSearchResult,
  SearchConfig,
  SearchContext,
  SearchProvider,
} from "./types";

export interface ProviderSearchResult extends RawSearchResult {
  source: string;
  type: string;
}

export interface RunSearchOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

/**
 * 执行一条线路的搜索：
 * 选 provider → 取原始结果 → 补 source / 网盘类型。
 * 缓存、加密、结果过滤由 webSearch 层负责。
 */
export const runProviderSearch = async (
  config: SearchConfig,
  keyword: string,
  options: RunSearchOptions = {},
): Promise<ProviderSearchResult[]> => {
  if (!config?.url) throw new Error("地址不能为空");

  const term = String(keyword || "").trim();
  if (!term) return [];

  const provider = getProvider(config.type);
  const raw = await provider.search({
    keyword: term,
    config,
    signal: options.signal,
    timeoutMs: options.timeoutMs ?? 30_000,
  });

  const count = Math.max(1, Number(config.count) || 10);
  return raw.slice(0, count).map((item) => ({
    ...item,
    source: config.name,
    type: getStorageType(item.url),
  }));
};
