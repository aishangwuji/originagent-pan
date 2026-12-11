/**
 * 可签发的开放 API 作用域清单（后台签发页面渲染用）。
 */
import {
  OPEN_API_SCOPES,
  OPEN_API_SCOPE_LABELS,
  type OpenApiScope,
} from "#server/lib/openapi/scopes";

export default defineEventHandler(() => ({
  data: OPEN_API_SCOPES.map((scope: OpenApiScope) => ({
    scope,
    label: OPEN_API_SCOPE_LABELS[scope],
  })),
}));
