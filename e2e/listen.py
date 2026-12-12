#!/usr/bin/env python3
"""听书 walkthrough (M3): the Web player reads the book aloud.

Headless Chromium has no voices, so the page gets a stand-in speechSynthesis
(voices that arrive late, like Chrome's; each utterance "ends" after 15 ms
per character divided by its rate). The cloud voice is
scripts/fake-openai.mjs's /audio/speech (silent WAV) through the server's
proxy (scripts/e2e.sh listen starts both):

  open 呐喊 → 听书 in the toolbar: the player replaces the footer, reads
  sentence after sentence with the browser's Chinese voice, the page turns
  by itself → 暂停 writes the sentence heard as the reading progress →
  上一句 / 下一句 → 语速 1.25× reaches the voice → 定时 本章结束 and off →
  音色 lists the system voices and says the cloud voice is not set up →
  the system's media controls (Media Session API) show the chapter and the
  book, and their play / pause / 上一句 / 下一句 drive the player →
  关闭听书 brings the footer back and clears them → 朗读 in the selection
  toolbar starts listening at the selected sentence → 书架 继续阅读卡片 听书 opens the book
  already reading → 设置 › 听书: 测试 with a bad key and a good one, save,
  云端音色 → the book reads with the cloud voice (requests reach
  /audio/speech, nothing goes to speechSynthesis) → the cloud voice breaks
  behind the player: it says so and carries on with the system voice → a 390×844
  phone screen keeps every control of the player on screen.
  Screenshots at 1440×900 (390×844 for the phone).

Usage: python3 e2e/listen.py --base URL --ai-base http://127.0.0.1:18181/v1 --ai-log FILE [--out DIR]
"""
import json
import re

from playwright.sync_api import expect

from common import covers_loaded, frame_with, parse_args, progress_saved, reader_ready, report, run, setup_admin

a = parse_args('listen', lambda ap: (ap.add_argument('--ai-base', default='http://127.0.0.1:18181/v1'),
                                      ap.add_argument('--ai-log', default='')))

# A stand-in for the Web Speech API: voices come after a moment (with
# voiceschanged), speak() records the utterance and ends it after 15 ms per
# character / rate, cancel() interrupts it.
FAKE_SPEECH = """(() => {
  const voices = [
    { voiceURI: 'e2e-en', name: 'E2E English', lang: 'en-US', localService: true, default: true },
    { voiceURI: 'e2e-zh', name: 'E2E 普通话', lang: 'zh-CN', localService: true, default: false },
  ]
  let ready = false
  const listeners = new Set()
  let current = null
  let timer = 0
  window.__spoken = []
  class Utterance {
    constructor(text) { this.text = text; this.lang = ''; this.voice = null; this.rate = 1
      this.onend = null; this.onerror = null }
  }
  const synth = {
    speaking: false, paused: false, pending: false,
    getVoices: () => (ready ? voices.slice() : []),
    addEventListener: (t, f) => t === 'voiceschanged' && listeners.add(f),
    removeEventListener: (t, f) => listeners.delete(f),
    speak(u) {
      if (current) { const c = current; current = null; clearTimeout(timer); c.onerror && c.onerror({ error: 'interrupted' }) }
      window.__spoken.push({ text: u.text, rate: u.rate, voice: u.voice && u.voice.name, lang: u.lang })
      current = u
      this.speaking = true
      timer = setTimeout(() => { if (current !== u) return; current = null; synth.speaking = false
        u.onend && u.onend({}) }, Math.max(120, (u.text.length * 15) / (u.rate || 1)))
    },
    cancel() { clearTimeout(timer); const c = current; current = null; this.speaking = false
      if (c && c.onerror) c.onerror({ error: 'canceled' }) },
    pause() { this.paused = true }, resume() { this.paused = false },
  }
  setTimeout(() => { ready = true; listeners.forEach((f) => f()) }, 300)
  Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true })
  Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: Utterance, configurable: true })
})()"""


# Records the media session's action handlers, so the test can press the
# system's media buttons (window.__media.nexttrack() …).
MEDIA_SPY = """(() => {
  window.__media = {}
  const ms = navigator.mediaSession
  if (!ms) return
  const set = ms.setActionHandler.bind(ms)
  ms.setActionHandler = (action, handler) => {
    if (handler) window.__media[action] = handler
    else delete window.__media[action]
    return set(action, handler)
  }
})()"""

# Selects `length` characters at the start of the `skip`-th paragraph fully on the page.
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


def media(page):
    return page.evaluate("""() => { const m = navigator.mediaSession
      return { state: m.playbackState, title: m.metadata && m.metadata.title, album: m.metadata && m.metadata.album,
               actions: Object.keys(window.__media).sort() } }""")


def requests():
    if not a.ai_log:
        return []
    with open(a.ai_log, encoding='utf-8') as f:
        return [json.loads(line) for line in f if line.strip()]


def spoken(page):
    return page.evaluate('() => window.__spoken.length')


def wait_index(bar, at_least):
    bar.page.wait_for_function(
        """([n]) => Number(document.querySelector('[data-testid=listen-bar]')?.dataset.index) >= n""",
        arg=[at_least], timeout=30_000)


def index(bar):
    return int(bar.get_attribute('data-index'))


def open_book(page):
    page.get_by_test_id('book').filter(has_text='呐喊').first.click()
    page.wait_for_url('**/read/**')
    reader_ready(page)


with run(a) as r:
    page = r.page
    r.ctx.add_init_script(FAKE_SPEECH)
    r.ctx.add_init_script(MEDIA_SPY)
    setup_admin(r)
    expect(page.get_by_test_id('book').first).to_be_visible(timeout=30_000)
    covers_loaded(page)

    # 1. 听书 from the reader's toolbar: the browser's Chinese voice reads on, sentence by sentence.
    open_book(page)
    progress = page.get_by_test_id('progress')
    before = progress.input_value()
    page.get_by_test_id('listen-btn').click()
    bar = page.get_by_test_id('listen-bar')
    expect(bar).to_be_visible()
    expect(page.get_by_test_id('page-label')).to_be_hidden()
    expect(bar).to_have_attribute('data-status', 'playing')
    expect(bar).to_have_attribute('data-engine', 'system')
    expect(page.get_by_test_id('listen-btn')).to_have_attribute('aria-pressed', 'true')
    sentence = page.get_by_test_id('listen-sentence')
    expect(sentence).not_to_have_text('\u00a0')
    page.wait_for_function('() => window.__spoken.length > 0')
    first = page.evaluate('() => window.__spoken[0]')
    assert first['voice'] == 'E2E 普通话' and first['lang'] == 'zh-CN', first  # the voices came late
    # What the player shows is what the voice reads.
    shown = sentence.inner_text()
    heard = page.evaluate('() => window.__spoken.map(s => s.text)')
    assert any(h in shown or shown.startswith(h) for h in heard), (shown, heard[-5:])
    wait_index(bar, 3)
    r.shot('listen-playing')
    # The page follows the voice (F-TT-05): reading on turns it.
    expect(progress).not_to_have_value(before, timeout=60_000)

    # 2. 暂停 writes the sentence heard as the reading position.
    with progress_saved(page, lambda b: b.get('locator', '').startswith('epubcfi(') and b.get('readSeconds') == 0) as saved:
        page.get_by_test_id('listen-toggle').click()
    expect(bar).to_have_attribute('data-status', 'paused')
    body = saved.value.request.post_data_json
    assert body['percent'] > 0, body
    n = spoken(page)
    page.wait_for_timeout(500)
    assert spoken(page) == n, 'still speaking while paused'

    # 3. 上一句 / 下一句 move by one sentence (paused: just the highlight moves).
    i = index(bar)
    page.get_by_test_id('listen-prev').click()
    expect(bar).to_have_attribute('data-index', str(i - 1))
    page.get_by_test_id('listen-next').click()
    page.get_by_test_id('listen-next').click()
    expect(bar).to_have_attribute('data-index', str(i + 1))

    # 4. 语速: 1.25× reaches the voice when reading goes on.
    page.get_by_test_id('listen-speed').click()
    expect(page.get_by_test_id('listen-speed')).to_have_text('1.25×')
    n = spoken(page)
    page.get_by_test_id('listen-toggle').click()
    expect(bar).to_have_attribute('data-status', 'playing')
    page.wait_for_function('([n]) => window.__spoken.length > n', arg=[n])
    assert page.evaluate('() => window.__spoken.at(-1).rate') == 1.25

    # 5. 定时: 本章结束 shows on the chip, then off again.
    page.get_by_test_id('listen-timer').click()
    menu = page.get_by_test_id('listen-timer-menu')
    for label in ('不定时', '15 分钟', '30 分钟', '60 分钟', '本章结束'):
        expect(menu.get_by_role('menuitemradio', name=label)).to_be_visible()
    menu.get_by_test_id('listen-timer-chapter').click()
    expect(page.get_by_test_id('listen-timer-label')).to_have_text('本章结束')
    page.get_by_test_id('listen-timer').click()
    menu.get_by_test_id('listen-timer-15').click()
    expect(page.get_by_test_id('listen-timer-label')).to_have_text(re.compile(r'^1[45]:\d\d$'))
    page.get_by_test_id('listen-timer').click()
    menu.get_by_test_id('listen-timer-off').click()
    expect(page.get_by_test_id('listen-timer-label')).to_have_text('定时')

    # 6. 音色: the browser's voices (Chinese first); the cloud voice is not set up yet.
    page.get_by_test_id('listen-voice').click()
    vmenu = page.get_by_test_id('listen-voice-menu')
    expect(vmenu).to_contain_text('在设置 › 听书里配置云端音色')
    expect(vmenu.get_by_test_id('listen-voice-option').first).to_contain_text('E2E 普通话')
    r.shot('listen-voices')
    page.get_by_test_id('listen-voice').click()
    expect(vmenu).to_be_hidden()

    # 6b. The system's media controls (Media Session API): the chapter, the
    # book, and play / pause / 上一句 / 下一句 that drive the player.
    m = media(page)
    assert m['album'] and '呐喊' in m['album'] and m['title'], m
    assert m['actions'] == ['nexttrack', 'pause', 'play', 'previoustrack'], m
    assert m['state'] == 'playing', m
    page.evaluate('() => window.__media.pause()')
    expect(bar).to_have_attribute('data-status', 'paused')
    assert media(page)['state'] == 'paused'
    i = index(bar)
    page.evaluate('() => window.__media.nexttrack()')
    expect(bar).to_have_attribute('data-index', str(i + 1))
    page.evaluate('() => window.__media.previoustrack()')
    expect(bar).to_have_attribute('data-index', str(i))
    page.evaluate('() => window.__media.play()')
    expect(bar).to_have_attribute('data-status', 'playing')
    page.wait_for_function("() => navigator.mediaSession.playbackState === 'playing'")

    # 7. 关闭听书: the footer is back, nothing reads, the media controls are gone.
    page.get_by_test_id('listen-close').click()
    expect(bar).to_be_hidden()
    expect(page.get_by_test_id('page-label')).to_be_visible()
    n = spoken(page)
    page.wait_for_timeout(500)
    assert spoken(page) == n, 'still speaking after 关闭听书'
    m = media(page)
    assert m['album'] is None and m['actions'] == [] and m['state'] == 'none', m

    # 7b. 朗读 in the selection toolbar: listening starts at the selected sentence.
    quote = frame_with(page, 'p').evaluate(SELECT, [1, 6])
    assert quote, 'no paragraph on screen to select'
    sel_bar = page.get_by_test_id('selection-bar')
    expect(sel_bar).to_be_visible()
    expect(sel_bar.get_by_test_id('sel-listen')).to_have_text('朗读')
    page.evaluate('() => { window.__spoken = [] }')
    sel_bar.get_by_test_id('sel-listen').click()
    expect(sel_bar).to_be_hidden()
    expect(bar).to_have_attribute('data-status', 'playing')
    page.wait_for_function('() => window.__spoken.length > 0')
    first = page.evaluate('() => window.__spoken[0].text')
    assert first.lstrip('“"「『 ').startswith(quote.lstrip('“"「『 ')[:4]), (quote, first)
    expect(sentence).to_contain_text(quote.lstrip('“"「『 ')[:4])
    r.shot('listen-from-selection')
    page.get_by_test_id('listen-close').click()
    expect(bar).to_be_hidden()

    # 8. 书架 → 继续阅读 card → 听书: the book opens already reading.
    page.goto(a.base + '/')
    page.get_by_test_id('shelf-listen').click()
    page.wait_for_url('**/read/**')
    reader_ready(page)
    expect(bar).to_have_attribute('data-status', 'playing')
    page.get_by_test_id('listen-close').click()

    # 9. 设置 › 听书: the cloud voice, 测试 with a bad key and a good one, then use it.
    page.goto(a.base + '/settings?tab=tts')
    form = page.get_by_test_id('tts-settings')
    expect(form).to_be_visible()
    expect(page.get_by_test_id('tts-engine-cloud')).to_be_disabled()
    page.get_by_test_id('tts-base-url').fill(a.ai_base)
    page.get_by_test_id('tts-model').fill('fake-tts')
    page.get_by_test_id('tts-voice').fill('alloy')
    page.get_by_test_id('tts-key').fill('sk-invalid')
    page.get_by_test_id('tts-test').click()
    expect(page.get_by_test_id('tts-test-failed')).to_contain_text('API Key 无效')
    page.get_by_test_id('tts-key').fill('sk-e2e-5678')
    page.get_by_test_id('tts-test').click()
    expect(page.get_by_test_id('tts-test-ok')).to_contain_text('可以朗读')
    with page.expect_response(lambda x: x.url.endswith('/api/tts/settings') and x.request.method == 'PUT') as resp:
        page.get_by_test_id('tts-save').click()
    saved = resp.value.json()
    assert saved['configured'] and saved['keyLast4'] == '5678' and 'apiKey' not in saved, saved
    expect(page.get_by_test_id('tts-key-saved')).to_have_text('已保存 ••••5678')
    page.get_by_test_id('tts-engine-cloud').click()
    expect(page.get_by_test_id('tts-engine-cloud')).to_have_attribute('aria-checked', 'true')
    expect(page.locator('.toast')).to_have_count(0)
    r.shot('listen-settings')

    # 10. The book reads with the cloud voice: audio from the proxy, nothing for speechSynthesis.
    page.go_back()
    page.wait_for_url('**/read/**')
    reader_ready(page)
    page.evaluate('() => { window.__spoken = [] }')
    before = len([q for q in requests() if q.get('api') == 'speech'])
    with page.expect_response(lambda x: x.url.endswith('/api/tts/speak') and x.ok) as first_clip:
        page.get_by_test_id('listen-btn').click()
    assert first_clip.value.headers['content-type'].startswith('audio/'), first_clip.value.headers
    expect(bar).to_have_attribute('data-engine', 'cloud')
    start = index(bar)
    wait_index(bar, start + 2)  # the clips play to their end, one after another
    sent = [q for q in requests() if q.get('api') == 'speech'][before:]
    assert sent and sent[0]['model'] == 'fake-tts' and sent[0]['voice'] == 'alloy' and sent[0]['speed'] == 1, sent[:1]
    assert spoken(page) == 0, page.evaluate('() => window.__spoken')

    # 11. The cloud voice breaks behind the player (the service answers with
    # audio no browser can play): it says why and reads on with the system voice.
    status = page.evaluate("""async () => (await fetch('/api/tts/settings', {method: 'PUT',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({baseUrl: %r, model: 'fake-tts', voice: 'broken'})})).status""" % a.ai_base)
    assert status == 200, status
    # Another voice is another clip: nothing cached, so the next one fails.
    page.get_by_test_id('listen-next').click()
    expect(page.locator('.toast')).to_contain_text('云端音色不可用（AI 服务返回了无法识别的内容），已改用系统语音')
    expect(bar).to_have_attribute('data-engine', 'system')
    page.wait_for_function('() => window.__spoken.length > 0')
    expect(bar).to_have_attribute('data-status', 'playing')

    # 12. Phone width: every control of the player stays on screen.
    page.set_viewport_size({'width': 390, 'height': 844})
    for tid in ('listen-prev', 'listen-toggle', 'listen-next', 'listen-speed', 'listen-voice',
                'listen-timer', 'listen-close', 'listen-sentence'):
        box = page.get_by_test_id(tid).bounding_box()
        assert box and box['x'] >= 0 and box['x'] + box['width'] <= 390 and box['y'] + box['height'] <= 844, (tid, box)
    page.get_by_test_id('listen-toggle').click()
    expect(bar).to_have_attribute('data-status', 'paused')
    expect(page.locator('.toast')).to_have_count(0, timeout=10_000)
    r.shot('listen-phone')

    report(r, allow=('status of 401',))  # /api/auth/me before the admin exists
