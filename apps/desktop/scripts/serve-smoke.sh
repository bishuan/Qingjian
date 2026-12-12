#!/usr/bin/env bash
# Starts the packaged desktop binary headless (--serve) and checks that it
# serves the shelf and signs in the local user without a password.
#
#   scripts/serve-smoke.sh BIN [DATA_DIR]   (no DATA_DIR: the per-user default)
set -euo pipefail
BIN="$1"
DATA="${2:-}"
PORT="${SMOKE_PORT:-18090}"
TMP="$(mktemp -d)"
args=(--serve "127.0.0.1:$PORT")
[[ -n "$DATA" ]] && args=(--data "$DATA" "${args[@]}")
"$BIN" "${args[@]}" >"$TMP/out.txt" 2>"$TMP/err.txt" &
PID=$!
trap 'kill "$PID" 2>/dev/null || true; wait "$PID" 2>/dev/null || true; rm -rf "$TMP"' EXIT
for _ in $(seq 60); do grep -q QINGJIAN_URL "$TMP/out.txt" && break; sleep 1; done
cat "$TMP/out.txt"
URL="$(sed -n 's/^QINGJIAN_URL=//p' "$TMP/out.txt" | tr -d '\r')"
[[ -n "$URL" ]] || { echo "serve-smoke: no QINGJIAN_URL from $BIN" >&2; cat "$TMP/err.txt" >&2; exit 1; }
curl -fsS -c "$TMP/jar" -b "$TMP/jar" -L "$URL" | grep -q '/desktop/desktop.js'
curl -fsS -b "$TMP/jar" "http://127.0.0.1:$PORT/api/auth/me" | grep -q '"name":"local"'
echo "serve-smoke: OK ($BIN)"
