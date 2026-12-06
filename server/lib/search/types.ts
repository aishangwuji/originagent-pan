/**
 * 搜索线路（第三方聚合源）的插件契约
 *
 * 一个 provider 只负责「给定关键词，返回带真实网盘链接的原始结果」，
 * 缓存、加密、结果过滤、并发控制全部由外层统一管线处理。
 */

export interface SearchConfig {
  id?: string;
  name: string;
  type: string;
  url: string;
  method?: string | null;
  headers?: string | null;
  fixed_params?: string | null;
  field_map?: string | null;
  count?: number | null;
  html_item?: string | null;
  html_title?: string | null;
  html_url?: number | null;
  html_type?: string | null;
  html_url2?: string | null;
}

export interface SearchContext {
  keyword: string;
  config: SearchConfig;
  /** 客户端断开 / 超时取消时触发 */
  signal?: AbortSignal;
  /** 单条线路的总超时 */
  timeoutMs: number;
  /**
   * 机器对机器接口要求直接拿到可用链接时置为 true：
   * 跳过延迟换链预算，全部预换链后再返回。
   */
  eagerResolve?: boolean;
}

export interface RawSearchResult {
  title: string;
  /** 必须是真实网盘分享链接，后续由管线识别类型并加密 */
  url: string;
  image?: string;
}

/**
 * 内部标签：描述这条线路交付链接的方式。
 *
 * - direct：搜索结果本身就是网盘直链（聚合索引、网页抓取）
 * - resolve：需要二次换链，链接可能来自对方转存后的临时分享
 * - unknown：历史缓存或无法判断
 *
 * 只参与缓存、归档与复检策略，不对外展示。
 */
export type LinkMode = "direct" | "resolve" | "unknown";

/** json：后台按通用接口字段渲染；html：按爬虫选择器字段渲染 */
export type ProviderConfigMode = "json" | "html";

export interface ProviderMeta {
  key: string;
  label: string;
  description: string;
  configMode: ProviderConfigMode;
}

export interface SearchProvider {
  meta: ProviderMeta;
  search(ctx: SearchContext): Promise<RawSearchResult[]>;
}
