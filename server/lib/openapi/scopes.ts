/**
 * 开放搜索 API 的细粒度作用域。
 *
 * 这些值会写进数据库、出现在后台签发页面和 JWT 无关的 Bearer Token 请求中，
 * 因此是稳定契约：新增只能追加，不能改名或删除。
 */

export const OPEN_API_SCOPES = [
  "search:read",
  "resolve:read",
  "check:read",
  "meta:read",
] as const;

export type OpenApiScope = (typeof OPEN_API_SCOPES)[number];

export const OPEN_API_SCOPE_LABELS: Record<OpenApiScope, string> = {
  "search:read": "关键词检索网盘资源",
  "resolve:read": "按资源 ID 换取可用分享链接",
  "check:read": "批量检测链接是否有效",
  "meta:read": "读取分类、热搜词与网盘类型",
};

export const OPEN_API_WILDCARD = "*";

export const isOpenApiScope = (value: unknown): value is OpenApiScope =>
  typeof value === "string" &&
  (OPEN_API_SCOPES as readonly string[]).includes(value);

/** 判断一组成员是否覆盖指定作用域；`*` 与 `scope:*` 视为全量授权。 */
export const openApiScopesAllow = (
  scopes: readonly string[],
  required: OpenApiScope,
): boolean => {
  if (scopes.length === 0) return false;
  const family = required.slice(0, required.indexOf(":") + 1) + "*";
  return scopes.some(
    (scope) =>
      scope === OPEN_API_WILDCARD || scope === family || scope === required,
  );
};
