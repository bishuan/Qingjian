#!/usr/bin/env bash
# Starts the Go API server and the Vite dev server; Ctrl-C stops both.
# Uses `air` for Go hot reload when it is installed, a plain build otherwise.
set -euo pipefail
cd "$(dirname "$0")/.."
export QJ_DATA_DIR="${QJ_DATA_DIR:-./data}"
export QJ_LISTEN="${QJ_LISTEN:-127.0.0.1:8080}"
export QJ_LIBRARIES="${QJ_LIBRARIES:-$PWD/examples/library}"
mkdir -p "$QJ_DATA_DIR"
pnpm --filter @qingjian/tokens build >/dev/null
if command -v air >/dev/null 2>&1; then
  air --build.cmd "cd server && go build -o ../tmp/qingjian ./cmd/qingjian" --build.bin "./tmp/qingjian" --build.include_ext "go,sql" &
else
  (cd server && go build -o ../tmp/qingjian ./cmd/qingjian)
  ./tmp/qingjian &
fi
SERVER=$!
trap 'kill $SERVER 2>/dev/null || true' EXIT INT TERM
echo "API: http://$QJ_LISTEN   Web (dev): http://localhost:5173"
pnpm --filter @qingjian/web dev
