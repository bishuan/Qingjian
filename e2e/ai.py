#!/usr/bin/env python3
"""AI 助读 walkthrough (M2): a fake OpenAI-compatible server streams the answers.

Needs a fresh server with the example library and scripts/fake-openai.mjs
running (scripts/e2e.sh ai starts both):

  select a sentence → 问 AI: the panel quotes it and asks for setup → 去设置:
  the network note, 测试连接 with a bad key (the reason) and a good one, save
  (only ••••last4 comes back) → back in the book: 问 AI → 解释这段 streams
  (three dots, then text) → a follow-up question (multi-turn) → 存为笔记 (kind
  ai) and 记为灵感 → ⌘J without a selection → 本章总结 fails with the quota
  and the network reasons, 重试 works once the service is back → 笔记 page,
  AI 讲解 filter: the note with its AI badge → shelf 让 AI 带读本章 opens the
  panel and reads the chapter with you. The fake server's request log shows
  only the selection, the book and the chapter were sent (F-AI-07).
  Screenshots at 1440×900 (and 1200×800 for the reader).

Usage: python3 e2e/ai.py --base URL --ai-base http://127.0.0.1:18181/v1 --ai-log FILE [--out DIR]
"""
import json
import re

from playwright.sync_api import expect

from common import covers_loaded, frame_with, parse_args, reader_ready, report, run, setup_admin

a = parse_args('ai', lambda ap: (ap.add_argument('--ai-base', default='http://127.0.0.1:18181/v1'),
                                  ap.add_argument('--ai-log', default='')))

# Selects `length` characters of the `skip`-th paragraph fully on the page.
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
  return range.toString()
}"""


def select(page, skip=0, length=16):
    text = frame_with(page, 'p').evaluate(SELECT, [skip, length])
    assert text, 'no paragraph on screen to select'
    expect(page.get_by_test_id('selection-bar')).to_be_visible()
    return text


def requests():
    if not a.ai_log:
        return []
    with open(a.ai_log, encoding='utf-8') as f:
        return [json.loads(line) for line in f if line.strip()]


def put_settings(page, **body):
    """Changes the saved AI settings behind the open panel (as another tab would)."""
    status = page.evaluate("""async (body) => (await fetch('/api/ai/settings', {method: 'PUT',
        headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)})).status""", body)
    assert status == 200, status


def shot(r, name, both=False):
    page = r.page
    expect(page.locator('.toast')).to_have_count(0)
    r.shot(name)
    if both:
        page.set_viewport_size({'width': 1200, 'height': 800})
        page.wait_for_timeout(300)  # the book re-paginates
        r.shot(f'{name}-1200')
        page.set_viewport_size({'width': 1440, 'height': 900})


with run(a) as r:
    page = r.page
    setup_admin(r)
    expect(page.get_by_test_id('book').first).to_be_visible(timeout=30_000)
    covers_loaded(page)

    # 1. 问 AI on a selection before any setup: the panel says how to set it up.
    page.get_by_test_id('book').filter(has_text='呐喊').first.click()
    page.wait_for_url('**/read/**')
    reader_ready(page)
    quote = select(page, 0)
    bar = page.get_by_test_id('selection-bar')
    expect(bar.get_by_role('button', name='问 AI')).to_be_visible()
    bar.get_by_test_id('sel-ask').click()
    panel = page.get_by_test_id('ai-panel')
    expect(panel).to_be_visible()
    expect(bar).to_be_hidden()
    expect(panel.get_by_test_id('ai-quote')).to_have_text(quote)
    expect(panel.get_by_test_id('ai-not-configured')).to_be_visible()
    expect(panel.get_by_test_id('ai-cmd-explain')).to_be_disabled()
    for label in ('解释这段', '举个例子', '术语表', '本章总结', '考考我'):
        expect(panel.get_by_role('button', name=label)).to_be_visible()
    panel.get_by_test_id('ai-open-settings').click()

    # 2. Settings → AI 助读: the network note, 测试连接, save; the key never comes back.
    page.wait_for_url('**/settings?tab=ai')
    form = page.get_by_test_id('ai-settings')
    expect(form).to_contain_text('AI 是除同步外唯一需要联网的功能')
    expect(page.get_by_test_id('ai-selection-only')).to_have_attribute('aria-checked', 'true')
    page.get_by_test_id('ai-base-url').fill(a.ai_base)
    page.get_by_test_id('ai-model').fill('fake-model')
    page.get_by_test_id('ai-key').fill('sk-invalid')
    page.get_by_test_id('ai-test').click()
    expect(page.get_by_test_id('ai-test-failed')).to_contain_text('API Key 无效')
    page.get_by_test_id('ai-key').fill('sk-e2e-1234')
    page.get_by_test_id('ai-test').click()
    expect(page.get_by_test_id('ai-test-ok')).to_contain_text('连接成功')
    with page.expect_response(lambda x: x.url.endswith('/api/ai/settings') and x.request.method == 'PUT') as resp:
        page.get_by_test_id('ai-save').click()
    saved = resp.value.json()
    assert saved['configured'] and saved['keyLast4'] == '1234' and 'apiKey' not in saved, saved
    expect(page.locator('.toast')).to_have_text('AI 设置已保存')
    expect(page.get_by_test_id('ai-key-saved')).to_have_text('已保存 ••••1234')
    expect(page.get_by_test_id('ai-key')).to_have_value('')
    shot(r, 'ai-settings')

    # 3. Back in the book: 问 AI → 解释这段 streams.
    page.go_back()
    page.wait_for_url('**/read/**')
    reader_ready(page)
    quote = select(page, 1)
    bar.get_by_test_id('sel-ask').click()
    expect(panel.get_by_test_id('ai-quote')).to_have_text(quote)
    expect(panel.get_by_test_id('ai-not-configured')).to_have_count(0)
    panel.get_by_test_id('ai-cmd-explain').click()
    answer = panel.get_by_test_id('ai-answer').last
    # Three dots until the first piece, then the text arrives piece by piece.
    expect(answer).to_have_attribute('data-status', re.compile('waiting|streaming'))
    expect(answer).to_have_attribute('data-status', 'streaming')
    shot(r, 'ai-streaming')
    expect(answer).to_have_attribute('data-status', 'done', timeout=30_000)
    expect(answer).to_contain_text('AI 讲解 20261211 · 讲解')
    expect(answer.locator('li')).to_have_count(2)
    sent = requests()[-1]
    system = sent['messages'][0]['content']
    assert sent['stream'] is True and sent['model'] == 'fake-model', sent
    assert quote in system and '《呐喊（选）》' in system and '本章内容' not in system, system
    assert [m['role'] for m in sent['messages']] == ['system', 'user'], sent['messages']

    # 4. A follow-up question keeps the conversation (F-AI-03).
    panel.get_by_test_id('ai-input').fill('为什么要写冬天的景色？')
    panel.get_by_test_id('ai-input').press('Enter')
    expect(panel.get_by_test_id('ai-ask').last).to_have_text('为什么要写冬天的景色？')
    expect(panel.get_by_test_id('ai-answer').last).to_have_attribute('data-status', 'done', timeout=30_000)
    expect(panel.get_by_test_id('ai-answer').last).to_contain_text('追问')
    sent = requests()[-1]
    assert [m['role'] for m in sent['messages']] == ['system', 'user', 'assistant', 'user'], sent['messages']
    assert sent['messages'][2]['content'].startswith('AI 讲解 20261211'), sent['messages'][2]

    # 5. Style 详细 goes into the next prompt; 存为笔记 (kind ai, at the passage) and 记为灵感.
    panel.get_by_test_id('ai-style-detailed').click()
    expect(panel.get_by_test_id('ai-style-detailed')).to_have_attribute('aria-pressed', 'true')
    with page.expect_response(lambda x: '/annotations' in x.url and x.request.method == 'POST' and x.ok) as resp:
        panel.get_by_test_id('ai-save-note').first.click()
    note = resp.value.json()
    assert note['kind'] == 'ai' and note['quote'] == quote and note['locator'].startswith('epubcfi(') \
        and note['body'].startswith('AI 讲解 20261211'), note
    expect(page.locator('.toast')).to_have_text('已存为笔记')
    expect(page.locator('.toast')).to_have_count(0)
    with page.expect_response(lambda x: x.url.endswith('/api/ideas') and x.request.method == 'POST' and x.ok) as resp:
        panel.get_by_test_id('ai-save-idea').last.click()
    idea = resp.value.json()
    assert idea['quote'] == quote and idea['locator'] and '追问' in idea['body'], idea
    expect(page.locator('.toast')).to_have_text('灵感已记下')
    shot(r, 'ai-reader', both=True)

    # 6. ⌘J without a selection: the chapter; failures say why and 重试 recovers.
    page.get_by_test_id('ai-close').click()
    expect(panel).to_be_hidden()
    page.keyboard.press('ControlOrMeta+J')
    expect(panel).to_be_visible()
    expect(panel.get_by_test_id('ai-no-quote')).to_be_visible()
    put_settings(page, baseUrl=a.ai_base, model='fake-model', apiKey='sk-quota')
    panel.get_by_test_id('ai-cmd-summary').click()
    err = panel.get_by_test_id('ai-error')
    expect(err).to_have_attribute('data-kind', 'quota')
    expect(err).to_contain_text('额度已用完')
    expect(panel).to_contain_text('已开启「仅发送选中内容」')
    shot(r, 'ai-error-quota')
    put_settings(page, baseUrl='http://127.0.0.1:9', model='fake-model', apiKey='sk-e2e-1234')
    panel.get_by_test_id('ai-retry').click()
    expect(err).to_have_attribute('data-kind', 'network')
    expect(err).to_contain_text('网络连接失败')
    put_settings(page, baseUrl=a.ai_base, model='fake-model')  # key kept
    panel.get_by_test_id('ai-retry').click()
    expect(panel.get_by_test_id('ai-error')).to_have_count(0)
    expect(panel.get_by_test_id('ai-answer').last).to_have_attribute('data-status', 'done', timeout=30_000)
    expect(panel.get_by_test_id('ai-answer').last).to_contain_text('本章要点')
    summary = requests()[-1]['messages']
    assert '读者没有选中文字' in summary[0]['content'] and '没有整章内容' in summary[-1]['content'], summary
    page.keyboard.press('Escape')
    expect(panel).to_be_hidden()

    # 7. 笔记 page: the AI 讲解 filter shows the saved answer with its badge.
    page.get_by_role('button', name='返回').click()
    page.wait_for_url(a.base + '/')
    page.get_by_role('link', name='笔记').click()
    page.wait_for_url('**/notes')
    expect(page.get_by_test_id('notes-filter-ai')).to_contain_text('1')
    page.get_by_test_id('notes-filter-ai').click()
    cards = page.get_by_test_id('notes-list').get_by_test_id('note-card')
    expect(cards).to_have_count(1)
    expect(cards.first).to_have_attribute('data-kind', 'ai')
    expect(cards.first.locator('.ai-badge')).to_be_visible()
    expect(cards.first).to_contain_text('AI 讲解 20261211')
    shot(r, 'ai-notes-filter')

    # 8. Shelf: 让 AI 带读本章 opens the book with the panel reading the chapter.
    page.get_by_role('link', name='书架').click()
    page.wait_for_url(a.base + '/')
    page.get_by_test_id('shelf-ai-guide').click()
    page.wait_for_url(re.compile(r'.*/read/[^?]+$'))
    reader_ready(page)
    expect(panel).to_be_visible()
    expect(panel.get_by_test_id('ai-ask').first).to_have_text('带读本章')
    expect(panel.get_by_test_id('ai-answer').last).to_have_attribute('data-status', 'done', timeout=30_000)
    expect(panel.get_by_test_id('ai-answer').last).to_contain_text('带读')
    shot(r, 'ai-guide')

    report(r, allow=('status of 401',))  # /api/auth/me before the admin exists
