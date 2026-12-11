---
covered_paths:
  - server/api/open/v1
  - server/api/admin/api-tenants
  - server/lib/openapi
  - server/lib/source-search.ts
  - server/lib/source-check.ts
  - server/api/source/search.get.ts
  - server/api/source/check.ts
  - app/pages/admin/api-tenants.vue
  - prisma/schema.prisma
last_verified_commit: 5de370be97cd77e65defa74629abec7bf558ff6c
---

# 租户开放搜索 API

## 1. 业务全景

北搜从「公开站点」扩展出「对租户提供搜索能力」的第二条业务线。租户是外部付费/签约客户，ALLAPI 是其中一个聚合方。

核心实体与状态机：

| 实体 | 关键字段 | 状态 |
|---|---|---|
| `ApiTenant` | name / contact / status | `1 启用`、`0 停用`；停用立即阻断其下所有 Key |
| `ApiTenantKey` | keyPrefix / keyHash / keySalt / scopes / dailyQuota / rateLimit / expiresAt / revokedAt | `active`、`expired`、`revoked` |
| `ApiRequestLog` | keyId / tenantId / action / statusCode / durationMs / resultCount / ipHash | 只追加 |

参与者与权限边界：

- 平台管理员：在后台「租户 API」创建租户、签发/吊销 Key、启停租户；接口在 `/api/admin/api-tenants/**`，由后台会话保护。
- 租户：只持有 `nsk_*` Bearer Token，只能调用 `/api/open/v1/**` 中作用域允许的动作。
- 公开站点访客：仍走 `/api/source/*`，不受租户 Token 影响。
- ALLAPI：租户之一，用服务端凭证 `api_base + api_token` 调用本 API。

关键流程：

1. 管理员建租户 → 签发 Key（明文只返回一次）。
2. 租户调用 `search`，拿到 `items[].id`（不含下载链接）。
3. 租户挑一个 id 调用 `resolve`，服务端复用 `transferShareUrl` 转存并返回新分享链接。
4. 可选 `check` 批量检测链接、`meta` 读取分类/热搜词/网盘类型。
5. 每次已识别 Key 的调用写 `ApiRequestLog`；限速与每日配额分别在 Redis/进程内计数。

## 2. 入口

| 路径 | 作用域 | 说明 |
|---|---|---|
| `POST /api/open/v1/search` | `search:read` | 复用 `source-search.searchSources`，最多 50 条/页 |
| `POST /api/open/v1/resolve` | `resolve:read` | 复用 `source/geturl.transferShareUrl`，跳过人机验证与 IP 日限 |
| `POST /api/open/v1/check` | `check:read` | 复用 `source-check.checkSourceLinks` |
| `GET /api/open/v1/meta` | `meta:read` | 分类、热搜词、网盘类型 |

## 3. 关键不变量

- `Authorization` 只接受 `Bearer nsk_...`；与后台会话、`token_...` Agent 令牌互不通用。
- Key 明文不落库；比较用恒定时间；查无记录与哈希不匹配同一文案。
- `dailyQuota=0` / `rateLimit=0` 表示不限；超限 429 并带 `Retry-After`。
- 开放 API 不返回原始 `Source.url`；必须先 `search` 再 `resolve`。
- 换链是高成本动作，配额与限速按 Key 统计；同一资源并发换链在进程内合并。
- 响应信封固定 `{success,data,meta}` / `{success,error{code,message}}`。

## 4. 边界与未开放

- `tree`（目录递归）与 `web_search`（聚合网络检索）、`ai-search` 暂未开放给租户；原因与评估见 `techdebt/open-api-v1-scope.md`。
- 后台页面只展示 Key 的最后使用时间，不提供调用流水查询页；流水表已落库，后续可加。
- 现有站点搜索/检测接口在提取共享核心后行为保持不变；`source/search.get.ts` 只保留缓存包装。
