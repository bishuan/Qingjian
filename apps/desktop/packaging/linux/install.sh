#!/bin/sh
# Installs 青简 for the current user: the program in ~/.local/bin, the menu
# entry (with "open with" for .epub, .cbz, .cbr, .cb7, .pdf, .txt, .mobi,
# .fb2) and the icon. Run as root (sudo ./install.sh) to install for every
# user under /usr/local instead.
#
# Ubuntu 23.10+ (24.04 LTS included) restricts unprivileged user namespaces
# through AppArmor, which WebKitGTK's web sandbox (bubblewrap) needs. When
# that restriction is on, this also installs an AppArmor profile that lets
# this one program create them (asks for sudo), as Ubuntu does for Chrome and
# Epiphany; WebKit's sandbox stays on and sysctl is left alone.
#
#   ./install.sh [--no-apparmor]     install
#   ./install.sh --uninstall         remove (the library stays)
set -eu
cd "$(dirname "$0")"

if [ "$(id -u)" = 0 ]; then
  BIN=/usr/local/bin SHARE=/usr/local/share SUDO=
else
  BIN="${XDG_BIN_HOME:-$HOME/.local/bin}" SHARE="${XDG_DATA_HOME:-$HOME/.local/share}" SUDO=sudo
fi
APPS="$SHARE/applications"
ICONS="$SHARE/icons/hicolor/256x256/apps"
PROFILE=/etc/apparmor.d/qingjian-desktop # = local.AppArmorProfileFile
PARSER="$(command -v apparmor_parser 2>/dev/null || true)"
for p in /usr/sbin/apparmor_parser /sbin/apparmor_parser; do
  [ -n "$PARSER" ] || { [ -x "$p" ] && PARSER="$p"; } || true
done

# AppArmor is on and restricts unprivileged user namespaces.
userns_restricted() {
  [ -n "$PARSER" ] &&
    [ "$(cat /sys/module/apparmor/parameters/enabled 2>/dev/null)" = Y ] &&
    [ "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null)" = 1 ]
}

# Same text as `qingjian-desktop --apparmor-profile` (internal/local/sandbox.go).
write_profile() { # write_profile <absolute path of the binary>
  cat <<EOF
# 青简 Qingjian desktop: let WebKitGTK's sandbox (bubblewrap) create user
# namespaces on systems where AppArmor restricts them (Ubuntu 23.10+).
# Unconfined otherwise, like Ubuntu's profiles for Chrome and Epiphany.
# Written by install.sh / qingjian-desktop --apparmor-profile.
abi <abi/4.0>,
include <tunables/global>

profile qingjian-desktop "$1" flags=(unconfined) {
  userns,

  include if exists <local/qingjian-desktop>
}
EOF
}

install_profile() {
  exe="$(readlink -f "$BIN/qingjian-desktop")"
  if printf '%s' "$exe" | grep -q '[]"*?[{}^\]'; then
    echo "AppArmor: $exe contains pattern characters; install to a plain path to get the profile." >&2
    return 1
  fi
  tmp="$(mktemp)"
  write_profile "$exe" >"$tmp"
  echo "AppArmor restricts user namespaces here; installing $PROFILE so WebKit's sandbox can start${SUDO:+ (sudo)}…"
  if $SUDO install -m 644 "$tmp" "$PROFILE" && $SUDO "$PARSER" -r "$PROFILE"; then
    rm -f "$tmp"
    echo "AppArmor profile loaded for $exe"
  else
    rm -f "$tmp"
    return 1
  fi
}

if [ "${1:-}" = "--uninstall" ]; then
  rm -f "$BIN/qingjian-desktop" "$APPS/qingjian-desktop.desktop" "$ICONS/qingjian.png"
  if [ -f "$PROFILE" ]; then
    { [ -n "$PARSER" ] && $SUDO "$PARSER" -R "$PROFILE" 2>/dev/null; } || true
    $SUDO rm -f "$PROFILE" || echo "Remove $PROFILE yourself: sudo rm $PROFILE" >&2
  fi
  echo "Removed. Your library stays in ${XDG_DATA_HOME:-$HOME/.local/share}/Qingjian."
  exit 0
fi

mkdir -p "$BIN" "$APPS" "$ICONS"
install -m 755 qingjian-desktop "$BIN/qingjian-desktop"
install -m 644 qingjian.png "$ICONS/qingjian.png"
sed "s|^Exec=qingjian-desktop|Exec=$BIN/qingjian-desktop|" qingjian-desktop.desktop >"$APPS/qingjian-desktop.desktop"
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$APPS" || true
command -v gtk-update-icon-cache >/dev/null 2>&1 && gtk-update-icon-cache -q "${ICONS%/256x256/apps}" || true

if [ "${1:-}" != "--no-apparmor" ] && userns_restricted; then
  if ! install_profile; then
    cat >&2 <<EOF

The AppArmor profile was NOT installed, so the window will not open on this
system. Install it yourself (once):
  "$BIN/qingjian-desktop" --apparmor-profile | sudo tee $PROFILE >/dev/null
  sudo apparmor_parser -r $PROFILE
EOF
  fi
fi
echo "Installed: $BIN/qingjian-desktop (menu: 青简)"
