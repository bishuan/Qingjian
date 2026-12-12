#!/usr/bin/env bash
# CI (macOS): the disk image mounts, shows Qingjian.app next to a link to
# /Applications, carries the version, and the app — copied out as a user
# would drag it — serves the shelf (--serve).
#
#   scripts/test-dmg.sh QINGJIAN.dmg SHORT_VERSION(e.g. 0.3.1)
set -euo pipefail
DMG="$1"
SHORT="$2"
HERE="$(cd "$(dirname "$0")" && pwd)"
TMP="$(mktemp -d)"
MNT="$TMP/mnt"
mkdir -p "$MNT" "$TMP/Applications"
trap 'hdiutil detach "$MNT" -force >/dev/null 2>&1 || true; rm -rf "$TMP"' EXIT
hdiutil verify "$DMG"
hdiutil attach -nobrowse -readonly -noautoopen -mountpoint "$MNT" "$DMG"
ls -la "$MNT"
[[ -L "$MNT/Applications" && "$(readlink "$MNT/Applications")" == /Applications ]]
[[ -d "$MNT/Qingjian.app" ]]
codesign --verify --deep --strict "$MNT/Qingjian.app"
archs="$(lipo -archs "$MNT/Qingjian.app/Contents/MacOS/qingjian-desktop")"
echo "archs: $archs"
[[ "$archs" == *x86_64* && "$archs" == *arm64* ]]
got="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$MNT/Qingjian.app/Contents/Info.plist")"
[[ "$got" == "$SHORT" ]] || { echo "::error::Info.plist says $got, want $SHORT"; exit 1; }
ditto "$MNT/Qingjian.app" "$TMP/Applications/Qingjian.app" # "drag to Applications"
hdiutil detach "$MNT"
codesign --verify --deep --strict "$TMP/Applications/Qingjian.app"
"$HERE/serve-smoke.sh" "$TMP/Applications/Qingjian.app/Contents/MacOS/qingjian-desktop" "$TMP/data"
echo "macOS disk image: OK"
