/**
 * 搜索线路在 Agent 接口里的视图与配置映射。
 *
 * 列表/详情只返回排查所需字段，绝不返回 headers / fixed_params / field_map，
 * 避免第三方令牌或换链凭据随 Agent 调用外泄。
 */
import type { SearchConfig } from "#server/lib/search/types";

export interface LineRow {
  id: string;
  name: string;
  type: string;
  url: string;
  method: string | null;
  count: number;
  weight: number;
  status: number;
  createdAt: Date;
  updatedAt: Date | null;
}

export const toLineView = (row: LineRow) => ({
  id: row.id,
  name: row.name,
  type: row.type,
  url: row.url,
  method: row.method || "GET",
  count: row.count,
  weight: row.weight,
  status: row.status,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt ? row.updatedAt.toISOString() : null,
});

export const LINE_VIEW_SELECT = {
  id: true,
  name: true,
  type: true,
  url: true,
  method: true,
  count: true,
  weight: true,
  status: true,
  createdAt: true,
  updatedAt: true,
} as const;

export interface FullLineRow extends LineRow {
  headers: string;
  fixed_params: string;
  field_map: string;
  html_item: string;
  html_title: string;
  html_url: number;
  html_type: string;
  html_url2: string;
}

/** 把数据库行还原成搜索管线需要的配置（仅服务端内部使用）。 */
export const toSearchConfig = (row: FullLineRow): SearchConfig => ({
  id: row.id,
  name: row.name,
  type: row.type,
  url: row.url,
  method: row.method,
  headers: row.headers,
  fixed_params: row.fixed_params,
  field_map: row.field_map,
  count: row.count,
  html_item: row.html_item,
  html_title: row.html_title,
  html_url: row.html_url,
  html_type: row.html_type,
  html_url2: row.html_url2,
});
