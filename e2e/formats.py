#!/usr/bin/env python3
"""Format walkthrough: PDF (text + scanned), CBR and TXT progress restore.

Needs a server with an EMPTY data directory started with both the example
library and the e2e fixtures, e.g.

  QJ_LIBRARIES="$PWD/e2e/fixtures/library:$PWD/examples/library" ./bin/qingjian

  create admin → wait for the start-up scan → text PDF (text layer, outline,
  page turn, client-rendered cover) → zoom → scanned PDF (JPEG 2000 pages
  decoded by pdf.js' wasm decoder) → CBR (RAR 5) comic → TXT: turn pages,
  leave, reopen at the same page.

Usage: python3 e2e/formats.py [--base URL] [--out DIR] [--scale 2] [--prefix m1-] [--trace]
"""
import re
import time

from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import expect

from common import (covers_loaded, frame_with, images_loaded, parse_args, progress_saved, reader_ready,
                    report, run, setup_admin, turn)

a = parse_args('formats')

# Canvas has real ink (a blank page means a decoder failed).
INKED = """c => { try { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
  let dark = 0; for (let i = 0; i < d.length; i += 4 * 61) if (d[i] < 140) dark++
  return dark > 200 } catch { return false } }"""


def inked_frames(page, n, timeout=20_000):
    """Waits until at least n book frames (one per page of a spread) show ink."""
    deadline = time.monotonic() + timeout / 1000
    while True:
        inked = 0
        for f in page.frames:
            if f is page.main_frame or f.is_detached():
                continue
            try:
                if f.evaluate(f"() => [...document.querySelectorAll('#canvas canvas')].some({INKED})"):
                    inked += 1
            except PlaywrightError:
                continue
        if inked >= n:
            return
        if time.monotonic() > deadline:
            raise TimeoutError(f'only {inked} of {n} spread pages rendered')
        page.wait_for_timeout(100)  # polling a canvas, not a fixed delay before acting


def book(page, title):
    """The shelf tile whose title is exactly `title`."""
    return page.get_by_test_id('book').filter(has=page.locator('p', has_text=re.compile(f'^{re.escape(title)}$')))


def back_to_shelf(page):
    page.get_by_role('button', name='返回').click()
    page.wait_for_url(a.base + '/')


with run(a) as r:
    page = r.page
    setup_admin(r)

    # 1. both libraries come from QJ_LIBRARIES; wait until their first scan is done
    page.goto(a.base + '/settings?tab=libraries')
    expect(page.get_by_test_id('scan-status')).to_have_count(2)
    for i in range(2):
        expect(page.get_by_test_id('scan-status').nth(i)).to_contain_text('上次扫描', timeout=30_000)
    page.goto(a.base + '/')
    expect(page.get_by_test_id('book')).to_have_count(8)

    # 2. text PDF: pdf.js canvas + text layer, page N / total, outline, cover
    with page.expect_response(lambda x: x.request.method == 'PUT' and x.url.endswith('/cover')) as cover:
        book(page, "Alice's Adventures in Wonderland (excerpt)").click()
        page.wait_for_url('**/read/**')
        reader_ready(page)
    assert cover.value.ok, f'cover upload failed: {cover.value.status}'
    f = frame_with(page, '#canvas canvas', where=INKED)
    expect(f.locator('.textLayer')).to_contain_text('Down the Rabbit-Hole')
    expect(page.get_by_test_id('page-label')).to_have_text('第 1 / 3 页')
    fit_width = f.evaluate("() => document.querySelector('#canvas canvas').width")
    # two-page layout by default: page 1 alone, then pages 2–3 side by side
    # (the screenshot shows the full spread rather than page 1 beside a blank half)
    page.keyboard.press('ArrowRight')
    expect(page.get_by_test_id('page-label')).to_have_text('第 2 / 3 页')
    frame_with(page, '.textLayer span', where="e => e.textContent.includes('Caucus-Race')")
    inked_frames(page, 2)
    r.shot('pdf-01-text')

    # 3. single page + outline: Chapter III is the last page; then back to I
    page.get_by_test_id('aa-btn').click()
    controls = page.get_by_test_id('pdf-controls')
    controls.get_by_role('button', name='单页').click()
    page.keyboard.press('Escape')
    expect(controls).to_be_hidden()
    page.get_by_test_id('toc-btn').click()
    page.locator('.toc-item', has_text='Chapter III').click()
    expect(page.get_by_test_id('page-label')).to_have_text('第 3 / 3 页')
    expect(page.get_by_test_id('percent')).to_have_text('100%')
    page.keyboard.press('Escape')
    page.get_by_test_id('toc-btn').click()
    page.locator('.toc-item', has_text='Chapter I.').click()
    expect(page.get_by_test_id('page-label')).to_have_text('第 1 / 3 页')
    page.keyboard.press('Escape')

    # zoom: fit width, then + twice; 0 resets to fit page
    page.get_by_test_id('aa-btn').click()
    expect(controls).to_be_visible()
    controls.get_by_role('button', name='适应宽度').click()
    expect(controls.get_by_test_id('zoom')).to_have_text('适应宽度')
    controls.get_by_role('button', name='放大').click()
    expect(controls.get_by_test_id('zoom')).to_have_text(re.compile(r'^\d+%$'))
    zoomed = controls.get_by_test_id('zoom').inner_text()
    controls.get_by_role('button', name='放大').click()
    expect(controls.get_by_test_id('zoom')).not_to_have_text(zoomed)
    page.keyboard.press('Escape')
    expect(controls).to_be_hidden()
    # wait for the re-render at the new scale (canvas pixels grow with zoom)
    frame_with(page, '#canvas canvas', where=f'c => c.width > {fit_width * 1.5} && ({INKED})(c)')
    r.shot('pdf-03-zoom')
    page.keyboard.press('0')
    page.get_by_test_id('aa-btn').click()
    expect(controls.get_by_test_id('zoom')).to_have_text('适应屏幕')
    controls.get_by_role('button', name='双页').click()
    page.keyboard.press('Escape')
    back_to_shelf(page)

    # 4. scanned PDF: JPEG 2000 page images must decode (wasm) and show ink
    book(page, '背影（扫描版）').click()
    page.wait_for_url('**/read/**')
    reader_ready(page)
    f = frame_with(page, '#canvas canvas', where=INKED)
    expect(page.get_by_test_id('page-label')).to_have_text('第 1 / 3 页')
    assert f.locator('.textLayer span').count() == 0, 'a scan has no text layer'
    # screenshot a full spread (pages 2–3) rather than page 1 next to a blank half
    page.keyboard.press('ArrowRight')
    expect(page.get_by_test_id('page-label')).to_have_text('第 2 / 3 页')
    inked_frames(page, 2)
    r.shot('pdf-02-scan')
    back_to_shelf(page)
    covers_loaded(page)

    # 5. CBR (RAR 5): pages stream from the archive like a CBZ
    book(page, '星海拾荒者（RAR） 7').click()
    page.wait_for_url('**/comic/**')
    expect(page.get_by_test_id('comic')).to_be_visible()
    images_loaded(page, '[data-testid=comic] img')
    expect(page.get_by_test_id('page-no')).to_contain_text('1')
    expect(page.get_by_test_id('guide')).to_have_attribute('data-visible', 'false')  # tap guide fades
    r.shot('cbr-01')
    page.get_by_test_id('arrow-right').click()
    images_loaded(page, '[data-testid=comic] img')
    expect(page.get_by_test_id('page-no')).to_contain_text('2')
    back_to_shelf(page)

    # 6. TXT: turn a page, the progress is saved, reopening restores the page
    book(page, '背影').click()
    page.wait_for_url('**/read/**')
    reader_ready(page)
    frame_with(page, 'p')
    label = page.get_by_test_id('page-label')
    expect(label).to_have_text('第 1 页')
    with progress_saved(page, lambda body: body['percent'] > 0):
        turn(page)
        expect(label).to_have_text('第 2 页')
    where = label.inner_text()
    pct = page.get_by_test_id('percent').inner_text()
    back_to_shelf(page)
    expect(book(page, '背影').locator('small')).to_contain_text('已读')
    book(page, '背影').click()
    page.wait_for_url('**/read/**')
    reader_ready(page)
    frame_with(page, 'p')
    expect(label).to_have_text(where)
    expect(page.get_by_test_id('percent')).to_have_text(pct)
    # and from the server after a full reload (new query cache)
    page.reload()
    reader_ready(page)
    frame_with(page, 'p')
    expect(label).to_have_text(where)
    r.shot('txt-01')
    back_to_shelf(page)
    covers_loaded(page)

report(r, allow=('status of 401',))  # /api/auth/me before the admin exists
