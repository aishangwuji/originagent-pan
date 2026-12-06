/**
 * 搜索线路统一入口
 *
 * 外部只需要 import { runProviderSearch, listProviders, hasProvider }。
 * 内置线路的注册由 registry 自己完成，请勿绕过本模块直接 import registry。
 */
import { getProvider } from "./registry";
import { getStorageType } from "#shared/utils";
import { parseJsonObject } from "./mapping";
import type { RawSearchResult, SearchConfig, LinkMode } from "./types";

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
  LinkMode,
} from "./types";

export interface ProviderSearchResult extends RawSearchResult {
  source: string;
  type: string;
  /** 内部标签，不对外返回 */
  mode: LinkMode;
}

/**
 * 判断线路的链接交付方式（内部标签）。
 *
 * 聚合类与网页抓取直接给出网盘链接；通用 API 只要配置了二次换链，
 * 就按 resolve 处理——宁可保守缩短归档寿命，也不把临时链接当长期资产。
 */
export const resolveLinkMode = (config: SearchConfig): LinkMode => {
  const type = String(config.type || "").trim().toLowerCase();
  if (type === "pansou" || type === "html") return "direct";

  const fixed = parseJsonObject(config.fixed_params);
  return fixed.resolve ? "resolve" : "direct";
};

export interface RunSearchOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  /** 机器对机器接口：跳过延迟换链，直接返回全部真实链接 */
  eagerResolve?: boolean;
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
    eagerResolve: options.eagerResolve,
  });

  const count = Math.max(1, Number(config.count) || 10);
  const mode = resolveLinkMode(config);
  return raw.slice(0, count).map((item) => ({
    ...item,
    source: config.name,
    type: getStorageType(item.url),
    mode,
  }));
};
