# originagent-pan 开发须知

本仓库是 [xiageba2](https://github.com/liumingye/xiageba2)（MIT）的二次开发分支，
部署于 **https://pan.originagent.cn**（en 服务器）。

## 工作流（固定）

```
本机 D:\Projects\online\xiageba  改代码
        │
        ├─ git push            （走 Clash 代理 127.0.0.1:7897，已固化在仓库 config）
        ▼
GitHub aishangwuji/originagent-pan (private)
        │
        ├─ GitHub Actions：构建镜像 → 推送 GHCR（latest + sha-<提交短哈希>）
        ▼
控制机 bash D:\Projects\yunwei\scripts\xiageba\deploy-xiageba.sh
        │
        ├─ 等待该提交的 CI 成功
        ├─ 按 sha 标签拉取镜像 → 滚动重启 → 健康检查
        ├─ 失败自动回滚到上一版本
        └─ 清理 Cloudflare 缓存
```

**服务器不构建、不运行源码。** 唯一发布物是 CI 产出的镜像；服务器上的
`/opt/xiageba/src` 只保留 `.env` 与生产 compose 清单。

## 海外环境差异用配置表达

豆瓣在境外不可达，相关行为已进入正式代码，不再依赖部署时打补丁：

| 环境变量 | 默认值 | 作用 |
|---|---|---|
| `NUXT_PUBLIC_DOUBAN_SSR` | `false` | 是否让豆瓣数据参与 SSR；境外保持 false，由浏览器异步补拉 |
| `DOUBAN_TIMEOUT_MS` | `15000` | 豆瓣接口超时，境外可调小以快速失败 |

没有数据时「热门影视」标签会自动禁用，其余板块不受影响。

## 发布与回滚

- 正常发布：控制机执行一次发布脚本，指定提交由脚本自动取 `origin/main`。
- 只体检：发布脚本加 `--verify`。
- 回滚：服务器侧执行 `bash /opt/xiageba/deploy/deploy.sh --rollback`，
  会切回上一版镜像并重新做健康检查。
- 固定版本：每版镜像带 `sha-<短哈希>` 标签，发布记录写在部署状态目录，
  不再依赖可变的 `latest`。

## 本机不要起 dev 环境

如需本地调试数据库，用 pgroonga 镜像自行起一个，不要连服务器上的 `src-db-1`。
