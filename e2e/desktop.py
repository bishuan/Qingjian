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

Usage: python3 e2e/desktop.py --bin apps/desktop/bin/qingjian-desktop [--out DIR] [--port 18090] [--trace]
"""
import base64
import os
import queue
import re
import shutil
import signal
import subprocess
import tempfile
import threading

from playwright.sync_api import expect

from common import EXAMPLES as LIB
from common import covers_loaded, frame_with, images_loaded, parse_args, progress_saved, reader_ready, report, run, turn

EPUB = os.path.join(LIB, '小说', '呐喊（选）.epub')
CBZ = os.path.join(LIB, '漫画', '狐灯夜行 第3话.cbz')
TXT = os.path.join(LIB, '小说', '《背影》朱自清.txt')
WEBTOON = os.path.join(LIB, '漫画', '雨停之前 第12话.cbz')


def extra(ap):
    ap.add_argument('--bin', default='apps/desktop/bin/qingjian-desktop')
    ap.add_argument('--port', type=int, default=18090)


a = parse_args('desktop', extra)
a.bin = os.path.abspath(a.bin)
DATA = tempfile.mkdtemp(prefix='qj-desktop-')
ADDR = f'127.0.0.1:{a.port}'
BASE = f'http://{ADDR}'
LOG = open(os.path.join(a.out, 'desktop-server.log'), 'a', encoding='utf-8')


class App:
    """One qingjian-desktop --serve process."""

    def __init__(self, *paths):
        env = dict(os.environ)
        env.pop('QINGJIAN_DESKTOP_DATA', None)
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
        items = page.get_by_test_id('upload-item')
        expect(items.first).to_have_attribute('data-state', 'created', timeout=30000)
        page.get_by_test_id('import-input').first.set_input_files(CBZ)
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
        quit_app(app)
        report(r)
finally:
    LOG.close()
    shutil.rmtree(DATA, ignore_errors=True)
