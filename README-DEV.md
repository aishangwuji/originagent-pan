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
        ├─ bash D:\Projects\yunwei\scripts\xiageba\deploy-xiageba.sh
        ▼
en 服务器：git reset --hard → 重打 en 补丁 → 构建 → 滚动重启 → 健康检查
```

**服务器不是开发环境。** 服务器上的 Deploy Key 只读，禁止在服务器上改代码。

## en 环境补丁不在此仓库

豆瓣在国外不可达导致的 3 处改动（SSR 阻塞、超时可配、标签置灰）由
`D:\Projects\yunwei\scripts\xiageba\apply-patches.py` 在**每次部署时幂等重打**，
不进入本仓库代码。业务改动请直接提交，不要改那个脚本。

## 构建红线

en 只有 3.8 GB 物理内存，Nuxt 构建峰值会打满内存。部署脚本已内置：
- `/swapfile2` 4 GB swap 兜底
- `build.sh` 限 Node 堆 2560 MB
- **不得与博客构建并发**
- 单次构建约 10–15 分钟

## 本机不要起 dev 环境

如需本地调试数据库，用 pgroonga 镜像自行起一个，不要连服务器上的 `src-db-1`。
