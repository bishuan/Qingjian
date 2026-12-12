#!/usr/bin/env bash
# Opens the real Wails window (WebKitGTK) under Xvfb and takes screenshots:
#   1. qingjian-desktop <EPUB>  → the window opens the book given as argument
#   2. qingjian-desktop <CBZ>   → a second launch hands the comic to the window
#                                  that is already open and exits
# Checks that the window exists, that its pages called the embedded API (the
# debug request log) and that the screenshots are not blank.
#
#   xvfb-run -a -s "-screen 0 1440x960x24" dbus-run-session apps/desktop/scripts/gui-smoke.sh BIN OUT
set -euo pipefail
BIN="$(realpath "$1")"
OUT="$2"
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
EPUB="$ROOT/examples/library/小说/呐喊（选）.epub"
CBZ="$ROOT/examples/library/漫画/狐灯夜行 第3话.cbz"
mkdir -p "$OUT"
DATA="$(mktemp -d)"
LOG="$OUT/gui-smoke.log"
export QINGJIAN_DEBUG=1 LIBGL_ALWAYS_SOFTWARE=1 WEBKIT_DISABLE_DMABUF_RENDERER=1
PID=""
cleanup() { [[ -n "$PID" ]] && kill "$PID" 2>/dev/null || true; rm -rf "$DATA"; }
trap cleanup EXIT

wait_for() { # wait_for <seconds> <description> <command...>
  local n=$1 what=$2; shift 2
  for ((i = 0; i < n * 2; i++)); do
    if "$@" >/dev/null 2>&1; then return 0; fi
    if [[ -n "$PID" ]] && ! kill -0 "$PID" 2>/dev/null; then break; fi # the app died
    sleep 0.5
  done
  echo "gui-smoke: timed out waiting for $what" >&2
  tail -50 "$LOG" >&2
  return 1
}

not_blank() { # the screenshot has some contrast (not one flat colour)
  local sd
  sd=$(convert "$1" -colorspace Gray -format '%[fx:standard_deviation]' info:)
  awk -v s="$sd" 'BEGIN { exit !(s > 0.02) }'
}

shot() {
  import -window root "$OUT/$1.png"
  not_blank "$OUT/$1.png" || { echo "gui-smoke: $1.png is blank" >&2; return 1; }
  echo "screenshot $OUT/$1.png"
}

"$BIN" --data "$DATA" "$EPUB" >"$LOG" 2>&1 &
PID=$!
wait_for 60 "the window" bash -c "xwininfo -root -tree | grep -q '\"青简\"'"
wait_for 60 "the reader to load the book" grep -Eq 'path=/api/books/[^ ]+/file' "$LOG"
sleep 3 # let WebKit paint the page
shot desktop-gui-01-open-epub-from-argument

before=$(grep -c 'path=/api/books' "$LOG" || true)
"$BIN" --data "$DATA" "$CBZ" >>"$LOG" 2>&1 # hands over and exits
grep -q 'handed over to the window' "$LOG"
wait_for 60 "the comic in the running window" bash -c "grep -E 'path=/api/books/[^ ]+/pages' '$LOG' | grep -q ."
sleep 3
shot desktop-gui-02-second-launch-opens-cbz
[[ $(grep -c 'path=/api/books' "$LOG") -gt $before ]]
kill -INT "$PID"
for ((i = 0; i < 20; i++)); do kill -0 "$PID" 2>/dev/null || break; sleep 0.5; done
PID=""
echo "gui-smoke: OK"
