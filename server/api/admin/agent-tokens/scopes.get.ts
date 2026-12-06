/**
 * 可选的 Agent 作用域清单（后台签发页面渲染用）。
 */
import {
  OPS_SCOPES,
  OPS_SCOPE_LABELS,
  type OpsScope,
} from "#server/lib/ops/scopes";

export default defineEventHandler(() => ({
  data: OPS_SCOPES.map((scope: OpsScope) => ({
    scope,
    label: OPS_SCOPE_LABELS[scope],
  })),
}));
