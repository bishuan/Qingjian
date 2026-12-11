# 更新日志

每个版本的变化都记在这里，发布时 Release 页面的说明直接取自本文件对应章节。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [未发布]

### 新增
- **AI 助读**（Web 与 Android）：选中文字点「问 AI」，或用阅读页的「AI 助读」按钮 / ⌘J（Web）、阅读菜单（Android）；书架「继续阅读」卡片上的「让 AI 带读本章」（Web 与 Android）直接带你读当前章节。
  - 面板引用原文，快捷指令：解释这段、举个例子、术语表、本章总结、考考我；可以继续追问，多轮对话围绕选段、书名和章节。
  - 讲解风格可选简洁、详细、提问引导。
  - 回答逐字流式显示，等待时有三点动画；失败时说明原因（Key 无效、额度用完、请求太频繁、网络、超时、模型不存在）并可一键重试。
  - 每条回答可「存为笔记」（带 AI 徽标，出现在笔记的「AI 讲解」分类，点开跳回原文）或「记为灵感」。
- **AI 设置**：填写任意 OpenAI 兼容接口（OpenAI、DeepSeek、通义、本地 Ollama 等）的地址、API Key 和模型，可「测试连接」；Key 只显示后四位。「仅发送选中内容」默认开启，只发送选中文字、书名和章节标题。AI 是除同步外唯一需要联网的功能。
  - Web：请求经你的青简服务器转发，Key 用 AES-256-GCM 加密保存（新增可选环境变量 `QJ_SECRET_KEY`，默认在数据目录生成 `secret.key`，请一起备份）；按用户限流，相同问题命中缓存不重复计费。
  - Android：手机直接请求你填写的接口，Key 存在系统密钥库，**不需要青简服务器**。

## [v0.1.2] - 2026-12-11

这一版把 Android App 重做成**独立 App**，并带来 M2 的划线与笔记。

### 新增
- **Android 独立 App**：打开即是书架；从手机直接导入书和漫画（EPUB、MOBI、FB2、TXT、PDF、CBZ、ZIP 漫画），书、进度、笔记都存在手机本地 SQLite，完全离线可读。服务器只是设置里的可选同步，不再需要先连服务器或电脑。
- 手机端书籍格式处理：TXT 自动转 EPUB，漫画压缩包解析，Markdown 导出。
- **划线、笔记、灵感**（Web 与 Android）：选中文字即可划线、写批注、记灵感；荧光笔样式划线；按书导出 Markdown。服务端新增对应 API 并参与同步。
- 重新启动后「继续阅读」回到上次读的那本（含漫画）。

### 修复
- 划线高亮准确贴合文字，不再残留闪烁。
- 导入书籍时书架不再被滚走；笔记面板滑入后才聚焦输入框。
- PDF 文本层上的选区可以正常划线。

### 测试与工程
- Android 模拟器 E2E（Maestro）拆成独立流程：离线首次使用、完整走查、再与 CI 服务端同步；走查截图自动发布到 `android-shots` 分支，README 附 7 张 App 截图。
- 新增 App 离线阅读页 E2E（file:// 打开 EPUB、TXT、PDF）。

### 已知问题
- 手机上暂不能导入 CBR/CB7，请先在电脑上转成 CBZ。
- 手机本地导入的书暂不与服务端同一本书自动关联，它们的划线只保存在手机上（灵感照常同步）。
- APK 仍用调试密钥签名；以后改为正式签名时需要先卸载再安装。

## [v0.1.1] - 2026-12-10

### 新增
- **Android App 预览版**（Expo SDK 58）：书架、阅读、漫画、设置；APK 附在 Release 页面。
- CI 每次推送都构建 APK，并在 Android 模拟器上用 Maestro 跑端到端测试。
- 毛玻璃效果加强；首次设置后直接进入书架；可从书架移除书。
- URL 书源支持自定义请求头。

### 修复
- 旧版 WebView（约 Chrome 113）：自动改用 legacy 版 pdf.js，补上 `Object.groupBy` / `Map.groupBy`。
- 收起的侧边栏中导航图标保持可见。
- 续读使用最新进度；中文输入法的全角服务器地址可被识别。

### 文档
- README 更新为青瓷配色截图，补充 Android 安装说明；架构文档 v1.2、PRD v1.3。

## [v0.1.0] - 2026-12-10

首个版本：M1 · 能读。

### 新增
- **Go 服务端**：认证（默认单用户，可多用户）、书库扫描、元数据、文件服务；SQLite（可选 PostgreSQL），查询层由 sqlc 生成。
- **Web 界面**（React 19）：初始化与登录、书架、小说阅读器、漫画阅读器（单页、日漫双页、条漫）、书库设置；阅读进度保存与续读。
- 导入：网页上传（刷新后上传面板仍在）与浏览服务器目录。
- 格式：EPUB、MOBI、FB2、TXT、PDF（扫描件、流式加载、缩放、封面、元数据）、CBZ，以及纯 Go 实现的 CBR（RAR 1.5–5）和 CB7（7z）。
- 青瓷配色、毛玻璃框架、全新「执笔手 + 书」应用图标。
- 示例书库：鲁迅 EPUB、朱自清 TXT、三本原创 CBZ 漫画（均为公有领域或原创）。

### 部署
- 多架构 Docker 镜像 `ghcr.io/bishuan/qingjian`，docker compose 一键部署（含 Kiri 说明）；Linux、macOS、Windows 二进制。
- 许可证 GPL-3.0。

[未发布]: https://github.com/bishuan/Qingjian/compare/v0.1.2...main
[v0.1.2]: https://github.com/bishuan/Qingjian/compare/v0.1.1...v0.1.2
[v0.1.1]: https://github.com/bishuan/Qingjian/compare/v0.1.0...v0.1.1
[v0.1.0]: https://github.com/bishuan/Qingjian/commits/v0.1.0
