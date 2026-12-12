#!/usr/bin/env bash
# CI (Git Bash on Windows, as administrator): the NSIS installer end to end.
#   1. /S for the current user → files, Start menu shortcut, Settings → Apps
#      entry, "Open with" (default program untouched), version resource;
#      the installed app serves the shelf (--serve, default data directory);
#      /S uninstall removes it all and keeps the library.
#   2. /S /AllUsers → Program Files + HKLM; uninstall /S /PURGE deletes the library.
#
#   scripts/test-windows-installer.sh SETUP.exe VERSION(without v)
set -euo pipefail
export MSYS2_ARG_CONV_EXCL='*' # pass /S, /AllUsers and registry paths as they are
SETUP="$(cygpath -w "$(realpath "$1")")"
VER="$2"
HERE="$(cd "$(dirname "$0")" && pwd)"
KEY='Software\Microsoft\Windows\CurrentVersion\Uninstall\Qingjian'
LOCAL="$(cygpath -u "$LOCALAPPDATA")"
DATA="$LOCAL/Qingjian"

reg_has() { reg query "$1" "${@:2}" >/dev/null 2>&1; }
not() { if "$@"; then echo "::error::should not be: $*" >&2; exit 1; fi; } # `! cmd` does not stop set -e
folder() { cygpath -u "$(powershell -NoProfile -Command "[Environment]::GetFolderPath('$1')" | tr -d '\r')"; }
lnk_in() { ls "$1" 2>/dev/null | grep -qE '^(青简|Qingjian)\.lnk$'; }
wait_gone() { # the uninstaller copies itself to %TEMP% and returns at once
  for _ in $(seq 120); do [[ ! -e "$1" ]] && return 0; sleep 0.5; done
  echo "::error::$1 is still there after uninstall" >&2; return 1
}

echo "::group::1. current user: install"
rm -rf "$DATA"
"$SETUP" /S
INST="$LOCAL/Programs/Qingjian"
ls -l "$INST"
[[ -f "$INST/qingjian-desktop.exe" && -f "$INST/uninstall.exe" && -f "$INST/LICENSE.txt" ]]
reg query "HKCU\\$KEY"
reg query "HKCU\\$KEY" /v DisplayVersion | grep -F "$VER"
reg query "HKCU\\$KEY" /v UninstallString | grep -F 'uninstall.exe'
not reg_has "HKLM\\$KEY"
START="$(folder Programs)"
lnk_in "$START"
lnk_in "$(folder DesktopDirectory)"
for ext in .epub .cbz .cbr .cb7 .pdf .txt .mobi .fb2; do
  reg query "HKCU\\Software\\Classes\\$ext\\OpenWithProgids" /v Qingjian.Book >/dev/null
  # never the default program
  if reg query "HKCU\\Software\\Classes\\$ext" /ve 2>/dev/null | grep -q 'Qingjian'; then
    echo "::error::the installer made Qingjian the default for $ext"; exit 1
  fi
done
reg query 'HKCU\Software\Classes\Qingjian.Book\shell\open\command' /ve | grep -F 'qingjian-desktop.exe'
reg query 'HKCU\Software\RegisteredApplications' /v Qingjian
powershell -NoProfile -Command "\$v = (Get-Item '$(cygpath -w "$INST/qingjian-desktop.exe")').VersionInfo; \$v | Format-List ProductName, ProductVersion, FileVersion; \$s = (Get-Item '$SETUP').VersionInfo; \$s | Format-List ProductName, ProductVersion, FileVersion; if (\$s.ProductVersion -ne '$VER') { exit 1 }"
echo "::endgroup::"

echo "::group::1. current user: the installed app serves the shelf (default data directory)"
SMOKE_PORT=18091 "$HERE/serve-smoke.sh" "$INST/qingjian-desktop.exe"
[[ -d "$DATA" ]]
echo "::endgroup::"

echo "::group::1. current user: uninstall (the library stays)"
"$INST/uninstall.exe" /S
wait_gone "$INST/qingjian-desktop.exe"
wait_gone "$INST"
not reg_has "HKCU\\$KEY"
not reg_has 'HKCU\Software\Classes\.epub\OpenWithProgids' /v Qingjian.Book
not reg_has 'HKCU\Software\Classes\Qingjian.Book'
not reg_has 'HKCU\Software\RegisteredApplications' /v Qingjian
not lnk_in "$START"
not lnk_in "$(folder DesktopDirectory)"
[[ -d "$DATA" ]] || { echo "::error::the uninstaller deleted the library"; exit 1; }
echo "::endgroup::"

echo "::group::2. all users: install, uninstall /PURGE"
"$SETUP" /S /AllUsers /NoDesktopShortcut
PF="$(cygpath -u "$PROGRAMFILES")/Qingjian"
[[ -f "$PF/qingjian-desktop.exe" ]]
reg query "HKLM\\$KEY" /v InstallLocation
not reg_has "HKCU\\$KEY"
reg query 'HKLM\Software\Classes\.epub\OpenWithProgids' /v Qingjian.Book >/dev/null
lnk_in "$(folder CommonPrograms)"
not lnk_in "$(folder CommonDesktopDirectory)"
"$PF/uninstall.exe" /S /PURGE
wait_gone "$PF"
wait_gone "$DATA"
not reg_has "HKLM\\$KEY"
echo "::endgroup::"
echo "Windows installer: OK"
