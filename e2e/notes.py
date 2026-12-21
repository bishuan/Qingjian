#!/usr/bin/env python3
"""Notes walkthrough (M2): highlight → note → 笔记 page → jump back → idea → export.

Needs a server with an EMPTY data directory and the example library, e.g.

  QJ_LIBRARIES="$PWD/e2e/fixtures/library:$PWD/examples/library" ./bin/qingjian

  create admin → open 呐喊 → select a sentence: the selection toolbar →
  划线 (marker highlight, saved) → another sentence → 笔记 with a thought and
  a tag (margin note) → click the highlight: recolour → notes panel and the
  TOC 笔记 tab → 灵感 from a selection and ⌘⇧N → 笔记 page: filters, grouping,
  click a card to jump back (the passage is on screen again) → 灵感 page:
  quick add, source link → Markdown exports → the Android App's reading page
  (apps/mobile/src/generated/reader-html.ts, built by `make build`) on a phone
  sized window with the newest built-ins removed (like the emulator's old
  WebView): highlights drawn from the native side, a selection and a tap on a
  highlight posted back, flash. Every highlight overlay must end where its
  passage's live range ends (±2 px) and stay one per annotation through
  recolours, relayouts and back-to-back flashes. Screenshots at 1440×900 and
  1200×800 of the reader, the 笔记 page and the 灵感 page.

Usage: python3 e2e/notes.py [--base URL] [--out DIR] [--scale 2] [--prefix m2-] [--trace]
"""
import json
import os
import re

from playwright.sync_api import TimeoutError as PlaywrightTimeout
from playwright.sync_api import expect

from common import ROOT, covers_loaded, frame_with, parse_args, reader_ready, report, run, setup_admin

a = parse_args('notes')

# Selects `length` characters of the first paragraph that is fully on the
# current page (skipping `skip` such paragraphs) and returns the text and the
# centre of the selection in page coordinates.
SELECT = """([skip, length]) => {
  const fr = window.frameElement.getBoundingClientRect()
  const W = window.parent.innerWidth, H = window.parent.innerHeight
  const shown = [...document.querySelectorAll('p')].filter(p => {
    const r = p.getBoundingClientRect(), t = p.textContent.trim()
    return t.length > length + 4 && fr.left + r.left >= 0 && fr.left + r.right <= W &&
      fr.top + r.top >= 60 && fr.top + r.bottom <= H - 60
  })
  const p = shown[skip]
  if (!p) return null
  const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT)
  let node = walker.nextNode()
  while (node && node.textContent.trim().length < length + 2) node = walker.nextNode()
  if (!node) return null
  const start = node.textContent.search(/\\S/)
  const range = document.createRange()
  range.setStart(node, start)
  range.setEnd(node, start + length)
  const sel = getSelection()
  sel.removeAllRanges()
  sel.addRange(range)
  const r = range.getClientRects()[0]
  return { text: range.toString(), x: fr.left + r.left + r.width / 2, y: fr.top + r.top + r.height / 2 }
}"""

# Is this exact text on screen in the book (the passage a jump went to)?
ON_SCREEN = """(text) => {
  const fr = window.frameElement.getBoundingClientRect()
  const W = window.parent.innerWidth
  for (const p of document.querySelectorAll('p')) {
    const i = p.textContent.indexOf(text)
    if (i < 0) continue
    const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT)
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const j = n.textContent.indexOf(text)
      if (j < 0) continue
      const range = document.createRange()
      range.setStart(n, j)
      range.setEnd(n, j + text.length)
      const r = range.getClientRects()[0]
      return !!r && fr.left + r.left >= 0 && fr.left + r.right <= W
    }
  }
  return false
}"""


# How the overlay drawn for annotation `cfi` lines up with its passage `text`
# on screen now: the number of overlays tagged with the CFI, their style, and
# the right edges (page coordinates) of the last line of the live range and of
# the drawn rect on that line. foliate's overlayer is a sibling of the book
# iframe (inside a closed shadow root), reachable from the frame itself.
MARK_FIT = """([cfi, text]) => {
  const frame = window.frameElement, fr = frame.getBoundingClientRect()
  const groups = [...frame.parentElement.querySelectorAll('g[data-qj-annotation]')]
    .filter(g => g.getAttribute('data-qj-annotation') === cfi)
  let range = null
  for (const p of document.querySelectorAll('p')) {
    const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT)
    for (let n = w.nextNode(); n && !range; n = w.nextNode()) {
      const j = n.textContent.indexOf(text)
      if (j < 0) continue
      range = document.createRange(); range.setStart(n, j); range.setEnd(n, j + text.length)
    }
    if (range) break
  }
  const out = { count: groups.length, kind: groups[0] ? groups[0].getAttribute('data-qj-kind') : null }
  if (!range || !groups.length) return out
  const lastLine = (rs) => rs.filter(r => r.width > 0 && r.height > 0).reduce((a, b) =>
    !a || b.bottom > a.bottom + 1 || (Math.abs(b.bottom - a.bottom) <= 1 && b.right > a.right) ? b : a, null)
  const live = lastLine([...range.getClientRects()])
  const drawn = lastLine([...groups[0].querySelectorAll('rect')].map(e => e.getBoundingClientRect()))
  if (!live || !drawn) return out
  out.rangeRight = fr.left + live.right
  out.rangeLeft = fr.left + live.left
  out.drawnRight = drawn.right
  out.drawnLeft = drawn.left
  return out
}"""


def marks_fit(page, marks, kind='marker', timeout=5_000):
    """Asserts that each (cfi, text) highlight has exactly one overlay, drawn
    as `kind`, whose last line ends where the passage's live range ends
    (within 2 px): not measured before the fonts/justification settled, and
    no stale copy left behind by a recolour or relayout."""
    frame = frame_with(page, 'p')
    ok = f"""(marks) => marks.every(m => {{ const f = ({MARK_FIT})(m)
      return f.count === 1 && f.kind === {kind!r} && f.rangeRight !== undefined &&
        Math.abs(f.drawnRight - f.rangeRight) <= 2 && Math.abs(f.drawnLeft - f.rangeLeft) <= 2 }})"""
    try:
        frame.wait_for_function(ok, arg=marks, timeout=timeout)
    except PlaywrightTimeout:
        got = [frame.evaluate(MARK_FIT, m) for m in marks]
        raise AssertionError(f'highlight overlays do not fit their passages: {got}') from None


def on_screen(page, text, timeout=10_000):
    """Waits until `text` is on the visible page of the book."""
    frame_with(page, 'p', timeout=timeout, where=f'() => ({ON_SCREEN})({text!r})')


def select(page, skip=0, length=14):
    """Selects text in the book and waits for the selection toolbar."""
    frame = frame_with(page, 'p')
    got = frame.evaluate(SELECT, [skip, length])
    assert got, 'no paragraph on screen to select'
    expect(page.get_by_test_id('selection-bar')).to_be_visible()
    return got


def saved_annotation(page):
    return page.expect_response(lambda x: re.search(r'/api/(books/[^/]+/)?annotations', x.url) is not None
                                and x.request.method in ('POST', 'PATCH') and x.ok)


def shoot(r, name, sizes=((1440, 900), (1200, 800)), prepare=None):
    """Screenshots at both window sizes (1440×900 is the main one)."""
    page = r.page
    for w, h in sizes:
        page.set_viewport_size({'width': w, 'height': h})
        if prepare:
            prepare()
        expect(page.locator('.toast')).to_have_count(0)
        suffix = '' if (w, h) == (1440, 900) else f'-{w}'
        r.shot(f'{name}{suffix}')
    page.set_viewport_size({'width': 1440, 'height': 900})


with run(a) as r:
    page = r.page
    setup_admin(r)
    expect(page.get_by_test_id('book').first).to_be_visible(timeout=30_000)
    covers_loaded(page)

    # 1. Open a novel; the 笔记 sidebar entries are live (no longer "coming soon").
    expect(page.get_by_role('link', name='笔记')).to_be_visible()
    page.get_by_test_id('book').filter(has_text='呐喊').first.click()
    page.wait_for_url('**/read/**')
    reader_ready(page)
    frame_with(page, 'p')
    book_id = page.url.rstrip('/').split('/read/')[1].split('?')[0]

    # 2. Select → toolbar → 划线.
    first = select(page, 0)
    bar = page.get_by_test_id('selection-bar')
    for label in ('划线', '笔记', '灵感', '复制'):
        expect(bar.get_by_role('button', name=label)).to_be_visible()
    expect(bar.get_by_role('button', name='问 AI')).to_be_visible()  # AI 助读 (e2e/ai.py)
    with saved_annotation(page) as resp:
        bar.get_by_test_id('sel-highlight').click()
    hl = resp.value.json()
    assert hl['kind'] == 'highlight' and hl['quote'] == first['text'] and hl['locator'].startswith('epubcfi('), hl
    expect(page.locator('.toast')).to_have_text('已划线')
    expect(bar).to_be_hidden()

    # 3. Another sentence → 笔记 with a thought and a tag.
    second = select(page, 1)
    bar.get_by_test_id('sel-note').click()
    editor = page.get_by_test_id('note-editor')
    expect(editor).to_be_visible()
    expect(editor.locator('blockquote')).to_have_text(second['text'])
    page.get_by_test_id('note-body').fill('故乡的回忆总是被现实改写。')
    editor.get_by_label('标签').fill('核心概念')
    editor.get_by_label('标签').press('Enter')
    with saved_annotation(page) as resp:
        page.get_by_test_id('note-save').click()
    note = resp.value.json()
    assert note['kind'] == 'note' and note['tags'] == ['核心概念'], note
    expect(page.locator('.toast')).to_have_text('笔记已保存')
    # The thought shows as a margin note beside its passage (1440 wide).
    expect(page.get_by_test_id('margin-note')).to_have_count(1)
    expect(page.get_by_test_id('margin-note')).to_contain_text('故乡的回忆')

    # 4. Click the first highlight: the toolbar opens for it; recolour to amber.
    page.mouse.click(first['x'], first['y'])
    expect(bar).to_be_visible()
    expect(bar.get_by_test_id('sel-delete')).to_be_visible()
    expect(bar.get_by_test_id('sel-color-teal')).to_have_attribute('aria-pressed', 'true')
    with saved_annotation(page) as resp:
        bar.get_by_test_id('sel-color-amber').click()
    assert resp.value.json()['color'] == 'amber'
    # One overlay per annotation after the recolour, each covering its whole
    # passage (the last glyph included).
    web_marks = [[hl['locator'], first['text']], [note['locator'], second['text']]]
    marks_fit(page, web_marks)

    # 5. Notes panel (F-RD-07) and the TOC 笔记 tab (F-RD-05).
    page.get_by_test_id('notes-panel-btn').click()
    panel = page.get_by_test_id('notes-panel')
    expect(panel.get_by_test_id('note-card')).to_have_count(2)
    page.get_by_test_id('toc-btn').click()
    page.get_by_role('button', name='笔记', exact=True).click()
    expect(page.get_by_test_id('toc-notes').get_by_test_id('note-card')).to_have_count(2)
    page.keyboard.press('Escape')

    # 6. 灵感 from a selection, then ⌘⇧N without one.
    third = select(page, 2, 10)
    bar.get_by_test_id('sel-idea').click()
    composer = page.get_by_test_id('idea-composer')
    expect(composer.locator('blockquote')).to_have_text(third['text'])
    page.get_by_test_id('idea-body').fill('鲁迅写景，是为了写人。')
    with page.expect_response(lambda x: x.url.endswith('/api/ideas') and x.request.method == 'POST') as resp:
        page.get_by_test_id('idea-body').press('Enter')
    idea = resp.value.json()
    assert idea['bookId'] == book_id and idea['quote'] == third['text'] and idea['locator'], idea
    expect(page.locator('.toast')).to_have_text('灵感已记下')
    page.keyboard.press('ControlOrMeta+Shift+N')
    expect(composer).to_be_visible()
    page.keyboard.press('Escape')
    expect(composer).to_be_hidden()
    panel.get_by_test_id('side-tab-ideas').click()
    expect(panel.get_by_test_id('idea-card')).to_have_count(1)
    panel.get_by_test_id('side-tab-notes').click()

    # Screenshot: highlights, the selection toolbar and the notes panel.
    def reader_shot():
        marks_fit(page, web_marks)  # redrawn for the new window size
        frame_with(page, 'p').evaluate(SELECT, [1, 14])
        expect(bar).to_be_visible()
    shoot(r, 'reader', prepare=reader_shot)
    page.keyboard.press('Escape')

    # 7. 笔记 page: grouped by book and chapter, filters, jump back.
    page.get_by_role('button', name='返回').click()
    page.wait_for_url(a.base + '/')
    page.get_by_role('link', name='笔记').click()
    page.wait_for_url('**/notes')
    cards = page.get_by_test_id('notes-list').get_by_test_id('note-card')
    expect(cards).to_have_count(2)
    expect(page.get_by_test_id('notes-book')).to_have_count(1)
    page.get_by_test_id('notes-filter-highlight').click()
    expect(cards).to_have_count(1)
    expect(cards.first).to_have_attribute('data-kind', 'highlight')
    page.get_by_test_id('notes-filter-note').click()
    expect(cards).to_have_count(1)
    expect(cards.first).to_contain_text('核心概念')
    page.get_by_test_id('notes-filter-ai').click()
    expect(cards).to_have_count(0)
    page.get_by_test_id('notes-filter-all').click()
    expect(cards).to_have_count(2)
    shoot(r, 'notes', prepare=lambda: expect(cards).to_have_count(2))

    # Export this view as Markdown (F-NT-05).
    with page.expect_download() as dl:
        page.get_by_test_id('notes-export').click()
    md = open(dl.value.path(), encoding='utf-8').read()
    assert md.startswith('# 青简笔记') and first['text'] in md and '故乡的回忆总是被现实改写。' in md \
        and '#核心概念' in md, md
    expect(page.locator('.toast')).to_have_text('已导出')

    # Jump back (F-NT-04): the reader opens at the note and its passage is on screen.
    cards.filter(has_text='故乡的回忆').locator('[role=button]').click()
    page.wait_for_url(re.compile(r'.*/read/[^?]+$'))
    reader_ready(page)
    expect(page.get_by_test_id('margin-note')).to_contain_text('故乡的回忆')
    on_screen(page, second['text'])

    # 8. 灵感 page: the idea from the book (with its source); ⌘⇧N and 新建
    # open a blank sheet of paper where Enter is a new line.
    page.get_by_role('button', name='返回').click()
    page.wait_for_url(a.base + '/')
    page.keyboard.press('ControlOrMeta+Shift+N')
    page.wait_for_url(re.compile(r'.*/ideas\?idea=new$'))
    sheet = page.get_by_test_id('idea-detail')
    expect(sheet.get_by_test_id('idea-edit-body')).to_be_focused()
    grid = page.get_by_test_id('ideas-grid')
    expect(grid.get_by_test_id('idea-card')).to_have_count(1)
    expect(grid.get_by_test_id('idea-source')).to_contain_text('来自《呐喊（选）》')
    body = sheet.get_by_test_id('idea-edit-body')
    body.press_sequentially('读书笔记可以按三栏整理：')
    body.press('Enter')  # a new line, not a save
    body.press_sequentially('概念—例子—疑问。')
    expect(body).to_have_value('读书笔记可以按三栏整理：\n概念—例子—疑问。')
    shoot(r, 'idea-new', prepare=lambda: expect(sheet).to_be_visible())
    with page.expect_response(lambda x: x.url.endswith('/api/ideas') and x.request.method == 'POST'):
        sheet.get_by_test_id('idea-edit-save').click()
    expect(sheet).to_have_count(0)
    expect(page).to_have_url(re.compile(r'/ideas$'))
    expect(grid.get_by_test_id('idea-card')).to_have_count(2)
    expect(grid.get_by_test_id('idea-card').first.get_by_test_id('idea-card-body')).to_have_text(
        '读书笔记可以按三栏整理：\n概念—例子—疑问。'
    )
    for text in ('把「故乡」读成一封写给过去的信。', '少年闰土的月亮，和今天的月亮是同一个吗？'):
        page.get_by_test_id('idea-new').click()
        page.get_by_test_id('idea-edit-body').fill(text)
        page.get_by_test_id('idea-edit-body').press('ControlOrMeta+Enter')
        expect(page.get_by_test_id('idea-detail')).to_have_count(0)
    expect(grid.get_by_test_id('idea-card')).to_have_count(4)
    # A blank sheet closes without asking; a written one asks before 放弃.
    page.get_by_test_id('idea-new').click()
    page.get_by_test_id('idea-edit-cancel').click()
    expect(page.get_by_test_id('idea-detail')).to_have_count(0)
    # A sticky one (便签黄).
    grid.get_by_test_id('idea-card').first.hover()
    grid.get_by_test_id('idea-card').first.get_by_role('button', name='便签').click()
    expect(grid.get_by_test_id('idea-card').first).to_have_attribute('data-id', re.compile('.+'))
    shoot(r, 'ideas', prepare=lambda: expect(grid.get_by_test_id('idea-card')).to_have_count(4))
    with page.expect_download() as dl:
        page.get_by_test_id('ideas-export').click()
    md = open(dl.value.path(), encoding='utf-8').read()
    assert md.startswith('# 青简灵感') and '鲁迅写景，是为了写人。' in md and '来自《呐喊（选）》' in md, md

    # A card opens the whole idea over the list (预览): text, passage, source,
    # time; the browser's back closes it.
    book_card = grid.get_by_test_id('idea-card').filter(has_text='鲁迅写景')
    book_card.get_by_test_id('idea-card-body').click()
    detail = page.get_by_test_id('idea-detail')
    expect(detail).to_be_visible()
    expect(page).to_have_url(re.compile(r'/ideas\?idea='))
    expect(detail.get_by_test_id('idea-detail-body')).to_have_text('鲁迅写景，是为了写人。')
    expect(detail.get_by_test_id('idea-detail-quote')).to_have_text(third['text'])
    expect(detail.get_by_test_id('idea-detail-source')).to_contain_text('来自《呐喊（选）》')
    expect(detail.get_by_test_id('idea-detail-created')).to_contain_text('创建于')
    shoot(r, 'idea-detail', prepare=lambda: expect(detail).to_be_visible())
    page.go_back()
    expect(detail).to_be_hidden()

    # 编辑 → an empty idea cannot be saved → closing with unsaved changes asks
    # first (取消 keeps the draft) → 保存 (PATCH) → the card shows the new
    # text, cut off after six lines.
    first = '读书笔记可以按三栏整理：\n概念—例子—疑问。'
    edited = first + '\n' + '\n'.join(f'第{n}行：再补一句。' for n in range(1, 9))
    card = grid.get_by_test_id('idea-card').filter(has_text='三栏整理')
    card.get_by_test_id('idea-card-body').click()
    expect(detail.get_by_test_id('idea-detail-body')).to_have_text(first)
    detail.get_by_test_id('idea-edit').click()
    body = detail.get_by_test_id('idea-edit-body')
    expect(body).to_be_focused()
    expect(body).to_have_value(first)
    body.fill('   ')
    expect(detail.get_by_test_id('idea-edit-save')).to_be_disabled()
    body.fill(edited)
    expect(detail.get_by_test_id('idea-edit-save')).to_be_enabled()
    body.press('Escape')
    discard = page.get_by_role('alertdialog', name='放弃修改？')
    expect(discard).to_be_visible()
    shoot(r, 'idea-discard', prepare=lambda: expect(discard).to_be_visible())
    discard.get_by_role('button', name='取消').click()
    expect(discard).to_be_hidden()
    expect(body).to_have_value(edited)
    with page.expect_response(
        lambda x: '/api/ideas/' in x.url and x.request.method == 'PATCH'
    ) as resp:
        detail.get_by_test_id('idea-edit-save').click()
    saved = resp.value.json()
    assert saved['body'] == edited and saved['updatedAt'] >= saved['createdAt'], saved
    expect(detail.get_by_test_id('idea-edit-body')).to_have_count(0)
    expect(detail.get_by_test_id('idea-detail-body')).to_have_text(edited)
    detail.get_by_test_id('idea-close').click()
    expect(detail).to_be_hidden()
    edited_body = card.get_by_test_id('idea-card-body')
    expect(edited_body).to_contain_text('第1行')
    assert edited_body.evaluate('e => e.scrollHeight > e.clientHeight + 4'), 'the card is not cut off'
    stored = page.evaluate(
        "() => fetch('/api/ideas').then(r => r.json()).then(j => j.ideas.map(i => i.body))"
    )
    assert edited in stored, stored

    # 编辑 on the card opens it editing; 取消 leaves it as it was. 删除 asks,
    # then closes and the card is gone.
    moon = grid.get_by_test_id('idea-card').filter(has_text='少年闰土的月亮')
    moon.hover()
    moon.get_by_test_id('idea-card-edit').click()
    expect(detail.get_by_test_id('idea-edit-body')).to_be_focused()
    detail.get_by_test_id('idea-edit-body').fill('改了又不要')
    detail.get_by_test_id('idea-edit-cancel').click()
    expect(detail.get_by_test_id('idea-detail-body')).to_have_text('少年闰土的月亮，和今天的月亮是同一个吗？')
    detail.get_by_test_id('idea-detail-delete').click()
    with page.expect_response(lambda x: '/api/ideas/' in x.url and x.request.method == 'DELETE'):
        page.get_by_role('alertdialog', name='删除这条灵感？').get_by_test_id('confirm').click()
    expect(detail).to_be_hidden()
    expect(grid.get_by_test_id('idea-card')).to_have_count(3)
    expect(grid.get_by_test_id('idea-card').filter(has_text='少年闰土的月亮')).to_have_count(0)

    # The source link jumps back into the book.
    grid.get_by_test_id('idea-source').click()
    page.wait_for_url(re.compile(r'.*/read/[^?]+$'))
    reader_ready(page)
    on_screen(page, third['text'])

    # 9. PDF: the pdf.js text layer is selectable, so passages can be saved and
    # jumped back to; the highlight itself is not drawn on the page (no
    # overlayer for fixed layouts), which the notes panel says.
    page.goto(a.base + '/')
    page.get_by_test_id('book').filter(has_text='Alice').first.click()
    page.wait_for_url('**/read/**')
    reader_ready(page)
    # pdf.js may still re-render the text layer right after it first shows up,
    # dropping a selection made too early: select again until the bar shows.
    for attempt in range(4):
        pdf = frame_with(page, '.textLayer span', where="e => e.textContent.trim().length > 12")
        pdf.evaluate("""() => {
          const span = [...document.querySelectorAll('.textLayer span')].find(e => e.textContent.trim().length > 12)
          const node = span.firstChild, range = document.createRange()
          range.setStart(node, 0); range.setEnd(node, Math.min(node.textContent.length, 12))
          getSelection().removeAllRanges(); getSelection().addRange(range)
        }""")
        try:
            expect(bar).to_be_visible(timeout=5000)
            break
        except AssertionError:
            if attempt == 3:
                raise
    expect(bar).to_be_visible()
    with saved_annotation(page) as resp:
        bar.get_by_test_id('sel-highlight').click()
    pdf_note = resp.value.json()
    assert pdf_note['locator'].startswith('epubcfi(') and pdf_note['quote'], pdf_note
    page.get_by_test_id('notes-panel-btn').click()
    expect(page.get_by_test_id('notes-panel')).to_contain_text('PDF 的划线不在页面上显示')
    expect(page.get_by_test_id('notes-panel').get_by_test_id('note-card')).to_have_count(1)

    # 10. The App's reading page speaks the same protocol (apps/mobile/src/reader/protocol.ts).
    gen = os.path.join(ROOT, 'apps/mobile/src/generated/reader-html.ts')
    if not os.path.exists(gen):
        print('  app reader page: skipped (run make build to generate it)')
    else:
        src = open(gen, encoding='utf-8').read()
        html = json.loads(re.search(r'export const READER_HTML = (".*")\n', src).group(1))
        login = page.request.post(a.base + '/api/auth/login', data={'name': 'admin', 'password': a.password})
        token = login.json()['token']
        cfg = {'fileUrl': f'/api/books/{book_id}/file', 'token': token, 'format': 'epub', 'lastLocation': None,
               'theme': {'name': 'paper', 'fontSize': 19, 'font': 'serif', 'spacing': 'standard'},
               'flash': note['locator']}
        doc = html.replace('/*__QJ_CONFIG__*/', 'window.__QJ__ = ' + json.dumps(cfg).replace('<', '\\u003c') + ';')
        app = r.ctx.new_page()
        app.on('pageerror', lambda e: r.errors.append(f'app pageerror: {e}'))
        app.set_viewport_size({'width': 390, 'height': 760})
        # The emulator's WebView (Chrome ~113) lacks these; the page must cope.
        app.add_init_script('delete Object.groupBy; delete Map.groupBy; delete Promise.withResolvers;'
                            'window.__msgs = []; window.ReactNativeWebView = { postMessage: m => window.__msgs.push(JSON.parse(m)) }')
        app.route(a.base + '/__app-reader', lambda route: route.fulfill(body=doc, content_type='text/html'))
        app.goto(a.base + '/__app-reader')
        msgs = lambda: app.evaluate('() => window.__msgs')  # noqa: E731
        app.wait_for_function("() => window.__msgs.some(m => m.type === 'ready' || m.type === 'error')")
        assert not [m for m in msgs() if m['type'] == 'error'], msgs()
        marks = [{'cfi': hl['locator'], 'color': '#E0A33E'}, {'cfi': note['locator'], 'color': '#5A9E96', 'note': True}]
        app.evaluate('(marks) => window.__qjCommand({ type: "highlights", marks })', marks)
        # The note passage was flashed into view; tapping its highlight reports it.
        on_screen(app, second['text'])
        app_marks = [[hl['locator'], first['text']], [note['locator'], second['text']]]
        # The flash ends as the note's marker; both fit their passages at 390 px.
        marks_fit(app, app_marks, timeout=8_000)
        # Recolour from the native side (and back): one overlay per annotation,
        # in the new colour.
        fills = """(cfi) => [...window.frameElement.parentElement.querySelectorAll('g[data-qj-annotation]')]
          .filter(g => g.getAttribute('data-qj-annotation') === cfi).map(g => g.getAttribute('fill'))"""
        for color in ('#5A9E96', '#E0A33E'):
            marks[0]['color'] = color
            app.evaluate('(marks) => window.__qjCommand({ type: "highlights", marks })', marks)
            marks_fit(app, app_marks)
            got = frame_with(app, 'p').evaluate(fills, hl['locator'])
            assert got == [color], got
        # Two flashes in a row: the first one's blink must not stay behind.
        app.evaluate('(cfi) => window.__qjCommand({ type: "flash", cfi })', hl['locator'])
        app.wait_for_timeout(300)
        app.evaluate('(cfi) => window.__qjCommand({ type: "flash", cfi })', note['locator'])
        app.wait_for_timeout(300)
        marks_fit(app, app_marks, timeout=8_000)
        hit = frame_with(app, 'p').evaluate("""(text) => {
          const fr = window.frameElement.getBoundingClientRect()
          for (const p of document.querySelectorAll('p')) {
            const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT)
            for (let n = w.nextNode(); n; n = w.nextNode()) {
              const j = n.textContent.indexOf(text)
              if (j < 0) continue
              const range = document.createRange(); range.setStart(n, j); range.setEnd(n, j + 2)
              const b = range.getClientRects()[0]
              return { x: fr.left + b.left + b.width / 2, y: fr.top + b.top + b.height / 2 }
            }
          }
          return null }""", second['text'])
        assert hit, 'note passage not found in the App page'
        app.mouse.click(hit['x'], hit['y'])
        app.wait_for_function("(cfi) => window.__msgs.some(m => m.type === 'mark' && m.cfi === cfi)", arg=note['locator'])
        assert not [m for m in msgs() if m['type'] == 'menu'], 'a tap on a highlight must not open the menu'
        # A selection is posted with its CFI and box (for the native toolbar).
        frame_with(app, 'p').evaluate(SELECT, [0, 8])
        app.wait_for_function("() => window.__msgs.some(m => m.type === 'select' && m.selection)")
        sel = [m for m in msgs() if m['type'] == 'select' and m['selection']][-1]['selection']
        assert sel['cfi'].startswith('epubcfi(') and sel['rect']['width'] > 0 and len(sel['text']) == 8, sel
        app.evaluate('() => window.__qjCommand({ type: "clearSelection" })')
        app.wait_for_function("() => { const m = window.__msgs.filter(m => m.type === 'select'); return m[m.length - 1].selection === null }")
        # Shot without the selection tint (it is teal too and would sit on a
        # highlight), after checking the overlays once more.
        marks_fit(app, app_marks)
        r.shot('app-reader', page=app)
        app.close()
        print('  app reader page: OK')

report(r, allow=('status of 401',))  # /api/auth/me before the admin exists
