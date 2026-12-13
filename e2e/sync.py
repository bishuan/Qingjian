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
  stream answers 401 without a session and carries proxy-friendly headers →
  a shelf group made on A (sidebar) with 呐喊 in it shows on B by itself; a
  rename on B reaches A; a phone's reorder made before that rename merges
  with it (name from B, place from the phone) → A's font size (设置 → 外观) follows on B → reading
  time of the browser and of a phone (a sync push) add up once in /api/stats →
  a phone's colour-only change and B's text change to the same highlight
  merge, no 冲突副本.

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

    # 5. Shelf groups: A makes one in the sidebar and puts 呐喊 in it; B's sidebar follows.
    A.goto(a.base + '/')
    B.goto(a.base + '/')
    expect(B.get_by_test_id('book').first).to_be_visible()
    B.wait_for_timeout(500)
    A.get_by_test_id('group-new').click()
    A.get_by_test_id('group-new-input').fill('鲁迅 作品')
    A.get_by_test_id('group-new-input').press('Enter')
    expect(A.get_by_test_id('group-title')).to_have_text('鲁迅 作品')
    expect(A.get_by_test_id('book')).to_have_count(0)
    A.goto(a.base + '/')
    cell = A.locator('[data-book-id="%s"]' % novel['id']).locator('xpath=..')
    cell.hover()
    cell.get_by_test_id('book-more').click()
    cell.get_by_test_id('book-group').filter(has_text='鲁迅 作品').click()
    nav_b = B.get_by_test_id('group-nav').filter(has_text='鲁迅 作品')
    t0 = time.monotonic()
    expect(nav_b).to_contain_text('1', timeout=LIVE_MS)
    print(f'  B saw A\'s group with its book after {time.monotonic() - t0:.1f}s')
    nav_b.click()
    expect(B.get_by_test_id('book')).to_have_count(1)
    expect(B.get_by_test_id('book')).to_contain_text('呐喊')
    r.shot('m4-sync-b-group', B)
    B.get_by_test_id('group-rename').click()
    B.get_by_test_id('group-rename-input').fill('鲁迅')
    B.get_by_test_id('group-rename-input').press('Enter')
    expect(A.get_by_test_id('group-nav').filter(has_text='鲁迅')).not_to_contain_text('作品', timeout=LIVE_MS)

    # 5b. A phone that still had the old name moved the group (after a second
    # group) before B's rename reached it: name and position merge field by
    # field, so A shows B's name at the phone's place.
    res = A.request.post(a.base + '/api/groups', data={'name': '在读'})
    assert res.ok, res.text()
    groups = res.json()['groups']
    g = next(x for x in groups if x['name'] == '鲁迅')
    last = max(x['position'] for x in groups)
    stamp = g['positionAt'] + 1
    assert stamp < g['nameAt'], g
    out = A.request.post(a.base + '/api/sync/push', data={'deviceId': 'e2e-phone', 'changes': [{
        'entity': 'group', 'id': g['id'], 'op': 'upsert', 'updatedAt': stamp, 'base': g['positionAt'],
        'group': {'name': '鲁迅 作品', 'position': last + 1, 'nameAt': g['positionAt'], 'positionAt': stamp}}]}).json()
    assert out['results'][0]['status'] == 'merged', out
    navs = A.get_by_test_id('group-nav')
    expect(navs.last).to_contain_text('鲁迅', timeout=LIVE_MS)
    expect(navs.last).not_to_contain_text('作品')
    expect(navs.first).to_contain_text('在读')
    r.shot('m4-sync-a-group-merged', A)

    # 6. Reader preferences: A's font size (synced) reaches B's open settings.
    for p in (A, B):
        p.goto(a.base + '/settings?tab=appearance')
    expect(B.get_by_test_id('font-size')).to_be_visible()
    B.wait_for_timeout(500)
    before = int(A.get_by_test_id('font-size').inner_text())
    target = before + 2 if before + 2 <= 26 else before - 2
    step = 'A+' if target > before else 'A-'
    for _ in range(2):
        A.get_by_label(step, exact=True).click()
    expect(A.get_by_test_id('font-size')).to_have_text(str(target))
    t0 = time.monotonic()
    expect(B.get_by_test_id('font-size')).to_have_text(str(target), timeout=LIVE_MS + 1_000)
    print(f'  B took A\'s font size after {time.monotonic() - t0:.1f}s')
    r.shot('m4-sync-b-prefs', B)
    prefs = B.request.get(a.base + '/api/prefs').json()['prefs']
    assert prefs['reader.fontSize']['value'] == target, prefs
    bad = B.request.put(a.base + '/api/prefs', data={'prefs': {'ai.apiKey': {'value': 'sk-x'}}})
    assert bad.status == 422, bad.status

    # 7. Reading time: the browser's and a phone's add up, a repeated push counts once.
    day = time.strftime('%Y-%m-%d')
    stats0 = A.request.get(f'{a.base}/api/stats?day={day}').json()['todaySeconds']
    res = A.request.put(f"{a.base}/api/books/{novel['id']}/progress", data={
        'locator': 'epubcfi(/6/2)', 'percent': 0.05, 'deviceId': 'e2e-web', 'readSeconds': 90, 'day': day})
    assert res.ok, res.text()
    phone = {'deviceId': 'e2e-phone', 'changes': [{'entity': 'reading', 'id': novel['id'], 'op': 'upsert',
             'updatedAt': int(time.time() * 1000), 'reading': {'bookId': novel['id'], 'day': day, 'seconds': 150}}]}
    for _ in range(2):
        out = A.request.post(a.base + '/api/sync/push', data=phone).json()
        assert out['results'][0]['status'] == 'applied', out
    stats = A.request.get(f'{a.base}/api/stats?day={day}').json()
    assert stats['todaySeconds'] == stats0 + 240, (stats0, stats)

    # 8. Highlight: a phone changes only the colour, B the text: merged, no conflict copy.
    loc = 'epubcfi(/6/4!/4/2,/1:0,/1:6)'
    res = A.request.post(f"{a.base}/api/books/{novel['id']}/annotations", data={
        'id': 'e2e-merge-1', 'locator': loc, 'chapter': '故乡', 'quote': '我冒了严寒', 'body': '原来的想法',
        'color': 'teal', 'position': 0.3})
    assert res.ok, res.text()
    base = res.json()['updatedAt']
    res = B.request.patch(f'{a.base}/api/annotations/e2e-merge-1', data={'body': 'B 改过的想法'})
    assert res.ok, res.text()
    out = A.request.post(a.base + '/api/sync/push', data={'deviceId': 'e2e-phone', 'changes': [{
        'entity': 'annotation', 'id': 'e2e-merge-1', 'op': 'upsert', 'updatedAt': base + 1, 'base': base,
        'annotation': {'bookId': novel['id'], 'locator': loc, 'chapter': '故乡', 'quote': '我冒了严寒',
                       'body': '原来的想法', 'color': 'rose', 'position': 0.3, 'textAt': base, 'colorAt': base + 1}}]}).json()
    assert out['results'][0]['status'] == 'merged' and 'conflictId' not in out['results'][0], out
    B.goto(a.base + '/notes')
    card = B.get_by_test_id('note-card').filter(has_text='B 改过的想法')
    expect(card).to_be_visible()
    expect(B.get_by_test_id('note-card').filter(has_text='原来的想法')).to_have_count(0)
    mine = [n for n in B.request.get(f"{a.base}/api/books/{novel['id']}/annotations").json()['annotations']
            if n['locator'] == loc]
    assert len(mine) == 1 and mine[0]['color'] == 'rose' and mine[0]['body'] == 'B 改过的想法', mine
    r.shot('m4-sync-b-merged-highlight', B)

    ctx_b.close()
    report(r, allow=('status of 401',))  # /api/auth/me before the admin exists (A) and before B signs in
