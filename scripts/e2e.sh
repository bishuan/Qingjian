#!/usr/bin/env bash
# Runs the Playwright walkthroughs against the built binary, each one on a
# fresh server with an empty data directory (this is what CI runs).
#
#   scripts/e2e.sh [import|walkthrough|formats|notes|ai|listen|sync|app-reader ...] [-- extra args for the scripts]
#
# ai and listen also start scripts/fake-openai.mjs (an OpenAI-compatible fake
# on $E2E_AI_PORT, default 18181) for AI 助读 and the 听书 cloud voice.
#
# app-reader needs no server: it opens the Android App's offline reading page
# (apps/mobile/build/android-assets, made by `pnpm build`) from file://.
#
# Env: QJ_BIN (default bin/qingjian), E2E_OUT (default screenshots/e2e),
#      E2E_PORT (default 18080). Needs: pip install playwright && playwright install chromium
set -euo pipefail
cd "$(dirname "$0")/.."

BIN="${QJ_BIN:-bin/qingjian}"
OUT="${E2E_OUT:-screenshots/e2e}"
PORT="${E2E_PORT:-18080}"
BASE="http://127.0.0.1:$PORT"

suites=()
while [[ $# -gt 0 && "$1" != "--" ]]; do suites+=("$1"); shift; done
[[ "${1:-}" == "--" ]] && shift
[[ ${#suites[@]} -eq 0 ]] && suites=(import walkthrough formats notes ai listen sync app-reader)

[[ -x "$BIN" ]] || { echo "e2e: $BIN not found; run 'make build' first" >&2; exit 1; }
mkdir -p "$OUT"

AI_PORT="${E2E_AI_PORT:-18181}"
SERVER=""
FAKE=""
DATA=""
stop() {
  if [[ -n "$SERVER" ]]; then kill "$SERVER" 2>/dev/null || true; wait "$SERVER" 2>/dev/null || true; fi
  if [[ -n "$FAKE" ]]; then kill "$FAKE" 2>/dev/null || true; wait "$FAKE" 2>/dev/null || true; fi
  FAKE=""
  [[ -n "$DATA" ]] && rm -rf "$DATA"
  SERVER=""
  DATA=""
}
trap stop EXIT INT TERM

start() { # start <libraries>
  DATA="$(mktemp -d)"
  QJ_DATA_DIR="$DATA" QJ_LISTEN="127.0.0.1:$PORT" QJ_LIBRARIES="$1" QJ_WATCH=false \
    "$BIN" >"$OUT/server-$suite.log" 2>&1 &
  SERVER=$!
  # Wait for the health endpoint (up to 15 s) instead of sleeping blindly.
  if ! curl -sf --retry 30 --retry-connrefused --retry-delay 0 --retry-max-time 15 \
    -o /dev/null "$BASE/api/health"; then
    echo "e2e: server did not come up" >&2
    cat "$OUT/server-$suite.log" >&2
    exit 1
  fi
}

for suite in "${suites[@]}"; do
  if [[ "$suite" == app-reader ]]; then
    echo "::group::e2e $suite"
    python3 e2e/app_reader.py --out "$OUT" "$@"
    echo "::endgroup::"
    continue
  fi
  case "$suite" in
    import | walkthrough) libs="" ;; # these add libraries through the UI
    formats) libs="$PWD/e2e/fixtures/library:$PWD/examples/library" ;;
    notes | ai | listen | sync) libs="$PWD/e2e/fixtures/library:$PWD/examples/library" ;;
    *) echo "e2e: unknown suite $suite" >&2; exit 2 ;;
  esac
  echo "::group::e2e $suite"
  start "$libs"
  extra=()
  if [[ "$suite" == ai || "$suite" == listen ]]; then
    : >"$OUT/fake-openai.jsonl"
    node scripts/fake-openai.mjs --port "$AI_PORT" --delay 120 --log "$OUT/fake-openai.jsonl" \
      >"$OUT/fake-openai.log" 2>&1 &
    FAKE=$!
    curl -sf --retry 30 --retry-connrefused --retry-delay 0 --retry-max-time 10 -o /dev/null \
      "http://127.0.0.1:$AI_PORT/health" || { echo "e2e: fake OpenAI server did not come up" >&2; exit 1; }
    extra=(--ai-base "http://127.0.0.1:$AI_PORT/v1" --ai-log "$OUT/fake-openai.jsonl")
  fi
  python3 "e2e/$suite.py" --base "$BASE" --out "$OUT" --trace "${extra[@]}" "$@"
  stop
  echo "::endgroup::"
done
