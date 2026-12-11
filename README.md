# 北搜 Polaris

一个干净、快速的公开网盘资源搜索引擎。

- 多网盘聚合搜索：百度、夸克、UC、迅雷、光鸭、移动云盘等
- jieba 中文分词 + PostgreSQL GIN 全文检索，支持精准匹配与关键词高亮
- 资源分类、公告、自定义页面、搜索存档与失效链接复检
- AI 搜索：站内网盘检索 + 开放网络检索
- 微信公众号接入
- 完整管理后台与受控 Agent 运维接口（`/api/ops`）
- 管理员 Telegram 通知（账号失效、线路异常），失败自动回落 MEOW

技术栈：**Nuxt 4 / Vue 3 / TypeScript / Nitro / PostgreSQL（pgroonga）/ Prisma 7 / Redis / Pinia / Nuxt UI**。

> 本项目基于 [下歌吧（xiageba2）](https://github.com/liumingye/xiageba2)（MIT）二次开发，
> 已移除音乐库与用户反馈模块，只做网盘资源搜索。

## 界面

<div align="center">
  <img src="img/1.jpeg" width="32%" alt="首页" />
  <img src="img/2.jpeg" width="32%" alt="搜索结果" />
  <img src="img/3.jpeg" width="32%" alt="资源详情" />
</div>

<div align="center">
  <img src="img/admin-1.jpeg" width="32%" alt="后台登录" />
  <img src="img/admin-2.jpeg" width="32%" alt="后台管理" />
</div>

视觉主题「航海图志」的令牌与改造记录见 [DESIGN.md](./DESIGN.md)。

## 快速开始

```bash
pnpm install
cp .env.example .env        # 按需填写 DATABASE_URL / ADMIN_SECRET 等
pnpm prisma:generate
pnpm prisma:migrate
pnpm dev
```

本地数据库需要 PostgreSQL 与 pgroonga 扩展；可直接使用生产 compose 中的
`groonga/pgroonga` 镜像。

## 环境变量

| 变量 | 必需 | 说明 |
|---|---|---|
| `DATABASE_URL` | 是 | PostgreSQL 连接串 |
| `ADMIN_SECRET` | 是 | 后台会话密钥，至少 32 位随机值 |
| `SITE_HOST` | 是 | 站点对外地址，用于 sitemap / 绝对链接 |
| `TRUSTED_PROXY_IPS` | 是 | 可信反向代理地址，逗号分隔 |
| `REDIS_HOST` / `REDIS_PORT` / `REDIS_PASSWORD` | 否 | 分布式锁、缓存与限流 |
| `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID` | 否 | 管理员 Telegram 通知 |
| `TELEGRAM_API_BASE` | 否 | Telegram API 反代地址 |
| `MEOW_API` | 否 | Telegram 失败时的兜底推送 |
| `NUXT_PUBLIC_DOUBAN_SSR` / `DOUBAN_TIMEOUT_MS` | 否 | 豆瓣数据 SSR 开关与超时 |

完整清单见 [.env.example](./.env.example)。

## 主要目录

```text
app/
  pages/            index / search / source / categorie / page / announcement / book / admin
  components/       搜索、结果列表、下载面板、后台组件
  stores/           search（搜索历史与类型）
  layouts/          前台与后台布局
server/
  api/              搜索、资源、后台、AI、微信、Agent 运维、租户开放 API
  lib/              搜索、缓存、锁、通知、sitemap、运维目录、开放 API 鉴权
  tasks/            定时任务（清理、线路告警）
  routes/           sitemap / robots
prisma/             schema 与迁移
deploy/             生产 compose 与 nginx 示例
docs/agent-ops/     Agent 运维技能与系统提示词
```

## 搜索与索引

1. 资源入库后由 `buildSourceSearchTokens()` 分词，写入 `Source.searchVector`。
2. 搜索使用 `to_tsquery` + `ts_rank`，按相关度与时间排序。
3. 后台「系统维护」可触发资源索引重建，并轮询进度。
4. `/api/source/search` 默认 30 次 / 60 秒，封禁 180 秒；全局限流由 nuxt-api-shield 配置。

## 租户开放 API

后台 **租户 API** 页面可以为外部客户创建租户、签发/吊销 `nsk_...` Token，并设置作用域、每日配额与每分钟限速。租户按「检索 → 选 id → 换链」两步使用：

```text
POST /api/open/v1/search   关键词检索，返回资源 id
POST /api/open/v1/resolve  用 id 换取可用分享链接
POST /api/open/v1/check    批量检测链接有效性（≤20）
GET  /api/open/v1/meta     分类、热搜词与网盘类型
```

完整鉴权、作用域、配额与示例见 [docs/open-api.md](./docs/open-api.md)。ALLAPI 以功能名 `netdisk` 接入，凭证只需基础地址与租户 Token。

## 部署

生产环境只运行 CI 构建的镜像，不在服务器上构建源码。

```text
push main → GitHub Actions → ghcr.io/aishangwuji/polaris-search:sha-<短哈希>
控制机 → deploy-polaris.sh → 等待 CI → 拉镜像 → 滚动重启 → 健康检查 → 清缓存
```

Compose 项目名保持 `src`，数据卷 `src_pgdata` 不随目录改名而变化。
发布与回滚细节见 [README-DEV.md](./README-DEV.md)。

## 许可

基于 xiageba2（MIT）二次开发，保留原项目 MIT 许可与版权声明。
