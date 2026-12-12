青简 Qingjian — desktop preview (unsigned)
==========================================

青简桌面端（预览版，未签名）。打开即书架：免登录、无需配置服务器，书和进度都保存在本机，
完全离线可用。拖入文件或点「导入书籍」导入；设置 → 书库管理可把本机文件夹添加为书库。

  qingjian-desktop 书.epub        导入并打开这本书（已打开时交给已开的窗口）
  qingjian-desktop 文件夹/        把文件夹添加为书库
  qingjian-desktop --help         所有参数

Data / 数据目录:
  Linux    ~/.local/share/Qingjian
  macOS    ~/Library/Application Support/Qingjian
  Windows  %LOCALAPPDATA%\Qingjian

Opening an unsigned build / 打开未签名的版本:
  Windows  SmartScreen: "More info" → "Run anyway" (「更多信息」→「仍要运行」).
           Needs the WebView2 runtime (built into Windows 10/11).
  macOS    Right-click Qingjian.app → Open, or: xattr -dr com.apple.quarantine Qingjian.app
  Linux    Needs GTK 4 and WebKitGTK 6.0 (Ubuntu 24.04+, Debian 13+, Fedora 39+):
           sudo apt install libgtk-4-1 libwebkitgtk-6.0-4
           ./install.sh adds a menu entry and "open with" for books.

License: GPL-3.0-only. Source: https://github.com/bishuan/Qingjian
