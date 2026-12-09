#!/usr/bin/env python3
"""M1 end-to-end walkthrough against a server with an EMPTY data directory.

  create admin → add the example library → shelf with covers → open the EPUB,
  turn pages, themes, TOC → comics in all three modes → webtoon detection → TXT.

Usage: python3 e2e/walkthrough.py [--base URL] [--library PATH] [--out DIR] [--scale 2] [--trace]
Requires: pip install playwright && playwright install chromium
"""
import re

from playwright.sync_api import expect

from common import (EXAMPLES, covers_loaded, frame_with, images_loaded, parse_args, progress_saved,
                    reader_ready, report, run, setup_admin, turn, assert_rail)

a = parse_args('walkthrough', lambda ap: ap.add_argument('--library', default=EXAMPLES))


def guide_gone(page):
    expect(page.get_by_test_id('guide')).to_have_attribute('data-visible', 'false')


with run(a) as r:
    page = r.page

    # 1. first run → setup wizard
    page.goto(a.base + '/')
    page.wait_for_url('**/setup')
    expect(page.get_by_role('heading', name='欢迎使用青简')).to_be_visible()
    r.shot('01-setup')
    setup_admin(r)  # lands on the shelf, empty for now
    expect(page.get_by_role('heading', name='书架还是空的')).to_be_visible()

    # 1b. below 1280 px the sidebar is an icon rail: every icon stays visible
    # and clickable, and the shelf's own chips keep the group filters.
    page.set_viewport_size({'width': 1200, 'height': 800})
    assert_rail(page)
    expect(page.locator('aside b')).to_be_hidden()  # labels collapse, icons don't
    page.get_by_role('link', name='设置').click()
    page.wait_for_url('**/settings**')
    assert_rail(page)
    page.get_by_role('link', name='书架').click()
    page.wait_for_url(a.base + '/')
    page.set_viewport_size({'width': 1440, 'height': 900})

    # 2. add the example library (through the sidebar's settings button)
    page.get_by_role('link', name='设置').click()
    page.wait_for_url('**/settings**')
    page.fill('#lib-path', a.library)
    page.fill('#lib-name', '示例书库')
    page.get_by_role('button', name='添加书库').click()
    expect(page.get_by_test_id('scan-status')).to_contain_text('上次扫描', timeout=30_000)
    r.shot('02-libraries')

    # 3. shelf with covers
    page.get_by_role('link', name='书架').click()
    page.wait_for_url(a.base + '/')
    expect(page.get_by_test_id('book')).to_have_count(5)
    covers_loaded(page)
    r.shot('03-shelf')
    page.get_by_role('button', name='漫画').first.click()
    expect(page.get_by_test_id('book')).to_have_count(3)
    covers_loaded(page)
    r.shot('04-shelf-comics')
    page.get_by_role('button', name='全部').first.click()
    expect(page.get_by_test_id('book')).to_have_count(5)

    # 4. EPUB: open, turn pages, themes, TOC
    page.get_by_test_id('book').filter(has_text='呐喊').click()
    page.wait_for_url('**/read/**')
    reader_ready(page)
    frame_with(page, 'p')
    r.shot('05-reader-epub')
    progress = page.get_by_test_id('progress')
    label = page.get_by_test_id('page-label')
    # page labels restart in each chapter, so follow the progress slider
    before = progress.input_value()
    for _ in range(3):
        turn(page)
    expect(progress).not_to_have_value(before)
    expect(label).to_have_text(re.compile(r'^第 \d+ 页$'))
    r.shot('06-reader-page-turned')
    page.get_by_test_id('aa-btn').click()
    page.locator('[data-theme="sepia"]').click()
    expect(page.get_by_test_id('reader')).to_have_class(re.compile(r'\brd-sepia\b'))
    page.get_by_role('button', name='A+').click()
    r.shot('07-reader-sepia-settings')
    page.keyboard.press('Escape')
    page.get_by_test_id('toc-btn').click()
    expect(page.locator('.toc-item').first).to_be_visible()
    r.shot('08-reader-toc')
    page.locator('.toc-item', has_text='故乡').click()
    expect(page.locator('.toc-item', has_text='故乡')).to_be_hidden()
    frame_with(page, 'h1, h2, h3', where="e => e.textContent.includes('故乡')")
    page.get_by_test_id('aa-btn').click()
    page.locator('[data-theme="night"]').click()
    page.keyboard.press('Escape')
    expect(page.get_by_test_id('reader')).to_have_class(re.compile(r'\brd-night\b'))
    r.shot('09-reader-night')
    # restore paper for later runs; leaving saves the progress
    page.get_by_test_id('aa-btn').click()
    page.locator('[data-theme="paper"]').click()
    page.keyboard.press('Escape')
    with progress_saved(page):
        page.get_by_role('button', name='返回').click()
    page.wait_for_url(a.base + '/')
    expect(page.get_by_test_id('book').filter(has_text='呐喊').locator('small')).to_contain_text('已读')
    covers_loaded(page)
    r.shot('10-shelf-continue-reading')

    # 5. Comic: manga (日漫, double page), switch modes
    page.get_by_test_id('book').filter(has_text='狐灯夜行').click()
    page.wait_for_url('**/comic/**')
    expect(page.get_by_test_id('comic')).to_have_attribute('data-mode', 'rtl')
    expect(page.get_by_test_id('guide')).to_have_attribute('data-visible', 'true')
    images_loaded(page, '[data-testid=comic] img')
    r.shot('11-comic-guide')
    guide_gone(page)
    page.get_by_test_id('arrow-left').click()  # 日漫: left = next page
    expect(page.get_by_test_id('page-no')).to_contain_text('2–3')
    images_loaded(page, '[data-testid=comic] img')
    r.shot('12-comic-manga-spread')
    page.locator('[data-mode="ltr"][role="tab"]').click()
    expect(page.get_by_test_id('comic')).to_have_attribute('data-mode', 'ltr')
    images_loaded(page, '[data-testid=comic] img')
    guide_gone(page)
    r.shot('13-comic-ltr')
    page.locator('[data-mode="scroll"][role="tab"]').click()
    expect(page.get_by_test_id('comic')).to_have_attribute('data-mode', 'scroll')
    images_loaded(page, '[data-testid=comic] img')
    guide_gone(page)
    r.shot('14-comic-scroll')
    page.locator('[data-mode="rtl"][role="tab"]').click()
    expect(page.get_by_test_id('comic')).to_have_attribute('data-mode', 'rtl')
    page.get_by_role('button', name='漫画设置').click()
    expect(page.get_by_role('dialog', name='漫画设置')).to_be_visible()
    r.shot('15-comic-settings')
    page.keyboard.press('Escape')
    page.get_by_role('button', name='选话').click()
    expect(page.locator('.drawer.on')).to_be_visible()
    r.shot('16-comic-episodes')
    page.keyboard.press('Escape')
    page.get_by_role('button', name='返回').click()
    page.wait_for_url(a.base + '/')

    # 6. Webtoon detection: 雨停之前 opens in 条漫 mode
    page.get_by_test_id('book').filter(has_text='雨停之前').click()
    expect(page.get_by_test_id('comic')).to_have_attribute('data-mode', 'scroll')
    images_loaded(page, '[data-testid=comic] img')
    guide_gone(page)
    page.mouse.wheel(0, 700)
    page.wait_for_function("() => [...document.querySelectorAll('[data-testid=comic] *')].some(e => e.scrollTop > 0)")
    r.shot('17-comic-webtoon')
    page.get_by_role('button', name='返回').click()
    page.wait_for_url(a.base + '/')

    # 7. TXT (converted to EPUB on the server)
    page.get_by_test_id('book').filter(has_text='背影').click()
    page.wait_for_url('**/read/**')
    reader_ready(page)
    frame_with(page, 'p')
    r.shot('18-reader-txt')
    page.get_by_role('button', name='返回').click()
    page.wait_for_url(a.base + '/')

    # 8. Remove a library book from the shelf (its file stays on disk)
    expect(page.get_by_test_id('book')).to_have_count(5)
    cell = page.get_by_test_id('book').filter(has_text='背影').locator('..')
    cell.hover()
    cell.get_by_test_id('book-more').click()
    page.get_by_role('menuitem', name='从书架删除').click()
    dialog = page.get_by_role('alertdialog')
    expect(dialog).to_contain_text('源文件仍留在书库目录里')
    r.shot('19-shelf-remove-confirm')
    dialog.get_by_test_id('confirm').click()
    expect(page.get_by_test_id('book')).to_have_count(4)
    expect(page.get_by_test_id('book').filter(has_text='背影')).to_have_count(0)

report(r, allow=('status of 401',))  # /api/auth/me before the admin exists
