#!/usr/bin/env python3
"""Import walkthrough against a running server with an EMPTY data directory.

  create admin → drop an EPUB and a CBZ on the shelf (overlay, progress, new
  books highlighted) → drop the same EPUB again (already exists) → drop an
  .exe renamed to .epub (rejected) → cancel one upload → add a library with the
  directory browser.

Usage: python3 e2e/import.py [--base URL] [--out DIR]
Requires: pip install playwright && playwright install chromium
"""
import argparse, base64, os, sys
from playwright.sync_api import sync_playwright, expect

HERE = os.path.dirname(os.path.abspath(__file__))
LIB = os.path.abspath(os.path.join(HERE, '..', 'examples', 'library'))
EPUB = os.path.join(LIB, '小说', '呐喊（选）.epub')
CBZ = os.path.join(LIB, '漫画', '狐灯夜行 第3话.cbz')

ap = argparse.ArgumentParser()
ap.add_argument('--base', default='http://127.0.0.1:8080')
ap.add_argument('--out', default='screenshots')
ap.add_argument('--password', default='qingjian-demo')
a = ap.parse_args()
os.makedirs(a.out, exist_ok=True)
errors = []


def shot(page, name):
    path = os.path.join(a.out, f'import-{name}.png')
    page.screenshot(path=path)
    print('screenshot', path)


def payload(name, data, mime='application/octet-stream'):
    return {'name': name, 'b64': base64.b64encode(data).decode(), 'type': mime}


def read(p):
    with open(p, 'rb') as f:
        return f.read()


DRAG_JS = """
([files, phase]) => {
  if (phase === 'enter' || !window.__qjDT) {
    const dt = new DataTransfer()
    for (const f of files) {
      const bin = atob(f.b64)
      const bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
      dt.items.add(new File([bytes], f.name, { type: f.type }))
    }
    window.__qjDT = dt
  }
  const dt = window.__qjDT
  const target = document.querySelector('[data-testid="book"]') || document.querySelector('main') || document.body
  const fire = (type) => target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }))
  if (phase === 'enter') { fire('dragenter'); fire('dragover') }
  if (phase === 'drop') { fire('dragover'); fire('drop'); window.__qjDT = null }
}
"""


def drag(page, files):
    page.evaluate(DRAG_JS, [files, 'enter'])


def drop(page, files):
    page.evaluate(DRAG_JS, [files, 'drop'])


def throttle(cdp, bytes_per_sec):
    cdp.send('Network.emulateNetworkConditions', {
        'offline': False, 'latency': 0, 'downloadThroughput': -1,
        'uploadThroughput': bytes_per_sec if bytes_per_sec else -1,
    })


with sync_playwright() as p:
    browser = p.chromium.launch()
    ctx = browser.new_context(viewport={'width': 1440, 'height': 900}, device_scale_factor=1.5, locale='zh-CN')
    page = ctx.new_page()
    cdp = ctx.new_cdp_session(page)
    cdp.send('Network.enable')
    page.on('console', lambda m: errors.append(f'console.{m.type}: {m.text}') if m.type == 'error' else None)
    page.on('pageerror', lambda e: errors.append(f'pageerror: {e}'))

    # 1. first run → admin → empty shelf
    page.goto(a.base + '/')
    page.wait_for_url('**/setup')
    page.fill('#password', a.password)
    page.fill('#confirm', a.password)
    page.get_by_role('button', name='创建账号').click()
    page.wait_for_url('**/settings**')
    page.wait_for_timeout(2600)  # splash, once per session
    page.goto(a.base + '/')
    expect(page.get_by_role('heading', name='书架还是空的')).to_be_visible()
    shot(page, '01-empty-shelf')

    # 2. drag an EPUB and a CBZ over the shelf → full-screen drop overlay
    first = [payload('呐喊（选）.epub', read(EPUB), 'application/epub+zip'),
             payload('狐灯夜行 第3话.cbz', read(CBZ), 'application/vnd.comicbook+zip')]
    drag(page, first)
    expect(page.get_by_test_id('drop-overlay')).to_be_visible()
    page.wait_for_timeout(500)
    shot(page, '02-drop-overlay')

    # 3. drop with a slow uplink so the progress panel is visible mid-upload
    throttle(cdp, 160 * 1024)
    drop(page, first)
    expect(page.get_by_test_id('drop-overlay')).to_be_hidden()
    panel = page.get_by_test_id('upload-panel')
    expect(panel).to_be_visible()
    page.wait_for_function("""() => [...document.querySelectorAll('[data-testid=upload-item]')]
        .some(r => r.dataset.state === 'uploading' && /上传中 [1-9]/.test(r.textContent))""", timeout=15000)
    page.wait_for_timeout(700)
    shot(page, '03-progress')
    throttle(cdp, 0)
    items = page.get_by_test_id('upload-item')
    expect(items).to_have_count(2)
    for i in range(2):
        expect(items.nth(i)).to_have_attribute('data-state', 'created', timeout=30000)
    expect(page.get_by_test_id('book')).to_have_count(2, timeout=10000)
    expect(page.locator('[data-testid=book][data-fresh=true]')).to_have_count(2)
    page.wait_for_function("() => [...document.querySelectorAll('.cover img')].every(i => i.complete && i.naturalWidth > 0)")
    page.wait_for_timeout(600)
    shot(page, '04-shelf-new-books')
    titles = page.get_by_test_id('book').all_inner_texts()
    assert any('呐喊' in t for t in titles) and any('狐灯' in t for t in titles), titles

    # 4. the same EPUB again (under another name) → already exists, not added twice
    again = [payload('呐喊-副本.epub', read(EPUB), 'application/epub+zip')]
    drag(page, again)
    drop(page, again)
    expect(items).to_have_count(3)
    expect(items.nth(2)).to_have_attribute('data-state', 'exists', timeout=15000)
    expect(items.nth(2).get_by_test_id('upload-status')).to_have_text('书架上已有这本书')
    expect(page.get_by_test_id('book')).to_have_count(2)
    page.wait_for_timeout(300)
    shot(page, '05-already-exists')

    # 5. a Windows executable renamed to .epub → rejected by the magic-number check
    exe = b'MZ\x90\x00\x03\x00\x00\x00\x04\x00\x00\x00\xff\xff\x00\x00' + b'\x00' * 48 + b'PE\x00\x00' + os.urandom(4096)
    fake = [payload('免费小说.epub', exe, 'application/epub+zip')]
    drag(page, fake)
    drop(page, fake)
    expect(items).to_have_count(4)
    expect(items.nth(3)).to_have_attribute('data-state', 'failed', timeout=15000)
    expect(items.nth(3).get_by_test_id('upload-status')).to_contain_text('文件内容与扩展名不符')
    expect(page.get_by_test_id('book')).to_have_count(2)
    page.wait_for_timeout(300)
    shot(page, '06-rejected-fake-epub')

    # 6. cancel one file while it uploads
    throttle(cdp, 64 * 1024)
    big = [payload('很大的扫描版.pdf', b'%PDF-1.4\n' + os.urandom(3 << 20), 'application/pdf')]
    drag(page, big)
    drop(page, big)
    expect(items).to_have_count(5)
    page.wait_for_function("() => document.querySelectorAll('[data-testid=upload-item]')[4]?.dataset.state === 'uploading'")
    page.wait_for_timeout(1200)
    items.nth(4).get_by_test_id('upload-cancel').click()
    expect(items.nth(4)).to_have_attribute('data-state', 'canceled', timeout=10000)
    throttle(cdp, 0)
    expect(panel.get_by_test_id('upload-summary')).to_contain_text('新增 2', timeout=10000)
    page.wait_for_timeout(300)
    shot(page, '07-canceled-and-summary')

    # 6b. reload mid-upload → the panel survives; rows that were in flight are
    #     interrupted and can be picked again; finished rows stay finished
    STAR = os.path.join(LIB, '漫画', '星海拾荒者 第7话.cbz')
    throttle(cdp, 32 * 1024)
    pair = [payload('星海拾荒者 第7话.cbz', read(STAR), 'application/vnd.comicbook+zip'),
            payload('中断的扫描版.pdf', b'%PDF-1.4\n' + os.urandom(2 << 20), 'application/pdf')]
    drag(page, pair)
    drop(page, pair)
    expect(items).to_have_count(7)
    page.wait_for_function("() => document.querySelectorAll('[data-testid=upload-item]')[5]?.dataset.state === 'uploading'")
    page.reload()
    throttle(cdp, 0)
    panel = page.get_by_test_id('upload-panel')
    items = page.get_by_test_id('upload-item')
    expect(panel).to_be_visible()
    expect(items).to_have_count(7)
    for i, st in enumerate(['created', 'created', 'exists', 'failed', 'canceled', 'interrupted', 'interrupted']):
        expect(items.nth(i)).to_have_attribute('data-state', st)
    expect(items.nth(5).get_by_test_id('upload-status')).to_contain_text('重新选择文件')
    expect(items.nth(5).get_by_test_id('upload-reselect')).to_be_visible()
    items.nth(6).scroll_into_view_if_needed()
    shot(page, '07b-reload-interrupted')
    # the row has its own hidden picker (the shelf has another file input)
    items.nth(5).get_by_test_id('upload-reselect-input').set_input_files(STAR)
    expect(items.nth(5)).to_have_attribute('data-state', 'created', timeout=30000)
    expect(page.get_by_test_id('book')).to_have_count(3, timeout=10000)
    items.nth(6).get_by_test_id('upload-reselect-input').set_input_files({
        'name': '中断的扫描版.pdf', 'mimeType': 'application/pdf', 'buffer': b'not a pdf at all'})
    expect(items.nth(6)).to_have_attribute('data-state', 'failed', timeout=15000)
    # reload again once everything has finished: same rows, same outcomes
    page.reload()
    items = page.get_by_test_id('upload-item')
    expect(items).to_have_count(7)
    expect(items.nth(5)).to_have_attribute('data-state', 'created')
    expect(items.nth(6)).to_have_attribute('data-state', 'failed')
    page.get_by_test_id('upload-close').click()
    expect(page.get_by_test_id('upload-panel')).to_be_hidden()
    page.reload()
    expect(page.get_by_test_id('book')).to_have_count(3)
    expect(page.get_by_test_id('upload-panel')).to_be_hidden()

    # 7. add a library with the directory browser
    page.goto(a.base + '/settings?tab=libraries')
    expect(page.get_by_test_id('upload-target')).to_be_visible()
    page.get_by_test_id('browse-dirs').click()
    picker = page.get_by_test_id('dir-picker')
    expect(picker).to_be_visible()
    expect(picker.get_by_test_id('dir-entry').first).to_be_visible()
    page.wait_for_timeout(300)
    shot(page, '08-dir-picker-root')
    for seg in [s for s in LIB.split('/') if s]:
        picker.get_by_test_id('dir-entry').filter(has_text=seg).first.click()
        expect(picker.locator('footer code')).to_have_text(LIB[:LIB.index(seg) + len(seg)])
    expect(picker.get_by_test_id('dir-entry')).to_have_count(2)  # 小说 / 漫画
    page.wait_for_timeout(300)
    shot(page, '09-dir-picker-library')
    picker.get_by_test_id('dir-pick').click()
    expect(picker).to_be_hidden()
    expect(page.locator('#lib-path')).to_have_value(LIB)
    page.fill('#lib-name', '示例书库')
    page.get_by_role('button', name='添加书库').click()
    expect(page.get_by_test_id('libraries').get_by_text('示例书库')).to_be_visible(timeout=10000)
    page.wait_for_function("""() => [...document.querySelectorAll('[data-testid=scan-status]')]
        .every(e => e.textContent.includes('上次扫描'))""", timeout=30000)
    page.wait_for_timeout(400)
    shot(page, '10-library-added')

    page.goto(a.base + '/')
    expect(page.get_by_test_id('book')).to_have_count(5, timeout=15000)  # 3 uploads + 2 new (呐喊, 狐灯 & 星海 deduplicated)
    page.wait_for_function("() => [...document.querySelectorAll('.cover img')].every(i => i.complete && i.naturalWidth > 0)")
    page.wait_for_timeout(400)
    shot(page, '11-shelf-after-library')

    browser.close()

real = [e for e in errors if 'status of 4' not in e]  # expected 4xx from the rejected upload
if real:
    print('\n'.join(real))
    sys.exit(1)
print('import walkthrough OK')
