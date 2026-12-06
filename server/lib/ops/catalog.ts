/**
 * Agent 运维端点的唯一目录。
 *
 * 本文件只放纯数据，不导入任何模块：既供 OpenAPI 生成脚本读取，
 * 也作为接口清单的单一事实来源。新增 /api/ops 端点时必须同步登记，
 * 否则 OpenAPI 与技能文档会与实现漂移。
 */

export type OpsMethod = "GET" | "POST";

export interface OpsParamDoc {
  name: string;
  in: "query" | "path";
  type: "string" | "integer";
  required?: boolean;
  description: string;
  enum?: string[];
  minimum?: number;
  maximum?: number;
}

export interface OpsBodyFieldDoc {
  name: string;
  type: "string" | "integer" | "boolean" | "array";
  required?: boolean;
  description: string;
  enum?: string[];
  minimum?: number;
  maximum?: number;
}

export interface OpsEndpointDoc {
  method: OpsMethod;
  path: string;
  scope: string;
  action: string;
  summary: string;
  description: string;
  params?: OpsParamDoc[];
  body?: OpsBodyFieldDoc[];
  returns: string;
  errors?: string;
}

export const OPS_API_BASE = "/api/ops";

export const OPS_ENDPOINTS: OpsEndpointDoc[] = [
  {
    method: "GET",
    path: "/overview",
    scope: "status:read",
    action: "overview.read",
    summary: "系统概览",
    description: "返回待处理反馈、线路启停、存档有效/失效、音乐、公告数量，以及数据库延迟、Redis 是否配置、内存快照和近 24 小时搜索成功率。Agent 应优先调用它感知整体状态。",
    returns: "{ generatedAt, revision, health:{db,redis,memory}, counts:{feedback,searchLines,archives,music,announcements}, search24h:{calls,success,successRate,avgDurationMs} }",
  },
  {
    method: "GET",
    path: "/lines/metrics",
    scope: "status:read",
    action: "lines.metrics",
    summary: "线路成功率与延迟",
    description: "按线路汇总最近 N 小时真实调用：总数、成功数、成功率、平均耗时、平均结果数、每小时分桶与最近错误。",
    params: [
      { name: "hours", in: "query", type: "integer", description: "统计窗口，1–168 小时，默认 24", minimum: 1, maximum: 168 },
    ],
    returns: "{ rangeHours, generatedAt, lines:[{id,name,type,status,total,success,failed,successRate,avgDurationMs,avgResultCount,buckets,lastError}] }",
  },
  {
    method: "GET",
    path: "/audit",
    scope: "audit:read",
    action: "audit.list",
    summary: "本令牌调用审计",
    description: "只返回当前令牌自己的调用记录，按时间倒序。用于 Agent 自查与复盘，无法查看其他令牌。",
    params: [
      { name: "from", in: "query", type: "string", description: "起始时间（ISO 8601）" },
      { name: "to", in: "query", type: "string", description: "结束时间（ISO 8601）" },
      { name: "statusCode", in: "query", type: "integer", description: "按 HTTP 状态码过滤", minimum: 100, maximum: 599 },
      { name: "page", in: "query", type: "integer", description: "页码，从 1 开始", minimum: 1 },
      { name: "pageSize", in: "query", type: "integer", description: "每页条数，最大 100", minimum: 1, maximum: 100 },
    ],
    returns: "{ items:[{id,tokenId,tokenName,method,path,scope,action,statusCode,durationMs,ipHash,taskGoal,targetType,targetId,before,after,error,createdAt}], total, page, pageSize, totalPages }",
  },
  {
    method: "GET",
    path: "/lines",
    scope: "search:read",
    action: "lines.list",
    summary: "搜索线路列表",
    description: "分页返回线路，可按启用状态与名称/地址关键词过滤。响应不包含请求头、固定参数等可能的凭据。",
    params: [
      { name: "status", in: "query", type: "string", description: "1=启用，0=停用", enum: ["0", "1"] },
      { name: "keyword", in: "query", type: "string", description: "按名称或地址模糊匹配，最长 60" },
      { name: "page", in: "query", type: "integer", description: "页码，从 1 开始", minimum: 1 },
      { name: "pageSize", in: "query", type: "integer", description: "每页条数，最大 100", minimum: 1, maximum: 100 },
    ],
    returns: "{ items:[{id,name,type,url,method,count,weight,status,createdAt,updatedAt}], total, page, pageSize, totalPages }",
  },
  {
    method: "GET",
    path: "/lines/{id}",
    scope: "search:read",
    action: "lines.detail",
    summary: "线路详情",
    description: "按 ID 返回单条线路的公开配置字段。",
    params: [{ name: "id", in: "path", type: "string", required: true, description: "线路 ID" }],
    returns: "单条线路对象（同列表元素）",
  },
  {
    method: "POST",
    path: "/lines/{id}/status",
    scope: "search:write",
    action: "lines.status",
    summary: "启停线路",
    description: "把线路状态设为 1（启用）或 0（停用）。幂等：状态未变化时 changed=false。",
    params: [{ name: "id", in: "path", type: "string", required: true, description: "线路 ID" }],
    body: [{ name: "status", type: "integer", required: true, description: "1=启用，0=停用", minimum: 0, maximum: 1 }],
    returns: "{ id,name,changed,before:{status},after:{status} }",
  },
  {
    method: "POST",
    path: "/lines/{id}/test",
    scope: "ops:trigger",
    action: "lines.test",
    summary: "实测线路",
    description: "用后台已配置的地址真实请求一次，返回成功与否、条数、耗时和最多 5 个标题。只能对已存在的线路操作，不能传入自定义 URL。每令牌 10 次/分钟。",
    params: [{ name: "id", in: "path", type: "string", required: true, description: "线路 ID" }],
    body: [{ name: "keyword", type: "string", description: "测试关键词，默认「凡人」，最长 30" }],
    returns: "{ id,name,keyword,success,count,durationMs,sampleTitles[],error? }",
  },
  {
    method: "GET",
    path: "/archives",
    scope: "search:read",
    action: "archives.list",
    summary: "搜索存档列表",
    description: "分页返回全网搜索沉淀，可按状态、网盘类型、来源与关键词过滤。包含内部来源形态字段，仅用于运维判断。",
    params: [
      { name: "status", in: "query", type: "string", description: "1=可回放，0=已失效", enum: ["0", "1"] },
      { name: "panType", in: "query", type: "string", description: "网盘类型，如 quark / baidu / aliyun" },
      { name: "source", in: "query", type: "string", description: "来源线路名称" },
      { name: "keyword", in: "query", type: "string", description: "按标题或链接模糊匹配，最长 100" },
      { name: "page", in: "query", type: "integer", description: "页码", minimum: 1 },
      { name: "pageSize", in: "query", type: "integer", description: "每页条数，最大 100", minimum: 1, maximum: 100 },
    ],
    returns: "{ items:[{id,title,url,source,panType,status,invalidNum,hitCount,lastSeenAt,lastCheckedAt,lastAttemptAt,createdAt}], total, page, pageSize, totalPages }",
  },
  {
    method: "GET",
    path: "/archives/{id}",
    scope: "search:read",
    action: "archives.detail",
    summary: "存档详情",
    description: "返回单条存档的全部字段，包括关键词数组与内部来源形态。",
    params: [{ name: "id", in: "path", type: "string", required: true, description: "存档 ID" }],
    returns: "单条存档对象（含 keywords、sourceKind、image）",
  },
  {
    method: "POST",
    path: "/archives/{id}/status",
    scope: "search:write",
    action: "archives.status",
    summary: "启停存档",
    description: "把存档设为可回放（1）或失效（0）。重新启用会清零连续失效计数，否则复检任务会跳过它。幂等。",
    params: [{ name: "id", in: "path", type: "string", required: true, description: "存档 ID" }],
    body: [{ name: "status", type: "integer", required: true, description: "1=可回放，0=失效", minimum: 0, maximum: 1 }],
    returns: "{ id,title,changed,before:{status,invalidNum},after:{status,invalidNum} }",
  },
  {
    method: "POST",
    path: "/archives/batch-status",
    scope: "search:write",
    action: "archives.batch-status",
    summary: "批量启停存档",
    description: "单次最多 200 条。强烈建议先 dryRun=true 预检，返回 found/missing/affected 后再执行。",
    body: [
      { name: "ids", type: "array", required: true, description: "存档 ID 数组，最多 200 个" },
      { name: "status", type: "integer", required: true, description: "1=可回放，0=失效", minimum: 0, maximum: 1 },
      { name: "dryRun", type: "boolean", description: "true 时只统计不写库，默认 false" },
    ],
    returns: "{ dryRun,requested,found,missing,affected,status }",
  },
  {
    method: "GET",
    path: "/feedback",
    scope: "feedback:read",
    action: "feedback.list",
    summary: "用户反馈列表",
    description: "分页返回反馈，可按处理状态与问题类型过滤。",
    params: [
      { name: "status", in: "query", type: "string", description: "处理状态", enum: ["PENDING", "DONE"] },
      { name: "type", in: "query", type: "string", description: "问题类型", enum: ["BROKEN_LINK", "WRONG_CONTENT", "WRONG_CODE", "WRONG_QUALITY", "WRONG_INFO"] },
      { name: "page", in: "query", type: "integer", description: "页码", minimum: 1 },
      { name: "pageSize", in: "query", type: "integer", description: "每页条数，最大 100", minimum: 1, maximum: 100 },
    ],
    returns: "{ items:[{id,musicId,musicTitle,musicArtist,type,description,email,status,resolvedAt,resolvedBy,createdAt,updatedAt}], total, page, pageSize, totalPages }",
  },
  {
    method: "GET",
    path: "/feedback/{id}",
    scope: "feedback:read",
    action: "feedback.detail",
    summary: "反馈详情",
    description: "按 ID 返回单条反馈。",
    params: [{ name: "id", in: "path", type: "string", required: true, description: "反馈 ID" }],
    returns: "单条反馈对象",
  },
  {
    method: "POST",
    path: "/feedback/{id}/resolve",
    scope: "feedback:write",
    action: "feedback.resolve",
    summary: "处理反馈",
    description: "把 PENDING 反馈标记为 DONE，幂等。默认不发邮件；只有 notify=true 且用户留有邮箱时才发送通知。",
    params: [{ name: "id", in: "path", type: "string", required: true, description: "反馈 ID" }],
    body: [{ name: "notify", type: "boolean", description: "是否给反馈人发完成邮件，默认 false" }],
    returns: "{ id,changed,status,notified }",
  },
  {
    method: "GET",
    path: "/music",
    scope: "music:read",
    action: "music.list",
    summary: "音乐列表",
    description: "分页返回音乐元数据，可按启用状态与标题/歌手/专辑关键词过滤。",
    params: [
      { name: "status", in: "query", type: "string", description: "1=启用，0=停用", enum: ["0", "1"] },
      { name: "keyword", in: "query", type: "string", description: "标题/歌手/专辑模糊匹配，最长 60" },
      { name: "page", in: "query", type: "integer", description: "页码", minimum: 1 },
      { name: "pageSize", in: "query", type: "integer", description: "每页条数，最大 100", minimum: 1, maximum: 100 },
    ],
    returns: "{ items:[{id,title,artist,album,cover,viewCount,status,createdAt,updatedAt}], total, page, pageSize, totalPages }",
  },
  {
    method: "GET",
    path: "/music/{id}",
    scope: "music:read",
    action: "music.detail",
    summary: "音乐详情",
    description: "返回单条音乐元数据，不返回歌词与下载地址。",
    params: [{ name: "id", in: "path", type: "string", required: true, description: "音乐 ID" }],
    returns: "{ id,title,artist,album,cover,viewCount,status,createdAt,updatedAt }",
  },
  {
    method: "POST",
    path: "/music/batch-status",
    scope: "music:write",
    action: "music.batch-status",
    summary: "批量启停音乐",
    description: "单次最多 100 条。建议先 dryRun=true 预检。",
    body: [
      { name: "ids", type: "array", required: true, description: "音乐 ID 数组，最多 100 个" },
      { name: "status", type: "integer", required: true, description: "1=启用，0=停用", minimum: 0, maximum: 1 },
      { name: "dryRun", type: "boolean", description: "true 时只统计不写库，默认 false" },
    ],
    returns: "{ dryRun,requested,found,missing,affected,status }",
  },
  {
    method: "GET",
    path: "/announcements",
    scope: "announcement:read",
    action: "announcements.list",
    summary: "公告列表",
    description: "分页返回公告的标题与状态等信息，不含正文。",
    params: [
      { name: "status", in: "query", type: "string", description: "公告状态", enum: ["ACTIVE", "ARCHIVED"] },
      { name: "page", in: "query", type: "integer", description: "页码", minimum: 1 },
      { name: "pageSize", in: "query", type: "integer", description: "每页条数，最大 100", minimum: 1, maximum: 100 },
    ],
    returns: "{ items:[{id,title,displayType,icon,status,sort,createdAt,updatedAt}], total, page, pageSize, totalPages }",
  },
  {
    method: "POST",
    path: "/announcements/{id}/status",
    scope: "announcement:write",
    action: "announcements.status",
    summary: "公告上线/归档",
    description: "把公告设为 ACTIVE（对外展示）或 ARCHIVED（归档）。幂等。该操作会直接影响前台展示，属于对外动作。",
    params: [{ name: "id", in: "path", type: "string", required: true, description: "公告 ID" }],
    body: [{ name: "status", type: "string", required: true, description: "ACTIVE 或 ARCHIVED", enum: ["ACTIVE", "ARCHIVED"] }],
    returns: "{ id,title,changed,before:{status},after:{status} }",
  },
  {
    method: "POST",
    path: "/actions/cache-clear",
    scope: "ops:trigger",
    action: "actions.cache-clear",
    summary: "清理缓存",
    description: "清理 Nitro 缓存。dryRun=true 只返回键数量。每令牌 5 次/10 分钟。",
    body: [{ name: "dryRun", type: "boolean", description: "true 时只统计不删除" }],
    returns: "{ dryRun,keys,cleared }",
  },
  {
    method: "POST",
    path: "/actions/revalidate-archives",
    scope: "ops:trigger",
    action: "actions.revalidate-archives",
    summary: "复检存档",
    description: "触发一轮归档链接复检，与定时任务共用筛选条件与分布式锁。dryRun=true 返回待检数量。每令牌 3 次/10 分钟。已有复检在运行时返回 409；检测服务不可用时返回 502 且不做任何判定。",
    body: [
      { name: "dryRun", type: "boolean", description: "true 时只返回待检数量" },
      { name: "limit", type: "integer", description: "本轮最多复检条数，1–80", minimum: 1, maximum: 80 },
    ],
    returns: "dryRun=true: { dryRun:true,pending }；执行: { dryRun:false,checked,valid,invalid,unknown,skipped:false }",
  },
  {
    method: "POST",
    path: "/actions/rebuild-search",
    scope: "ops:trigger",
    action: "actions.rebuild-search",
    summary: "重建检索索引",
    description: "异步重建音乐或资源全文索引。dryRun=true 只返回当前状态；已有任务运行时返回 409。每令牌 3 次/10 分钟。",
    body: [
      { name: "resource", type: "string", required: true, description: "music 或 source", enum: ["music", "source"] },
      { name: "all", type: "boolean", description: "true=全量，false/缺省=增量" },
      { name: "dryRun", type: "boolean", description: "true 时只查询当前状态" },
    ],
    returns: "dryRun=true: { dryRun:true,resource,current }；执行: { dryRun:false,resource,all,message }",
  },
  {
    method: "GET",
    path: "/actions/rebuild-search/status",
    scope: "ops:trigger",
    action: "actions.rebuild-status",
    summary: "重建进度",
    description: "查询全文索引重建进度；没有任务时返回 idle。",
    params: [
      { name: "resource", in: "query", type: "string", description: "music 或 source，默认 music", enum: ["music", "source"] },
    ],
    returns: "{ resource,status:'idle'|'running'|'done'|'error',current?,message? }",
  },
];
