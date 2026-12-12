青简 Qingjian — desktop preview (unsigned)
==========================================

青简桌面端（预览版，未签名）。打开即书架：免登录、无需配置服务器，书和进度都保存在本机，
完全离线可用。拖入文件或点「导入书籍」导入；设置 → 书库管理可把本机文件夹添加为书库。

  qingjian-desktop 书.epub        导入并打开这本书（已打开时交给已开的窗口）
  qingjian-desktop 文件夹/        把文件夹添加为书库
  qingjian-desktop --help         所有参数

Installers / 安装包 (recommended / 推荐, same release page):
  Windows  qingjian-desktop-vX.Y.Z-windows-amd64-setup.exe
  macOS    qingjian-desktop-vX.Y.Z-macos-universal.dmg
  Linux    qingjian-desktop_X.Y.Z_amd64.deb / _arm64.deb, or .rpm (Fedora)
  This portable package needs no installation. / 本便携包免安装。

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
           ./install.sh adds a menu entry and "open with" for books
           (sudo ./install.sh: for all users, in /usr/local).
           Ubuntu 23.10+/24.04: AppArmor restricts user namespaces, which
           WebKit's sandbox needs; install.sh installs an AppArmor profile for
           qingjian-desktop (asks for sudo). Without install.sh:
             ./qingjian-desktop --apparmor-profile | sudo tee /etc/apparmor.d/qingjian-desktop >/dev/null
             sudo apparmor_parser -r /etc/apparmor.d/qingjian-desktop
           Ubuntu 23.10+/24.04 默认用 AppArmor 限制用户命名空间，WebKit 沙箱需要它：
           install.sh 会（经 sudo）安装 AppArmor 配置；不用关闭沙箱，也不用改 sysctl。

License: GPL-3.0-only. Source: https://github.com/bishuan/Qingjian
