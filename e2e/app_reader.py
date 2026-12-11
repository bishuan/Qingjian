"""The Android App's offline reading page (apps/mobile/build/android-assets),
opened from file:// in Chromium the way the App's WebView opens it, with no
server: the formats the App reads in this page (EPUB, TXT, PDF) must open
every way the page can get the book:

  direct  the page reads the file:// book itself (the WebView's
          allowFileAccessFromFileURLs; here --allow-file-access-from-files)
  bridge  file access is refused (an opaque file:// origin, as on a WebView
          without those settings): the page asks for the file and the native
          side streams it in base64 chunks (reader/protocol.ts)

The book's sections load in iframes. With file access the page keeps blob:
frames; on an opaque file:// origin blob: frames are cross-origin, so the
page detects it and loads them through srcdoc (reader-web/frames.ts).
`safe` is the App's retry after a failed open: bridge + srcdoc forced, even
where file access works. Comics are drawn natively by the
App (no WebView) and are covered by the Maestro walkthrough.

  python3 e2e/app_reader.py --out screenshots/e2e
"""
import base64
import json
import os
import sys

from playwright.sync_api import sync_playwright

from common import EXAMPLES, FIXTURES, ROOT, parse_args

PAGE = os.path.join(ROOT, 'apps', 'mobile', 'build', 'android-assets', 'qingjian', 'reader.html')
CHUNK = 3 * 512 * 1024  # CHUNK_BYTES in apps/mobile/src/reader/protocol.ts

BOOKS = [
    ('epub', os.path.join(EXAMPLES, '小说', '呐喊（选）.epub'), '呐喊（选）.epub'),
    ('txt', os.path.join(EXAMPLES, '小说', '《背影》朱自清.txt'), '《背影》朱自清.txt'),
    ('pdf', os.path.join(FIXTURES, '文档', 'Alice (excerpt).pdf'), 'Alice (excerpt).pdf'),
]

# What the App's WebView provides: window.ReactNativeWebView.postMessage.
BRIDGE = """
window.__qjOut = [];
window.ReactNativeWebView = { postMessage: (s) => window.__qjOut.push(JSON.parse(s)) };
"""

THEME = {'name': 'paper', 'fontSize': 18, 'lineHeight': 1.8, 'font': 'serif'}


def wait_for(page, kind, timeout=45_000):
    """Waits until the page has posted a message of one of the given types (or an error)."""
    kinds = json.dumps(kind if isinstance(kind, list) else [kind])
    page.wait_for_function(
        f'(window.__qjOut || []).some(m => {kinds}.includes(m.type) || m.type === "error")',
        timeout=timeout)
    msgs = page.evaluate('window.__qjOut')
    errors = [m for m in msgs if m['type'] == 'error']
    if errors:
        raise AssertionError(f'reader page error: {errors[0]["message"]}')
    return msgs


def open_book(page, fmt, path, name, mode):
    page.goto('file://' + PAGE)
    wait_for(page, 'boot')
    uri = 'file://' + path if mode != 'bridge' else 'file:///nonexistent/book'
    cfg = {'file': uri, 'format': fmt, 'name': name, 'lastLocation': None, 'theme': THEME,
           'safe': mode == 'safe'}
    page.evaluate('cfg => window.__qjCommand({ type: "open", config: cfg })', cfg)
    msgs = wait_for(page, ['ready', 'needFile'])
    if any(m['type'] == 'needFile' for m in msgs):
        if mode == 'direct':
            raise AssertionError(f'{fmt}: the page could not read the file:// book itself')
        data = open(path, 'rb').read()
        for at in range(0, len(data), CHUNK):
            part = base64.b64encode(data[at:at + CHUNK]).decode()
            page.evaluate('c => window.__qjCommand(c)',
                          {'type': 'chunk', 'data': part, 'last': at + CHUNK >= len(data)})
        msgs = wait_for(page, 'ready')
    loaded = next(m for m in msgs if m['type'] == 'loaded')
    expect = {'direct': ('xhr', 'blob'), 'bridge': ('bridge', 'srcdoc'), 'safe': ('bridge', 'srcdoc')}[mode]
    if (loaded['via'], loaded['frames']) != expect:
        raise AssertionError(f'{fmt}/{mode}: loaded via {loaded["via"]} into {loaded["frames"]} frames, '
                             f'expected {expect}')
    # The first page is laid out (a relocate with a fraction), then turns.
    page.wait_for_function('window.__qjOut.some(m => m.type === "relocate")', timeout=30_000)
    before = page.evaluate('window.__qjOut.filter(m => m.type === "relocate").length')
    page.evaluate('window.__qjCommand({ type: "next" })')
    page.wait_for_function(
        f'window.__qjOut.filter(m => m.type === "relocate").length > {before}', timeout=15_000)
    errors = [m for m in page.evaluate('window.__qjOut') if m['type'] == 'error']
    if errors:
        raise AssertionError(f'{fmt}/{mode}: {errors[0]["message"]}')
    return loaded


def ask(page, cmd, reply, timeout=30_000):
    """Sends a command and waits for the page's reply of type `reply` (matched on id when given)."""
    before = page.evaluate('window.__qjOut.length')
    page.evaluate('c => window.__qjCommand(c)', cmd)
    want = {'type': reply, **({'id': cmd['id']} if 'id' in cmd else {})}
    page.wait_for_function(
        '([n, w]) => window.__qjOut.slice(n).some(m => Object.keys(w).every(k => m[k] === w[k]))',
        arg=[before, want], timeout=timeout)
    return next(m for m in page.evaluate('window.__qjOut')[before:]
                if all(m.get(k) == v for k, v in want.items()))


def check_tts(page, fmt):
    """听书 in the reading page: sentences with CFIs from foliate's TTS module,
    starting where asked; the sentence being read is highlighted and its page
    turned to; the next section follows; PDFs have nothing to read."""
    batch = ask(page, {'type': 'ttsSegments', 'id': 1, 'max': 50}, 'ttsSegments')['batch']
    if fmt == 'pdf':
        if batch is not None:
            raise AssertionError('pdf: 听书 should find no text to read')
        return 'no text (pdf)'
    if not batch or not batch['segments']:
        raise AssertionError(f'{fmt}: no sentences to read: {batch}')
    segs = batch['segments']
    for s in segs:
        if not s['cfi'].startswith('epubcfi(') or not s['text'].strip() or not 0 <= s['fraction'] <= 1:
            raise AssertionError(f'{fmt}: bad sentence {s}')
    if len(segs) < 4:
        raise AssertionError(f'{fmt}: only {len(segs)} sentences in the first batch')
    # From a CFI (a selection): starts at that sentence.
    sec = batch['section']
    at = ask(page, {'type': 'ttsSegments', 'id': 2, 'section': sec, 'from': segs[3]['cfi'], 'max': 5},
             'ttsSegments')['batch']
    if not at or at['segments'][0]['cfi'] != segs[3]['cfi'] or at['after'] != batch['after'] + 3:
        raise AssertionError(f'{fmt}: from a CFI did not start at that sentence: {at}')
    # Highlight the first sentence, then one further on: its page is turned to.
    for s in (segs[0], segs[-1]):
        m = ask(page, {'type': 'ttsMark', 'cfi': s['cfi']}, 'ttsMarked')
        if not m['shown']:
            raise AssertionError(f'{fmt}: the sentence being read is not on screen: {s}')
    # The overlay sits next to the section's iframe, in foliate's closed shadow root.
    drawn = 0
    for frame in page.frames[1:]:
        try:
            drawn += frame.evaluate('''() => window.frameElement?.parentElement
                ?.querySelectorAll('g[data-qj-kind="speaking"]').length ?? 0''')
        except Exception:  # noqa: BLE001 — a frame without access (none here)
            pass
    if not drawn:
        raise AssertionError(f'{fmt}: no highlight drawn for the sentence being read')
    ask(page, {'type': 'ttsMark', 'cfi': None}, 'ttsMarked')
    # Paging through the section, then the next one.
    more = ask(page, {'type': 'ttsSegments', 'id': 3, 'section': sec, 'after': batch['after'] + 2, 'max': 3},
               'ttsSegments')['batch']
    if not more or more['segments'][0]['cfi'] != segs[2]['cfi']:
        raise AssertionError(f'{fmt}: paging through a section: {more}')
    nxt = ask(page, {'type': 'ttsSegments', 'id': 4, 'section': sec + 1, 'max': 5}, 'ttsSegments')['batch']
    if fmt == 'epub' and (not nxt or nxt['section'] <= sec or not nxt['segments']):
        raise AssertionError(f'{fmt}: no sentences in the following section: {nxt}')
    return f'{len(segs)}+ sentences in section {sec} ({batch["chapter"] or "-"}), next {nxt and nxt["section"]}'


def main():
    a = parse_args('app-reader')
    if not os.path.exists(PAGE):
        print(f'app-reader: {PAGE} is missing; run `pnpm --filter @qingjian/mobile generate`',
              file=sys.stderr)
        return 1
    failures = []
    with sync_playwright() as p:
        for mode, args in (('direct', ['--allow-file-access-from-files']), ('bridge', []),
                           ('safe', ['--allow-file-access-from-files'])):
            browser = p.chromium.launch(args=args)
            ctx = browser.new_context(viewport={'width': 412, 'height': 840}, device_scale_factor=2,
                                      locale='zh-CN', has_touch=True)
            ctx.add_init_script(BRIDGE)
            if os.environ.get('E2E_OLD_ENGINE') == '1':
                ctx.add_init_script('delete Promise.withResolvers; delete Map.prototype.getOrInsertComputed;'
                                    'delete Object.groupBy; delete Map.groupBy;')
            for fmt, path, name in BOOKS:
                page = ctx.new_page()
                page_errors = []
                page.on('pageerror', lambda e, pe=page_errors: pe.append(str(e)))
                try:
                    loaded = open_book(page, fmt, path, name, mode)
                    tts = check_tts(page, fmt)
                    if page_errors:
                        raise AssertionError(f'page errors: {page_errors}')
                    shot = os.path.join(a.out, f'{a.prefix}app-reader-{fmt}-{mode}.png')
                    page.screenshot(path=shot)
                    print(f'ok   {fmt:4} {mode:6} {loaded["bytes"]} bytes via {loaded["via"]}, {loaded["frames"]} frames; 听书 {tts} → {shot}')
                except Exception as e:  # noqa: BLE001 — report every format, then fail
                    failures.append(f'{fmt}/{mode}: {e}')
                    print(f'FAIL {fmt:4} {mode:6} {e}', file=sys.stderr)
                    try:
                        page.screenshot(path=os.path.join(a.out, f'{a.prefix}app-reader-{fmt}-{mode}-FAIL.png'))
                    except Exception:  # noqa: BLE001
                        pass
                page.close()
            browser.close()
    if failures:
        print('app-reader failed:\n  ' + '\n  '.join(failures), file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
