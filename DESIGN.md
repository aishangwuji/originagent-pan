# 北搜（Polaris）·「航海图志」视觉主题

> 二次开发说明：本主题参考 **北向行者（headnorthnow）** 的 `navigation` 主题，
> 把「羊皮纸 + 深棕墨 + 朱砂红 + 古金 + 海图蓝」的设计语言融合进北搜，
> 覆盖前台与后台，固定浅色，不提供自由调色。

---

## 1. 设计取舍

| 项目 | 决定 | 原因 |
|------|------|------|
| 主题套数 | 只保留 1 套「航海图志」 | 与北向行者默认主题一致，避免用户把品牌色改乱 |
| 明暗 | 固定浅色（`html.light`） | 羊皮纸是主题的核心载体；暗色会破坏纸面质感 |
| 字体 | 本地系统衬线栈 | 不依赖 Google Fonts / 网络字体，离线与国内生产环境可用 |
| 前台/后台 | 同一套令牌 | 后台是品牌的「船长室」，不能仍是另一套深色 UI |
| 迁移方式 | 覆盖 Nuxt UI 变量 + 少量结构类 | 现有 30+ 页面无需逐页重写即可整体换肤 |

---

## 2. 色彩令牌

| 语义 | 值 | 用途 |
|------|-----|------|
| `--parchment` | `#f1e6cb` | 页面底色 |
| `--parchment-light` | `#f7eed8` | 卡片、面板、输入框 |
| `--parchment-dark` | `#e8d9b5` | 表头、次级底色、悬停 |
| `--parchment-aged` | `#ddc99f` | 强调底色、选中态 |
| `--ink` | `#2a1d10` | 主标题、正文重色 |
| `--ink-soft` | `#4a3623` | 次级正文 |
| `--ink-faded` | `#6b5439` | 辅助说明、占位符 |
| `--ink-light` | `#8b7558` | 画框内线、弱化文字 |
| `--vermilion` | `#b8412c` | 主按钮、链接、聚焦、激活 |
| `--vermilion-dark` | `#8b2f1f` | 主按钮悬停 |
| `--gold` | `#b8860b` | 星标、装饰线、评分 |
| `--sea-blue` | `#2c5f7c` | 罗盘、信息色、辅助强调 |

语义色：成功 `#2d6a3e`、警告 `#b8860b`、错误 `#a6402a`、信息 `#2c5f7c`。
所有色阶在 `app/assets/css/theme-nautical.css` 中以 `--ui-color-*` 覆盖，
因此 `text-primary-400`、`bg-success`、`border-default` 等现有工具类会自动跟随。

---

## 3. 排版

| Token | 字体栈 | 用途 |
|-------|--------|------|
| `--font-display` | Cinzel Decorative → Cinzel → 宋体 → Georgia | 品牌字、卷首大标题 |
| `--font-title` | Cinzel → 宋体 → Georgia | 区块标题、按钮、Tab |
| `--font-body` | Lora → 宋体 → Georgia | 正文、描述、输入 |
| `--font-ui` | 系统无衬线 | 需要高密度阅读的少量 UI（预留） |
| `--font-mono` | 系统等宽 | 代码、密钥、目录树 |

不下载网络字体；英文使用系统衬线回退，中文回退宋体（Windows SimSun /
macOS Songti / Linux Noto Serif CJK）。字号默认 16px，设置面板可调 15–20px。

---

## 4. 纹理与装饰

- **经纬网格**：40px 细线 + 200px 粗线，固定背景层，透明度 0.52。
- **纸面颗粒**：`public/textures/noise.png` 128px 平铺，透明度 0.3。
- **罗盘玫瑰**：右上角一枚 340px 线稿罗盘，海图蓝色，透明度 0.045。
- **双线画框**：`UCard` 统一加 `.nautical-card`，内缩 3px 的细线形成古籍画框。
- **页头/页脚**：3px double 墨线、古金星标、`A CHART FOR MUSIC & DISCOVERY` 格言。

纹理层 `NauticalBackdrop.vue` 在前台与后台布局中各挂一次；内容层使用
`.nautical-content` 提升到纹理之上，避免网格压住文字。

---

## 5. 组件映射

| 旧观感 | 新规则 |
|--------|--------|
| UHeader 半透明深色 | 羊皮纸 86% + 模糊 + 3px 双线底边 + 罗盘品牌标 |
| UCard 圆角 12–16px | 4px 直角 + 内缩双线 + 柔和暖阴影 |
| UButton 胶囊/大圆角 | 2px 直角、衬线字、朱砂实心主按钮、暖墨描边按钮 |
| 首页深色搜索浮卡 | 双线羊皮纸搜索卡：顶部类型 Tab、下划线输入、朱砂「起航搜索」 |
| 首页粉色/绿色强调 | 朱砂强调 + 古金星标 + 海图蓝辅助 |
| 后台深色顶栏/导航 | 羊皮纸顶栏 + 双线 + 「船长室」品牌锁定 + 暖墨导航 |
| 登录页霓虹暗底 | 羊皮纸全屏 + 居中双线登录卡 + 罗盘品牌标 |

---

## 6. 文件清单

| 文件 | 作用 |
|------|------|
| `app/assets/css/theme-nautical.css` | 全部令牌、Nuxt UI 变量映射、纹理、组件与页面样式 |
| `app/components/NauticalBackdrop.vue` | 网格 / 颗粒 / 罗盘背景层 |
| `app/components/NauticalMark.vue` | 罗盘品牌标（currentColor，随场景变色） |
| `app/layouts/default.vue` | 前台页头品牌、页脚格言、纹理层 |
| `app/layouts/admin.vue` | 后台纹理层与统一页脚 |
| `app/components/admin/AdminHeader.vue` | 后台品牌锁定（CAPTAIN'S ROOM） |
| `app/components/admin/AdminNav.vue` | 后台导航羊皮纸底与暖墨交互 |
| `app/pages/admin/login.vue` | 羊皮纸登录页 |
| `app/pages/index.vue` | 卷首 Hero、搜索区、分类卡、海报卡 |
| `app/components/SearchBarBig.vue` | 首页航海搜索卡 |
| `app/components/SearchBar.vue` | 页头紧凑搜索 |
| `app/components/ThemeSwitcher.vue` | 固定主题预设 + 字号面板 |
| `app/composables/useThemeConfig.ts` | 主题预设、浅色锁定、本地持久化 |
| `app/plugins/theme-config.client.ts` | 客户端加载主题 |
| `app/app.config.ts` | 组件默认类（card/button/header/footer） |
| `nuxt.config.ts` | 全局 CSS、固定浅色、PWA 主题色 |

---

## 7. 扩展新主题

1. 在 `app/composables/useThemeConfig.ts` 的 `themePresets` 追加预设；
2. 在 `theme-nautical.css` 增加 `html[data-theme="xxx"] { ... }` 令牌块；
3. 在 `ThemeSwitcher.vue` 中无需改结构，预设卡会自动渲染。

> 注意：当前 `ThemePresetId` 是字面量联合类型，新增预设时同步扩展该类型。
