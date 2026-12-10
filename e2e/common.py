"""Shared helpers for the Playwright walkthroughs in this directory.

Every wait is on a selector, a URL, a response or a page condition; nothing
sleeps for a fixed time. Each script takes --base, --out, --scale and --trace;
with --trace a Playwright trace is written to <out>/trace-<script>.zip when the
script fails (CI uploads it with the screenshots).
"""
import argparse
import os
import sys
import time
import traceback
from contextlib import contextmanager

from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import TimeoutError as PlaywrightTimeout
from playwright.sync_api import expect, sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..'))
EXAMPLES = os.path.join(ROOT, 'examples', 'library')
FIXTURES = os.path.join(HERE, 'fixtures', 'library')

expect.set_options(timeout=20_000)

def parse_args(name, extra=None):
    ap = argparse.ArgumentParser(description=f'{name} walkthrough')
    ap.add_argument('--base', default='http://127.0.0.1:8080')
    ap.add_argument('--out', default='screenshots')
    ap.add_argument('--password', default='qingjian-demo')
    ap.add_argument('--scale', type=float, default=1.5, help='device scale factor of the screenshots')
    ap.add_argument('--prefix', default='', help='prefix for screenshot file names')
    ap.add_argument('--trace', action='store_true', help='write a Playwright trace when the run fails')
    if extra:
        extra(ap)
    a = ap.parse_args()
    a.name = name
    os.makedirs(a.out, exist_ok=True)
    return a


class Run:
    """Browser, context and page for one walkthrough, plus console error capture."""

    def __init__(self, a, p):
        self.a = a
        self.errors = []
        self.browser = p.chromium.launch()
        self.ctx = self.browser.new_context(
            viewport={'width': 1440, 'height': 900}, device_scale_factor=a.scale,
            locale='zh-CN', timezone_id='Asia/Shanghai', reduced_motion='reduce')
        # The brand splash shows once per session; scripts start past it.
        self.ctx.add_init_script("try { sessionStorage.setItem('qingjian.splashShown', '1') } catch {}")
        # E2E_OLD_ENGINE=1 hides the newest built-ins, like an Android WebView
        # that the Play Store never updated, so the legacy pdf.js path runs.
        if os.environ.get('E2E_OLD_ENGINE') == '1':
            self.ctx.add_init_script(
                'delete Promise.withResolvers; delete Map.prototype.getOrInsertComputed;'
                'delete Object.groupBy; delete Map.groupBy;')
        if a.trace:
            self.ctx.tracing.start(screenshots=True, snapshots=True, sources=False)
        self.page = self.ctx.new_page()
        self.page.on('console', lambda m: self.errors.append(f'console.{m.type}: {m.text}')
                     if m.type == 'error' else None)
        self.page.on('pageerror', lambda e: self.errors.append(f'pageerror: {e}'))
        # Which pdf.js build each run loads (vendor/pdfjs or vendor/pdfjs-legacy).
        self.pdfjs = set()
        self.page.on('request', lambda q: self.pdfjs.add(q.url.split('/foliate/')[-1])
                     if q.url.endswith('/pdf.mjs') else None)

    def shot(self, name, page=None):
        path = os.path.join(self.a.out, f'{self.a.prefix}{name}.png')
        (page or self.page).screenshot(path=path, animations='disabled', caret='hide')
        print('screenshot', path)
        return path


@contextmanager
def run(a):
    """Yields a Run; on failure saves the trace (with --trace) and exits 1."""
    with sync_playwright() as p:
        r = Run(a, p)
        ok = False
        try:
            yield r
            ok = True
        except Exception:
            traceback.print_exc()
            try:
                r.shot('FAILED')
            except Exception:
                pass
        finally:
            if a.trace and not ok:
                path = os.path.join(a.out, f'trace-{a.name}.zip')
                r.ctx.tracing.stop(path=path)
                print('trace', path)
            r.browser.close()
        if not ok:
            sys.exit(1)


def report(r, allow=()):
    """Prints console errors; fails on any not matched by `allow`."""
    real = [e for e in r.errors if not any(s in e for s in allow)]
    if r.pdfjs:
        print('  pdf.js:', ', '.join(sorted(r.pdfjs)))
        legacy = all('pdfjs-legacy/' in u for u in r.pdfjs)
        if (os.environ.get('E2E_OLD_ENGINE') == '1') != legacy:
            real.append(f'wrong pdf.js build for this engine: {sorted(r.pdfjs)}')
    for e in r.errors:
        print('  console:', e[:300])
    if real:
        print(f'{len(real)} unexpected console error(s)')
        sys.exit(1)
    print(f'{r.a.name}: OK')


def setup_admin(r):
    """First run: the setup wizard creates the admin and lands on the shelf."""
    page = r.page
    page.goto(r.a.base + '/')
    page.wait_for_url('**/setup')
    expect(page.get_by_role('heading', name='欢迎使用青简')).to_be_visible()
    page.fill('#password', r.a.password)
    page.fill('#confirm', r.a.password)
    page.get_by_role('button', name='创建账号').click()
    page.wait_for_url(r.a.base + '/')
    expect(page.get_by_role('link', name='书架')).to_have_attribute('aria-current', 'page')


def assert_rail(page):
    """Every icon in the sidebar is laid out (a collapsed rail once hid them all)."""
    icons = page.locator('aside .ic')
    expect(icons.first).to_be_visible()
    n = icons.count()
    assert n >= 4, f'sidebar has {n} icons'
    for i in range(n):
        box = icons.nth(i).bounding_box()
        assert box is not None and box['width'] > 0, f'sidebar icon {i} has no box: {box}'


def covers_loaded(page):
    page.wait_for_function(
        "() => [...document.querySelectorAll('.cover img')].every(i => i.complete && i.naturalWidth > 0)")


def images_loaded(page, selector):
    """Every image matching `selector` that is on screen has loaded (lazy
    images further down a webtoon are not waited for)."""
    page.wait_for_function(
        """(sel) => { const imgs = [...document.querySelectorAll(sel)].filter(i => {
               const r = i.getBoundingClientRect()
               return r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth })
             return imgs.length > 0 && imgs.every(i => i.complete && i.naturalWidth > 0) }""", arg=selector)


def frame_with(page, selector, timeout=20_000, where=None):
    """The book frame (foliate renders books in iframes inside closed shadow
    roots, which only Playwright's frame tree can reach) that contains
    `selector` and, if given, satisfies the JS predicate `where(el)`.
    Re-checks whenever a frame navigates, at least every 250 ms."""
    deadline = time.monotonic() + timeout / 1000
    while True:
        for f in reversed(page.frames):
            if f is page.main_frame or f.is_detached():
                continue
            try:
                if where is None and f.locator(selector).count():
                    return f
                if where is not None and f.evaluate(
                        f'() => [...document.querySelectorAll({selector!r})].some({where})'):
                    return f
            except PlaywrightError:
                continue  # navigated or detached while we looked
        left = deadline - time.monotonic()
        if left <= 0:
            raise TimeoutError(f'no book frame with {selector!r}' + (f' where {where}' if where else ''))
        try:
            page.wait_for_event('framenavigated', timeout=min(left * 1000, 250))
        except PlaywrightTimeout:
            pass


def turn(page, key='ArrowRight'):
    """Turns one page and waits until the progress slider moves. foliate
    ignores a turn while the previous one is settling (~100 ms lock), so a
    press that changed nothing is repeated, up to five times."""
    progress = page.get_by_test_id('progress')
    before = progress.input_value()
    for _ in range(5):
        page.keyboard.press(key)
        try:
            expect(progress).not_to_have_value(before, timeout=1_000)
            return progress.input_value()
        except AssertionError:
            continue
    raise AssertionError(f'{key} did not turn the page (progress stayed {before})')


def reader_ready(page):
    expect(page.get_by_test_id('reader')).to_have_attribute('data-state', 'ready')


def progress_saved(page, where=lambda body: True):
    """Context manager: waits for the reader to PUT the book's progress
    (the reader debounces saves by 1.5 s) with a body matching `where`."""
    def match(resp):
        if resp.request.method != 'PUT' or not resp.url.endswith('/progress') or not resp.ok:
            return False
        return where(resp.request.post_data_json or {})
    return page.expect_response(match, timeout=15_000)
