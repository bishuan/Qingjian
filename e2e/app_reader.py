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
                    if page_errors:
                        raise AssertionError(f'page errors: {page_errors}')
                    shot = os.path.join(a.out, f'{a.prefix}app-reader-{fmt}-{mode}.png')
                    page.screenshot(path=shot)
                    print(f'ok   {fmt:4} {mode:6} {loaded["bytes"]} bytes via {loaded["via"]}, {loaded["frames"]} frames → {shot}')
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
