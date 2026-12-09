#!/usr/bin/env python3
"""M1 end-to-end walkthrough against a running server (default http://127.0.0.1:8080).

  create admin → add the example library → shelf with covers → open the EPUB and
  turn pages → open comics and switch modes.

Usage: python3 e2e/walkthrough.py [--base URL] [--library PATH] [--out DIR]
Requires: pip install playwright && playwright install chromium
"""
import argparse, os, sys, time
from playwright.sync_api import sync_playwright, expect

ap = argparse.ArgumentParser()
ap.add_argument('--base', default='http://127.0.0.1:8080')
ap.add_argument('--library', default=os.path.abspath(os.path.join(os.path.dirname(__file__), '..', 'examples', 'library')))
ap.add_argument('--out', default='screenshots')
ap.add_argument('--password', default='qingjian-demo')
a = ap.parse_args()
os.makedirs(a.out, exist_ok=True)
errors = []


def shot(page, name):
    path = os.path.join(a.out, name + '.png')
    page.screenshot(path=path)
    print('screenshot', path)


with sync_playwright() as p:
    browser = p.chromium.launch()
    ctx = browser.new_context(viewport={'width': 1440, 'height': 900}, device_scale_factor=1.5, locale='zh-CN')
    page = ctx.new_page()
    page.on('console', lambda m: errors.append(f'console.{m.type}: {m.text}') if m.type in ('error',) else None)
    page.on('pageerror', lambda e: errors.append(f'pageerror: {e}'))

    # 1. first run → setup wizard
    page.goto(a.base + '/')
    page.wait_for_url('**/setup')
    expect(page.get_by_role('heading', name='欢迎使用青简')).to_be_visible()
    page.fill('#password', a.password)
    page.fill('#confirm', a.password)
    shot(page, '01-setup')
    page.get_by_role('button', name='创建账号').click()

    # 2. add the example library
    page.wait_for_url('**/settings**')
    page.wait_for_timeout(2600)  # splash (once per session)
    page.fill('#lib-path', a.library)
    page.fill('#lib-name', '示例书库')
    page.get_by_role('button', name='添加书库').click()
    expect(page.get_by_test_id('scan-status')).to_contain_text('上次扫描', timeout=30000)
    shot(page, '02-libraries')

    # 3. shelf with covers
    page.get_by_role('link', name='书架').click()
    page.wait_for_url(a.base + '/')
    expect(page.get_by_test_id('book')).to_have_count(5, timeout=15000)
    page.wait_for_function("() => [...document.querySelectorAll('.cover img')].every(i => i.complete && i.naturalWidth > 0)")
    page.wait_for_timeout(400)
    shot(page, '03-shelf')
    page.get_by_role('button', name='漫画').first.click()
    expect(page.get_by_test_id('book')).to_have_count(3)
    shot(page, '04-shelf-comics')
    page.get_by_role('button', name='全部').first.click()

    # 4. EPUB: open, turn pages, themes, TOC
    page.get_by_test_id('book').filter(has_text='呐喊').click()
    page.wait_for_url('**/read/**')
    frame = None
    for _ in range(60):
        frames = [f for f in page.frames if f != page.main_frame]
        if frames and frames[-1].locator('p').count() > 0:
            frame = frames[-1]
            break
        page.wait_for_timeout(250)
    assert frame is not None, 'book content did not render'
    page.wait_for_timeout(600)
    shot(page, '05-reader-epub')
    before = page.get_by_test_id('progress').input_value()
    for _ in range(3):
        page.keyboard.press('ArrowRight')
        page.wait_for_timeout(450)
    after = page.get_by_test_id('progress').input_value()
    print('progress slider', before, '→', after)
    assert after != before, 'page turn did not move the progress'
    shot(page, '06-reader-page-turned')
    page.get_by_test_id('aa-btn').click()
    page.locator('[data-theme="sepia"]').click()
    page.get_by_role('button', name='A+').click()
    page.wait_for_timeout(500)
    shot(page, '07-reader-sepia-settings')
    page.keyboard.press('Escape')
    page.get_by_test_id('toc-btn').click()
    page.wait_for_timeout(400)
    shot(page, '08-reader-toc')
    page.locator('.toc-item', has_text='故乡').click()
    page.wait_for_timeout(700)
    page.get_by_test_id('aa-btn').click()
    page.locator('[data-theme="night"]').click()
    page.keyboard.press('Escape')
    page.wait_for_timeout(500)
    shot(page, '09-reader-night')
    page.locator('[data-theme="night"]').count()
    # restore paper for later runs
    page.get_by_test_id('aa-btn').click()
    page.locator('[data-theme="paper"]').click()
    page.keyboard.press('Escape')
    page.wait_for_timeout(1700)  # progress is saved after 1.5s
    page.get_by_role('button', name='返回').click()
    page.wait_for_url(a.base + '/')
    page.wait_for_timeout(800)
    shot(page, '10-shelf-continue-reading')

    # 5. Comic: manga (日漫, double page), switch modes
    page.get_by_test_id('book').filter(has_text='狐灯夜行').click()
    page.wait_for_url('**/comic/**')
    expect(page.get_by_test_id('comic')).to_have_attribute('data-mode', 'rtl')
    page.wait_for_timeout(500)
    shot(page, '11-comic-guide')
    page.wait_for_timeout(2000)
    page.get_by_test_id('arrow-left').click()  # 日漫: left = next page
    page.wait_for_function("() => [...document.querySelectorAll('[data-testid=comic-stage] img')].every(i => i.complete && i.naturalWidth > 0)")
    page.wait_for_timeout(500)
    expect(page.get_by_test_id('page-no')).to_contain_text('2–3')
    shot(page, '12-comic-manga-spread')
    page.locator('[data-mode="ltr"][role="tab"]').click()
    page.wait_for_timeout(2300)
    shot(page, '13-comic-ltr')
    page.locator('[data-mode="scroll"][role="tab"]').click()
    page.wait_for_timeout(2300)
    shot(page, '14-comic-scroll')
    page.locator('[data-mode="rtl"][role="tab"]').click()
    page.get_by_role('button', name='漫画设置').click()
    page.wait_for_timeout(400)
    shot(page, '15-comic-settings')
    page.keyboard.press('Escape')
    page.get_by_role('button', name='选话').click()
    page.wait_for_timeout(400)
    shot(page, '16-comic-episodes')
    page.keyboard.press('Escape')
    page.get_by_role('button', name='返回').click()

    # 6. Webtoon detection: 雨停之前 opens in 条漫 mode
    page.get_by_test_id('book').filter(has_text='雨停之前').click()
    expect(page.get_by_test_id('comic')).to_have_attribute('data-mode', 'scroll')
    page.wait_for_timeout(2400)
    page.mouse.wheel(0, 700)
    page.wait_for_timeout(800)
    shot(page, '17-comic-webtoon')
    page.get_by_role('button', name='返回').click()

    # 7. TXT (converted to EPUB on the server)
    page.get_by_test_id('book').filter(has_text='背影').click()
    page.wait_for_url('**/read/**')
    page.wait_for_timeout(2500)
    shot(page, '18-reader-txt')

    browser.close()

csp = [e for e in errors if 'Content Security Policy' in e]
print('console errors:', len(errors))
for e in errors:
    print('  ', e[:300])
print('done')
