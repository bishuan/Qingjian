#!/usr/bin/env bash
# Android E2E on a running emulator (CI: reactivecircus/android-emulator-runner).
#
# The App is a standalone phone app, so most of this runs with no network:
#
#   1. maestro/first-run.yaml    airplane mode: a fresh install opens on the
#                                empty shelf, import offers the system picker,
#                                sync is optional in Settings
#   2. (adb) the fixture books are pushed into the App's private import inbox
#   3. airplane mode, six flows on the same install, each starting from the
#      shelf so a failure in one still lets the others report:
#      maestro/walkthrough.yaml  on-device import (CBR / CB7 repacked, a Word
#                                document refused), the shelf
#      maestro/reader.yaml       novel reader, resume, highlight + note + idea,
#                                notes and ideas tabs
#      maestro/ideas.yaml        灵感: tap a card → its page (预览) → 编辑 →
#                                保存 (back asks first) → the list changed →
#                                long press 编辑 → 便签 → 删除
#      maestro/formats.yaml      TXT, PDF, comics, details and delete
#      maestro/relaunch.yaml     kill and relaunch keeps everything; settings
#      maestro/listen.yaml       听书 from the shelf: player, highlight in the
#                                book, next sentence, mini player, pause (no
#                                voice pack is downloaded: files/tts/FAKE_ENGINE
#                                makes the player use a silent stand-in engine)
#   4. maestro/ai.yaml           network back on: AI 助读 straight from the
#                                phone to a fake OpenAI-compatible server on
#                                the host (scripts/fake-openai.mjs, 10.0.2.2),
#                                stream an answer, save it as a note;
#                                maestro/teach.yaml: AI 教学 — 备课 the book,
#                                one lesson with an AI-graded answer and a
#                                wrong choice, progress and 错题本
#   5. maestro/sync.yaml         network still on: connect the optional sync
#                                server (a Qingjian server on the host, reached
#                                as 10.0.2.2), sync the idea, download a book
#   6. the server is asked (curl) whether the idea really arrived, and whether
#      the highlights of 呐喊（选） (imported on the phone, the same file as in
#      the server's library) reached the server's copy (linked by hash)
#   7. maestro/listen-cloud.yaml  the cloud voice: the script sets up a speech
#                                endpoint on the sync server (the fake service
#                                above), 设置 → 听书 offers 云端音色, listening
#                                reads through POST /api/tts/speak (checked in
#                                the fake service's log); then the server's
#                                voice is made "broken" (undecodable audio)
#                                and maestro/listen-cloud-fallback.yaml sees
#                                listening carry on with the offline voice
#   9. maestro/sync-live-open.yaml + sync-live-check.yaml: live sync — the App
#      in the foreground shows a note edited on the server (curl) by itself
#  10. maestro/sync-remote-open.yaml + sync-remote-check.yaml: a shelf group
#      made on the server (curl) shows as a chip; with 呐喊 open, its position
#      moved on the server (as by another device) brings the prompt
#      「另一台设备读到 …，跳转？」, and 跳转 goes there
#   3b. 听书 edge cases (v0.3.1 froze on some books): e2e/fixtures/listen/
#      听书边界样张.epub (a 1,500-character paragraph without punctuation, an
#      empty and a picture-only chapter, special characters) is pushed into
#      the inbox, and files/tts/FAKE_ENGINE tells the stand-in engine how to
#      behave: maestro/listen-edge.yaml "rtf=4" (slow like a mid-range phone:
#      reading starts within seconds, the controls answer meanwhile),
#      listen-edge-run.yaml "rtf=0.5" (every edge case to the end of the
#      book), listen-edge-fallback.yaml "fail" (the system voice takes over,
#      or listening pauses; never stuck at 准备中)
#
# Screenshots, Maestro reports and logcat go to $OUT; the run fails on any
# flow failure and on any JavaScript error or crash in the log (nothing is
# whitelisted).
#
#   APK=path/to.apk OUT=dir [SERVER=http://127.0.0.1:18080] apps/mobile/scripts/android-e2e.sh
#
# The fake AI server listens on AI_PORT (default 18181) for the AI flow.
# SERVER is the sync server as the host sees it; it must be fresh (no
# administrator yet): the flow creates one. Without a reachable SERVER the sync
# part is skipped with a warning (SYNC=required makes that a failure).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
APK="$(realpath "${APK:?APK=path to the APK}")"
OUT="$(realpath -m "${OUT:-maestro-out}")"
SERVER="${SERVER:-http://127.0.0.1:18080}"
SYNC="${SYNC:-required}"
FLOWS="$(realpath "$HERE/../maestro")"
PKG=io.github.bishuan.qingjian
# The sync server as the emulator sees the host.
EMU_SERVER="10.0.2.2:${SERVER##*:}"
AI_PORT="${AI_PORT:-18181}"
# The administrator sync.yaml creates (digits only: see the keyboard note below).
SYNC_PASSWORD=20261210
mkdir -p "$OUT"

log() { echo "[android-e2e] $*"; }
dsh() { adb shell "$@" | tr -d '\r'; }

adb wait-for-device
adb root >/dev/null && adb wait-for-device
until [[ "$(dsh getprop sys.boot_completed)" == 1 ]]; do sleep 2; done

# The App follows the phone's language: run in Simplified Chinese, the default
# audience (the walkthrough also checks the English UI from settings).
if [[ "$(dsh getprop persist.sys.locale)" != zh-Hans-CN ]]; then
  adb shell setprop persist.sys.locale zh-Hans-CN
  adb shell setprop ctl.restart zygote
  sleep 5
  adb wait-for-device
  until [[ "$(dsh getprop sys.boot_completed)" == 1 ]]; do sleep 2; done
  sleep 5
fi

# A Latin keyboard. In the Chinese locale the default IME may be in pinyin
# mode and turn typed Latin text into Chinese candidates (CI job 149157870457
# failed on exactly that), so every other IME is disabled and the AOSP Latin
# keyboard is the only one left.
force_latin_keyboard() {
  local latin="" ime
  local all
  all="$(dsh ime list -a -s || true)"
  log "input methods: $(echo "$all" | tr '\n' ' ')"
  for ime in com.android.inputmethod.latin/.LatinIME \
    com.google.android.inputmethod.latin/com.android.inputmethod.latin.LatinIME; do
    if grep -qxF "$ime" <<<"$all"; then latin="$ime" && break; fi
  done
  [[ -n "$latin" ]] || latin="$(grep -i latin <<<"$all" | grep -vi pinyin | head -1 || true)"
  if [[ -z "$latin" ]]; then
    echo "::warning::no Latin input method on the emulator; typed text may be converted"
    return 0
  fi
  adb shell ime enable "$latin" >/dev/null
  adb shell ime set "$latin" >/dev/null
  while IFS= read -r ime; do
    [[ -n "$ime" && "$ime" != "$latin" ]] && adb shell ime disable "$ime" >/dev/null 2>&1 || true
  done < <(dsh ime list -s)
  adb shell settings put secure default_input_method "$latin"
  adb shell settings put secure enabled_input_methods "$latin"
  # No auto-correction or suggestions rewriting what Maestro types.
  adb shell settings put secure show_ime_with_hard_keyboard 1 || true
  log "keyboard: $(dsh settings get secure default_input_method)"
}
force_latin_keyboard

airplane() { # airplane on|off
  if [[ "$1" == on ]]; then
    adb shell cmd connectivity airplane-mode enable
  else
    adb shell cmd connectivity airplane-mode disable
  fi
  sleep 3
  log "airplane mode: $(dsh settings get global airplane_mode_on)"
}

# Gives the App's files the owner and SELinux context of the App's own files
# (after adb, as root, wrote some).
own_files() {
  local data="/data/data/$PKG" owner ctx
  owner="$(dsh stat -c %u:%g "$data")"
  ctx="$(dsh ls -Zd "$data" | awk '{print $1}')"
  adb shell chown -R "$owner" "$data/files"
  # restorecon knows the App's MLS categories on current Android; chcon with
  # the data directory's own context is the fallback.
  adb shell restorecon -RF "$data/files" >/dev/null 2>&1 || true
  if [[ "$(dsh ls -Zd "$data/files/inbox" | awk '{print $1}')" != "$ctx" ]]; then
    adb shell chcon -R "$ctx" "$data/files"
  fi
}

# What the stand-in engine does (Engines.kt FakeEngine.of): "" fast,
# "rtf=<x>" slow, "fail" failing. Read when listening starts.
fake_engine() {
  local data="/data/data/$PKG"
  adb shell am force-stop "$PKG"
  adb shell "mkdir -p $data/files/tts && echo '$1' > $data/files/tts/FAKE_ENGINE"
  own_files
  log "fake engine: '$(dsh cat "$data/files/tts/FAKE_ENGINE")'"
}

# Copies the fixture books into the App's private import inbox
# (<files>/inbox, imported on the next start) with the owner and SELinux
# context of the App's own files, as if the App had written them.
push_inbox() {
  local data="/data/data/$PKG"
  adb shell am force-stop "$PKG"
  adb shell mkdir -p "$data/files/inbox"
  # 听书 (maestro/listen.yaml) without any voice pack: the player reads every
  # sentence with a silent stand-in engine (Engines.kt FakeEngine) instead.
  adb shell mkdir -p "$data/files/tts"
  adb shell touch "$data/files/tts/FAKE_ENGINE"
  local books=(
    "$ROOT/examples/library/小说/呐喊（选）.epub"
    "$ROOT/examples/library/小说/《背影》朱自清.txt"
    "$ROOT/examples/library/漫画/星海拾荒者 第7话.cbz"
    "$ROOT/examples/library/漫画/狐灯夜行 第3话.cbz"
    "$ROOT/examples/library/漫画/雨停之前 第12话.cbz"
    "$ROOT/e2e/fixtures/library/文档/Alice (excerpt).pdf"
    "$ROOT/e2e/fixtures/library/文档/背影（扫描版）.pdf"
    # RAR 5 and 7z (LZMA2, solid) comics: repacked as ZIP on the phone
    # (modules/qingjian-archive) and read like a CBZ.
    "$ROOT/e2e/fixtures/library/漫画/星海拾荒者 第7话.cbr"
    "$OUT/七号样张.cb7"
  )
  cp "$ROOT/server/internal/archive/testdata/solid.cb7" "$OUT/七号样张.cb7"
  # A Word document with a picture inside: refused as an Office document, never
  # taken for a comic (a phone user picked .docx files in the system picker).
  python3 - "$OUT/设定稿.docx" <<'PY'
import sys, zipfile
png = bytes.fromhex('89504e470d0a1a0a0000000d4948445200000001000000010806000000'
                    '1f15c4890000000d49444154789c6360000002000001e221bc330000000049454e44ae426082')
with zipfile.ZipFile(sys.argv[1], 'w') as z:
    z.writestr('[Content_Types].xml', '<Types/>')
    z.writestr('word/document.xml', '<w:document/>')
    z.writestr('word/media/image1.png', png)
PY
  books+=("$OUT/设定稿.docx")
  local f
  for f in "${books[@]}"; do
    adb push "$f" "$data/files/inbox/" >/dev/null
  done
  own_files
  log "inbox:"
  adb shell ls -lZ "$data/files/inbox"
}

# Where Maestro writes takeScreenshot files depends on its version (next to
# the flow, the working directory, the debug output, ~/.maestro/tests): gather
# them from all of these into $OUT itself, so they reach the artifact (and the
# android-shots branch).
collect_shots() {
  local dir
  for dir in "$OUT" "$FLOWS" "$PWD" "$HOME/.maestro"; do
    # Names are NN-… or NNx-… (50b-ai-open, 52b-…: these were left behind before).
    # Maestro 2 nests them 7 deep: debug-<flow>/.maestro/tests/<time>/<flow>/takeScreenshot/ (CI run 48591083504 found none at depth 6).
    find "$dir" -mindepth 1 -maxdepth 10 -name '[0-9][0-9]*-*.png' -not -path "$OUT/[0-9][0-9]*-*.png" \
      -exec mv -f {} "$OUT/" \; 2>/dev/null || true
  done
  log "screenshots so far: $(find "$OUT" -maxdepth 1 -name '[0-9][0-9]*-*.png' | wc -l)"
}

status=0
failed=()
run_flow() { # run_flow name [maestro args]
  local name="$1"
  shift
  log "flow $name"
  if ! (cd "$OUT" && maestro test "$FLOWS/$name.yaml" "$@" --format junit \
    --output "$OUT/report-$name.xml" --debug-output "$OUT/debug-$name"); then
    status=1
    failed+=("$name")
    adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 &&
      adb pull /sdcard/ui.xml "$OUT/zz-$name-ui.xml" >/dev/null 2>&1 || true
    adb exec-out screencap -p >"$OUT/zz-$name-failed.png" || true
    echo "::group::UI hierarchy at the failure of $name"
    cat "$OUT/zz-$name-ui.xml" 2>/dev/null || true
    echo "::endgroup::"
  fi
  collect_shots
}

adb install -r "$APK"
adb logcat -c

# The fake OpenAI-compatible server for maestro/ai.yaml (the App calls it
# directly; it streams slowly enough to see the answer arrive).
: >"$OUT/fake-openai.jsonl"
# --hold: every answer pauses 8 s after its first line, so ai.yaml sees a
# partly streamed answer on screen before the whole one.
node "$ROOT/scripts/fake-openai.mjs" --port "$AI_PORT" --delay 150 --hold 8000 --log "$OUT/fake-openai.jsonl" \
  >"$OUT/fake-openai.log" 2>&1 &
FAKE_AI=$!
trap 'kill "$FAKE_AI" 2>/dev/null || true' EXIT
curl -sf --retry 30 --retry-connrefused --retry-delay 0 --retry-max-time 10 -o /dev/null \
  "http://127.0.0.1:$AI_PORT/health" || echo "::warning::the fake AI server did not answer"

# 1–3: offline.
airplane on
run_flow first-run
push_inbox
run_flow walkthrough
run_flow reader
run_flow ideas
run_flow formats
run_flow relaunch
run_flow listen
# 听书 edge cases (still offline, with the default voice): one more book in
# the inbox, the stand-in engine slow, then failing, then fast again for the
# flows below. Later flows open their books by name, so the extra book on
# the shelf changes nothing for them.
adb shell am force-stop "$PKG"
adb shell mkdir -p "/data/data/$PKG/files/inbox"
adb push "$ROOT/e2e/fixtures/listen/听书边界样张.epub" "/data/data/$PKG/files/inbox/" >/dev/null
# The player's and the App's own lines while they run, kept apart (Maestro
# fills the 2 MB logcat buffer long before the end of the run).
adb logcat -v threadtime -s ReactNativeJS:V QingjianTts:V chromium:V >"$OUT/logcat-listen-edge.txt" 2>&1 &
EDGE_LOG=$!
fake_engine "rtf=4"
run_flow listen-edge
fake_engine "rtf=0.5"
run_flow listen-edge-run
fake_engine "fail"
run_flow listen-edge-fallback
fake_engine ""
kill "$EDGE_LOG" 2>/dev/null || true
echo "::group::听书 edge cases: ReactNativeJS / QingjianTts / chromium"
grep -vE 'Requesting view hierarchy' "$OUT/logcat-listen-edge.txt" | tail -n 400 || true
echo "::endgroup::"

# 4: the optional sync, with the network back.
airplane off
# Wait for the emulator's network to come back (toybox nc or ping, whichever
# the image has; the flow itself waits too).
for _ in $(seq 1 30); do
  if adb shell "nc -z -w 2 ${EMU_SERVER%:*} ${EMU_SERVER##*:} || ping -c 1 -W 2 ${EMU_SERVER%:*}" >/dev/null 2>&1; then
    log "network is back"
    break
  fi
  sleep 2
done
# 4: AI 助读 against the fake server (问 AI on a selection, then 带读本章 from
# the shelf); it saw only the selection, the book and the chapter title
# (仅发送选中内容 is on by default).
run_flow ai -e AI_SERVER="10.0.2.2:$AI_PORT"
if python3 - "$OUT/fake-openai.jsonl" <<'PY'; then
import json, sys
reqs = [json.loads(l) for l in open(sys.argv[1], encoding='utf-8') if l.strip()]
chat = [r for r in reqs if r.get('stream') and len(r.get('messages', [])) >= 2]
assert chat, f'no streamed chat request reached the fake AI server ({len(reqs)} requests)'
systems = [r['messages'][0]['content'] for r in chat]
explain = [x for x in systems if '选中的原文' in x]
guide = [x for x in systems if '读者没有选中文字' in x]
assert explain, f'no 问 AI request with the selection: {systems}'
assert guide, f'no 带读本章 request from the shelf: {systems}'
for x in explain + guide:
    assert '呐喊' in x and '本章内容' not in x, x
assert all(r['model'] == '42' for r in chat), [r['model'] for r in chat]
print('[android-e2e] AI requests (问 AI, 带读本章) carried only the selection, the book and the chapter')
PY
  :
else
  echo "::error::the AI request from the phone is missing or sent more than the selection"
  status=1
  failed+=("ai-check")
fi

# 4b: AI 教学 (maestro/teach.yaml) on 背影 against the same fake server: 备课
# (读书笔记 + 课程大纲), a lesson (备课) and an AI-graded answer (批改), each
# request marked 【青简·教学】 and carrying the book's title and text.
run_flow teach
if python3 - "$OUT/fake-openai.jsonl" <<'PY'; then
import json, sys
reqs = [json.loads(l) for l in open(sys.argv[1], encoding='utf-8') if l.strip()]
teach = [r for r in reqs if r.get('messages') and '【青简·教学】' in r['messages'][0]['content']]
tasks = [r['messages'][-1]['content'].split('\n')[0] for r in teach]
for t in ('任务：读书笔记', '任务：课程大纲', '任务：备课', '任务：批改'):
    assert t in tasks, f'no {t} request: {tasks}'
assert all('《背影》' in r['messages'][0]['content'] for r in teach), 'a teaching request without the book title'
read = [r for r in teach if r['messages'][-1]['content'].startswith('任务：读书笔记')]
assert any('父亲' in r['messages'][-1]['content'] for r in read), 'the book text did not reach 读书笔记'
grade = [r for r in teach if r['messages'][-1]['content'].startswith('任务：批改')]
assert len(grade) == 1 and '20261213' in grade[0]['messages'][-1]['content'], grade
print(f'[android-e2e] AI 教学 sent {len(teach)} requests: {tasks}')
PY
  :
else
  echo "::error::the AI 教学 requests from the phone are missing or wrong"
  status=1
  failed+=("teach-check")
fi

if curl -sf -o /dev/null "$SERVER/api/health"; then
  run_flow sync -e SERVER="$EMU_SERVER" -e PASSWORD="$SYNC_PASSWORD"
  # 5: the idea written offline in reader.yaml is on the server now.
  token="$(curl -sf -H 'Content-Type: application/json' \
    -d "{\"name\":\"admin\",\"password\":\"$SYNC_PASSWORD\"}" "$SERVER/api/auth/login" |
    python3 -c 'import json,sys; print(json.load(sys.stdin)["token"])' || true)"
  if [[ -n "$token" ]] && curl -sf -H "Authorization: Bearer $token" -o "$OUT/server-ideas.json" "$SERVER/api/ideas" &&
    grep -q '20261210' "$OUT/server-ideas.json"; then
    log "the idea reached the sync server"
  else
    echo "::error::the idea written on the phone is not on the sync server"
    status=1
    failed+=("sync-check")
  fi
  # 6: 呐喊（选） was imported on the phone (the inbox), not downloaded: sync
  # linked it to the server's copy by content hash, so the highlight and the
  # note from reader.yaml are on the server under the server's book.
  if [[ -n "$token" ]] && curl -sf -H "Authorization: Bearer $token" -o "$OUT/server-annotations.json" \
    "$SERVER/api/annotations" && python3 - "$OUT/server-annotations.json" <<'PY'; then
import json, sys
notes = json.load(open(sys.argv[1], encoding='utf-8'))['annotations']
mine = [a for a in notes if a.get('bookTitle') == '呐喊（选）']
assert mine, f'no annotation of 呐喊（选） on the server: {[a.get("bookTitle") for a in notes]}'
assert any(a['kind'] in ('highlight', 'note') for a in mine), [a['kind'] for a in mine]
print(f'[android-e2e] {len(mine)} annotations of the phone-imported 呐喊（选） reached the server')
PY
    :
  else
    echo "::error::highlights of the book imported on the phone did not reach the server's copy"
    status=1
    failed+=("sync-hash-link")
  fi
  # 7: the cloud voice through the sync server (maestro/listen-cloud.yaml).
  # The server reads with the fake speech service (silent WAVs); the App
  # only talks to the server, with its sync login.
  if [[ -n "$token" ]] && curl -sf -X PUT -H "Authorization: Bearer $token" -H 'Content-Type: application/json' \
    -d "{\"baseUrl\":\"http://127.0.0.1:$AI_PORT/v1\",\"model\":\"tts-1\",\"voice\":\"alloy\",\"apiKey\":\"sk-cloud-7070\"}" \
    -o /dev/null "$SERVER/api/tts/settings"; then
    run_flow listen-cloud
    if python3 - "$OUT/fake-openai.jsonl" <<'PY'; then
import json, sys
reqs = [json.loads(l) for l in open(sys.argv[1], encoding='utf-8') if l.strip()]
speech = [r for r in reqs if r.get('api') == 'speech' and r.get('voice') == 'alloy']
assert len(speech) >= 2, f'{len(speech)} sentences reached the speech service through the server'
assert all(r['key'] == '7070' for r in speech), [r['key'] for r in speech]
print(f'[android-e2e] the cloud voice read {len(speech)} sentences through the sync server')
PY
      :
    else
      echo "::error::the cloud voice did not read through the sync server"
      status=1
      failed+=("cloud-check")
    fi
    # 8: the speech service goes wrong (undecodable audio): listening carries
    # on with the offline voice (maestro/listen-cloud-fallback.yaml).
    curl -sf -X PUT -H "Authorization: Bearer $token" -H 'Content-Type: application/json' \
      -d "{\"baseUrl\":\"http://127.0.0.1:$AI_PORT/v1\",\"model\":\"tts-1\",\"voice\":\"broken\"}" \
      -o /dev/null "$SERVER/api/tts/settings" || echo "::warning::could not switch the cloud voice to broken"
    run_flow listen-cloud-fallback
  else
    echo "::error::could not set up the cloud voice on the sync server"
    status=1
    failed+=("cloud-setup")
  fi
  # 9: live sync (M4). The App, connected and in the foreground on the 笔记
  # tab, hears about a change made on the server (here: curl edits one of the
  # phone's notes of 呐喊（选）) over the event stream and shows it by itself.
  run_flow sync-live-open
  edit="$(python3 - "$OUT/server-annotations.json" <<'PY' || true
import json, sys, time
notes = json.load(open(sys.argv[1], encoding='utf-8'))['annotations']
a = [a for a in notes if a.get('bookTitle') == '呐喊（选）'][0]
body = {k: a[k] for k in ('id', 'locator', 'chapter', 'quote', 'color', 'tags', 'position', 'createdAt')}
body.update(kind='note', body='server edit 4711', updatedAt=int(time.time() * 1000) + 30_000)
print(a['bookId'] + '\t' + json.dumps(body, ensure_ascii=False))
PY
)"
  if [[ -n "$edit" && -n "$token" ]] &&
    curl -sf -o "$OUT/server-edit.json" -H "Authorization: Bearer $token" -H 'Content-Type: application/json' \
      -d "${edit#*$'\t'}" "$SERVER/api/books/${edit%%$'\t'*}/annotations"; then
    log "edited a note on the server; waiting for the phone to show it"
    run_flow sync-live-check
  else
    echo "::error::could not edit the phone's note on the server for the live sync check"
    status=1
    failed+=("sync-live-edit")
  fi
  # 10: shelf groups and reading positions (sync gaps). A group 鲁迅 holding
  # 呐喊（选） is made on the server; the App, started again, shows its chip
  # and opens 呐喊 from it (maestro/sync-remote-open.yaml). Then 呐喊's
  # position moves on the server to 故乡, as another device reading on would:
  # the open reader offers to jump and 跳转 goes there
  # (maestro/sync-remote-check.yaml).
  book="${edit%%$'\t'*}"
  if [[ -n "$edit" && -n "$token" ]] &&
    curl -sf -o /dev/null -H "Authorization: Bearer $token" -H 'Content-Type: application/json' \
      -d '{"id":"e2e-group-1","name":"鲁迅"}' "$SERVER/api/groups" &&
    curl -sf -o /dev/null -X PUT -H "Authorization: Bearer $token" "$SERVER/api/groups/e2e-group-1/books/$book"; then
    log "made the group 鲁迅 with 呐喊 on the server"
    run_flow sync-remote-open
    if curl -sf -o "$OUT/server-progress.json" -X PUT -H "Authorization: Bearer $token" \
      -H 'Content-Type: application/json' \
      -d "{\"locator\":\"epubcfi(/6/8!/4/4/1:0)\",\"percent\":0.62,\"chapter\":\"故乡\",\"deviceId\":\"e2e-other-device\",\"updatedAt\":$(($(date +%s%3N) + 1000))}" \
      "$SERVER/api/books/$book/progress"; then
      log "moved 呐喊 to 故乡 on the server; waiting for the reader's prompt"
      run_flow sync-remote-check
    else
      echo "::error::could not move 呐喊's position on the server"
      status=1
      failed+=("sync-remote-progress")
    fi
  else
    echo "::error::could not make a shelf group on the server"
    status=1
    failed+=("sync-remote-group")
  fi
elif [[ "$SYNC" == required ]]; then
  echo "::error::the sync server ($SERVER) is not running"
  status=1
  failed+=("sync-server")
else
  echo "::warning::no sync server at $SERVER: sync.yaml skipped"
fi

ls "$OUT"
echo "::group::every PNG Maestro left behind"
find "$OUT" "$FLOWS" "$PWD" "$HOME/.maestro" -name '*.png' 2>/dev/null | sort -u | head -100 || true
echo "::endgroup::"
adb logcat -d -v threadtime >"$OUT/logcat.txt" || true
adb exec-out screencap -p >"$OUT/zz-last-screen.png" || true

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
done < <(find "$OUT" -maxdepth 1 -name '*.png' -print0 | sort -z)
echo "::endgroup::"

# JS errors (console.error, uncaught exceptions, reader page errors) and native crashes.
if grep -E ' E ReactNativeJS|FATAL EXCEPTION|AndroidRuntime: (FATAL|Process)' "$OUT/logcat.txt" >"$OUT/errors.txt"; then
  echo "::error::errors in logcat:"
  cat "$OUT/errors.txt"
  status=1
  failed+=("logcat")
fi
# Which way the reading page got its books (file:// read or bridge, blob or srcdoc frames).
grep -E 'ReactNativeJS.*\[reader\]' "$OUT/logcat.txt" | sed 's/^.*ReactNativeJS: //' || true

if [[ "$status" != 0 ]]; then
  echo "::error::android e2e failed: ${failed[*]}"
fi
exit "$status"
