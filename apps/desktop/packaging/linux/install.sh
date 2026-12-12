#!/bin/sh
# Installs 青简 for the current user: the program in ~/.local/bin, the menu
# entry (with "open with" for .epub, .cbz, .cbr, .cb7, .pdf, .txt, .mobi,
# .fb2) and the icon. Uninstall: ./install.sh --uninstall
set -eu
cd "$(dirname "$0")"
BIN="${XDG_BIN_HOME:-$HOME/.local/bin}"
APPS="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
ICONS="${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor/256x256/apps"
if [ "${1:-}" = "--uninstall" ]; then
  rm -f "$BIN/qingjian-desktop" "$APPS/qingjian-desktop.desktop" "$ICONS/qingjian.png"
  echo "Removed. Your library stays in ${XDG_DATA_HOME:-$HOME/.local/share}/Qingjian."
  exit 0
fi
mkdir -p "$BIN" "$APPS" "$ICONS"
install -m 755 qingjian-desktop "$BIN/qingjian-desktop"
install -m 644 qingjian.png "$ICONS/qingjian.png"
sed "s|^Exec=qingjian-desktop|Exec=$BIN/qingjian-desktop|" qingjian-desktop.desktop >"$APPS/qingjian-desktop.desktop"
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$APPS" || true
command -v gtk-update-icon-cache >/dev/null 2>&1 && gtk-update-icon-cache -q "${ICONS%/256x256/apps}" || true
echo "Installed: $BIN/qingjian-desktop (menu: 青简)"
