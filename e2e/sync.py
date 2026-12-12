#!/usr/bin/env python3
"""Live sync walkthrough (M4): two browsers on one account see each other's
changes within seconds, over GET /api/sync/events (SSE).

Needs a server with an EMPTY data directory and the example library, e.g.

  QJ_LIBRARIES="$PWD/e2e/fixtures/library:$PWD/examples/library" ./bin/qingjian

  A creates the admin; B (a second browser context: another device) signs in
  → both on the 笔记 page: A writes a note through the API, B's list shows it
  without a reload → B edits it, A sees the edit → both open 呐喊: A turns
  pages, B's page stays where it was and offers 「另一台设备读到 …，跳转？」;
  跳转 takes B there → an idea written by B shows on A's 灵感 page → the event
  stream answers 401 without a session and carries proxy-friendly headers.

Usage: python3 e2e/sync.py [--base URL] [--out DIR] [--scale 2] [--prefix m4-] [--trace]
"""
import time

from playwright.sync_api import expect

from common import parse_args, reader_ready, report, run, setup_admin, turn

a = parse_args('sync')

# How long a change may take to show on the other browser.
LIVE_MS = 6_000


def open_book(page, title):
    page.goto(a.base + '/')
    page.get_by_test_id('book').filter(has_text=title).first.click()
    page.wait_for_url('**/read/**')
    reader_ready(page)


with run(a) as r:
    setup_admin(r)
    A = r.page

    # B: another device, same account.
    ctx_b = r.browser.new_context(
        viewport={'width': 1440, 'height': 900}, device_scale_factor=a.scale,
        locale='zh-CN', timezone_id='Asia/Shanghai', reduced_motion='reduce')
    ctx_b.add_init_script("try { sessionStorage.setItem('qingjian.splashShown', '1') } catch {}")
    B = ctx_b.new_page()
    B.on('console', lambda m: r.errors.append(f'B console.{m.type}: {m.text}') if m.type == 'error' else None)
    B.on('pageerror', lambda e: r.errors.append(f'B pageerror: {e}'))
    B.goto(a.base + '/login')
    B.fill('#name', 'admin')
    B.fill('#password', a.password)
    B.locator('button[type=submit]').click()
    B.wait_for_url(a.base + '/')

    # The library is scanned: find 呐喊（选）.
    books = []
    for _ in range(100):
        books = A.request.get(a.base + '/api/books').json()['books']
        if any(b['title'] == '呐喊（选）' for b in books):
            break
        time.sleep(0.1)
    novel = next(b for b in books if b['title'] == '呐喊（选）')

    # The event stream: 401 without a session; headers a reverse proxy will not buffer.
    anon = r.browser.new_context()
    assert anon.request.get(a.base + '/api/sync/events').status == 401
    anon.close()
    headers = A.evaluate("""async () => {
      const c = new AbortController()
      const res = await fetch('/api/sync/events', { signal: c.signal })
      const h = { status: res.status, type: res.headers.get('content-type'),
                  buffering: res.headers.get('x-accel-buffering'), cache: res.headers.get('cache-control') }
      c.abort()
      return h
    }""")
    assert headers['status'] == 200 and headers['type'].startswith('text/event-stream'), headers
    assert headers['buffering'] == 'no' and 'no-cache' in headers['cache'], headers

    # 1. A writes a note; B's open 笔记 page shows it by itself.
    for p in (A, B):
        p.goto(a.base + '/notes')
        expect(p.get_by_test_id('notes-empty')).to_be_visible()
    B.wait_for_timeout(500)  # the stream is open (hello) before the change
    res = A.request.post(f"{a.base}/api/books/{novel['id']}/annotations", data={
        'locator': 'epubcfi(/6/4!/4/2,/1:0,/1:4)', 'chapter': '故乡', 'quote': '我冒了严寒',
        'body': '来自 A 的笔记', 'position': 0.2})
    assert res.ok, res.text()
    note = res.json()
    t0 = time.monotonic()
    expect(B.get_by_test_id('note-card').filter(has_text='来自 A 的笔记')).to_be_visible(timeout=LIVE_MS)
    print(f'  B saw A\'s note after {time.monotonic() - t0:.1f}s')
    r.shot('m4-sync-b-notes', B)

    # 2. B edits it (another device's write); A's list follows.
    res = B.request.patch(f"{a.base}/api/annotations/{note['id']}", data={'body': 'B 改过的笔记'})
    assert res.ok, res.text()
    t0 = time.monotonic()
    expect(A.get_by_test_id('note-card').filter(has_text='B 改过的笔记')).to_be_visible(timeout=LIVE_MS)
    print(f'  A saw B\'s edit after {time.monotonic() - t0:.1f}s')
    r.shot('m4-sync-a-notes', A)

    # 3. Progress: B reads at the start; A reads on. B is not moved, it is asked.
    open_book(B, '呐喊')
    b_before = B.get_by_test_id('progress').input_value()
    open_book(A, '呐喊')
    for _ in range(4):
        turn(A)
    a_value = A.get_by_test_id('progress').input_value()
    prompt = B.get_by_test_id('remote-progress')
    t0 = time.monotonic()
    # A's save is debounced 1.5 s, then the event and B's refetch.
    expect(prompt).to_be_visible(timeout=LIVE_MS + 2_000)
    print(f'  B was offered A\'s position after {time.monotonic() - t0:.1f}s (incl. the 1.5 s save debounce)')
    expect(prompt).to_contain_text('另一台设备读到')
    assert B.get_by_test_id('progress').input_value() == b_before, 'B jumped without being asked'
    r.shot('m4-sync-b-remote-progress', B)
    B.get_by_test_id('remote-jump').click()
    expect(prompt).to_be_hidden()
    expect(B.get_by_test_id('progress')).not_to_have_value(b_before, timeout=10_000)
    b_after = float(B.get_by_test_id('progress').input_value())
    assert abs(b_after - float(a_value)) < 0.05, f'B jumped to {b_after}, A is at {a_value}'
    r.shot('m4-sync-b-jumped', B)

    # 4. An idea written on B shows on A's 灵感 page.
    A.goto(a.base + '/ideas')
    expect(A.get_by_role('link', name='灵感')).to_have_attribute('aria-current', 'page')
    A.wait_for_timeout(500)
    res = B.request.post(a.base + '/api/ideas', data={'body': '来自 B 的灵感'})
    assert res.ok, res.text()
    expect(A.get_by_test_id('idea-card').filter(has_text='来自 B 的灵感')).to_be_visible(timeout=LIVE_MS)
    r.shot('m4-sync-a-ideas', A)

    ctx_b.close()
    report(r, allow=('status of 401',))  # /api/auth/me before the admin exists (A) and before B signs in
