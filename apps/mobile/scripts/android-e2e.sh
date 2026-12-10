#!/usr/bin/env bash
# Android E2E on a running emulator (CI: reactivecircus/android-emulator-runner).
# Installs the APK, runs the Maestro walkthrough against a Qingjian server on
# the host (10.0.2.2 from the emulator), collects screenshots and logcat, and
# fails on any JavaScript error or crash in the log — nothing is whitelisted.
#
#   APK=path/to.apk OUT=dir apps/mobile/scripts/android-e2e.sh
set -euo pipefail
APK="$(realpath "${APK:?APK=path to the APK}")"
OUT="$(realpath -m "${OUT:-maestro-out}")"
FLOW="$(realpath "$(dirname "$0")/../maestro/walkthrough.yaml")"
mkdir -p "$OUT"

adb wait-for-device
# The App follows the phone's language: run in Simplified Chinese, the default
# audience (the flow also checks the English UI from settings).
adb root >/dev/null && adb wait-for-device
if [[ "$(adb shell getprop persist.sys.locale | tr -d '\r')" != zh-Hans-CN ]]; then
  adb shell setprop persist.sys.locale zh-Hans-CN
  adb shell setprop ctl.restart zygote
  sleep 5
  adb wait-for-device
  until [[ "$(adb shell getprop sys.boot_completed | tr -d '\r')" == 1 ]]; do sleep 2; done
  sleep 5
fi
adb install -r "$APK"
adb logcat -c

status=0
(cd "$OUT" && maestro test "$FLOW" --format junit --output "$OUT/report.xml" --debug-output "$OUT/debug") || status=$?

# Maestro 2 writes takeScreenshot files next to the flow, not in the working
# directory; collect them so they reach the artifact (and the android-shots branch).
for dir in "$(dirname "$FLOW")" "$PWD" "$HOME/.maestro/tests"; do
  find "$dir" -maxdepth 3 -name '[0-9][0-9]-*.png' -not -path "$OUT/*" -exec mv -f {} "$OUT/" \; 2>/dev/null || true
done
ls "$OUT"

adb logcat -d -v threadtime >"$OUT/logcat.txt" || true
adb exec-out screencap -p >"$OUT/zz-last-screen.png" || true

if [[ "$status" != 0 ]]; then
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 && adb pull /sdcard/ui.xml "$OUT/zz-last-ui.xml" >/dev/null 2>&1 || true
  echo "::group::UI hierarchy at failure"
  cat "$OUT/zz-last-ui.xml" 2>/dev/null || true
  echo "::endgroup::"
fi

# Screenshots also go into the log (small JPEGs, base64) so they can be
# reviewed where artifacts can't be downloaded.
echo "::group::screenshots (base64 jpeg)"
while IFS= read -r -d '' shot; do
  name="$(basename "$shot" .png)"
  if convert "$shot" -resize 432x -quality 70 "/tmp/qj-shot.jpg" 2>/dev/null; then
    echo "QJSHOT-BEGIN $name"
    base64 -w 2000 /tmp/qj-shot.jpg
    echo "QJSHOT-END $name"
  fi
done < <(find "$OUT" -name '*.png' -print0 | sort -z)
echo "::endgroup::"

# JS errors (console.error, uncaught exceptions, reader page errors) and native crashes.
if grep -E ' E ReactNativeJS|FATAL EXCEPTION|AndroidRuntime: (FATAL|Process)' "$OUT/logcat.txt" >"$OUT/errors.txt"; then
  echo "::error::errors in logcat:"
  cat "$OUT/errors.txt"
  status=1
fi
exit "$status"
