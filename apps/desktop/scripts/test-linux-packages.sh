#!/usr/bin/env bash
# CI (Ubuntu 24.04, AppArmor restricting user namespaces as on a stock
# desktop): the .deb end to end, then the packages in clean containers.
#   1. lintian (no errors), desktop entry and AppStream metadata
#   2. apt install ./x.deb → postinst installs and loads the AppArmor profile
#      for /usr/bin/qingjian-desktop; the real window opens under Xvfb
#      (gui-smoke.sh); apt remove unloads it; apt purge deletes it
#   3. Depends are complete: apt install in clean ubuntu:24.04 and
#      debian:trixie containers, dnf install of the .rpm in fedora:42;
#      the binary starts there (--version, no missing libraries)
#
#   xvfb-run is started here; run from the repository root:
#   apps/desktop/scripts/test-linux-packages.sh DIST_DIR OUT_DIR
set -euo pipefail
DIST="$(realpath "$1")"
OUT="$(realpath -m "$2")"
HERE="$(cd "$(dirname "$0")" && pwd)"
ARCH="$(dpkg --print-architecture)"
DEB="$(ls "$DIST"/qingjian-desktop_*_"$ARCH".deb)"
RPM="$(ls "$DIST"/qingjian-desktop-*.rpm)"
PROFILE=/etc/apparmor.d/qingjian-desktop
mkdir -p "$OUT"

echo "::group::1. lintian, desktop-file-validate, appstreamcli"
sudo apt-get install -y -qq --no-install-recommends lintian desktop-file-utils appstream >/dev/null
dpkg-deb --info "$DEB"
dpkg-deb --contents "$DEB"
lintian --fail-on error --display-info --no-tag-display-limit "$DEB"
X="$(mktemp -d)"
dpkg-deb -x "$DEB" "$X"
desktop-file-validate "$X/usr/share/applications/qingjian-desktop.desktop"
appstreamcli validate --no-net "$X"/usr/share/metainfo/*.metainfo.xml
echo "::endgroup::"

echo "::group::2. apt install (postinst: AppArmor profile)"
restrict="$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null || echo absent)"
[[ ! -e "$PROFILE" ]] || { echo "::error::$PROFILE is left over from an earlier step"; exit 1; }
sudo apt-get install -y "$DEB"
command -v qingjian-desktop | grep -qx /usr/bin/qingjian-desktop
qingjian-desktop --version
grep -q 'application/epub+zip' /usr/share/applications/qingjian-desktop.desktop
grep -q 'qingjian-desktop.desktop' /usr/share/applications/mimeinfo.cache
[[ -f /usr/share/icons/hicolor/256x256/apps/qingjian.png ]]
if [[ "$restrict" == 1 ]]; then
  cat "$PROFILE"
  diff <(/usr/bin/qingjian-desktop --apparmor-profile) "$PROFILE"
  grep -qF 'profile qingjian-desktop "/usr/bin/qingjian-desktop"' "$PROFILE"
  sudo grep -F 'qingjian-desktop (unconfined)' /sys/kernel/security/apparmor/profiles
  [[ "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns)" == 1 ]] # still restricted
else
  echo "::warning::AppArmor does not restrict user namespaces here ($restrict): postinst has nothing to do"
fi
echo "::endgroup::"

echo "::group::2. the installed app's real window (WebKit sandbox on)"
xvfb-run -a -s "-screen 0 1440x960x24" dbus-run-session "$HERE/gui-smoke.sh" /usr/bin/qingjian-desktop "$OUT"
echo "::endgroup::"

echo "::group::2. apt remove, apt purge"
sudo apt-get remove -y qingjian-desktop
[[ ! -e /usr/bin/qingjian-desktop && ! -e /usr/share/applications/qingjian-desktop.desktop ]]
if [[ "$restrict" == 1 ]]; then
  if sudo grep -qF 'qingjian-desktop (unconfined)' /sys/kernel/security/apparmor/profiles; then
    echo "::error::the AppArmor profile is still loaded after apt remove"; exit 1
  fi
  [[ -f "$PROFILE" ]] # kept until purge
fi
sudo apt-get purge -y qingjian-desktop
[[ ! -e "$PROFILE" ]] || { echo "::error::apt purge left $PROFILE"; exit 1; }
echo "::endgroup::"

echo "::group::3. clean containers: Depends / Requires are complete"
check='qingjian-desktop --version && if ldd /usr/bin/qingjian-desktop | grep "not found"; then exit 1; fi'
for image in ubuntu:24.04 debian:trixie; do
  echo "--- $image"
  docker run --rm -e DEBIAN_FRONTEND=noninteractive -v "$DIST:/dist:ro" "$image" bash -euc \
    "apt-get update -qq && apt-get install -y -qq --no-install-recommends /dist/$(basename "$DEB") >/dev/null && $check"
done
echo "--- fedora:42"
docker run --rm -v "$DIST:/dist:ro" fedora:42 bash -euc \
  "dnf install -y -q /dist/$(basename "$RPM") >/dev/null && $check"
echo "::endgroup::"
echo "Linux packages: OK"
