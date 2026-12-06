/**
 * Agent 运维接口的作用域定义。
 *
 * 只允许这里列出的值；后台签发令牌时按管理员勾选写入数据库。
 * 任何新增作用域都必须同步更新此处与端点目录，避免出现「库里有、代码不认」的漂移。
 */

export const OPS_SCOPES = [
  "status:read",
  "search:read",
  "search:write",
  "feedback:read",
  "feedback:write",
  "music:read",
  "music:write",
  "announcement:read",
  "announcement:write",
  "ops:trigger",
  "audit:read",
] as const;

export type OpsScope = (typeof OPS_SCOPES)[number];

export const OPS_SCOPE_LABELS: Record<OpsScope, string> = {
  "status:read": "读取状态概览与线路指标",
  "search:read": "读取搜索线路与搜索存档",
  "search:write": "启停搜索线路、处置搜索存档",
  "feedback:read": "读取用户反馈",
  "feedback:write": "处理用户反馈",
  "music:read": "读取音乐内容",
  "music:write": "启停音乐内容",
  "announcement:read": "读取公告",
  "announcement:write": "上线 / 归档公告",
  "ops:trigger": "触发线路实测、缓存清理、索引重建、归档复检",
  "audit:read": "读取本令牌自身的调用审计",
};

export const isOpsScope = (value: unknown): value is OpsScope =>
  typeof value === "string" && (OPS_SCOPES as readonly string[]).includes(value);
