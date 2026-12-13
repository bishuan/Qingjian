---
title: 青简 · 阅读器
subtitle: 技术方案
version: v1.13
date: 2026-12-13
---

# 1. 文档信息

| 项目 | 内容 |
|---|---|
| 文档类型 | 技术方案（架构与选型） |
| 版本 / 日期 | v1.13 · 2026-12-13 |
| 对应文档 | 青简-PRD v1.3、青简-DRD v1.2、UI 设计规范 v1.0 |
| 已确定 | 服务端 Go + SQLite；App 用 Expo（React Native）；Web 用 React；桌面端用 Wails v3 |
| 定位 | 开源、可自托管；服务端支持多用户，默认以单用户模式启动 |

**修订记录**

| 版本 | 日期 | 内容 |
|---|---|---|
| v1.0 | 2026-12-09 | 首版；许可证定为 GPL-3.0（T-01）；查询层改用 sqlc；仓库结构调整（server/ 独立 Go 模块）；漫画压缩包支持 CBR / CB7 |
| v1.13 | 2026-12-13 | 书架分组按字段合并（8.3 / 8.7）：名称与位置各带字段戳 `name_at` / `position_at`（迁移 `00009_group_fields.sql`，App 本地库第 5 版），一台设备改名、另一台调整顺序时两者都保留，push 结果 `merged`，App 拉取用 `mergeGroupPull`，桌面 `Replicate` 原样带上字段戳（划线的 `textAt` / `colorAt` 也一并带上）；桌面连接模式可以传书（6.5）：书架「服务器上的书」逐本「下载到本机」、书的菜单「上传到服务器」，可选「自动下载服务器上的新书」「自动上传本机的新书」（默认关闭），按内容哈希匹配、不重复，带进度与错误；`GET /api/books` 的书带 `hash`；Web 书的菜单加「让 AI 带读本章」（漫画除外，所有用户可见，删除仍只给管理员） |
| v1.12 | 2026-12-13 | 同步补齐（第 8 章）：书架分组与组内的书、阅读偏好（主题 / 字号 / 字体 / 行距）、按设备的阅读时长进入变更日志与 push / pull（迁移 `00008_sync_more.sql`，`/api/groups`、`/api/prefs`，`/api/stats` 加 `todaySeconds` / `weekSeconds`）；划线的颜色与正文按字段合并（`text_at` / `color_at`，push 结果 `merged`），去掉「只改颜色也生成冲突副本」的局限；App 本地库第 4 版、分组标签与「加入分组」、阅读页「另一台设备读到 …，跳转？」；Web 侧栏分组、偏好同步；桌面端连接模式（`syncclient.Replicate`）同样复制这些新记录 |
| v1.11 | 2026-12-13 | M4 桌面端第二阶段（6.5）：连接模式（可选同步服务器）——共用的 Go 同步客户端 `server/pkg/syncclient` 在本机内嵌引擎与远端服务端之间双向复制（同一套第 8 章协议，两端各自按 HLC / 冲突副本规则应用，本机书库为主库，书本身不传），`internal/remote` 管连接、SSE 实时同步与断网补齐，会话令牌存系统钥匙串（无钥匙串时 AES-256-GCM 加密文件）；系统托盘（Linux 检测 StatusNotifierWatcher）与「关闭到托盘」；启动时查询 GitHub 最新发布并提示更新（只提示，不自动安装）；`desktop.json` 偏好；Web 设置页「桌面」与更新提示条 |
| v1.10 | 2026-12-13 | Android「AI 教学」第一版（9.1）：书的 AI 入口分「助读 / 教学」；备课在手机上经阅读页协议 `bookSection`（`Reader.sectionPlain`，PDF 用文本层）读出全书，按 6000 字分块写读书笔记、按 9000 字分组编排课程大纲，逐段落库可断点续跑；上课按讲稿逐环节讲解 → 提问 → 批改（选择 / 精确填空本机判，其余交 AI），进度、得分、错题本存本地库（迁移第 3 版 teach_* 表）；提示词与解析在 `@qingjian/core/teach` |
| v1.9 | 2026-12-12 | M4 实时同步（第 8 章按实现重写）：变更日志 `sync_changes` 与 seq 游标、`GET /api/sync/pull` / `POST /api/sync/push`、HLC（折进毫秒）、记录级 LWW + 笔记 / 灵感正文冲突副本、墓碑 90 天与同步下限、`GET /api/sync/events`（SSE，进程内 Hub，可换 Broker）；App 前台实时同步、Web 订阅并提示远端进度 |
| v1.8 | 2026-12-12 | M3 收尾（第 10 章）：Android 经同步服务器使用云端音色（`CloudEngine` 调 `POST /api/tts/speak`，解码后走内置引擎同一条 PCM 播放路径，离线 / 出错回退本机音色；不配置服务器不联网）；Web 选区工具条「朗读」；Web Media Session（章节、书名、封面与播放 / 暂停 / 上一句 / 下一句） |
| v1.7 | 2026-12-12 | M4 桌面端第一阶段（6.5）：`apps/desktop`（Wails v3.1.0）内嵌 `server/pkg/engine`，本机模式免登录、离线；窗口经 127.0.0.1 随机端口加一次性密钥访问内置服务端（不用 Wails 资产处理器，因 Windows 不能流式、macOS 二进制请求体要转 base64）；文件参数导入、Unix 套接字单实例；`go.work` 加入仓库，服务端 CI / Docker 仍按独立模块（`GOWORK=off`）；CI 三平台构建 |
| v1.6 | 2026-12-12 | M3 第二阶段（第 10 章）：Web 听书（Web Speech API，复用 `Reader.ttsBatch()` / `speak()` 高亮翻页，队列规则移到 `@qingjian/core/tts` 与 App 共用）；服务端 tts 模块代理 OpenAI 兼容 `/audio/speech`（Key 用 secret.key 加密、按句磁盘 LRU 缓存、限流），`POST /api/tts/speak`；tts_providers 表；云端失败自动回退系统语音 |
| v1.5 | 2026-12-11 | M2 AI 助读（文本）在 Web 与 Android 交付（第 9 章）：提示词与流式解析放进 `packages/core/src/ai`，两端共用；Web 经服务端 AI 代理（Key 用 AES-256-GCM 加密、按用户限流、SSE、缓存、测试连接）；Android 独立 App 在手机上保存配置（Key 在 expo-secure-store）并直接流式请求用户的接口，不依赖服务端；ai_providers / ai_cache 表（7.3） |
| v1.4 | 2026-12-10 | Android App 改为独立应用（6.4）：打开即书架，书在手机上导入（`@qingjian/core/formats` 在设备上解析 EPUB / TXT / PDF / MOBI / AZW3 / FB2 / CBZ），本地库 expo-sqlite，阅读页作为 Android 资源从 `file:///android_asset` 离线加载；服务端只用于「设置 → 同步（可选）」；阅读页在 file:// 受限时自动退回桥接传书与 srcdoc 框架；Maestro 在飞行模式下走查，最后单独测试同步 |
| v1.3 | 2026-12-10 | M2 划线 / 笔记 / 灵感（不含 AI 助读）在 Web 与 Android 交付：annotations / ideas 表与接口、Markdown 导出、阅读引擎的选区 / 高亮 / 闪烁接口、App 阅读页协议扩展（7.4） |
| v1.2 | 2026-12-10 | Android App MVP 提前于 M4 交付（6.4）：小说阅读区改为 WebView 加载随 App 打包的单文件阅读页（同一阅读引擎与 foliate-js 补丁），不用 Expo DOM 组件；不用 EAS，APK 由 GitHub Actions 构建、Maestro 在模拟器上走查；新增 packages/core；iOS 仍按 M4 计划，T-02 未定 |
| v1.1 | 2026-12-10 | 镜像名更正为 `ghcr.io/bishuan/qingjian`；补充 foliate-js 本地补丁机制（6.1、16）；CI 增加 docker compose 冒烟测试；新增 Release 工作流：打 `v*` tag 发布镜像（版本号 + `latest`）与六平台单文件二进制（11） |

# 2. 目标与约束

| 目标 | 技术含义 |
|---|---|
| 开源可自托管 | 一条 `docker run` 就能跑起来；单二进制；能在低配 NAS（ARM64、1GB 内存）上运行 |
| 本地优先 | 客户端断网时可读、可记笔记，联网后再同步；服务端不在线时客户端也能用 |
| 五端一致 | Web、iOS、Android、Windows / macOS / Linux 桌面共用阅读引擎、业务逻辑和设计 Token |
| 隐私 | 书籍和笔记只存放在用户自己的服务器；AI / TTS Key 加密存储；默认不发出任何遥测 |
| 可贡献 | 单仓库，一条命令起开发环境，接口有类型约束，测试覆盖关键路径 |

# 3. 总体架构

<div class="arch">
<div class="row"><div class="box c">Web<br><small>React + Vite</small></div><div class="box c">iOS / Android<br><small>Expo（RN）</small></div><div class="box c">桌面端<br><small>Wails v3 + React</small></div></div>
<div class="row"><div class="box s wide">共享包：阅读引擎（foliate-js 封装）· 核心逻辑 · 同步引擎 · API 客户端 · 设计 Token</div></div>
<div class="arrow">HTTPS · REST（OpenAPI）+ SSE ｜ 同步：pull / push</div>
<div class="row"><div class="box g wide">青简服务端（Go 单二进制）<br><small>认证 · 书库扫描 · 元数据 · 文件与缩略图 · 同步 · OPDS · AI 代理 · TTS 代理 · 任务队列</small></div></div>
<div class="row"><div class="box d">SQLite（WAL）<br><small>可选 PostgreSQL</small></div><div class="box d">书库目录<br><small>只读挂载</small></div><div class="box d">数据目录<br><small>缓存 / 缩略图 / 音频</small></div><div class="box o">可选 Worker<br><small>Python · 漫画 OCR</small></div></div>
<div class="arrow">外部（用户自配）：OpenAI 兼容 LLM / 视觉模型 · 云端 TTS</div>
</div>

**桌面端**把服务端核心作为 Go 库内嵌：单机启动即是一个完整的本地服务端，也可以登录远端服务端同步，复用同一套代码。

# 4. 技术栈总表

| 层 | 选型 | 理由 |
|---|---|---|
| 语言 | Go 1.26+；TypeScript 5（strict） | Wails v3 需要 Go 1.26+ |
| HTTP / API | chi 路由 + huma v2 | 在 Go 代码里定义接口并自动生成 OpenAPI 3.1 |
| 数据库 | SQLite（modernc.org/sqlite，无 CGO）；可选 PostgreSQL | 无 CGO 方便交叉编译出多架构镜像 |
| SQL 层 | sqlc + goose 迁移 | 类型安全、无运行时 ORM，SQLite / PG 两套方言 |
| 任务队列 | 进程内队列，持久化到 SQLite jobs 表 | 不额外依赖 Redis |
| 文件监听 | fsnotify + 定时全量校验 | NAS 上网络盘的 inotify 不可靠，靠定时扫描兜底 |
| 压缩包 | archive/zip、rardecode、sevenzip | CBZ / CBR / CB7 |
| 图片 | 纯 Go 缩放 + 可选 libvips 构建标签 | 默认镜像不依赖 CGO |
| Monorepo | pnpm workspace + Turborepo；server/、apps/desktop、Android 解压模块各为独立 Go 模块，用根目录 go.work 组成工作区（服务端 CI 与 Docker 用 `GOWORK=off` 单独构建） | 一个仓库管理所有端 |
| Web | React 19 + Vite + TanStack Router + TanStack Query + Zustand | 路由类型安全、服务端缓存、轻量状态 |
| 样式 | CSS 变量（来自 tokens.json）+ CSS Modules | 与 DRD 的 Token 一一对应 |
| App | Expo（当前稳定 SDK）+ Expo Router + expo-sqlite + expo-image + FlashList | 原生列表与图片性能 |
| App 阅读区 | react-native-webview 承载随 App 打包的单文件阅读页（原计划 Expo DOM 组件，改动原因见 6.4） | Web 与 App 用同一个阅读引擎和同一组 foliate-js 补丁 |
| App 音频 | 自写 Expo 模块 `modules/qingjian-tts`（AudioTrack / TextToSpeech + MediaSession + 前台服务）；内置离线 TTS 引擎 sherpa-onnx | 听书、后台播放、锁屏控制 |
| 桌面 | Wails v3（系统 WebView）+ 复用 Web 前端 | 体积小，复用 Web |
| 阅读引擎 | foliate-js（git submodule 锁定版本） | 支持 EPUB / MOBI / AZW3 / FB2 / CBZ / PDF |
| 客户端本地库 | Web：IndexedDB（Dexie）；App：expo-sqlite；桌面：内嵌服务端的 SQLite | 离线可用 |
| 国际化 | i18next（zh-CN 默认，en） | 面向开源社区 |
| 测试 | Go test + testcontainers；Vitest；Playwright；Maestro（App E2E） | 覆盖各端 |

# 5. 仓库结构

```
qingjian/
├─ apps/
│  ├─ web/            React + Vite
│  ├─ mobile/         Expo（iOS / Android）
│  └─ desktop/        Wails v3，前端复用 apps/web 构建产物
├─ packages/
│  ├─ reader/         阅读引擎：foliate-js 封装、主题、分页、高亮、TTS 分句（vendor/foliate-js 为 submodule）
│  ├─ comic/          漫画数据与翻页逻辑（方向、双页、预加载）
│  ├─ core/           领域模型、状态、业务规则（平台无关；已有书架筛选、角标、封面色、日期格式）
│  ├─ sync/           同步引擎（本地变更日志、pull / push、冲突处理）
│  ├─ api/            由 OpenAPI 生成的 TS 客户端与类型
│  ├─ tokens/         设计 Token → CSS 变量 / RN 主题
│  ├─ i18n/
│  └─ tsconfig/       共享 TypeScript 编译选项
├─ server/            独立 Go 模块（go.mod、.golangci.yml、sqlc.yaml）
│  ├─ cmd/qingjian/   服务端入口
│  ├─ internal/       各模块（见第 7 章）
│  └─ pkg/engine/     可被桌面端内嵌的服务端核心
├─ workers/ocr/       可选 Python Worker
├─ deploy/            Dockerfile、docker-compose.yml、反向代理示例
├─ docs/              文档站（PRD / DRD / 架构 / API）、英文 README
├─ e2e/ examples/ scripts/ assets/
└─ .github/           CI、模板、CONTRIBUTING / CODE_OF_CONDUCT / SECURITY
```

# 6. 客户端设计

## 6.1 阅读引擎（packages/reader）

- 封装 foliate-js 的 `foliate-view`，对外提供统一接口：`open(file|url)`、`goTo(cfi)`、`next/prev`、`setTheme`、`setLayout`、`highlight(cfi, style)`、`getTTSSegments()`、事件 `relocate / select / load`。
- 阅读主题、字号、行距通过注入 CSS 实现，映射 DRD 第 4.1 和 4.2 节。
- 位置统一用 **EPUB CFI**；TXT 先转换为单章 EPUB 再打开，保证所有格式都用同一种定位方式。
- 安全：所有书籍内容在 iframe 中渲染，CSP 只允许 `'self'` 脚本，书内 JS 一律不执行。
- 风险控制：foliate-js 官方说明 API 仍可能变化，所以用 submodule 锁定 commit，并在 packages/reader 内做适配层，业务代码不直接依赖它。
- 本地修复：不 fork、不改 submodule。需要修 foliate-js 时，在 `packages/reader/vite-plugin.js` 的 `FOLIATE_PATCHES` 里写精确的查找→替换，开发服务和构建复制 vendor 时生效；任何一条不匹配都会让构建失败。现有补丁让 Paginator 在新 View 的文档加载完成前不排版、不滚动、不读背景色（换书或切换版式时的竞态）。升级 submodule 时须逐条复核。

## 6.2 漫画（packages/comic）

| 端 | 渲染 |
|---|---|
| Web / 桌面 | 自研 React 组件：单页 / 双页、RTL / LTR、条漫虚拟滚动（IntersectionObserver） |
| App | 原生实现：翻页用 PagerView，条漫用 FlashList + expo-image（磁盘缓存、预加载后 5 页） |

共享逻辑：页序、方向、双页拼合规则、点击区域判定（30 / 40 / 30）、默认模式判断（高宽比 ≥ 2.5 判为条漫）。图片从服务端按尺寸取：`/pages/{n}?w=1080`，服务端缓存缩放结果。

## 6.3 Web

- SPA，可安装为 PWA；Service Worker 缓存应用壳和已打开的书。
- 由服务端直接托管静态文件（嵌入 Go 二进制），一个端口同时提供 Web 和 API。

## 6.4 App（Expo）

- 书架、笔记、灵感、设置、漫画、播放器为原生页面；小说阅读区承载共享阅读引擎，与原生层只交换翻页命令和异步的进度 / 目录 / 菜单事件，以及选中文字、点按划线事件和划线 / 闪烁命令（M2）。
- 书在手机上导入（或从可选的同步服务端下载）到 App 沙盒，离线阅读；本地库为 expo-sqlite，表结构与服务端同步模型一致。
- TTS：系统语音（Android `TextToSpeech`）与内置离线引擎 sherpa-onnx（音色包按需下载），由自写的 Expo 模块 `modules/qingjian-tts` 播放，支持后台和锁屏；连接了同步服务器时还可选服务器上配置的云端音色（`Cloud.kt`，离线 / 出错回退本机音色，见第 10 章）。
- 分发：GitHub Releases 提供 Android APK；iOS 先走 TestFlight，是否上架另行决定（T-02）。

**Android App（2026-12，提前于 M4）**——已在 `apps/mobile` 交付。它是**独立应用**：不需要服务端，打开即书架，书从手机导入，所有数据在手机上，断网可用；服务端只是可选的同步对象。

| 项目 | 实现 |
|---|---|
| 框架 | Expo SDK 58（React Native 0.88，新架构、Hermes）+ Expo Router；pnpm workspace 成员，Metro 用 Expo 默认的 monorepo 配置 |
| 本地库 | expo-sqlite（`src/lib/db/`：books、comic_pages、comic_chapters、progress、bookmarks、annotations、ideas、reading_time、settings，字段与服务端同步模型一致，删除写墓碑）；书文件、漫画页、封面放在 App 私有目录（`files/books`、`files/covers`），路径相对存库。仓储层 `repo.ts` 是纯 TS，Vitest 用 Node 内置 SQLite 跑同一套 SQL |
| 导入 | 系统文件选择器（单选 / 多选）与 SAF 文件夹（三层子目录）、「打开方式 → 青简」，以及 `files/inbox/`（启动时导入，E2E 用 adb 放书）。在设备上用 `@qingjian/core/formats` 解析：EPUB / MOBI / AZW3 / FB2 元数据与封面、TXT 编码与书名、CBZ / ZIP 解压到本地并按自然序排页；CBR（RAR 1.5–5）/ CB7（7z）先由本地 Expo 模块 `modules/qingjian-archive` 在设备上转成 ZIP 再走 CBZ 路径——它用 gomobile 绑定服务端的 `server/pkg/comicarchive`（即 `internal/archive`：rardecode BSD-2-Clause、sevenzip BSD-3-Clause，纯 Go，离线），AAR 由模块的 build.gradle 在构建时生成（需要 Go 与 NDK）；SHA-256 去重（对原始文件计算，与服务端一致）；逐个文件显示进度与错误 |
| 书架 | 与 Web 相同的筛选 Chip（`@qingjian/core`）、搜索、继续阅读；长按看详情或删除（连同文件） |
| 小说阅读 | **WebView 加载随 APK 打包的单文件阅读页** `file:///android_asset/qingjian/reader.html`：Vite 把 `@qingjian/reader`、锁定的 foliate-js（`FOLIATE_PATCHES` 由 `foliate()` 插件的 transform 打上）和 pdf.js（legacy 构建，worker 在页面线程内运行）打成一个 HTML，pdf.js 的 cmaps / 字体 / wasm 放在同一 assets 目录（`plugins/with-android-assets.js` 在 prebuild 时拷入）。页面用 file:// XHR 直接读书；读不到时向原生要文件，原生按 1.5 MB 分块 base64 传入（桥接）。TXT 在页面里转 EPUB（`txtToEPUB`），PDF 首页渲染为书架封面 |
| file:// 退路 | foliate 把每个章节放进 blob: URL 的 iframe 并直接访问其 document，这要求页面有可用的 origin。WebView 打开 `allowFileAccess` / `allowFileAccessFromFileURLs` / `allowUniversalAccessFromFileURLs` 时成立；否则 file:// 页的 origin 是不透明的，blob: 框架跨域、什么都渲染不出来。阅读页启动时探测一次（`reader-web/frames.ts`），不行就让 foliate 改用 srcdoc 加载框架（XHTML 先转成 HTML 序列化；经 `__foliateLoadFrame` 补丁接管 paginator / fixed-layout 的 `iframe.src`）。打开失败时原生层用「安全模式」重开一次：强制桥接传书 + srcdoc 框架。`scripts/e2e.sh app-reader` 在 Chromium 里验证 EPUB / TXT / PDF 在直接读取、桥接（不透明 origin）和安全模式下都能打开 |
| 漫画 | 原生：PagerView（翻页 / 日漫，日漫 RTL）、FlashList + expo-image 条漫，读本地解压的页面；进度写本地库 |
| 笔记 | 划线、笔记、灵感写本地库，笔记 / 灵感两个 Tab，Markdown 由 `@qingjian/core` 在本地生成后系统分享 |
| 同步（可选） | 「设置 → 同步（可选）」：输入地址（规范化后探测 `/api/health`、`/api/setup`），登录或创建管理员，令牌存 expo-secure-store；浏览服务端书库并把书下载进本地库（记下服务端书 id）；「立即同步」先把手机上自己导入、还没关联的书按文件内容的 SHA-256（与服务端扫描 / 上传算法一致）经 `POST /api/books/match` 关联到服务端同一本书，再增量推送 / 拉取（第 8 章：HLC、后写者胜、正文冲突副本、墓碑）：已关联书的进度、书签与划线 / 笔记，全部灵感（来源书 id 双向映射）；App 在前台时经 SSE 实时同步（8.6），旧服务端退回逐条接口合并；阅读时长只留在手机上。允许明文 HTTP（局域网自托管） |
| 设置 | 本机书库统计、今日 / 本周阅读时长与连续天数、同步（可选）、外观（跟随系统 / 浅 / 深）、语言（zh-CN / en）、版本 |
| 构建与分发 | 不用 EAS：CI 中 `expo prebuild` + Gradle `assembleRelease`，每次推送 main 上传 APK 工件，`v*` tag 附到 Release；有发布密钥 Secrets 时用发布签名，否则用 debug 签名 |
| 测试 | Vitest（本地库仓储、同步计划与合并、地址规范化与探测、进度映射、阅读页桥接、打包补丁）；Playwright `app-reader`（阅读页三种取书方式）；CI 在 API 34 模拟器上用 Maestro：`first-run.yaml`、`walkthrough.yaml`（导入）、`reader.yaml`（阅读与笔记）、`formats.yaml`（TXT/PDF/漫画/删除）、`relaunch.yaml`（重启与设置）、`listen.yaml`（听书，替身引擎）在飞行模式下跑，各自从书架开始，一处失败不挡住其余（测试书用 adb 放进 `files/inbox` 并修正属主与 SELinux 上下文，键盘固定为拉丁键盘），然后联网跑 `sync.yaml`（连接 CI 里的服务端、创建管理员、同步、下载一本书），脚本再用 curl 确认灵感已到服务端；截图进工件，logcat 中出现任何 JS 错误或崩溃即失败 |

为什么不用 Expo DOM 组件：DOM 组件由 Metro 打包，foliate-js 依赖 ES 模块动态导入、`import.meta.url` 和顶层 await，在 Metro 里无法原样运行，也无法套用 Vite 插件里的补丁；风险表（第 16 章）允许的手写 WebView 方案可以直接复用 Web 的构建链。AI 助读见第 9 章：配置与 Key 都在手机上，请求直接发往用户的接口。暂不包含：云端音色（M3 第二阶段）、iOS。听书第一阶段已在 App 中实现，见第 10 章。

## 6.5 桌面端（Wails v3）

第一阶段（本机模式）与第二阶段（连接模式、系统托盘、更新提示）已实现，代码在 `apps/desktop`（Go 模块 `github.com/bishuan/Qingjian/apps/desktop`，Wails **v3.1.0**，版本锁在 go.mod）。

**结构**

| 部分 | 位置 | 说明 |
|---|---|---|
| 窗口 | `apps/desktop/main.go`、`gui.go` | Wails 应用与一个 WebviewWindow（Linux GTK 4 + WebKitGTK 6.0，Windows WebView2，macOS WKWebView）；原生文件夹对话框；macOS 的「打开文件」Apple 事件 |
| 本机核心 | `apps/desktop/internal/local` | 不含 GUI 代码，单元测试覆盖：数据目录、启动 / 关闭内嵌引擎、免登录本地会话、回环 HTTP 服务、文件参数导入、单实例转交、代理绕过 |
| 服务端核心 | `server/pkg/engine` | 与服务端二进制同一个 `engine.New` / `Handler()`；为内嵌新增 `LocalSession`、`ImportFile`、`AddLibrary`、`DefaultConfig`，服务端二进制不调用它们 |
| 连接模式 | `apps/desktop/internal/remote`、`server/pkg/syncclient` | 见下文「连接模式」与「传书」；`internal/credentials` 存会话令牌，`internal/store` 原子写入数据目录里的小 JSON 文件（`desktop.json`、`sync.json`、`sync-state.json`） |
| 托盘与更新 | `apps/desktop/tray*.go`、`internal/update` | 见下文「系统托盘与更新提示」 |
| 前端 | `apps/web`（不另建前端） | 读到 `window.__QINGJIAN_DESKTOP__` 时：问候语不带用户名、侧栏显示「本机」、设置 → 账号显示本机模式与数据目录且不显示退出登录、书库「浏览」改用系统文件夹对话框 |

**内置服务端的访问方式**：引擎的 Handler 挂在 `127.0.0.1:<随机端口>` 上（`local.Serve`），窗口打开 `http://127.0.0.1:<端口>/<路由>?qj_desktop=<本次启动的随机密钥>`，密钥换成 `HttpOnly`、`SameSite=Strict` 的 Cookie 后重定向；没有这个 Cookie 的请求一律 403，Host 不是回环地址的请求（DNS 重绑定）也拒绝，所以局域网、本机其他程序和浏览器里的网页都用不了它。每个请求由包装层加上本地会话的 `Authorization: Bearer`，`POST /api/auth/logout` 变成空操作；HTML 页面在 `</head>` 前插入 `<script src="/desktop/desktop.js">`（同源脚本，CSP 不变）。没有采用 Wails 资产处理器（不占端口）：v3.1.0 在 Windows 上把响应整个缓冲后才交给 WebView2（AI 助读的 SSE 无法流式），macOS 的 WKWebView 不给自定义协议传二进制请求体（Wails 用 base64 文本转发，大文件导入不可行）。WebKitGTK 会使用环境变量里的 `http_proxy`，所以启动时把 `127.0.0.1,localhost,::1` 加进 `no_proxy`。

**本机模式**：`local.Start` 用 `engine.DefaultConfig()`，数据目录为 Linux `$XDG_DATA_HOME/Qingjian`（默认 `~/.local/share/Qingjian`）、macOS `~/Library/Application Support/Qingjian`、Windows `%LOCALAPPDATA%\Qingjian`（`--data` 或 `QINGJIAN_DESKTOP_DATA` 可改），fsnotify 监听与每 30 分钟校验照常；`LocalSession` 在空数据目录里创建唯一的管理员 `local`（随机密码，无人需要），每次启动签发新会话并吊销上一个；数据目录里已有服务端账号时拒绝启动（不会冒用服务端数据）。AI Key 仍由 `secret.key` + AES-256-GCM 加密。

**导入与打开**：Web 的拖放和 `<input type=file>` 在三种 WebView 里都直接可用（走上传接口，文件复制到 `<数据目录>/uploads`）；书库「浏览」调用 `POST /desktop/api/pick-folder`（原生文件夹对话框），书留在原处。命令行 `qingjian-desktop [书或文件夹 …]`：文件经 `engine.ImportFile` 导入（同内容返回已有的书），文件夹经 `AddLibrary` 成为书库，窗口直接打开最后一本书的 `/read/<id>` 或 `/comic/<id>`。

**单实例**：第一个进程在数据目录（路径过长时在临时目录，按数据目录哈希命名）监听 Unix 域套接字（Windows 10 1803+ 也支持）；后启动的进程把参数和工作目录发过去后退出，第一个进程导入后把窗口调到前台并 `SetURL` 到那本书。崩溃留下的套接字文件会被识别并替换。macOS 双击文件走 Apple 事件（`ApplicationOpenedWithFile`），不经过命令行。

**无窗口模式**：`qingjian-desktop --serve 127.0.0.1:<端口>` 不开窗口，用同一个包装层提供服务并打印带密钥的启动地址，供 Playwright 端到端测试（`e2e/desktop.py`）；Linux CI 另外在 Xvfb 下打开真实窗口截图（`apps/desktop/scripts/gui-smoke.sh`）。

**打包**（`apps/desktop/scripts/package.sh`，CI 的 Desktop 任务三平台各跑一次）：Linux `qingjian-desktop-linux-<arch>.tar.gz`（含 .desktop 与 `install.sh`，注册「打开方式」）；Windows `qingjian-desktop-windows-<arch>.zip`（go-winres 写入图标与清单，`-H windowsgui`）；macOS `qingjian-desktop-macos-universal.zip`（arm64 + x86_64 的 `Qingjian.app`，Info.plist 声明文档类型与 `NSAllowsLocalNetworking`，ad-hoc 签名）。图标由 `scripts/desktop-icons.py` 从 `assets/brand` 生成。均未做代码签名 / 公证。

**连接模式**（第二阶段）：本机书库始终是主库，可选连接一台自建青简服务端（「设置 → 同步」，`POST /desktop/api/sync/connect` / `disconnect`，`GET /desktop/api/sync` 查状态）。没有采用「窗口切到远端」或代理：两端都说第 8 章的同步协议，`syncclient.Replicate` 在本机引擎（进程内调用，用本地会话）与远端之间来回搬变更——按各自游标把本机的变更推到远端、远端的变更推到本机，两端各用自己的规则（HLC 后写者胜、正文冲突副本、墓碑）应用，客户端不做合并，只记住每条记录两边都有的版本（`synced`，作为推送的 base，并防止回声）。复制本身不搬书（传书见下段）：进度、书签、划线笔记只同步两边都有的书（本机书按文件 SHA-256 经 `POST /api/books/match` 关联），灵感全部同步并映射来源书 id；关联的书变化时两边的变更日志从头重读一次。状态存 `sync-state.json`（游标只在一批应用成功后前移，出错也保持一致）。实时：连接期间保持远端 `GET /api/sync/events`（断线指数退避重连），本机写入经 `engine.LocalChanges` 通知；收到远端通知 300 ms、本机写入 1.5 s 后同步，每 5 分钟兜底一次，与 App 相同；断网照常使用，恢复后补齐。会话令牌（不存密码）放系统钥匙串（go-keyring：Windows 凭据管理器、macOS 钥匙串、Linux Secret Service），没有钥匙串时 AES-256-GCM 加密存数据目录（密钥文件仅本用户可读；`QINGJIAN_CREDENTIALS=file` 强制此方式）。「断开连接」停止同步、尽力退出远端登录并忘记服务器，本机数据不删；重连同一服务器与账号沿用同步状态。

**传书**（v1.13）：连接后书架末尾列出「服务器上的书」（只在服务器上、本机没有同内容的书，`GET /desktop/api/sync/books` 按 SHA-256 比较本机书库与远端 `GET /api/books` 的 `hash`；没有 `hash` 的旧服务端不列出），每本可「下载到本机」：`internal/remote` 以 `GET /api/books/{id}/file?original=true` 流式下载到数据目录的 `transfers/` 临时目录，边下边算 SHA-256，与服务器给的哈希不符即失败，再经 `engine.ImportFile` 导入本机上传书库（同内容已存在则沿用）。本机独有的书在书的菜单里「上传到服务器」：`engine.LocalBookFile` 取原文件，multipart 流式 `POST /api/books/upload`（服务器上已有同内容时返回 `exists`，不重复）。传输一次一本，排队执行（`POST /desktop/api/sync/download` / `upload`，`GET /desktop/api/sync/transfers`），书架显示进度条、完成或失败原因（失败可重试）；完成后立即触发一次复制，两边按哈希关联，进度与笔记随之同步。`desktop.json` 的「自动下载服务器上的新书」「自动上传本机的新书」默认关闭，开启后每次复制成功都把新出现的书排进队列（自动传输失败的书本次运行不再自动重试，可手动重试）。断开连接会取消正在进行的传输。

**系统托盘与更新提示**（第二阶段）：托盘菜单显示 / 隐藏窗口、最近读的书（`engine.LocalBooks`）、退出；`desktop.json` 的「关闭窗口时最小化到托盘」默认关闭。Linux 只有会话总线上有 `org.kde.StatusNotifierWatcher` 时才建托盘（否则不显示图标，该选项不可用），Windows / macOS 总是可用。启动时（可在「设置 → 桌面」关闭或手动检查）`internal/update` 请求 GitHub `releases/latest`，有更新的版本时窗口底部显示提示，只打开 GitHub 发布页链接，由用户自己下载安装（安装包未签名，不自动下载或替换自身）；`QINGJIAN_UPDATE_URL` 供测试改地址。`e2e/desktop.py --server-bin` 另起一个真实服务端，端到端覆盖连接、双向同步、断开与更新提示。

**后续**：全局快捷键、自动安装更新（Wails updater）与代码签名 / 公证。

# 7. 服务端设计

## 7.1 模块

| 模块 | 职责 |
|---|---|
| auth | 用户、登录、会话令牌、API Token（给 OPDS 和第三方客户端用）；可选 OIDC |
| library | 书库（目录）管理、扫描、文件变更监听、去重（按内容哈希） |
| metadata | 解析 EPUB / MOBI / FB2 / PDF / CBZ 元数据与封面；ComicInfo.xml；手动编辑 |
| files | 文件下载（支持 Range）、漫画页面与缩略图（按宽度缓存） |
| reading | 进度、书签、阅读时长统计 |
| notes | 划线、笔记、灵感、标签、导出 Markdown |
| sync | 增量同步接口、变更游标、墓碑记录 |
| ai | 服务商配置、提示词模板、SSE 流式代理、漫画翻译任务与结果缓存 |
| tts | OpenAI 兼容 `/audio/speech` 代理、按句合成、音频磁盘缓存（LRU）、加密保存 Key |
| jobs | 扫描、缩略图、OCR、批量翻译等后台任务；可重试，可看进度 |
| opds | OPDS 1.2 / 2.0 目录，兼容 KOReader 等第三方阅读器 |
| admin | 用户管理、系统设置、存储占用、日志 |

## 7.2 多用户

- 首次启动进入引导页，创建管理员。默认**单用户模式**：隐藏用户管理，体验与个人应用一致。
- 开启多用户后，书库可设为共享或私有；进度、笔记、灵感、AI 配置按用户隔离。
- 角色：admin / member。密码用 argon2id；会话为不透明令牌（存哈希），App 可选择长期记住登录。

## 7.3 数据模型（核心表）

| 表 | 关键字段 |
|---|---|
| users | id, name, password_hash, role, created_at |
| libraries | id, name, path, kind（books / comics / mixed）, shared |
| books | id, library_id, type（novel / pro / comic）, format, title, authors, series, lang, direction, file_path, file_hash, size, cover_id, meta_json |
| chapters | id, book_id, idx, title, href（漫画为话，含页数） |
| progress | user_id, book_id, locator（CFI 或页码）, percent, device_id, updated_at |
| bookmarks | id, user_id, book_id, locator, label, updated_at, deleted_at |
| annotations | id, user_id, book_id, kind（highlight / note / ai）, locator（CFI 区间）, chapter, quote, body, color（teal / amber / blue / rose）, tags（JSON）, position（0–1，书内排序）, created_at, updated_at, deleted_at；image_id（漫画分格截图）随 M5 加入 |
| ideas | id, user_id, book_id?（删书后置空）, kind（text / sticky / voice）, body, locator, chapter, quote, created_at, updated_at, deleted_at；audio_id 随语音灵感加入 |
| reading_sessions | user_id, book_id, started_at, seconds |
| ai_providers | id, user_id（唯一）, base_url, model, api_key_enc（`v1:` + AES-256-GCM，绑定 user_id）, key_last4, vision_model（M5）, updated_at |
| ai_cache | key（sha256：用户 + 接口地址 + 模型 + 完整消息）, result, created_at（30 天后清理） |
| tts_providers | id, user_id（唯一）, base_url, model, voice, api_key_enc（同 ai_providers）, key_last4, updated_at（迁移 00006；音频缓存在文件里，见第 10 章） |
| comic_translations | book_id, page, lang, bubbles_json, model |
| changes | seq, user_id, entity, entity_id, op, at |
| jobs | id, kind, payload, status, progress, error, attempts |

所有用户数据的主键都是客户端生成的 UUIDv7，离线新建的记录同步时不会冲突。

**查询层**：SQL 只写在 `server/internal/store/queries/*.sql`，由 sqlc（v1.31.1，配置 `server/sqlc.yaml`）对照 goose 迁移生成 `server/internal/store/sqlcdb/`（已提交，不要手改）；`internal/store` 只做行到领域模型的转换。改完 SQL 或迁移后运行 `make sqlc`，CI 会重新生成并在生成代码与提交不一致时失败。书库搜索用 `instr(lower(列), lower(词)) > 0` 匹配书名 / 作者 / 系列：大小写不敏感仅限 ASCII（SQLite 的 `lower()` 不处理其他字母，中文不受影响），且 `%`、`_` 按字面匹配，不再是 LIKE 通配符。`queries/*.sql` 里（包括注释）只写 ASCII：sqlc 1.31.1 改写 `sqlc.arg()` 时按字节偏移计算，前面出现多字节字符会让改写后的 SQL 错位而无法解析。

## 7.4 笔记与灵感（M2）

| 项目 | 实现 |
|---|---|
| 表 | 迁移 `00003_notes.sql`：annotations、ideas（字段见 7.3）。时间为 unix 毫秒；删除只写 `deleted_at` 墓碑并更新 `updated_at`，供第 8 章的同步拉取 |
| 写入规则 | id 可由客户端生成（UUIDv7，`@qingjian/core` 的 `newId()`）；按 `updated_at` 后写者胜，客户端时间最多领先服务端 5 分钟；过期写入不生效并返回库中记录；他人的 id 一律 404。`kind` 跟随 `body`：有想法即 note，清空想法即 highlight，ai 不变 |
| 接口 | `GET /api/annotations`（bookId / kind / q 筛选）、`GET|POST /api/books/{id}/annotations`、`PATCH|DELETE /api/annotations/{id}`、`GET /api/annotations/export`（bookId 可选，lang、tzOffset）；`GET|POST /api/ideas`、`PATCH|DELETE /api/ideas/{id}`、`GET /api/ideas/export`。导出为 `text/markdown` 附件 |
| 阅读引擎 | `select`（选区稳定后：文字、CFI 区间、章节、位置、相对容器的矩形；鼠标松开即报，触摸在最后一次变化后 350 ms 报）、`mark`（点到已画的划线，不再算作翻页点击）、`setHighlights()`（经 foliate overlayer 画马克笔：每行下 45%，有想法的加虚线引用线）、`flash()`（跳转并闪烁 1.4 s）、`rectsOf()`（Web 边注对齐） |
| Web | 选中工具条、笔记 / 灵感弹层、右侧面板、边注（正文右侧需 200 + 间距的空间，否则只在面板里）、目录「笔记」页签、`/notes`、`/ideas`、`/read/{id}?at=<CFI>` 跳回 |
| Android | 阅读页把 `select` / `mark` 发给原生，原生画工具条与底部弹层，经命令下发 `highlights` / `flash` / `clearSelection`；WebView 的系统选字菜单以 `menuItems=[]` 关闭；笔记、灵感两个 Tab；复制用 expo-clipboard，导出走系统分享 |
| AI 讲解 | 「存为笔记」以 `kind = ai` 保存（Web：`POST /api/books/{id}/annotations`；App：本地库），locator 为选区 CFI；没有选区时（⌘J / 阅读菜单 / 带读本章）存当前页的点 CFI，`marksOf` 不为它绘制高亮 |
| 限制 | PDF（固定版式）可选字、保存、跳回，但 foliate 的固定版式渲染器没有 overlayer，划线不画在页面上，面板里有说明；漫画不提供划线（F-CM-12） |

# 8. 同步方案

**模型**：客户端本地库是主库（Android App 完全离线可用），服务端是汇合点。Web / 桌面端直接读写服务端，也订阅变更通知。实现于 M4（v1.9，2026-12-12）。

## 8.1 变更日志与游标

| 部分 | 实现 |
|---|---|
| 变更日志 | 表 `sync_changes`（迁移 `00007_sync.sql`）：`seq INTEGER PRIMARY KEY AUTOINCREMENT`、`user_id`、`entity`（progress / bookmark / annotation / idea / book，迁移 `00008_sync_more.sql` 起加 group / member / pref / reading，见 8.7）、`entity_id`、`changed_at`，`(user_id, entity, entity_id)` 唯一。每次写入把该记录的行删掉再插入，所以 seq 只增不减、每条记录只占一行。`user_id = ''` 表示所有用户都看得到的变化（书库里书的增删、文件缺失）。迁移时按时间把已有的进度 / 书签 / 划线 / 灵感各记一条 |
| 记录变更 | 在 store 层：`SaveProgress` / `SaveBookmark` / `SaveAnnotation` / `SaveIdea`（真的改了才记）、`Delete*At`、`UpsertBook` / `DeleteBook` / `SetMissing`。REST 接口、同步接口、桌面端内嵌引擎都经过 store，所以不会漏记。记完调用 `Store.OnChange` 钩子（通知 8.4 的 Hub） |
| 游标 | 客户端保存拉到的最大 seq（App：设置表 `sync.cursor`，并记下是哪台服务器的游标，换服务器从 0 开始） |
| `GET /api/sync/pull?since=&limit=&full=` | 返回 seq 之后的变化（每条记录读它**现在**的样子，删除的给墓碑 `deleted: true`），按 seq 升序；`more` 表示还有下一页；`limit` 默认 500、最多 1000 |
| `POST /api/sync/push` | 一批（≤ 500 条）本地变化：`entity`、`id`（进度用书 id）、`op`（upsert / delete）、`updatedAt`（HLC）、`base`（这台设备上次同步这条记录时的 updatedAt）和记录内容；逐条返回 `applied` / `stale` / `merged`（划线按字段与服务器版本合并，见 8.3）/ `conflict`（附 `conflictId`）/ `missing`（服务器没有这本书）/ `invalid`，以及推送后的最新游标 |
| 书 | `book` 变化只说「这本书新增 / 改了 / 删了 / 文件缺失」（标题、哈希、格式），书的文件不进同步，客户端按需下载；App 收到删除时保留本机的书和笔记，只是不再同步它们 |

## 8.2 混合逻辑时钟（HLC）

所有参与比较的时间戳（`updated_at`、删除时间）都是 HLC，服务端 `internal/hlc`、客户端 `@qingjian/core/sync` 的 `Hlc` 实现相同：

- 一个 int64，单位仍是 unix 毫秒：取墙上时间，但**永不后退**，并且总比本机见过的任何时间戳大——经典 HLC 的逻辑计数被折进毫秒（同一毫秒内多次写入、或收到比本机钟快的远端时间戳时，每次前进 1 ms）。这样数据库列、API 字段和界面上「x 分钟前」的含义都不变，旧数据也无需迁移。
- 收到远端时间戳就 `observe`：服务端在每次保存时观察客户端的时间戳，App 拉取时观察服务端下发的；于是「看过别人的修改之后再改」一定排在后面。
- 超前墙上时间 5 分钟以上的时间戳不跟随（REST 接口还会把它截到当前时间），防止一台时钟错乱的设备永远获胜。
- App 的本地写入（进度、书签、划线笔记、灵感）都用这台手机的 HLC 盖戳。

## 8.3 冲突规则

逐条记录按 updatedAt（HLC）比较，**后写者胜**；相等时保留已存的。服务端在 push 时裁决（`internal/api/syncmerge.go` 的 `decide`），App 在 pull 时对「同步期间本机又改了」的记录用同样的规则（`decidePull`）。

| 情况 | 结果 |
|---|---|
| 进度 | 记录级 LWW。别的设备的位置被拉下来时，正在读的页面**不跳**：Web 和 App 的阅读页都提示「另一台设备读到 第 X 章 · N%，跳转？」（跳转 / 留在这里），自己保存的位置（同一 `deviceId`）不提示；App 打开书之前拉到的位置不提示，书直接从新位置打开 |
| 书签 | 记录级 LWW |
| 笔记 / 灵感的正文两端都改了 | **保留较新、较旧的另存为冲突副本**（不采用「追加到历史」）：推送方的 `base` 早于服务器上这条记录的 updatedAt、且两边正文都非空且不同，就是两端都改过。较新的正文留在原记录；较旧的正文另存为一条新记录——笔记是同一段原文上的一条笔记，带 `冲突副本` 标签；灵感是一条新灵感，正文以「【冲突副本】」开头。副本 id 由（原 id，较旧版本的 updatedAt）确定性生成（服务端 UUIDv5，App 本地副本用 FNV 派生），重试推送不会产生第二份 |
| 划线的颜色与正文 | **按字段合并**：每条划线另有两个字段戳 `text_at`（正文 / 类型 / 标签）与 `color_at`（颜色），两端各改一个字段时都保留——服务端 `mergeAnnotation` 逐字段取较新的，结果与推送方不同时返回 `merged`（合并结果以新的 updatedAt 保存，各设备再拉取）；App 拉取时用 `@qingjian/core` 的 `mergeAnnotationPull` 做同样的合并。只有两端都在 `base` 之后改了正文才生成冲突副本。旧数据与旧客户端没有字段戳时取 updatedAt |
| 删除 vs 修改 | 删除是墓碑（`deleted_at`，并把 updated_at 设为删除时间）。删除时间 ≥ 修改时间：删除胜；修改晚于删除：记录复活（`deleted_at` 清空）；更早的修改不会复活已删除的记录 |
| 分组 | **按字段合并**：名称与位置各带字段戳 `name_at` / `position_at`，一台设备改名、另一台调整顺序时两者都保留——服务端 `mergeGroup` 逐字段取较新的（相等时保留已存的），结果与推送方不同时以新的 updatedAt 保存并返回 `merged`；Web 的 `PATCH /api/groups/{id}` 只给改动的字段新戳；App 拉取时用 `mergeGroupPull`。推送不带字段戳的旧客户端：与服务器相同的字段沿用原戳，不同的字段取这次的 updatedAt。删除分组仍是记录级墓碑 |
| 组内的书、偏好 | 记录级 LWW（组内的书按「分组 + 书」一条记录，移出是墓碑；删除分组是分组的墓碑，组内记录留在表里但不再列出，之后的修改让分组带着它们复活）；偏好每个键一条，只增不删 |
| 阅读时长 | 不比较时间：每台设备一行（书 + 日期 + 设备），push 带这台设备的当天累计，服务端取较大值，重复推送不重复计数；合计是各设备之和 |
| 推送失败的条目 | `stale` / `conflict`（本机输了）：本机把同步点设为服务器的 updatedAt，随后的 pull 拿到服务器版本；`merged`：同样等 pull 拿合并结果；`missing` / `invalid`：标记为已同步，不再反复推送 |

## 8.4 实时通知（SSE）

| 部分 | 实现 |
|---|---|
| `GET /api/sync/events` | 鉴权与其他接口相同（会话 Cookie 或 `Authorization: Bearer`），未登录 401。连上先发 `retry: 3000`，再发 `event: hello`（`id` 与 `data.cursor` 为当前游标）；该用户的数据有变化时发 `event: changed`（同上，最新游标）；空闲时每 25 秒发注释 `: ping`。**只通知、不带数据**，客户端再 pull |
| 断线重连 | 带 `Last-Event-ID`（或 `?since=`）重连：服务端游标比它新就立即发 `changed`，否则发 `hello` |
| 会话失效 | 每次心跳重新校验会话，登出或过期即断开，客户端重连得到 401 后停止 |
| 扇出 | `internal/realtime`：`Broker` 接口（`Publish(user, seq)`、`Subscribe(user)`），默认实现进程内 `Hub`。每个连接一个容量 1 的通道，只保留最新游标，慢客户端不阻塞写入，一阵写入合并成一次通知；每个用户可以有任意多个连接（手机、浏览器、桌面），`user = ''` 的变化发给所有人。多进程部署可换成 Redis pub/sub 或 PostgreSQL LISTEN/NOTIFY 的 Broker |
| 反向代理 | 响应头 `Content-Type: text/event-stream`、`Cache-Control: no-cache, no-transform`、`X-Accel-Buffering: no`；写超时清零（`http.ResponseController`）；gzip 中间件不处理 event-stream。`deploy/nginx.conf.example` 与 `deploy/Caddyfile.example` 为该路径关闭缓冲与压缩 |

## 8.5 墓碑与清理

- 划线、灵感、书签删除后保留墓碑 **90 天**（`store.TombstoneTTL`），服务端启动时和之后每小时清理一次过期墓碑及其变更行。
- 清理会把「同步下限」（设置项 `sync.floor`，被清理变更的最大 seq）抬高。客户端带来的游标低于它（且不为 0）时，pull 返回 `reset: true` 并从 0 全量下发；全量拉取的后续分页带 `full=true`，不再被重置；最后一页的游标不低于下限。App 收到 reset 后，删除本机那些「已同步过、没被本机改过、却不在全量结果里」的记录。

## 8.6 客户端

| 客户端 | 实现 |
|---|---|
| Android App | `src/lib/sync/engine.ts`（`runSyncV2`）：先按内容哈希关联书（`POST /api/books/match`），再推送 `updatedAt > syncedAt` 的进度 / 书签 / 划线笔记 / 灵感（`base = syncedAt`，用户编辑不重置 syncedAt），然后从游标拉取并应用（`decidePull`）。服务器没有同步接口（404）时退回旧的逐条接口合并（`runSync`）。`src/lib/sync/live.ts`：App 在前台且已登录时用 `connectSyncEvents` 保持事件流（expo/fetch 读流，失败时退回 XMLHttpRequest 的 progress 事件；XHR 的 responseText 会一直增长，所以每 10 分钟换一条连接），收到通知 300 ms 后拉取，本地写入 1.5 s 后推送（进度 4 s），重连后补拉，每 5 分钟兜底同步一次；进入后台先推送待发的修改再断开，回到前台立即同步；`createSyncScheduler` 保证同一时间只有一个同步、运行中再请求只补跑一次。「设置 → 同步」显示实时连接状态（已连接 / 正在连接 / 连不上，稍后重试 / 登录已过期）、上次同步时间、上次结果与错误 |
| Web | `src/lib/syncEvents.ts`：已登录的页面用 `EventSource` 订阅（同源 Cookie 鉴权，浏览器自带重连与 Last-Event-ID），收到 `changed` 300 ms 后 invalidate 书架、书、书签、统计、笔记、灵感、分组的 TanStack Query，并重新读取偏好（`src/lib/prefsSync.ts`：阅读设置改动后推到 `/api/prefs`，服务器上更新的值写回本地设置）；侧栏「书架分组」可新建 / 重命名 / 删除分组，书架按分组筛选，书的菜单「加入分组」；阅读页的远端进度提示见 8.3 |
| 桌面端 | 内嵌同一服务端引擎，Web 界面同上（本机事件流照常工作）。连接模式（6.5）：`server/pkg/syncclient`（Go，协议类型直接用服务端的 `api` 包）的 `Replicate` 在本机引擎与远端服务端之间双向复制，按内容哈希关联书，复制进度、书签、划线、灵感以及 8.7 的分组、组内的书（书 id 两端换算）、偏好和阅读时长（按读的那台设备分别推送，不会把各设备合成一台）；`apps/desktop/internal/remote` 保持远端 SSE，远端通知 300 ms、本机写入 1.5 s 后同步，每 5 分钟兜底；「设置 → 同步」显示连接状态、上次同步时间与结果 |

## 8.7 分组、偏好与阅读时长（同步补齐）

| 记录 | 实现 |
|---|---|
| `group` | 表 `shelf_groups`（id 可由客户端生成，名称、位置、字段戳 `name_at` / `position_at`、墓碑）；push / pull 的 `group` 带 `nameAt` / `positionAt`；`GET/POST /api/groups`、`PATCH/DELETE /api/groups/{id}` |
| `member` | 表 `shelf_members`，id 为 `分组id\|书id`；`PUT/DELETE /api/groups/{id}/books/{bookId}`。一本书可在多个分组里 |
| `pref` | 表 `user_prefs`，id 为键。只同步白名单：`reader.theme`、`reader.fontSize`、`reader.font`、`reader.spacing`（`GET/PUT /api/prefs`，每个键带 updatedAt）；AI 密钥、服务器地址、音色、设备 id 等留在各自设备 |
| `reading` | 表 `reading_time` 按（用户、设备、书、日期）一行，id 为 `书id\|日期\|设备id`；REST 保存进度时的 `readSeconds` 记到请求的 `deviceId`，push 用请求的 `deviceId`；`/api/stats` 的 `todaySeconds` / `weekSeconds` 为各设备之和 |
| App | 本地库第 4 版：`shelf_groups`、`shelf_members`（书不在手机上时记 `srv:` + 服务器书 id）、`prefs`、`reading_time.synced_seconds` 与 `reading_remote`（别的设备的时长，只用于统计）、划线的 `text_at` / `color_at`；第 5 版给 `shelf_groups` 加 `name_at` / `position_at`（改名只更新名称戳，上移 / 下移只更新位置戳）；书架分组标签与管理面板，长按菜单「加入分组」；阅读设置变化写入 `prefs` 并同步 |

WebDAV 作为**备份目标**保留（导出 / 导入完整数据包），不作为同步方式。

# 9. AI 方案

- **服务商抽象**：OpenAI 兼容协议（base_url + model + key），可以接入 OpenAI、DeepSeek、通义、本地 Ollama 等；文本模型和视觉模型分别配置。
- **一处提示词，两种链路**（M2 起）：快捷指令（解释这段 / 举个例子 / 术语表 / 本章总结 / 考考我，以及书架「让 AI 带读本章」用的 guide）、讲解风格（简洁 / 详细 / 提问引导）、中英两套提示词、SSE 解析、错误归类和会话状态（`AiConversation`）都在 `packages/core/src/ai`，不依赖任何平台，Vitest 覆盖。提示词版本 `PROMPT_VERSION`。由客户端组装消息（与 v1.0 设想的「服务端组装」不同），这样 Web 与离线独立的 Android App 发出的提示词完全一致。

| | Web | Android（独立 App） |
|---|---|---|
| 配置存放 | 服务端 ai_providers，按用户 | 手机：地址 / 模型 / 偏好在 AsyncStorage，Key 在 expo-secure-store（系统密钥库） |
| Key 可见性 | 只返回 key_last4；明文只在服务端内存里解密使用 | 只在本机显示 ••••后四位 |
| 请求链路 | 浏览器 → `POST /api/ai/chat` → 服务端加 Key 转发 → 流式 SSE（`delta` / `done` / `error{kind}`） | 手机 → 用户填写的 `<base>/chat/completions` 或 `<base>/responses`，expo/fetch 读流；expo/fetch 缺失或在收到响应前出错时改用 XMLHttpRequest（progress 事件逐段读，`@qingjian/core` 的 `xhrFetch` / `fallbackFetch`，之后优先用能用的那条）；没有可读流时整段读取 |
| 接口类型 | ai_providers.api（迁移 00005） | AsyncStorage 里的 `api` |
| 测试连接 | `POST /api/ai/test`（可用表单里未保存的值，`ok:false` 带原因） | 手机直接发一次 max_tokens=5 的请求 |
| 限流 / 缓存 | 每用户令牌桶（突发 10，每分钟 20）；相同会话命中 ai_cache | 无（直连用户自己的接口） |

- **接口类型**（v0.2.1 之后）：自动（默认）/ Chat Completions / Responses。Responses 发 `POST <base>/responses`，system 消息合并成 `instructions`，其余进 `input`，`max_output_tokens` 至少 16；读 `response.output_text.delta`，`response.completed` 结束，`response.failed` / `error` 按同样规则归类。自动：先走 chat/completions，若 404 / 405 / 410，或错误提到 responses / 已停用 chat/completions，且还没收到任何文字，就改走 /responses（若 /responses 也不存在，报 chat/completions 的原始错误）；测试连接成功会把实际用到的类型存下来，问答中探测到 Responses 也会记住。Go（`StreamAPI` / `WantsResponses`）与 TS（`streamChatCompletion` 的 `api` / `wantsResponsesApi`）规则一致。
- **Key 安全（Web）**：AES-256-GCM（`internal/secret`），主密钥取 `QJ_SECRET_KEY`（32 字节 base64），否则首次启动在数据目录生成 `secret.key`（0600，O_EXCL 防并发覆盖）；密文绑定 user_id，拷到别人的行里也解不开。主密钥丢失只影响已存 Key：用户重新填写即可。桌面本地模式下的 Key 存系统钥匙串（M6）。
- **错误原因**（F-AI-09）：401 / 403 → Key 无效；402，或 429 / 400 且正文提到 quota / billing / 余额 → 额度；其他 429 → 限流；404 → 模型或地址不对；5xx → 服务出错；连接失败 → 网络；首字节 60 秒、两段之间 60 秒没有数据 → 超时；流中途的 error 对象也按同样规则归类。Go（`internal/ai`）与 TS（`classifyHttpError`）规则一致，各自有测试。
- **隐私**（F-AI-07）：「仅发送选中内容」默认开启，只发选中文字（≤ 4000 字）、书名和章节标题；关闭后「本章总结」「带读本章」会附上当前渲染章节的文字（≤ 12000 字，阅读引擎 `sectionText()`；App 经阅读页协议 `sectionText` 取回）。开启时「本章总结」会在面板里提示只基于选段。
- **入口**：选中工具条「问 AI」（Web / App，点已有划线也有），Web 阅读页顶栏按钮与 ⌘J，App 阅读菜单「AI 助读」，Web 书架继续阅读卡片与每本书的菜单（漫画除外）「让 AI 带读本章」（`/read/$id?ai=guide`），App 书的长按菜单同样有。
- **缓存**：相同用户 + 接口 + 模型 + 完整消息命中 ai_cache（30 天），不重复计费；失败不缓存。
- **漫画翻译**：
  1. 默认用视觉模型：传入页面图片，要求返回 JSON（气泡框坐标、原文、译文、竖排与否），客户端按坐标叠加译文。
  2. 可选 Python Worker：先用本地模型检测文本区域并 OCR（如 comic-text-detector、manga-ocr），再交给文本模型翻译，成本更低，也可以完全离线（配合本地 LLM）。
  3. 结果写入 comic_translations；「翻译整话」作为后台任务执行，带进度。
- **框选问 AI**：客户端裁切选区图片后上传，附带作品名和已读话数，后端在提示词里约束「不剧透未读内容」。

## 9.1 AI 教学（Android，v1.10）

书的 AI 入口（阅读菜单「AI 助读」、选中「问 AI」）顶部可切换「助读 / 教学」。教学把整本书交给 AI 读完、编排成课程，再给孩子一节一节上课；默认方案（每课约 15 分钟、6000 字分块、串行请求等）可按使用反馈调整。

| 环节 | 做法 |
|---|---|
| 读全书 | 只在手机上：阅读页协议 `bookSection {id, index}` → `Reader.sectionPlain(index)`（重排书用 `section.createDocument()` 按块级元素分行取文字，PDF 用 pdf.js 文本层 `book.pageText`，扫描版无文字则不能备课），逐章写入 `teach_sections`（含章节名与章首 CFI）。全书上限 60 万字 |
| 确认 | 读完后显示字数、段数、预计请求数，用户点「确认备课」才把文字分段发给自己配置的 AI 服务（与助读同一 `askDirect`，直连、Key 在 expo-secure-store）。教学不受「仅发送选中内容」限制，面板上写明会发送全书 |
| 分块 | `@qingjian/core/teach` `planChunks`：目标 6000 字、上限 8000；小章合并，长章按换行 → 句末标点 → 硬切；每块记下（章节、起止偏移），可拼回原文 |
| 备课 | `lib/teach/prep.ts` `runPrep`：逐块「读书笔记」（标题 / 类型 / 概要 / 要点 / 字词），再把笔记按 9000 字分组「课程大纲」（单元 → 课次：目标、要点、所用块号），合并相邻同名单元后写 `teach_lessons`。每个结果到达即落库，暂停 / 出错 / 进程被杀后从第一个未完成的块或组继续；限流、超时、网络、5xx 退避 2 / 6 / 18 s 重试三次，Key / 额度 / 模型错误直接停下等用户处理；JSON 解析失败再问一次，仍失败用原文做兜底笔记 / 兜底大纲，不阻塞。`lib/teach/runner.ts` 每本书一个运行，App 内后台进行（离开阅读页不停），面板显示进度、暂停 / 继续 |
| 上课 | 课次第一次打开时请求「备课」讲稿（开场、2–4 个环节的讲解 + 题目、总结；原文节选 ≤ 8000 字），存库后复习不再请求。环节状态机 `nextCursor`：开场 → 讲解 → 提问 → 批改反馈 → … → 总结；光标每步落库，中途退出可续。批改：单选、与标准答案（`|` 分隔）规范化后相同的填空在本机判，简答与其余填空交 AI「批改」（对错、0–100 分、讲评、正确答案）；作答先 NFKC 转半角 |
| 进度 | 课次状态（未开始 / 上到一半 / 已完成）、本次作答平均分、错题本（答错且未标「已掌握」）；课程页 `/teach/[id]`、上课页 `/lesson/[id]`；书架长按菜单「AI 教学 · k/M 课」。重上一课开新的一轮作答，错题保留 |
| 语音 | 只留接口 `lib/teach/voice.ts`（`setTeachVoice`）；有语音时讲解卡片显示「朗读」，不经听书播放器 |

本地表（迁移第 3 版）：`teach_courses`（每本书一行，`ON DELETE CASCADE` 跟随 books）、`teach_sections`、`teach_chunks`（parts / 笔记 / 状态 / 重试次数）、`teach_plans`（分组 / 结果）、`teach_lessons`（讲稿、光标、轮次、得分）、`teach_answers`（题目、作答、对错、分数、讲评、正确答案、已掌握）。全部离线可看，不同步。提示词带 `【青简·教学】` 标记、用户消息首行是任务名，只输出 JSON，`extractJson` 容忍代码块、前后说明与尾逗号。测试：Vitest（core：分块、解析、本机批改、状态机、进度；mobile：库、续跑、重试、兜底、批改与错题本、读全书），Maestro `teach.yaml` 对 `scripts/fake-openai.mjs` 的教学分支走完 备课 → 上课 → 批改 → 进度 / 错题本。

# 10. TTS 方案

听书分两个阶段交付，**都已实现**：第一阶段是 Android App 的完全离线听书；第二阶段是 Web 听书（浏览器自带语音）和服务端的云端音色代理。

| 来源 | 第一阶段（Android） | 第二阶段（Web 与服务端） |
|---|---|---|
| 系统语音（离线） | Android `TextToSpeech`，默认音色，无需下载 | Web：Web Speech API（`speechSynthesis`），浏览器 / 系统自带的语音，默认 |
| 内置离线引擎 | [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) v2.0.4（Apache-2.0，官方 AAR，onnxruntime 静态链接版，构建时按固定 URL 下载并校验 SHA-256），只打 arm64-v8a 与 x86_64；32 位 ARM 手机用系统语音 | — |
| 云端音色 | 可选：经已连接并登录的同步服务器（`POST /api/tts/speak`），服务器未配置或连不上时不可选 / 回退本机引擎；不配置服务器时 App 完全离线 | 服务端 `internal/tts` 代理用户的 OpenAI 兼容 `POST {base}/audio/speech`，按句合成、磁盘缓存；Web 可选 |

**音色包**（按需下载，不进 APK）：都来自 k2-fsa/sherpa-onnx 的 `tts-models` 发布，大小、校验和与许可证按归档本身核对（2026-12）。

| 档位 | 归档 | 下载 | 许可证 | 音色 |
|---|---|---|---|---|
| 标准（推荐） | `vits-melo-tts-zh_en` | 167,006,755 B | MIT（MeloTTS） | 中英女声，44.1 kHz |
| 多音色 | `kokoro-int8-multi-lang-v1_1` | 147,052,523 B | Apache-2.0（Kokoro-82M v1.1-zh） | 温柔女声 sid 3（zf_001）、沉稳男声 sid 63（zm_014），24 kHz |
| 轻量 | `vits-icefall-zh-aishell3` | 31,559,701 B | Apache-2.0（icefall VITS · AISHELL-3） | 女声 sid 0、男声 sid 10，8 kHz |

- 下载：`files/tts/<id>` 下断点续传（`.part` + HTTP Range），校验 SHA-256 后用 commons-compress 解出 bzip2 / tar，跳过引擎用不到的文件（jieba 词典、espeak-ng 数据、`rule.far` 等）。下载地址默认是 GitHub，可在「设置 → 听书」填镜像：文件名接在末尾，或用 `{file}` 占位；输入先做 NFKC 规范化（中文输入法的全角字符、句号转半角），缺协议补 https。
- 选音色：设置为「自动」时用已安装音色包里的第一个音色（推荐包优先），没有音色包就用系统语音；内置引擎加载或合成失败时自动切回系统语音并提示。
- 分句：阅读页里用 foliate-js 的 TTS 模块按句切分（`Reader.ttsBatch()`，每句带 CFI 和全书进度），原生层通过 `ttsSegments` 按章分批取句，队列剩余不足 12 句时续取；正在读的句子用 `ttsMark` 在正文里高亮并翻到该页。
- 播放（`modules/qingjian-tts`，Kotlin Expo 模块）：内置引擎把 PCM 写进同一个 AudioTrack（0.5 秒缓冲，句间不重建、不重启），合成线程与播放线程分开、持续流水线（`Buffering.kt`）：按秒预合成（引擎实时率 RTF ≤ 0.5 时备 15 秒，RTF 每高 0.1 多备 6 秒，上限 90 秒 / 48 句），RTF 与每字时长在本机实测（未测时按 1.0，测量值限制在 0.05–4）；一句在已合成部分足够播到其后约 12 秒合成完时开播，合成跟不上时停在句间而不是句中，但只要已有声音，最多等 2 秒（开播 / 跳句后的第一句）或 4 秒（v0.3.1 按整句计算且不设上限，长句在慢手机上要等几分钟，见 CHANGELOG）；超过 40 字的句子按标点（其次空格）切片送引擎，第一片不超过 24 字，不切开代理对；线程数取大核数（2–4，先看 `cpu_capacity` 再看最高频率，分不出时 2–3），合成线程普通优先级、播放线程 `THREAD_PRIORITY_URGENT_AUDIO`；JS 调用的播放命令是 Expo `AsyncFunction`（按序在模块队列线程执行，不占 JS 线程）；系统语音 15 秒内未开始朗读则暂停并报错；系统语音走 `TextToSpeech`。MediaSession + 前台服务（`mediaPlayback`）负责后台、锁屏和通知控制；语速 0.8×–2.0×；定时 15 / 30 / 60 分钟或「本章结束」。
- 界面：播放页（封面、整句卡片、本章进度波形、上一句 / 播放 / 下一句、语速、音色、定时）、App 底部迷你播放条、「设置 → 听书」（默认音色、语速、音色包下载 / 删除、下载地址）。听到的位置写回阅读进度。
- 测试：Vitest 覆盖队列、续取、本章结束、定时、音色选择与镜像地址；JUnit 覆盖预合成与停止规则（CI 跑 `:qingjian-tts:testReleaseUnitTest`）；Maestro `listen.yaml` 在模拟器上用替身引擎（`files/tts/FAKE_ENGINE`，静音 PCM，走同一条 AudioTrack 路径）跑完书架「听书」→ 播放 → 正文高亮 → 下一句 → 迷你播放条 → 暂停，CI 不下载任何音色包。

**第二阶段：Web 听书与云端音色**

- 共用规则：队列规则（`LOW_WATER` 续取、本章结束、定时、语速档位）从 App 移到 `packages/core/src/tts`（`@qingjian/core/tts`，不依赖阅读引擎，用结构类型 `TTSBatchLike`），App 的 `src/lib/tts/queue.ts` 只做 re-export。
- Web 播放（`apps/web/src/lib/listen`）：`session.ts` 向 `Reader.ttsBatch()` 按节取句，`Reader.speak(cfi)` 高亮当前句并翻到该页，听到的句子（暂停、换节、读完时，其余每 15 秒最多一次）以 `readSeconds: 0` 写回阅读进度。入口：阅读页顶栏「听书」（有选区时从选区开始）和书架继续阅读卡片的「听书」（`/read/:id?listen=1`）；播放条替换阅读页底栏：上一句 / 播放暂停 / 下一句、当前句与本章进度、语速（点按循环 0.8×–2.0×）、音色、定时（15 / 30 / 60 分钟或本章结束）、关闭听书。PDF 不能听书。
- Web Speech 的坑（`engines.ts` / `speech.ts`）：Chrome 的语音列表异步加载，先 `getVoices()`，为空时等 `voiceschanged`（最多 1.5 秒）；网络语音一段话超过约 15 秒会被截断，所以每句再按标点切成 ≤ 80 字（网络语音 ≤ 40 字）的多个 utterance，并在播放中每 10 秒 `pause()`/`resume()` 一次保活；utterance 对象保留引用，防止被回收后不触发 `end`；`cancel()` 后部分浏览器不触发事件，由引擎自己结束等待。语速只能从下一个 utterance 生效，改语速时重读当前句。音色按书的语言排序（同地区 > 同语言，默认 > 本地 > 名称），保存的音色不再可用时自动选最合适的。
- 云端音色（服务端 `internal/tts` + `internal/api/tts.go`）：每个用户一份配置（`tts_providers`：接口地址、模型、音色、加密的 Key），Key 与 AI 助读一样用 `secret.key` 主密钥 AES-256-GCM 加密、绑定用户 id，接口只返回后四位；Key 留空且接口地址与 AI 助读相同时直接沿用 AI 的 Key。`POST /api/tts/speak {text, voice?, speed?}` 返回音频（上游给什么 `audio/*` 就转什么，默认请求 mp3），`X-TTS-Cache: hit|miss`；失败时返回 problem details，`detail` 是与 AI 助读相同的原因（not_configured 409、rate 429、timeout 504，其余 502）。`/api/tts/settings`（GET / PUT / DELETE）、`/api/tts/test`（读一句短语，失败返回 `ok: false` 与原因）。
- 缓存：键是 sha256（规范化后的接口地址、模型、音色、语速、格式、文本），不含 Key，同一句在不同用户、不同设备间复用；音频存在 `<cache dir>/tts/<key>`（首行 Content-Type），命中时更新 mtime，总量超过 `tts_cache_size`（`QJ_TTS_CACHE_SIZE`，默认 512 MB，0 关闭）时按 mtime 从旧到新删到 90%；启动时重新统计大小并清理写到一半的临时文件。只有未命中的请求计入每用户限流（90 次 / 分钟，突发 30）。Web 端始终请求 1.0× 的音频，用 `<audio>.playbackRate`（保持音高）调语速，所以一段缓存服务所有语速；播放当前句时预取后两句。
- 回退：云端请求或播放失败（Key 无效、额度、网络、无法解码的音频等）时提示原因，本次改用系统语音从当前句继续；「设置 → 听书」可选系统语音 / 云端音色、系统语音与默认语速（存在浏览器里），配置云端接口并「测试」「试听」。
- Web 选区「朗读」与系统媒体控件：选区工具条（`SelectionBar`）在「问 AI」与「复制」之间加「朗读」（PDF 不显示），调用与顶栏「听书」相同的 `startListening`，`from` 为选区 CFI，从包含选区起点的句子开始。播放条打开期间 `lib/listen/media.ts` 绑定 Media Session API：`MediaMetadata` 的 title 为当前章节、album 为书名、artist 为作者、artwork 为封面（书有封面时，绝对 URL）；`play` / `pause` / `previoustrack` / `nexttrack` 接到会话的播放、暂停、上一句、下一句；`playbackState` 跟随会话状态；关闭听书时清除元数据和处理器。没有 `navigator.mediaSession` / `MediaMetadata` 或不认识某个动作的浏览器静默跳过。浏览器一般只在页面实际播放音频时显示媒体控件：云端音色（`<audio>`）总会显示，系统语音视浏览器而定。
- App 与云端音色（经同步服务器，可选）：App 本身不接任何语音服务、不保存 AI / 语音 Key。只有在「设置 → 同步」连接并登录了同步服务器时，`src/lib/tts/cloud.ts` 才用同步令牌请求 `GET /api/tts/settings`（5 秒超时）；`configured` 为真时「设置 → 听书」与播放页的音色列表出现「云端音色（经同步服务器）」，其 `updatedAt` 作为标签（服务器换了音色，手机缓存随之失效），否则该项显示为不可选并写明原因（未连接 / 连不上 / 登录过期 / 未配置）。「自动」永远不选云端音色；选了云端音色但开始听书时服务器不可用，本次用离线音色（同「自动」：已装音色包优先，否则系统语音）并提示原因。
  - 播放（`modules/qingjian-tts` 的 `Cloud.kt`）：`VoiceSpec` 增加 `cloud` 引擎（服务器地址、令牌、标签与离线 `fallback`）。`CloudEngine` 实现 `PcmEngine`：每句 `POST {server}/api/tts/speak {text, speed}`（`Authorization: Bearer <同步令牌>`），WAV 直接解析（`Pcm.kt`，8/16/24/32 位整数与 32 位浮点、多声道混为单声道），其余格式（MP3 / AAC / Opus 等）用 `MediaExtractor` + `MediaCodec` 解码，统一线性重采样到 24 kHz，交给与内置引擎相同的 AudioTrack、按秒预取、暂停 / 跳句 / 语速重启和 MediaSession / 前台服务路径。手机端另有 `cacheDir/tts-cloud` 的 48 MB LRU 缓存，键为 sha256（服务器、标签、语速、文本）。E2E 的替身引擎（`FAKE_ENGINE`）只替代离线音色，云端音色仍真实请求服务器。
  - 回退：连不上服务器（`offline`）、401（`auth`）、409 / 404（`notConfigured`，旧服务器没有该接口）、音频无法解码（`decode`）或服务端返回的语音接口错误（key、quota、rate、timeout、model、server、bad_response、network）时，播放器从当前句改用 `fallback` 离线音色继续，`onError {code: 'cloud', reason}` 通知 JS 提示原因；服务器不可达类原因会把云端音色从列表里暂时移除，直到下次检查。
- 测试：Go 单测覆盖代理（请求体、Content-Type、错误原因映射）、缓存命中 / 淘汰 / 重开、设置的加密保存与 AI Key 复用（`pkg/engine/tts_test.go`）；Vitest 覆盖切句、音色排序与异步语音列表、播放会话（顺读跨节、暂停续读、上一句 / 下一句、改语速、本章结束、定时、云端失败回退）；Playwright `e2e/listen.py` 给页面注入替身 `speechSynthesis`（语音延迟到达），用 `scripts/fake-openai.mjs` 的 `/audio/speech`（静音 WAV）走完系统语音与云端音色两条路径和回退，并验证选区「朗读」从选中句开始、Media Session 的元数据与四个动作（注入脚本记录 `setActionHandler` 后直接调用）。Vitest 另覆盖 `media.ts`（元数据、播放状态、动作、浏览器不支持时跳过）与 `SelectionBar` 的「朗读」。App 端：Vitest `cloud.test.ts`（无服务器不发请求、就绪 / 各失败原因、超时、音色选择与回退、`nativeVoice` 不含 Key），JUnit `PcmTest`（WAV 解析、混音、重采样、缓存键、LRU 清理）；Maestro 在同步之后由脚本给服务器配置指向假语音接口的云端音色，`listen-cloud.yaml` 选择云端音色听书（脚本检查假接口收到经服务器转发的请求），再把服务器音色改成 `broken`（返回无法解码的音频），`listen-cloud-fallback.yaml` 验证自动改用离线音色继续朗读。

# 11. 部署

| 方式 | 说明 |
|---|---|
| Docker（推荐） | `ghcr.io/bishuan/qingjian`，支持 amd64 / arm64；挂载 `/books`（只读）和 `/data` |
| 二进制 | GitHub Releases 提供 Linux / macOS / Windows（amd64 / arm64）单文件，内嵌 Web 界面，附 SHA256SUMS |
| 桌面应用 | 自带服务端，不需要单独部署 |

```
docker run -d -p 8080:8080 \
  -v /volume1/books:/books:ro \
  -v /volume1/qingjian:/data \
  ghcr.io/bishuan/qingjian:latest
```

- 配置：环境变量优先，其次 `/data/config.yaml`。
- 数据目录：`db.sqlite`、`cache/`（缩略图、页面）、`audio/`、`backups/`；内置每日自动备份数据库，保留 7 份。
- HTTPS：建议放在反向代理（Caddy / Nginx）后面，仓库提供配置示例。
- 资源目标：空闲内存 ≤ 80MB；扫描 10,000 本书 ≤ 10 分钟（NAS 机械硬盘）。
- 部署验证：CI 的 Docker 任务在多架构构建后，用 `deploy/docker-compose.yml` 原样起服务（`up --wait` 等镜像 HEALTHCHECK 通过），再检查 `/api/health` 和 Web 首页。

# 12. 安全

- 书库路径一律规范化，并校验在库目录之内，防止路径穿越；书库目录只读挂载。
- 书籍内容用 CSP + iframe 沙箱隔离；上传文件校验类型和大小。
- 登录和 AI 接口限流；管理接口只对 admin 开放。
- 依赖扫描（govulncheck、npm audit）放进 CI；漏洞报告流程写进 .github/SECURITY.md。

# 13. 工程化与开源

| 项目 | 规范 |
|---|---|
| 许可证 | GPL-3.0（2026-12-09 定） |
| 分支与提交 | main 为主干，功能分支走 PR；Conventional Commits |
| 版本 | 语义化版本；各端统一版本号；Changesets 生成变更日志 |
| CI（GitHub Actions） | lint（golangci-lint、ESLint、Prettier）→ 单元测试 → OpenAPI 与 TS 类型一致性检查 → Playwright E2E → 构建镜像 |
| 发布 | GoReleaser（二进制 + Docker）、Wails 打包签名、EAS Build |
| 文档 | 文档站包含安装、配置、API 参考（由 OpenAPI 生成）、贡献指南 |
| 社区文件 | README（中 / 英）、CONTRIBUTING、CODE_OF_CONDUCT、SECURITY、Issue / PR 模板 |
| 开发环境 | `pnpm dev` 同时启动服务端（air 热重载）和 Web；提供示例书库（公版书和原创示例漫画） |

# 14. 测试策略

| 层 | 工具 | 重点 |
|---|---|---|
| 服务端单元 / 集成 | go test、testcontainers（PG） | 扫描、元数据解析、同步冲突、权限；AI 代理对 httptest 假 OpenAI（SSE、401 / 429 / 额度 / 中途错误 / 断流 / 连接失败）、Key 加密 |
| 共享包 | Vitest | 同步引擎、漫画翻页逻辑、CFI 工具、AI 提示词 / SSE 解析 / 会话状态 |
| Web E2E | Playwright | PRD 第 5 章关键流程、各阅读主题截图对比；AI 助读对 `scripts/fake-openai.mjs`（流式、存为笔记、AI 讲解筛选、错误与重试） |
| App E2E | Maestro、Playwright | 飞行模式下：首次打开 → 导入 → 阅读 → 划线 → 笔记 → 灵感；PDF；漫画三种模式；联网后 AI 助读（App 直连宿主机上的假 OpenAI，`maestro/ai.yaml`）与同步。离线阅读页三种取书方式（Playwright） |
| 兼容性样本 | 测试书库 | EPUB 2 / 3、竖排、固定版式、损坏文件、超大漫画 |

# 15. 里程碑

| 里程碑 | 服务端 | 客户端 |
|---|---|---|
| M1 · 能读 | 书库扫描、元数据、文件服务、认证 | Web 书架与阅读、漫画三种模式、本地进度 |
| M2 · 读懂（已交付） | 笔记 / 灵感 API、AI 代理（文本） | AI 助读、划线、笔记、灵感、导出（Web 与 Android） |
| M3 · 能听（已交付） | TTS 代理与缓存（OpenAI 兼容 `/audio/speech`） | 第一阶段：Android 离线听书（系统语音 + sherpa-onnx 音色包）、句子高亮；第二阶段：Web 听书（Web Speech API，选区朗读、系统媒体控件）、云端音色（Web，以及 Android 经同步服务器） |
| M4 · 多端 | 同步接口、SSE、OPDS | Expo App（含后台播放）、Wails 桌面端、离线与同步 |
| M5 · 进阶 | 漫画翻译任务、OCR Worker | 气泡翻译、框选问 AI、术语标注、语音灵感 |

M1 完成后发布第一个公开预览版（v0.1），之后每个里程碑发一个小版本。M4 的 Android App 已提前交付为独立离线应用（本地导入、阅读、漫画、笔记，可选同步，见 6.4）；后台播放、iOS 与桌面端仍属于 M4。

# 16. 风险与对策

| 风险 | 影响 | 对策 |
|---|---|---|
| foliate-js 接口变动 | 阅读引擎需要跟着改 | submodule 锁版本 + 适配层 + 构建期补丁校验 + 回归测试书库 |
| Expo DOM 组件性能与通信延迟 | App 阅读翻页卡顿 | 翻页逻辑全部放在页面内部完成，只异步上报进度；Android MVP 已采用手写 WebView + 随 App 打包的单文件阅读页（6.4） |
| 后台 TTS 平台限制 | 锁屏后朗读中断 | Android：MediaSession + mediaPlayback 前台服务，内置引擎自己写 AudioTrack |
| 视觉模型识别气泡不稳定 | 翻译错位 | 提供 OCR Worker 路线；支持手动调整气泡 |
| SQLite 并发写 | 多用户同时写入时阻塞 | WAL + 单写入协程；规模大时切换 PostgreSQL |
| 三套 UI 工作量 | 进度慢 | Web 与桌面共用；共享包承担业务逻辑；App 只写界面层 |

# 17. 待确认

| 编号 | 问题 | 建议 |
|---|---|---|
| T-01 | 开源许可证 | 已定：GPL-3.0 |
| T-02 | iOS 是否上架 App Store | 未定；建议先 TestFlight。Android 先以 APK 分发（GitHub Actions / Releases），是否上架应用商店同样未定 |
| T-03 | 默认推荐的云端 TTS 服务商 | 先做 OpenAI 兼容接口，再加其他 |
| T-04 | 项目与组织名（GitHub、镜像名） | 与产品名一起定 |
