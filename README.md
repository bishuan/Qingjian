<p align="center">
  <img src="assets/brand/icon-rounded-256.png" width="96" height="96" alt="青简 logo" />
</p>

<h1 align="center">青简</h1>

<p align="center">读得慢一点 · 想得深一点<br/>开源、可自托管的小说与漫画阅读器</p>

<p align="center">
  <a href="https://github.com/bishuan/Qingjian/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/bishuan/Qingjian/actions/workflows/ci.yml/badge.svg" /></a>
  <a href="LICENSE"><img alt="License: GPL-3.0" src="https://img.shields.io/badge/license-GPL--3.0-5A9E96" /></a>
  <a href="https://github.com/bishuan/Qingjian/pkgs/container/qingjian"><img alt="Docker" src="https://img.shields.io/badge/docker-ghcr.io%2Fbishuan%2Fqingjian-3A7D77" /></a>
</p>

<p align="center"><b>中文</b> · <a href="docs/README.en.md">English</a></p>

---

青简把本地书库里的**小说、专业书和漫画**放进同一个书架：一条 `docker run` 跑在你的 NAS / VPS / 本机上，书籍和阅读记录只存在你自己的服务器里，默认不发出任何遥测。

> 当前版本：**v0.4.1（2026-12-30 发布）**：书架支持**系列**、自选导入位置；划线、笔记、灵感、Markdown 导出和 **AI 助读**；**听书**（Android 离线音色（含播音女声，可试听），Web 浏览器语音，均可用服务端代理的云端音色）；手机、浏览器、桌面端之间的**实时同步**（进度、笔记、书架分组、阅读偏好、阅读时长）；Windows / macOS / Linux **桌面端**（本机模式免登录、离线，可选连接同步服务器并互传书本）。**Android App**独立运行、离线可用，服务器仅用于可选同步（见 [Android App](#android-app预览)）。iOS 暂不做，见 [路线图](#路线图)。
>
> 每个版本更新了什么见 [更新日志](CHANGELOG.md) 和 [Releases](https://github.com/bishuan/Qingjian/releases)。

## 截图

| 书架 | 小说阅读 |
|---|---|
| ![书架](docs/images/shelf-v0.1.1.png) | ![阅读页](docs/images/reader-v0.1.1.png) |
| **日漫 · 双页（从右到左）** | **条漫 · 上下滑动** |
| ![日漫双页](docs/images/comic-manga-v0.1.1.jpg) | ![条漫](docs/images/comic-webtoon-v0.1.1.jpg) |

### Android App（模拟器截图，飞行模式）

以下截图来自 CI 在 Android 模拟器上用 Maestro 自动走查（全程飞行模式，没有服务器），每次 `main` 构建都会重新生成。

| 首次打开 | 本机书架 | 划线与笔记 | 笔记 Tab |
|---|---|---|---|
| ![首次打开：空书架，从手机导入](docs/images/app/empty-shelf.jpg) | ![本机书架](docs/images/app/shelf.jpg) | ![阅读页划线与笔记](docs/images/app/reader-notes.jpg) | ![笔记 Tab](docs/images/app/notes.jpg) |
| **漫画** | **深色模式** | **English** | |
| ![漫画](docs/images/app/comic.jpg) | ![深色书架](docs/images/app/shelf-dark.jpg) | ![英文设置页](docs/images/app/settings-en.jpg) | |

<!-- 截图位：更新界面后用 `make e2e` 重新生成，然后挑选替换 docs/images/ 下的图片 -->

## 功能（M1）

- **界面**：青瓷配色 + 毛玻璃（只用在侧栏、工具栏等框架元素，正文和漫画画面保持实底；系统开启「减少透明度」时自动退回实底），浅色 / 深色，简体中文 / English。窗口变窄时侧栏收成图标栏。
- **书架**：首次启动建好管理员后直接进入书架；继续阅读卡片、今日阅读环形进度、全部 / 在读 / 漫画 / 小说 / 专业 / 已读完筛选、⌘K 搜索、无封面时自动生成纯色字体封面、专业书与日漫 / 彩漫 / 条漫角标；管理员可从书架移除书籍（文件仍在书库里时不会被重新扫描进来，可在设置里恢复）。
- **导入**：书架右上角「导入书籍」或直接把文件拖到书架上，支持多选；逐个显示上传进度，可单独取消；按扩展名 + 文件头校验类型，内容相同的书不会重复入库。导入的书默认存到数据目录下的 `uploads` 书库，可在设置里改为任意可写书库。
- **书库**：在设置里添加服务器上的书籍目录（可用目录浏览器选择，也可手填）；fsnotify 实时监听 + 定时全量校验（适配 NAS 网络盘）；按内容哈希去重，文件改名 / 移动后阅读进度不丢。
- **格式**：EPUB（OPF 元数据、目录、封面）、TXT（自动识别 UTF-8 / GBK / Big5 与章节，服务端转为 EPUB）、CBZ / ZIP / CBR（RAR 1.5–5）/ CB7（7z）漫画（ComicInfo.xml、自然排序、按子文件夹或「第 N 话 / Ch.N」分话，纯 Go 解压）、PDF（基本信息与目录，客户端用 pdf.js 按需分段加载渲染，支持扫描版；旧版浏览器 / 未更新的 Android WebView 自动改用 pdf.js 兼容构建）、MOBI / AZW3 / FB2（标题、作者、封面）。
- **小说阅读**：基于 [foliate-js](https://github.com/johnfactotum/foliate-js)；纸白 / 护眼 / 羊皮 / 夜间四种主题，字号 14–26、宋体 / 楷体 / 黑体、三档行距、翻页或滚动；目录与书签；进度以 EPUB CFI 记录并同步到服务端。
- **划线与笔记（M2）**：选中文字出现工具条——划线（青瓷 / 琥珀 / 雾蓝 / 海棠四色，马克笔效果）、笔记（想法 + 标签）、灵感、复制；点已划线的句子可改色、编辑或删除。Web 阅读页右侧可收起的「本书笔记 / 灵感」面板、正文右侧边注、目录弹层的「笔记」页签；侧边栏「笔记」按书 / 章节归类，全部 / 划线 / 想法 / AI 讲解筛选，点卡片跳回原文并闪烁高亮；「灵感」瀑布流、回车速记、⌘⇧N 随时记、带来源跳回；单本或全部导出 Markdown。Android App 长按选字后用原生工具条完成同样操作，笔记 / 灵感各有一个 Tab，可分享 Markdown。PDF 可选字记笔记并跳回，但划线不在页面上绘制；漫画不支持划线。
- **AI 助读（M2）**：选中文字点「问 AI」，或阅读页顶栏「AI 助读」/ ⌘J（Web）、阅读菜单「AI 助读」（Android），书架继续阅读卡片与书的菜单里的「让 AI 带读本章」（Web，漫画除外；Android 在书的长按菜单）。面板引用原文，快捷指令「解释这段 / 举个例子 / 术语表 / 本章总结 / 考考我」，可自由追问（上下文为选段 + 书名 + 章节），讲解风格可选简洁 / 详细 / 提问引导；回答流式显示，失败时说明原因（Key 无效 / 额度用完 / 请求太频繁 / 网络）并可重试；每条回答可「存为笔记」（带 AI 徽标，进入笔记的「AI 讲解」分类）或「记为灵感」，都保留原文位置。在设置里填自己的 OpenAI 兼容接口（OpenAI、DeepSeek、通义、本地 Ollama 等）的地址、API Key 和模型，并可「测试连接」；「仅发送选中内容」默认开启，只发送选中文字、书名和章节标题。AI 是除同步外唯一需要联网的功能。Web 经青简服务端转发，Key 用 AES-256-GCM 加密保存在服务器上；Android App 直接从手机请求你填写的接口，Key 存在系统密钥库，**不需要青简服务端**。两端只显示 Key 的后四位。
- **听书（M3）**：Web 阅读页顶栏「听书」、选中文字后工具条上的「朗读」（从选中的句子开始），或书架继续阅读卡片的「听书」。底部播放条：上一句 / 播放暂停 / 下一句、正在读的句子和本章进度、语速（0.8×–2.0×）、音色、定时（15 / 30 / 60 分钟或「本章结束」）；正文高亮当前句并自动翻页，听到的位置写回阅读进度。默认用浏览器自带的**系统语音**（Web Speech API，离线可用）；也可以在「设置 → 听书」填 OpenAI 兼容的语音接口（`/audio/speech`）用**云端音色**：经青简服务端转发，Key 加密保存在服务器上，读过的句子缓存在服务器（默认上限 512 MB），重听不再计费；云端出错时自动改用系统语音。听书时锁屏 / 系统媒体中心 / 媒体键会显示章节、书名和封面，可播放暂停、上一句、下一句（Media Session API，浏览器不支持时没有）。Android 的离线听书（以及经同步服务器使用同一云端音色）见 [Android App](#android-app预览)。PDF 和漫画不能听书。
- **漫画阅读**：条漫 / 翻页 / 日漫三种模式（每部作品单独记住，高宽比 ≥ 2.5 自动判为条漫、日文元数据自动判为日漫），单页 / 双页（日漫右页在前），30 / 40 / 30 点击区与 1.8 秒引导、反向页码滑杆、缩略图条、选话、预加载后 5 页；服务端按宽度缩放并缓存页面。
- **安全**：首次启动引导创建管理员；argon2id 密码；会话令牌只存哈希；登录限流；书籍内容在 iframe 中渲染，CSP 禁止书内脚本；书库路径防穿越。
- **部署**：单个 Go 二进制（Web 界面内嵌）同一端口提供 Web 与 API；SQLite（WAL，纯 Go 无 CGO）；amd64 / arm64 镜像。

## 快速开始

### Docker（推荐）

```bash
docker run -d --name qingjian -p 8080:8080 \
  -v /volume1/books:/books:ro \
  -v /volume1/qingjian:/data \
  ghcr.io/bishuan/qingjian:latest
```

打开 <http://localhost:8080>，按引导创建管理员账号。挂载到 `/books` 的目录会自动登记为书库，也可以在「设置 → 书库管理」里添加其他目录。

或者使用仓库里的 [`deploy/docker-compose.yml`](deploy/docker-compose.yml)（默认挂载示例书库）：

```bash
docker compose -f deploy/docker-compose.yml up -d   # 或 make up
```

### Kiri

[Kiri](https://runkiri.com) 兼容 Docker API、Compose 和 buildx，上面的 `docker run` / `docker compose` 命令在 Kiri 里原样可用，不需要另外的镜像。Kiri 会给容器分配名字地址，所以启动后也可以直接打开 <http://qingjian.kiri.localhost>，不用记端口。镜像同时提供 amd64 和 arm64，Apple 芯片的 Mac 直接运行原生 arm64 版本。

```bash
docker context use kiri   # 安装 Kiri 后默认已切换，可跳过
docker compose -f deploy/docker-compose.yml up -d   # 或 kiri run -d --name qingjian -v ~/Books:/books:ro -v qingjian-data:/data ghcr.io/bishuan/qingjian:latest
```

### 二进制

```bash
QJ_DATA_DIR=./data QJ_LIBRARIES=/path/to/books ./qingjian
```

### Android App（预览）

App 是**独立的原生 Android 应用**（不是网页套壳），**不需要服务器**：装好就打开书架，从手机里导入书，书、阅读进度、划线、笔记和灵感都存在手机上，断网（飞行模式）也能完整使用。自建的青简服务端只是「设置 → 同步（可选）」里的一个选项。iOS 版本以后再做。

1. **下载 APK**：在 [Releases](https://github.com/bishuan/Qingjian/releases/latest) 里下载 `qingjian-v0.4.1-android.apk`（不需要登录，旁边的 `.sha256` 用来校验）。想用最新开发版，可以在 [CI](https://github.com/bishuan/Qingjian/actions/workflows/ci.yml) 最新一次全绿的运行底部 Artifacts 里下载 `qingjian-android-apk`（需要登录 GitHub）。目前 APK 用调试密钥签名，以后换成正式签名时需要先卸载再安装。
2. **安装**：在手机上打开 APK，按提示允许「安装未知应用」。需要 Android 7.0 及以上（arm64 / armv7 / x86_64）。
3. **导入书籍**：首次打开就是空书架，点「导入书籍」选择文件或整个文件夹（系统文件选择器，不需要存储权限）；也可以在文件管理器里用「打开方式 → 青简」。导入在手机上完成：EPUB、TXT（自动识别 UTF-8 / GBK / Big5 与章节，转为 EPUB）、PDF（内置 pdf.js，首页作封面）、MOBI / AZW3 / FB2、CBZ / ZIP / CBR（RAR）/ CB7（7z）漫画（解压到本地，原生翻页 / 日漫 / 条漫；RAR 和 7z 用与服务端相同的纯 Go 解压代码在手机上离线转换，加密的压缩包会提示去掉密码）。
4. **阅读与笔记**：阅读页与 Web 同一个引擎，打包在 APK 里离线加载；长按选字划线、写笔记、记灵感，或点「问 AI」，笔记 / 灵感各有一个 Tab，可分享 Markdown。
   **听书**：书架「继续阅读」卡片、阅读菜单或选中文字后的「朗读」都能开始听书；播放页可切换上一句 / 下一句、语速、音色和定时（含「本章结束」），正文同步高亮当前句并自动翻页，底部有迷你播放条，后台和锁屏也能继续。默认用手机自带的**系统语音**；想要更好的音色，在「设置 → 听书」里按需下载音色包，由内置的离线引擎 [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx)（Apache-2.0）合成，下载后完全离线：

   | 音色包 | 音色 | 大小 | 许可证 |
   |---|---|---|---|
   | 标准（推荐） | MeloTTS 中英女声 | 167 MB | MIT |
   | 多音色 | Kokoro int8 v1.1：温柔女声、沉稳男声 | 147 MB | Apache-2.0 |
   | 轻量 | AISHELL-3（icefall VITS）中文女声 / 男声 | 31.6 MB | Apache-2.0 |

   音色包都来自 k2-fsa/sherpa-onnx 的 [`tts-models`](https://github.com/k2-fsa/sherpa-onnx/releases/tag/tts-models) 发布，不打进 APK；GitHub 下载慢时可以在同一页填镜像地址（文件名接在末尾，或用 `{file}` 表示文件名）。内置引擎只支持 arm64 和 x86_64，32 位手机用系统语音。下载音色包是除同步、AI 助读外唯一会联网的操作。
   **云端音色（经同步服务器，可选）**：连接并登录了同步服务器、且服务器上已在 Web 的「设置 → 听书」配置云端音色时，App 的音色里会多出「云端音色（经同步服务器）」：每句由同步服务器调用语音接口并缓存，Key 只在服务器上；连不上服务器或出错时自动改用离线音色并说明原因。不连接服务器时这一项不可选，App 也不会为此联网。
   **AI 助读**：在「设置 → AI 助读」里填 OpenAI 兼容接口的地址、模型和 API Key（Key 存在系统密钥库，只显示后四位），App 直接从手机请求该接口，不经过任何服务器。这是除同步和下载音色包外唯一会联网的功能。设置里有本机书库统计、阅读时长、深浅色和语言；在书架上长按封面可以查看详情或删除。
5. **同步（可选）**：在「设置 → 同步（可选）」里填自建服务端地址（例如 `http://192.168.1.10:8080`，局域网可以直接用 HTTP；公网建议放在 HTTPS 反向代理后面）并登录，全新的服务端会引导创建管理员。之后可以浏览服务端书库、把书下载到手机，并「立即同步」：从服务端下载的书同步阅读进度和划线 / 笔记，灵感全部同步（以最后修改为准）。令牌保存在系统密钥库里。不连接服务器，App 的所有功能照样可用。

> 同步需要服务端 v0.1.1 或更新（`ghcr.io/bishuan/qingjian:latest`）。从手机本地导入的书暂不与服务端上的同一本书自动关联，它们的划线只保存在手机上（灵感照常同步）。

### 桌面端（预览，未签名）

Windows / macOS / Linux 桌面应用（[Wails v3](https://wails.io)），界面就是 Web 版，青简服务端的核心直接跑在应用里。**不需要服务器、不需要登录**：打开就是书架，书、进度、划线、笔记和 AI 助读的设置都存在本机，断网也能用。

1. **下载安装包**（推荐）：在 [Releases](https://github.com/bishuan/Qingjian/releases) 下载对应平台的安装包（`vX.Y.Z` 为版本号，`X.Y.Z` 为去掉 `v` 的版本号）：
   - **Windows 10 / 11**：`qingjian-desktop-vX.Y.Z-windows-amd64-setup.exe`。双击安装，界面随系统语言显示中文或英文；默认**仅为当前用户**装到 `%LOCALAPPDATA%\Programs\Qingjian`，**不需要管理员权限**（也可以选「为所有用户安装」，装到 Program Files，会请求管理员权限）。会添加开始菜单快捷方式、可选的桌面快捷方式，并把青简加入 .epub / .cbz / .cbr / .cb7 / .pdf / .txt / .mobi / .fb2 的「打开方式」（**不会改动默认打开程序**）。缺少 WebView2 运行时时会自动下载安装（Windows 10/11 一般已自带）。在「设置 → 应用」里可以卸载；卸载默认**保留书库**（`%LOCALAPPDATA%\Qingjian`），勾选后才删除。安装包未签名，SmartScreen 提示时点「更多信息 → 仍要运行」。静默安装：`setup.exe /S`（加 `/AllUsers` 为所有用户，需以管理员运行；`/NoDesktopShortcut` 不建桌面快捷方式），卸载：`uninstall.exe /S`（加 `/PURGE` 同时删除书库）。
   - **macOS 12+**：`qingjian-desktop-vX.Y.Z-macos-universal.dmg`（Apple 芯片与 Intel 通用）。打开后把「Qingjian」拖到「应用程序」；应用未签名，第一次在「应用程序」里**右键 → 打开**（或执行 `xattr -dr com.apple.quarantine /Applications/Qingjian.app`）。
   - **Debian 13+ / Ubuntu 24.04+**：`qingjian-desktop_X.Y.Z_amd64.deb` 或 `qingjian-desktop_X.Y.Z_arm64.deb`，用 `sudo apt install ./qingjian-desktop_X.Y.Z_amd64.deb` 安装（会自动装上 GTK 4、WebKitGTK 6.0 等依赖），装到 `/usr/bin/qingjian-desktop`，带菜单项、图标和「打开方式」；`sudo apt remove qingjian-desktop` 卸载，书库（`~/.local/share/Qingjian`）保留。Ubuntu 23.10+ / 24.04 默认用 AppArmor 限制非特权用户命名空间，WebKitGTK 的网页沙箱需要它：安装包检测到这一限制时自动安装并加载 AppArmor 配置 `/etc/apparmor.d/qingjian-desktop`（只对 `/usr/bin/qingjian-desktop` 生效，见下面的说明），`apt purge` 时删除。
   - **Fedora 39+**：`qingjian-desktop-X.Y.Z-1.x86_64.rpm` 或 `.aarch64.rpm`，`sudo dnf install ./qingjian-desktop-X.Y.Z-1.x86_64.rpm`。

   校验值在同一 Release 的 `SHA256SUMS` 里（`sha256sum -c SHA256SUMS --ignore-missing`）。桌面端从 v0.3.0 起随 Release 发布，安装包从下一个版本起提供；想试 main 分支的最新代码，可以在 [CI](https://github.com/bishuan/Qingjian/actions/workflows/ci.yml) 最新一次全绿运行底部的 Artifacts 里下载（需要登录 GitHub）：`qingjian-desktop-Windows`、`qingjian-desktop-macOS`、`qingjian-desktop-Linux`、`qingjian-desktop-Linux-arm64`，每个都同时含安装包和便携包。
2. **便携包**（备选，免安装）：`qingjian-desktop-vX.Y.Z-windows-amd64.zip`、`qingjian-desktop-vX.Y.Z-macos-universal.zip`、`qingjian-desktop-vX.Y.Z-linux-amd64.tar.gz`、`qingjian-desktop-vX.Y.Z-linux-arm64.tar.gz`，同样未签名：
   - **Windows**：解压后运行 `qingjian-desktop.exe`；SmartScreen 提示时点「更多信息 → 仍要运行」。需要 WebView2 运行时（Windows 10/11 已自带）。
   - **macOS**：解压得到 `Qingjian.app`，第一次**右键 → 打开**（或执行 `xattr -dr com.apple.quarantine Qingjian.app`），之后可拖进「应用程序」。
   - **Linux**：需要 GTK 4 与 WebKitGTK 6.0（Ubuntu 24.04+、Debian 13+、Fedora 39+；`sudo apt install libgtk-4-1 libwebkitgtk-6.0-4`）。解压后执行 `./install.sh`：装到 `~/.local/bin` 并添加菜单项和「打开方式」（`sudo ./install.sh` 则为所有用户装到 `/usr/local`）；也可以直接运行 `./qingjian-desktop`。
     **Ubuntu 23.10+ / 24.04 的 AppArmor**：这些版本默认限制非特权用户命名空间（`kernel.apparmor_restrict_unprivileged_userns=1`），而 WebKitGTK 的网页沙箱（bubblewrap）需要它，否则窗口打不开。`install.sh`（以及 .deb 安装包）检测到这一限制时会请求 sudo，安装 AppArmor 配置 `/etc/apparmor.d/qingjian-desktop` 并用 `apparmor_parser -r` 加载：它只允许青简这个程序（以及它启动的沙箱进程）创建用户命名空间，其余不做任何限制，和 Ubuntu 给 Chrome、Epiphany 的配置一样；**不需要关闭 WebKit 沙箱，也不需要改 sysctl**。没装配置就运行时，应用启动会说明原因并给出修复命令（终端输出，桌面上同时弹出对话框），而不是直接崩溃：
     ```sh
     ./qingjian-desktop --apparmor-profile | sudo tee /etc/apparmor.d/qingjian-desktop >/dev/null
     sudo apparmor_parser -r /etc/apparmor.d/qingjian-desktop
     ```
     配置按程序的绝对路径生效，一台机器一份，指向最后一次安装的位置：移动了程序就重新运行 `install.sh`（或上面两条命令）；`./install.sh --uninstall` 会一并删除配置。`~/.local/bin` 是用户自己可写的目录，多用户共用一台机器时也只能有一份配置，所以更推荐用 .deb 安装包（固定在 `/usr/bin`），或 `sudo ./install.sh` 装到 `/usr/local/bin`。**同一台机器上不要同时用 .deb 和 `install.sh`**：两者写的是同一份配置，后装的会覆盖先装的。
3. **导入**：把文件拖进窗口，或点「导入书籍」用系统的文件选择对话框；格式与 Web 相同（EPUB、TXT、PDF、MOBI / AZW3 / FB2、CBZ / CBR / CB7）。导入的书复制到数据目录。也可以在「设置 → 书库管理」点「浏览」用系统的文件夹对话框选一个本机文件夹作为书库，书留在原处，青简会扫描并监听变化。
4. **命令行与双击打开**：`qingjian-desktop 书.epub` 会导入并打开这本书，`qingjian-desktop 文件夹/` 把文件夹添加为书库；在文件管理器里用「打开方式」选择青简也一样（Windows 安装包、.deb / .rpm 安装包和 `install.sh` 会注册这些文件类型，macOS 的 `.app` 自带声明；Windows 便携版需要手动「打开方式 → 选择 qingjian-desktop.exe」）。应用已经打开时，再次打开的书会交给已经打开的窗口，不会开第二个实例。
5. **AI 助读**：在「设置 → AI 助读」填 OpenAI 兼容接口，请求经应用内置的服务端代理发出，API Key 用 AES-256-GCM 加密保存在本机。
6. **连接同步服务器（可选）**：在「设置 → 同步」填自建青简服务端的地址、用户名和密码即可连接。本机书库始终是主库：连接后阅读进度、书签、划线笔记和灵感与手机 App、网页实时双向同步（和 App 同一套同步协议，最后写入者胜出，两端同时改的笔记另存冲突副本）；进度、书签和笔记只同步两边都有的书（按文件内容匹配），灵感全部同步。书本身默认不传输：书架末尾的「服务器上的书」可逐本「下载到本机」，本机独有的书在菜单里「上传到服务器」，带进度显示，按文件内容匹配不会重复，传完后进度和笔记自动关联；「设置 → 同步」可开启「自动下载服务器上的新书」「自动上传本机的新书」（默认关闭）。断网时照常使用，恢复后自动补齐；「断开连接」只是停止同步并忘记服务器，本机的书和笔记全部保留。登录凭据（会话令牌，不保存密码）存在系统钥匙串（Windows 凭据管理器、macOS 钥匙串、Linux Secret Service）；没有钥匙串时加密保存在数据目录。
7. **系统托盘**：托盘图标可以显示 / 隐藏窗口、打开最近读的书、退出。「设置 → 桌面」可开启「关闭窗口时最小化到托盘」（默认关闭，关窗即退出）。Linux 需要桌面环境提供托盘（KDE、Xfce、Cinnamon，GNOME 需 AppIndicator 扩展）；没有托盘时不显示图标，这个选项也不可用。
8. **检查更新**：启动时向 GitHub 查询最新发布，有新版本时窗口底部出现一条提示，点「查看」打开发布页，自己下载安装（安装包未签名，应用不会自动下载或替换自己）；可在「设置 → 桌面」关闭或手动检查。

数据目录：Linux `~/.local/share/Qingjian`，macOS `~/Library/Application Support/Qingjian`，Windows `%LOCALAPPDATA%\Qingjian`（可用 `--data` 或环境变量 `QINGJIAN_DESKTOP_DATA` 改到别处）。应用内置的服务端只监听 `127.0.0.1` 的随机端口，并且只接受窗口打开时带的一次性密钥，局域网和本机其他程序都访问不到。代码签名、自动安装更新和全局快捷键在后续版本提供。

### 配置

环境变量优先，其次读取 `<数据目录>/config.yaml`（Docker 中为 `/data/config.yaml`，示例见 [`deploy/config.example.yaml`](deploy/config.example.yaml)）。

| 环境变量 | 默认值 | 说明 |
|---|---|---|
| `QJ_LISTEN` | `:8080` | 监听地址 |
| `QJ_DATA_DIR` | `./data`（Docker：`/data`） | 数据库、封面、缓存所在目录 |
| `QJ_CONFIG` | `<数据目录>/config.yaml` | 配置文件路径 |
| `QJ_CACHE_DIR` | `<数据目录>/cache` | 页面缩放与 TXT 转换缓存 |
| `QJ_LIBRARIES` | 空（Docker：`/books`） | 启动时自动登记的书库目录，多个用 `:` 分隔 |
| `QJ_SCAN_INTERVAL` | `30m` | 定时全量校验间隔，`0` 关闭 |
| `QJ_WATCH` | `true` | 是否用 fsnotify 监听文件变化 |
| `QJ_MULTI_USER` | `false` | 多用户模式（默认单用户） |
| `QJ_SESSION_TTL` | `720h` | 登录有效期 |
| `QJ_SECURE_COOKIES` | `false` | 在 HTTPS 反向代理后面时设为 `true` |
| `QJ_LOG_LEVEL` | `info` | `debug` / `info` / `warn` / `error` |
| `QJ_MAX_UPLOAD_SIZE` | `2GB` | 单个导入文件的大小上限，如 `500MB`、`4GB` |
| `QJ_BROWSE_ROOT` | `/` | 设置里目录浏览器可浏览的根目录（仅管理员可用） |
| `QJ_TTS_CACHE_SIZE` | `512MB` | 听书云端音色的音频缓存上限（`<缓存目录>/tts`，最久没用的先删），`0` 关闭缓存 |
| `QJ_SECRET_KEY` | 空 | 加密 AI / 听书 API Key 的主密钥（32 字节的 base64，`openssl rand -base64 32`）；留空时首次启动在数据目录生成 `secret.key`（权限 0600），请随数据目录一起备份 |

HTTPS 建议交给反向代理，见 [`deploy/Caddyfile.example`](deploy/Caddyfile.example) 与 [`deploy/nginx.conf.example`](deploy/nginx.conf.example)。实时同步走 `GET /api/sync/events`（Server-Sent Events，长连接）：示例里为它关掉了缓冲与压缩（nginx `proxy_buffering off`、`proxy_read_timeout 1h`；Caddy `flush_interval -1`、不 `encode`）。服务端自己也会发 `X-Accel-Buffering: no`、`Cache-Control: no-cache` 并每 25 秒发一次心跳；其他代理请同样关闭对这个路径的缓冲，空闲超时大于 25 秒即可。

### 同步

服务端是各端数据的汇合点：手机 App 的本地库（离线可用）和 Web / 桌面端经 `GET /api/sync/pull`、`POST /api/sync/push` 同步阅读进度、书签、划线笔记和灵感，书库里书的增删也会通知到各端。

- **实时**：某台设备改了数据，服务端经 `GET /api/sync/events` 通知该账号所有在线的设备（只通知「有新游标」，设备再来拉取）。Web 页面自动刷新；Android App 在前台时保持连接，收到通知约 0.3 秒后拉取，本地改动约 1.5 秒后推送（翻页 4 秒），在后台或离线时断开，回到前台立即同步一次。
- **阅读位置**：别的设备读到更后面时，正在读的页面不会被跳走，只提示「另一台设备读到 X，跳转？」。
- **冲突**：每条记录按混合逻辑时钟（HLC）比较，后写者胜；同一条笔记 / 灵感的文字在两端都改过时，较新的留在原处，较旧的另存为一条「冲突副本」（笔记带 `冲突副本` 标签，灵感以「【冲突副本】」开头），不丢内容。划线的颜色与文字、书架分组的名称与顺序按字段合并：一台设备改颜色（或给分组改名）、另一台改文字（或调整顺序）时两边的修改都保留。删除以墓碑记录，比删除更晚的修改会让它恢复；墓碑保留 90 天。

## 开发

需要 Go ≥ 1.27、Node 22、pnpm。

```bash
git clone --recurse-submodules https://github.com/bishuan/Qingjian.git
cd Qingjian
make deps      # 拉取 foliate-js 子模块并安装依赖
make dev       # Go 服务端 :8080 + Vite :5173（自动挂载 examples/library）
make test      # go test + vitest
make build     # 构建 Web 并嵌入，产出 bin/qingjian
make e2e       # Playwright 走查（导入、M1 全流程、各格式），截图在 screenshots/e2e
make desktop   # 桌面端（Linux 需 libgtk-4-dev libwebkitgtk-6.0-dev），输出 apps/desktop/bin/qingjian-desktop
make e2e-desktop # 桌面端冒烟：Playwright 测无窗口模式 + Xvfb 下真窗口截图
```

`E2E_OLD_ENGINE=1 scripts/e2e.sh formats` 会去掉新版浏览器才有的内置 API，模拟未更新的 Android WebView，检查兼容路径（CI 每次都跑）。

Android App 在 `apps/mobile`（Expo SDK 58 + Expo Router）。本地开发需要 Android SDK 与 JDK 17：`pnpm --filter @qingjian/mobile generate` 生成阅读页与图标，然后在 `apps/mobile` 下 `npx expo run:android`。CI 用 `expo prebuild` + Gradle 构建 APK，并在模拟器上用 Maestro 走查（`apps/mobile/maestro/`）：首次打开与完整走查在飞行模式下进行（导入、阅读、划线、笔记、灵感、PDF、漫画），随后联网，App 直连宿主机上的假 OpenAI 服务测试 AI 助读，最后连接 CI 里启动的服务端测试同步。`scripts/e2e.sh ai` 用 `scripts/fake-openai.mjs`（流式返回固定回答、可模拟 401 / 额度 / 限流）走查 Web 的 AI 助读。`scripts/e2e.sh app-reader` 在 Chromium 里从 file:// 打开 App 的离线阅读页，检查 EPUB / TXT / PDF 在直接读取文件和桥接传输两种方式下都能打开。

### 项目结构

```text
Qingjian/
├─ apps/        各端应用：web（React 19 + Vite）、mobile（Expo · Android）、desktop（Wails v3，内嵌 server/pkg/engine）
├─ server/      Go 服务端（独立 Go 模块）：cmd/qingjian 入口、internal/* 模块、pkg/engine 可内嵌核心
├─ packages/    共享 TS 包：reader（foliate-js 适配，子模块在 reader/vendor/）、comic、core、api、tokens、i18n、tsconfig
├─ docs/        PRD、DRD、技术方案、英文 README 与截图
├─ deploy/      Dockerfile、docker-compose.yml、反向代理与配置示例
├─ e2e/         Playwright 端到端走查与测试书库
├─ examples/    示例书库（公有领域作品 + 原创示例漫画）
├─ scripts/     开发与 E2E 脚本（dev.sh、e2e.sh）
├─ assets/      品牌图标与图形素材
└─ .github/     CI、Issue / PR 模板、贡献指南、行为准则、安全策略
```

API 文档：服务启动后访问 `/api/docs`（OpenAPI 3.1：`/api/openapi.json`）。

贡献方式见 [CONTRIBUTING.md](.github/CONTRIBUTING.md)。

## 路线图

| 里程碑 | 内容 |
|---|---|
| **M1 · 能读**（v0.1.0–v0.1.2 已发布） | 书库扫描、元数据、文件服务、认证；Web 书架与阅读、漫画三种模式、进度保存 |
| **M2 · 读懂**（v0.2.0 已发布） | 划线、笔记、灵感、导出 Markdown；AI 助读（OpenAI 兼容接口）；Web 与 Android App 同步提供 |
| **M3 · 能听**（v0.3.0 完成） | 听书与句子高亮。第一阶段（Android）：系统语音 + 内置离线引擎 sherpa-onnx 的按需下载音色包、后台与锁屏播放、迷你播放条、定时；第二阶段：Web 听书（Web Speech API，选区朗读、系统媒体控件）与服务端 OpenAI 兼容 TTS 代理和缓存（云端音色），Android 经同步服务器使用云端音色（离线时回退本机引擎） |
| M4 · 多端 | 同步接口、OPDS、Expo App、Wails 桌面端、离线（Android App 已提前推出：独立离线的书架、阅读、漫画、笔记，服务端同步可选；手机上的 CBR / CB7 与本地书按内容哈希关联服务端同一本书已完成；桌面端预览中：本机模式（免登录、离线、文件参数与单实例）与第二阶段的连接模式（可选同步服务器）、系统托盘、更新提示均已完成；iOS 待定） |
| M5 · 进阶 | 漫画 AI 翻译、框选问 AI、术语标注 |

## 致谢与许可

- 阅读引擎：[foliate-js](https://github.com/johnfactotum/foliate-js)（MIT）。
- 示例书库中的文字作品均为公有领域，文本取自[中文维基文库](https://zh.wikisource.org/)；示例漫画为本项目原创（AI 生成画面），仅用于演示。
- 青简以 [GNU GPL-3.0](LICENSE) 发布。
