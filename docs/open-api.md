# 北搜开放搜索 API（租户版）

北搜作为网盘搜索服务商，对签约租户开放一组受 Token 保护的 HTTP 接口。租户先在后台申请 API Token，再按「先检索、后换链」的两步流程使用：

1. `POST /api/open/v1/search` 返回资源摘要与 `id`（不直接给下载链接）；
2. 租户从结果中选择一个 `id`，调用 `POST /api/open/v1/resolve` 换取当前可用的分享链接。

ALLAPI 等聚合方在服务端保存本接口的「基础地址 + 租户 Token」，作为上游凭证使用。

---

## 0. 站内搜索接口整理

| 站内接口 | 开放 API | 关系 |
|---|---|---|
| `GET /api/source/search` | `POST /api/open/v1/search` | 共用 `server/lib/source-search.ts`；站内单页 10 条，开放 API 放宽到 50 条 |
| `POST /api/source/geturl` | `POST /api/open/v1/resolve` | 共用车库转存实现 `transferShareUrl`；开放 API 跳过人机验证与按 IP 的 10 次/天兜底限流，改由 Key 配额控制 |
| `POST /api/source/check` | `POST /api/open/v1/check` | 共用 `server/lib/source-check.ts` 与 2 小时链接状态缓存 |
| `GET /api/hotwords`、`GET /api/category` | `GET /api/open/v1/meta` | 元数据合并为一个只读接口 |
| `GET /api/source/tree` | 未开放 | 目录递归成本高，见 `techdebt/open-api-v1-scope.md` |
| `GET /api/other/web_search` | 未开放 | SSE 聚合检索，与 JSON 信封不一致 |
| `POST /api/ai-search` | 未开放 | 大模型费用与站内排队机专用资源 |

站内接口行为在提取共享核心后保持不变；开放 API 只新增鉴权、作用域、配额与响应信封。

## 1. 鉴权

```http
Authorization: Bearer nsk_<查找ID>.<密钥>
```

- Token 由管理员在后台 **租户 API** 页面签发，明文只显示一次。
- 数据库只保存查找 ID、盐与 SHA-256，不可反推明文。
- 缺少、格式错误、查无记录、哈希不匹配 → `401 unauthorized`。
- 吊销、过期、租户停用、无作用域 → `403`（`token_revoked` / `token_expired` / `tenant_disabled` / `forbidden`）。
- 所有接口必须走 HTTPS；Token 不得出现在 URL、日志或前端代码中。

## 2. 作用域

| 作用域 | 覆盖接口 |
|---|---|
| `search:read` | `POST /search` |
| `resolve:read` | `POST /resolve` |
| `check:read` | `POST /check` |
| `meta:read` | `GET /meta` |

签发时可以只勾选部分作用域；后台全选四项会存为 `*`，后续新增作用域自动覆盖。

## 3. 配额与限速

每个 Key 有两层独立限制，都在后台签发时设置：

- `dailyQuota`：每日调用总次数，`0` 表示不限；
- `rateLimit`：每分钟调用次数，`0` 表示不限。

超限返回 `429`：

| code | 场景 | 响应头 |
|---|---|---|
| `rate_limited` | 超过每分钟限速 | `Retry-After: <秒>` |
| `quota_exceeded` | 超过每日配额 | `Retry-After: 3600` |

Redis 可用时多实例共享计数；不可用时退回进程内计数，仍然会限流。

> 建议按用途拆分 Key：检索用一个、换链用一个，并把换链 Key 的每日配额调低；换链会真实消耗网盘账号额度。

## 4. 响应信封

成功：

```json
{
  "success": true,
  "data": {},
  "meta": { "action": "search", "duration_ms": 12 }
}
```

失败：

```json
{
  "success": false,
  "error": { "code": "invalid_input", "message": "缺少 title 参数" }
}
```

| HTTP | code | 说明 |
|---|---|---|
| 400 | `invalid_input` | 参数缺失、越界、未知枚举 |
| 401 | `unauthorized` | Token 缺失或无效 |
| 403 | `forbidden` / `token_*` / `tenant_disabled` | 作用域或状态不允许 |
| 404 | `not_found` | 资源不存在、已删除或换链失败 |
| 429 | `rate_limited` / `quota_exceeded` | 限速或配额用尽 |
| 502 | `upstream_error` | 网盘侧换链或检测失败 |

## 5. 检索

`POST /api/open/v1/search`

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `q` | string | 是 | 关键词，2–30 个字符 |
| `page` | integer | 否 | 页码，1–100，默认 1 |
| `page_size` | integer | 否 | 每页条数，1–50，默认 10 |
| `time` | string | 否 | `any` / `day` / `week` / `month` / `year` |
| `pan` | string | 否 | `all` / `quark` / `baidu` / `xunlei` / `uc` / `ali` / `guangya` / `139` |
| `sort` | string | 否 | `default` / `newest` / `oldest` |
| `exact` | boolean | 否 | 精确匹配 |
| `type` | string / string[] | 否 | 文件类型，如 `mp4`、`mkv`、`pdf` |
| `with_menu` | boolean | 否 | 是否返回已截断的目录树文本，默认 false |

响应 `data`：

```json
{
  "query": "三体",
  "items": [
    {
      "id": "clx...",
      "title": "三体全集",
      "pan_type": "quark",
      "category": "图书",
      "created_at": "2026-12-01T00:00:00.000Z"
    }
  ],
  "page": 1,
  "page_size": 10,
  "total": 120,
  "total_pages": 12,
  "tokens": ["三体"]
}
```

`items[].id` 是后续换链的唯一凭据，不要拿标题去匹配。

## 6. 换链

`POST /api/open/v1/resolve`

```json
{ "id": "clx..." }
```

响应 `data`：

```json
{
  "id": "clx...",
  "title": "三体全集",
  "url": "https://pan.quark.cn/s/xxxx?pwd=1234",
  "pan_type": "quark",
  "transferred": true,
  "cache": "fresh"
}
```

- `transferred=true` 表示已由北搜的网盘账号转存并生成新分享；
- `transferred=false` 表示原分享不支持转存或账号额度不足，返回原链接；
- `cache` 取值 `redis` / `inflight` / `fresh` / `self` / `original`，仅用于排查，不参与业务判断；
- 同一资源并发换链会合并为一次上游调用，避免重复消耗网盘账号额度。

换链是高成本动作，建议租户按需调用，不要对整页结果批量换链。

## 7. 链接检测

`POST /api/open/v1/check`

```json
{ "ids": ["clx...", "clx..."] }
```

或：

```json
{ "urls": ["<search 返回的加密标识或分享链接>"] }
```

- `ids` 与 `urls` 二选一，单次合计最多 20 条；
- 响应 `data.statuses` 按传入值回填：`valid` / `invalid` / `unknown`；
- 有效结果会缓存 2 小时。

## 8. 元数据

`GET /api/open/v1/meta`

```json
{
  "pans": [{ "value": "quark", "label": "夸克网盘" }],
  "categories": [{ "id": 1, "name": "图书", "image": "" }],
  "hotwords": [{ "word": "三体", "weight": 10 }]
}
```

## 9. curl 示例

```bash
BASE=https://search.example.com
TOKEN=nsk_xxxxxxxxxxxx.yyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyy

# 1. 检索
curl -sS -X POST "$BASE/api/open/v1/search" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"q":"三体","page_size":5}'

# 2. 换链
curl -sS -X POST "$BASE/api/open/v1/resolve" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"id":"clx..."}'
```

## 10. 运维与排障

- 后台 **租户 API** 页面可创建/停用租户、签发/吊销 Key、查看每个 Key 的最后使用时间；
- 停用租户会立即阻断其下所有 Key；
- 调用流水写入 `ApiRequestLog`（Key、租户、动作、状态码、耗时、结果数、IP 哈希、错误摘要），不保存原始 IP；
- 换链失败不会自动重试写操作，租户可换一个 `id` 或稍后再试。

## 11. ALLAPI 接入映射

ALLAPI 以中立功能名 `netdisk` 对外提供，服务端凭证：

| 凭证 | 值 |
|---|---|
| `api_base` | 本服务的基础地址，例如 `https://search.example.com` |
| `api_token` | 租户 Token |

对应 action：`search` / `resolve` / `check_links` / `meta`。上游地址与 Token 不会出现在 ALLAPI 的能力清单或客户端响应中。
