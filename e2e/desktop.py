#!/usr/bin/env python3
"""Desktop app (M4) smoke test: the Web UI on the desktop binary's embedded
server, in its headless mode (--serve: the same handler and local session the
Wails window uses, without a window), driven by Chromium.

  first launch goes straight to an empty shelf (no setup, no sign-in) →
  drop an EPUB and pick a CBZ in the file dialog → read the EPUB (turn pages,
  progress saved) → open the CBZ → settings show local mode, no sign-out →
  quit and launch again: books and progress are still there → launch with a
  book as argument opens it → a second launch hands its book to the running
  instance.

Phase 2: the update check against a mocked GitHub API shows a quiet notice
that links to the release page and can be dismissed, and the 桌面 settings
turn it off (and show that there is no tray in headless mode) → connection
mode against a real local Qingjian server (--server-bin): connect in 同步,
reading progress goes up, an idea written on the server comes down live, an
idea written here goes up → 服务器上的书 on the shelf: a book only on the
server is downloaded (下载到本机, with progress) and a book only here is
uploaded from its menu (上传到服务器); both link by content hash, nothing is
duplicated → with 自动下载服务器上的新书 on, a book added to the server comes
down by itself → disconnecting keeps the local data.

Usage: python3 e2e/desktop.py --bin apps/desktop/bin/qingjian-desktop [--server-bin bin/qingjian]
                              [--out DIR] [--port 18090] [--trace]
"""
import base64
import http.server
import json
import os
import queue
import re
import shutil
import signal
import subprocess
import tempfile
import threading
import time
import urllib.request

from playwright.sync_api import expect

from common import EXAMPLES as LIB
from common import FIXTURES
from common import covers_loaded, frame_with, images_loaded, parse_args, progress_saved, reader_ready, report, run, turn

EPUB = os.path.join(LIB, '小说', '呐喊（选）.epub')
CBZ = os.path.join(LIB, '漫画', '狐灯夜行 第3话.cbz')
TXT = os.path.join(LIB, '小说', '《背影》朱自清.txt')
WEBTOON = os.path.join(LIB, '漫画', '雨停之前 第12话.cbz')
SERVER_ONLY = os.path.join(FIXTURES, '文档', 'Alice (excerpt).pdf')
SERVER_LATER = os.path.join(FIXTURES, '文档', '背影（扫描版）.pdf')


def extra(ap):
    ap.add_argument('--bin', default='apps/desktop/bin/qingjian-desktop')
    ap.add_argument('--port', type=int, default=18090)
    ap.add_argument('--server-bin', default='bin/qingjian', help='a Qingjian server binary for connection mode')


a = parse_args('desktop', extra)
a.bin = os.path.abspath(a.bin)
DATA = tempfile.mkdtemp(prefix='qj-desktop-')
ADDR = f'127.0.0.1:{a.port}'
BASE = f'http://{ADDR}'
LOG = open(os.path.join(a.out, 'desktop-server.log'), 'a', encoding='utf-8')
RELEASE = 'https://github.com/bishuan/Qingjian/releases/tag/v99.0.0'


class GitHub:
    """A stand-in for api.github.com/repos/bishuan/Qingjian/releases/latest."""

    def __init__(self):
        self.tag = 'v0.0.1'  # older than any build: no notice
        self.hits = 0
        gh = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                gh.hits += 1
                body = json.dumps({'tag_name': gh.tag, 'html_url': RELEASE.replace('v99.0.0', gh.tag)}).encode()
                self.send_response(200)
                self.send_header('Content-Type', 'application/json')
                self.send_header('Content-Length', str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *args):
                pass

        self.srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        self.url = f'http://127.0.0.1:{self.srv.server_address[1]}/repos/bishuan/Qingjian/releases/latest'
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()


GH = GitHub()
# Straight to loopback, whatever proxy the environment sets.
DIRECT = urllib.request.build_opener(urllib.request.ProxyHandler({}))


class App:
    """One qingjian-desktop --serve process."""

    def __init__(self, *paths):
        env = dict(os.environ)
        env.pop('QINGJIAN_DESKTOP_DATA', None)
        env['QINGJIAN_UPDATE_URL'] = GH.url
        env['QINGJIAN_CREDENTIALS'] = 'file'  # never the CI machine's keyring
        self.p = subprocess.Popen([a.bin, '--data', DATA, '--serve', ADDR, *paths], env=env,
                                  stdout=subprocess.PIPE, stderr=LOG, text=True, encoding='utf-8')
        self.lines = queue.Queue()
        threading.Thread(target=self._read, daemon=True).start()
        self.url = self.wait('QINGJIAN_URL=')
        assert self.url.startswith(BASE + '/'), self.url

    def _read(self):
        for line in self.p.stdout:
            LOG.write('stdout: ' + line)
            LOG.flush()
            self.lines.put(line.strip())

    def wait(self, prefix, timeout=30):
        while True:
            line = self.lines.get(timeout=timeout)
            if line.startswith(prefix):
                return line[len(prefix):]

    def stop(self):
        self.p.send_signal(signal.SIGTERM)
        assert self.p.wait(timeout=15) == 0, 'desktop did not quit cleanly'


def payload(path, mime):
    with open(path, 'rb') as f:
        return {'name': os.path.basename(path), 'b64': base64.b64encode(f.read()).decode(), 'type': mime}


DROP_JS = """
(files) => {
  const dt = new DataTransfer()
  for (const f of files) {
    const bin = atob(f.b64)
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    dt.items.add(new File([bytes], f.name, { type: f.type }))
  }
  const target = document.querySelector('main') || document.body
  for (const type of ['dragenter', 'dragover', 'drop'])
    target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }))
}
"""

try:
    with run(a) as r:
        page = r.page

        def quit_app(app):
            # Close the window first: its polling must not hit a stopped server.
            page.goto('about:blank')
            app.stop()

        # 1. First launch: straight to the empty shelf. No setup, no sign-in.
        app = App()
        page.goto(app.url)
        page.wait_for_url(BASE + '/')
        expect(page.get_by_role('heading', name='书架还是空的')).to_be_visible()
        assert page.evaluate('() => window.__QINGJIAN_DESKTOP__ && window.__QINGJIAN_DESKTOP__.native') is False
        expect(page.locator('main h2').first).to_have_text(re.compile(r'^(早上好|中午好|下午好|晚上好)$'))
        expect(page.locator('aside')).to_contain_text('本机')
        r.shot('desktop-01-first-launch-empty-shelf')

        # 2. Import: drop an EPUB on the window, pick a CBZ in the file dialog.
        page.evaluate(DROP_JS, [payload(EPUB, 'application/epub+zip')])
        page.get_by_test_id('series-no').click()  # 是否是系列书籍？ 否：单本导入
        items = page.get_by_test_id('upload-item')
        expect(items.first).to_have_attribute('data-state', 'created', timeout=30000)
        page.get_by_test_id('import-input').first.set_input_files(CBZ)
        page.get_by_test_id('series-no').click()
        expect(items).to_have_count(2)
        expect(items.nth(1)).to_have_attribute('data-state', 'created', timeout=30000)
        expect(page.get_by_test_id('book')).to_have_count(2)
        covers_loaded(page)
        r.shot('desktop-02-imported-epub-and-cbz')

        # 3. Read the EPUB; leaving saves the progress.
        page.get_by_test_id('book').filter(has_text='呐喊').click()
        page.wait_for_url('**/read/**')
        reader_ready(page)
        frame_with(page, 'p')
        for _ in range(3):
            turn(page)
        r.shot('desktop-03-reader-epub')
        with progress_saved(page):
            page.get_by_role('button', name='返回').click()
        page.wait_for_url(BASE + '/')
        expect(page.get_by_test_id('book').filter(has_text='呐喊').locator('small')).to_contain_text('已读')

        # 4. The comic.
        page.get_by_test_id('book').filter(has_text='狐灯夜行').click()
        page.wait_for_url('**/comic/**')
        images_loaded(page, '[data-testid=comic] img')
        r.shot('desktop-04-comic-cbz')
        page.get_by_role('button', name='返回').click()
        page.wait_for_url(BASE + '/')

        # 5. Settings: local mode, nothing to sign out of.
        page.goto(BASE + '/settings?tab=account')
        expect(page.get_by_test_id('local-mode')).to_be_visible()
        expect(page.get_by_role('button', name='退出登录')).to_have_count(0)
        r.shot('desktop-05-settings-local-mode')
        quit_app(app)

        # 6. Quit and launch again: same shelf, same progress.
        app = App()
        page.goto(app.url)
        page.wait_for_url(BASE + '/')
        expect(page.get_by_test_id('book')).to_have_count(2)
        expect(page.get_by_test_id('book').filter(has_text='呐喊').locator('small')).to_contain_text('已读')
        covers_loaded(page)
        r.shot('desktop-06-after-restart')
        page.get_by_test_id('book').filter(has_text='呐喊').click()
        page.wait_for_url('**/read/**')
        reader_ready(page)
        expect(page.get_by_test_id('progress')).not_to_have_value('0')
        quit_app(app)

        # 7. qingjian-desktop 书.txt imports the book and opens it.
        app = App(TXT)
        assert '/read/' in app.url, app.url
        page.goto(app.url)
        page.wait_for_url('**/read/**')
        reader_ready(page)
        frame_with(page, 'p')
        r.shot('desktop-07-opened-from-command-line')

        # 8. A second launch hands its book to the running instance and exits.
        second = subprocess.run([a.bin, '--data', DATA, WEBTOON], stdout=LOG, stderr=LOG, timeout=30)
        assert second.returncode == 0, second.returncode
        opened = app.wait('QINGJIAN_OPEN=')
        assert '/comic/' in opened, opened
        page.goto(opened)
        images_loaded(page, '[data-testid=comic] img')
        r.shot('desktop-08-second-launch-handed-over')
        page.goto(BASE + '/')
        expect(page.get_by_test_id('book')).to_have_count(4)
        expect(page.get_by_test_id('update-notice')).to_have_count(0)  # v0.0.1 is not newer
        quit_app(app)

        # 9. A newer release on GitHub: a quiet notice with a link to its page.
        GH.tag = 'v99.0.0'
        app = App()
        page.goto(app.url)
        page.wait_for_url(BASE + '/')
        notice = page.get_by_test_id('update-notice')
        expect(notice).to_contain_text('v99.0.0')
        expect(page.get_by_test_id('update-view')).to_have_attribute('href', RELEASE)
        r.shot('desktop-09-update-notice')
        page.get_by_test_id('update-dismiss').click()
        expect(notice).to_have_count(0)

        # 10. 桌面 settings: the check result, no tray in headless mode, turn the check off.
        page.goto(BASE + '/settings?tab=desktop')
        expect(page.get_by_test_id('update-status')).to_contain_text('v99.0.0')
        expect(page.get_by_test_id('close-to-tray')).to_be_disabled()
        expect(page.get_by_test_id('check-updates')).to_have_attribute('aria-checked', 'true')
        page.get_by_test_id('check-updates').click()
        expect(page.get_by_test_id('check-updates')).to_have_attribute('aria-checked', 'false')
        r.shot('desktop-10-settings-desktop')
        assert page.request.get(BASE + '/desktop/api/prefs').json()['checkUpdates'] is False
        quit_app(app)
        hits = GH.hits
        # Turned off: the next launch does not ask GitHub (the check would run 1 s after start).
        app = App()
        page.goto(app.url)
        page.wait_for_url(BASE + '/')
        page.wait_for_timeout(2500)
        assert GH.hits == hits, f'update check ran although turned off ({GH.hits} > {hits})'
        expect(page.get_by_test_id('update-notice')).to_have_count(0)
        quit_app(app)

        # 11. Connection mode: a local Qingjian server with 呐喊 in its library.
        SRV_DATA = tempfile.mkdtemp(prefix='qj-sync-server-')
        SRV_LIB = tempfile.mkdtemp(prefix='qj-sync-lib-')
        shutil.copy(EPUB, SRV_LIB)
        shutil.copy(SERVER_ONLY, SRV_LIB)
        SERVER = f'http://127.0.0.1:{a.port + 1}'
        senv = dict(os.environ, QJ_LISTEN=f'127.0.0.1:{a.port + 1}', QJ_DATA_DIR=SRV_DATA, QJ_LIBRARIES=SRV_LIB,
                    QJ_LOG_LEVEL='warn')
        server = subprocess.Popen([os.path.abspath(a.server_bin)], env=senv, stdout=LOG, stderr=LOG)
        try:
            def api(method, path, body=None, token=None):
                req = urllib.request.Request(SERVER + path, method=method,
                                             data=None if body is None else json.dumps(body).encode())
                req.add_header('Content-Type', 'application/json')
                if token:
                    req.add_header('Authorization', 'Bearer ' + token)
                with DIRECT.open(req, timeout=10) as res:
                    return json.loads(res.read() or b'{}')

            def until(what, ok, timeout=30):
                end = time.time() + timeout
                while True:
                    try:
                        v = ok()
                        if v:
                            return v
                    except OSError:
                        pass
                    assert time.time() < end, f'timed out: {what}'
                    time.sleep(0.2)

            until('server up', lambda: api('GET', '/api/health')['status'] == 'ok')
            token = api('POST', '/api/setup', {'name': 'reader', 'password': 'reader-pass-1'})['token']
            remote_book = until('library scanned', lambda: next(
                (b for b in api('GET', '/api/books', token=token)['books'] if b['title'] == '呐喊（选）'), None))
            until('both books scanned', lambda: len(api('GET', '/api/books', token=token)['books']) == 2)

            app = App()
            page.goto(app.url)
            page.wait_for_url(BASE + '/')
            page.goto(BASE + '/settings?tab=sync')
            page.get_by_test_id('sync-server').fill(SERVER)
            page.get_by_test_id('sync-user').fill('reader')
            page.get_by_test_id('sync-password').fill('wrong-password')
            page.get_by_test_id('sync-connect').click()
            expect(page.get_by_test_id('sync-error')).to_be_visible()
            page.get_by_test_id('sync-password').fill('reader-pass-1')
            page.get_by_test_id('sync-connect').click()
            expect(page.get_by_test_id('sync-connected')).to_contain_text(SERVER)
            expect(page.get_by_test_id('sync-state')).to_have_attribute('data-state', 'connected')
            expect(page.get_by_test_id('sync-result')).to_contain_text('关联 1 本书')
            r.shot('desktop-11-sync-connected')

            # Up: the position read in step 3 reaches the server's copy of the book.
            until('progress on the server', lambda: (api('GET', f"/api/books/{remote_book['id']}", token=token)
                                                     .get('progress') or {}).get('percent', 0) > 0)
            # Down, live: an idea written on the server shows here without a reload.
            page.goto(BASE + '/ideas')
            api('POST', '/api/ideas', {'body': '服务器上写的灵感'}, token=token)
            expect(page.get_by_text('服务器上写的灵感')).to_be_visible()
            r.shot('desktop-12-idea-from-server')
            # Up, live: an idea written here reaches the server.
            res = page.request.post(BASE + '/api/ideas', data={'body': '桌面端写的灵感'})
            assert res.ok, res.status
            until('idea on the server', lambda: any(i['body'] == '桌面端写的灵感'
                                                    for i in api('GET', '/api/ideas', token=token)['ideas']))

            # Book files: the server's PDF is offered on the shelf and comes down.
            page.goto(BASE + '/')
            expect(page.get_by_test_id('book')).to_have_count(4)
            server_books = page.get_by_test_id('server-book')
            expect(server_books).to_have_count(1)
            expect(server_books.first).to_contain_text('Alice')
            r.shot('desktop-14-server-books')
            server_books.first.get_by_test_id('server-book-download').click()
            expect(page.get_by_test_id('book')).to_have_count(5, timeout=30000)
            expect(page.get_by_test_id('server-books')).to_have_count(0, timeout=30000)
            # Up: the comic only here goes to the server from its menu.
            cell = page.get_by_test_id('book').filter(has_text='狐灯夜行').locator('xpath=..')
            cell.hover()
            cell.get_by_test_id('book-more').click()
            cell.get_by_test_id('book-upload').click()
            expect(cell.get_by_test_id('transfer')).to_have_attribute('data-state', 'done', timeout=30000)
            expect(cell.get_by_test_id('transfer')).to_contain_text('已上传到服务器')
            r.shot('desktop-15-uploaded')
            def server_titles():
                return [b['title'] for b in api('GET', '/api/books', token=token)['books']]

            until('comic on the server', lambda: any('狐灯夜行' in t for t in server_titles()))
            assert len(server_titles()) == 3, server_titles()
            # The uploaded menu offers no second upload; both sides link by hash.
            cell.hover()
            cell.get_by_test_id('book-more').click()
            expect(cell.get_by_test_id('book-upload')).to_have_count(0)
            page.keyboard.press('Escape')
            page.goto(BASE + '/settings?tab=sync')
            page.get_by_test_id('sync-now').click()
            expect(page.get_by_test_id('sync-result')).to_contain_text('关联 3 本书', timeout=30000)
            # Automatic download: off by default; on, a book added to the server comes down.
            expect(page.get_by_test_id('auto-download')).to_have_attribute('aria-checked', 'false')
            expect(page.get_by_test_id('auto-upload')).to_have_attribute('aria-checked', 'false')
            page.get_by_test_id('auto-download').click()
            expect(page.get_by_test_id('auto-download')).to_have_attribute('aria-checked', 'true')
            r.shot('desktop-16-auto-download-setting')
            shutil.copy(SERVER_LATER, SRV_LIB)
            lib = next(x for x in api('GET', '/api/libraries', token=token)['libraries']
                       if os.path.realpath(x['path']) == os.path.realpath(SRV_LIB))
            api('POST', f"/api/libraries/{lib['id']}/scan", token=token)
            until('third book on the server', lambda: len(api('GET', '/api/books', token=token)['books']) == 4)
            page.goto(BASE + '/')
            expect(page.get_by_test_id('book')).to_have_count(6, timeout=40000)
            expect(page.get_by_test_id('book').filter(has_text='背影（扫描版）')).to_have_count(1)
            assert len(api('GET', '/api/books', token=token)['books']) == 4  # nothing went back up twice

            # Disconnect: syncing stops, everything stays here.
            page.goto(BASE + '/settings?tab=sync')
            page.get_by_test_id('sync-disconnect').click()
            page.get_by_test_id('confirm').click()
            expect(page.get_by_test_id('sync-form')).to_be_visible()
            assert not os.path.exists(os.path.join(DATA, 'sync.json'))
            page.goto(BASE + '/ideas')
            expect(page.get_by_text('服务器上写的灵感')).to_be_visible()
            r.shot('desktop-17-disconnected-local-data-kept')
            quit_app(app)
        finally:
            server.terminate()
            server.wait(timeout=15)
            shutil.rmtree(SRV_DATA, ignore_errors=True)
            shutil.rmtree(SRV_LIB, ignore_errors=True)
        report(r, allow=('status of 400',))  # the wrong password in step 11
finally:
    LOG.close()
    shutil.rmtree(DATA, ignore_errors=True)
