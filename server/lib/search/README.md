# 搜索线路（第三方聚合源）扩展指南

后台「接口配置」里的一条线路 = 一个第三方搜索来源。系统把它抽象成
**provider（怎么抓）** + **统一管线（抓到之后怎么处理）** 两部分：

```
webSearch
  ├─ 选择 provider（按 type）
  ├─ provider.search()  →  [{ title, url }]   // url 必须是真实网盘链接
  └─ 统一处理：去重锁 / Redis 缓存 / 标题清洗 / URL 加密 / 结果过滤 / 超时取消
```

## 配置边界（重要）

本仓库是公开仓库，按以下边界维护：

| 内容 | 存放位置 | 是否入库 |
| --- | --- | --- |
| 真实接口地址、参数、字段映射 | 数据库 `ApiList`（后台「接口配置」录入） | 否 |
| 令牌、密钥 | 服务器环境变量，配置里只写 `${ENV_NAME}` | 否 |
| 通用抓取/解析代码 | 本目录 | 是 |
| 代码里的示例地址 | 只允许 `example.com` 之类占位符 | 是 |

**禁止**在代码、注释、测试、文档里写入真实第三方接口地址或凭证。
需要复用配置时，在后台把某条线路设为「禁用」当作模板，再用「复制为模板」生成新线路。

---

## 一、优先用配置接入（不改代码）

内置的 `api` 类型覆盖了绝大多数情况，以下能力全部由 `fixed_params` / `field_map` 配置。

### 1. 普通 JSON 接口

```json
// field_map
{
  "list_path": "data.list",
  "fields": { "title": "name", "url": "share_url", "image": "cover" }
}
```

- `list_path`：结果数组在响应里的路径（留空表示根就是数组）
- `fields.title` / `fields.url`：字段路径，支持 `a.b.c`
- `fields.image` / `fields.images`：可选，图片地址

```json
// fixed_params —— 会作为 query（GET）或 JSON body（POST）发给第三方
{ "page": 1, "pageSize": 20 }
```

URL 和参数里可用占位符：`{keyword}`、`{kw}`。

### 2. SSE 流式接口

```json
// fixed_params
{
  "response_mode": "sse",
  "sse": {
    "item_path": "data",
    "event_path": "type",
    "event_value": "result",
    "done_event": "done",
    "idle_timeout_ms": 4000
  }
}
```

- 只取 `event_path === event_value` 的帧，再按 `item_path` 取结果对象
- 对端不发 `done`、连接一直挂着也没关系：连续 `idle_timeout_ms` 没有新帧就主动断开，已收到的结果照常返回
- 该值决定「最后一个结果到开始换链」的等待时间，按目标站点的推送速度调到 2~5 秒即可

### 3. 搜索 → 逐条换链（两段式）

很多站点搜索只返回 id / 加密串，需要再请求一次详情接口才有真实链接：

```json
// fixed_params
{
  "resolve": {
    "url": "https://api.example.com/detail",
    "method": "POST",
    "headers": { "Content-Type": "application/json" },
    "body": { "id": "{item.id}" },
    "result_path": "data.url",
    "concurrency": 2,
    "timeout_ms": 15000,
    "cache_ttl_sec": 86400
  }
}
```

- `{item.xxx}` 取的是**第三方返回的原始条目**字段（不是映射后的结果）
- 默认只对「看起来不是网盘链接」的占位串换链，已经是网盘链接的直接放行；`"force": true` 可强制全部换链
- 换链结果按「接口 + 占位串」写入 Redis，避免重复消耗第三方额度
- 遇到 429 或验证码会记录线路冷却时间，冷却期内快速失败，不再打第三方

### 4. 换链预算与点击才换链

二次换链会消耗第三方的转存额度，因此搜索时不再一次性换完：

```json
// fixed_params
{
  "max_resolve": 3,
  "defer_ttl_sec": 10800,
  "defer_per_minute": 30
}
```

- `max_resolve`：本次搜索最多预换链多少条，默认 3；超出的结果先返回**延迟占位**，等用户点击「获取链接」时再真正向第三方换链。
- `defer_ttl_sec`：延迟结果上下文的保留时长，默认 3 小时；过期后提示重新搜索。
- `defer_per_minute`：单条线路每分钟允许的点击换链次数，默认 30，防止接口被高频点击打穿。
- 延迟换链需要 Redis 与线路的持久 id；缺任意一项时退回全量预换链，行为与旧版一致。
- 换好的链接会缓存一段时间，重复点击直接回放，不再消耗第三方额度。
- 预换链的数量按「真正需要换链的结果」计数，已经是网盘直链的结果不占预算。
- 管理端「测试线路」与内部机器接口没有点击动作，会跳过延迟预算，直接返回全部真实链接；它们使用独立的缓存键，不会读到用户搜索留下的延迟占位。

### 5. 令牌与密钥

配置里需要凭证时，写成环境变量引用，不要写真实值：

```json
// headers
{ "Authorization": "Bearer ${EXAMPLE_API_TOKEN}" }

// fixed_params
{ "token": "${EXAMPLE_API_TOKEN}" }
```

运行时从服务器环境变量解析；变量缺失会直接报「缺少环境变量」而不是把占位符发出去。
这样数据库导出、配置迁移都不会带出凭证。

---

## 二、需要写代码的线路

遇到认证流程、二进制响应、自有加密等配置表达不了的情况，新增一个 provider：

1. 在 `server/lib/search/providers/` 新建 `xxx.ts`，导出一个 `SearchProvider`：

```ts
export const xxxProvider: SearchProvider = {
  meta: {
    key: "xxx",              // 存进数据库 ApiList.type
    label: "显示名称",
    description: "一句话说明，不要写真实地址",
    configMode: "json",      // json = 通用字段；html = 爬虫选择器字段
  },
  async search({ keyword, config, signal, timeoutMs }) {
    // 只做两件事：请求第三方、返回 [{ title, url }]
    // 地址从 config.url / fixed_params 读取，不要在代码里写死
    return [{ title: "...", url: "https://pan.quark.cn/s/..." }];
  },
};
```

2. 在 `server/lib/search/providers/index.ts` 的 `ALL_PROVIDERS` 数组里加一行。

完成后：

- 管理端类型下拉自动出现（数据来自 `GET /api/admin/apiList/providers`）
- 缓存、加密、并发池、限流冷却、客户端断开取消全部自动生效

### 约定

- provider 不处理 URL 加密，也不写 Redis（管线统一做）
- provider 内部所有网络请求都要带上 `signal`，否则客户端断开后仍会空转
- provider 代码与元数据里不得出现真实第三方地址（有单测兜底）
- `url` 不是网盘链接时，`getStorageType` 会判定为 `other`，前端筛选会失效

---

## 三、归档链接的生命周期（内部策略）

第三方分享只是有时效的租约，不能当成永久资源。线路层会给每条结果打一个
**内部标签**，只在服务端参与缓存与归档策略，不写入任何对外响应：

| 内部标签 | 含义 | 默认可信窗口 |
| --- | --- | --- |
| `direct` | 聚合索引 / 网页抓取直接给出网盘链接 | 7 天 |
| `resolve` | 需要二次换链，链接可能来自对方转存 | 24 小时 |
| `unknown` | 历史缓存或无法判断 | 24 小时 |

- 归档写入前必须通过一次有效性检测；连续失效达到阈值后降级为不可回放。
- 延迟换链的占位结果不会被归档；用户点击并换出真实链接后才补写一条归档。
- 后台任务按来源形态滚动复检：`resolve` 型约每 2 小时、`direct` 型约每 24 小时。
- 回放归档时只取可信窗口内的记录；过期或失效不会因为“归档多”而永久展示。
- 归档命中再多，也会按线路缓存周期联网刷新，不再长期跳过第三方。

## 四、排障

- **测试按钮**：管理端「测试线路」与线上跑的是同一套 provider，失败信息会直接显示
- **线路冷却**：429 / 验证码后进入冷却，日志与测试结果会提示剩余秒数
- **结果为空**：先确认 `list_path` / `fields` 路径是否正确，再看测试返回的原始数据
- **SSE 一直不结束**：属正常现象，`idle_timeout_ms` 会自动收尾；不要依赖 `done` 帧
