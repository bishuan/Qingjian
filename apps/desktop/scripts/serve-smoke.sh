#!/usr/bin/env bash
# Starts the packaged desktop binary headless (--serve) and checks that it
# serves the shelf and signs in the local user without a password.
#
#   scripts/serve-smoke.sh BIN [DATA_DIR]   (no DATA_DIR: the per-user default)
set -euo pipefail
# Git Bash: let MSYS turn the --data and cookie-jar paths into Windows paths
# for the native exe and curl (a caller may have turned that off).
unset MSYS2_ARG_CONV_EXCL
BIN="$1"
DATA="${2:-}"
PORT="${SMOKE_PORT:-18090}"
TMP="$(mktemp -d)"
args=(--serve "127.0.0.1:$PORT")
[[ -n "$DATA" ]] && args=(--data "$DATA" "${args[@]}")
"$BIN" "${args[@]}" >"$TMP/out.txt" 2>"$TMP/err.txt" &
PID=$!
stop() {
  # Git Bash on Windows: kill may leave the native process running (and
  # listening, and its exe locked), so end it with taskkill.
  if [[ -r "/proc/$PID/winpid" ]]; then
    MSYS2_ARG_CONV_EXCL='*' taskkill /F /T /PID "$(cat "/proc/$PID/winpid")" >/dev/null 2>&1 || true
  fi
  kill "$PID" 2>/dev/null || true
  wait "$PID" 2>/dev/null || true
  rm -rf "$TMP"
}
trap stop EXIT
for _ in $(seq 60); do grep -q QINGJIAN_URL "$TMP/out.txt" && break; sleep 1; done
cat "$TMP/out.txt"
URL="$(sed -n 's/^QINGJIAN_URL=//p' "$TMP/out.txt" | tr -d '\r')"
[[ -n "$URL" ]] || { echo "serve-smoke: no QINGJIAN_URL from $BIN" >&2; cat "$TMP/err.txt" >&2; exit 1; }
curl -fsS -c "$TMP/jar" -b "$TMP/jar" -L "$URL" | grep -q '/desktop/desktop.js'
curl -fsS -b "$TMP/jar" "http://127.0.0.1:$PORT/api/auth/me" | grep -q '"name":"local"'
echo "serve-smoke: OK ($BIN)"
