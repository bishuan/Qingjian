import { describe, expect, it } from 'vitest'
import { CHUNK_BYTES, commandScript, fromBase64, parseMessage, toBase64, type ReaderConfig } from './protocol'

const cfg: ReaderConfig = {
  file: 'file:///data/user/0/io.github.bishuan.qingjian/files/books/b1.epub',
  format: 'epub',
  name: '呐喊.epub',
  lastLocation: 'epubcfi(/6/2!/4/1:0)',
  theme: { name: 'sepia', fontSize: 19, font: 'serif', spacing: 'standard' },
}

describe('reader protocol', () => {
  it('opens a local book with a command once the page has booted', () => {
    expect(parseMessage('{"type":"boot"}')).toEqual({ type: 'boot' })
    const script = commandScript({ type: 'open', config: { ...cfg, lastLocation: '</script>"\'' } })
    const arg = /__qjCommand\((.*)\); true;$/.exec(script)?.[1]
    expect(JSON.parse(arg!)).toEqual({ type: 'open', config: { ...cfg, lastLocation: '</script>"\'' } })
  })
  it('parses only well-formed messages', () => {
    expect(parseMessage('{"type":"menu"}')).toEqual({ type: 'menu' })
    expect(parseMessage('not json')).toBeNull()
    expect(parseMessage('{"x":1}')).toBeNull()
    expect(parseMessage('null')).toBeNull()
  })
  it('carries selections, highlight taps and highlight commands', () => {
    const rect = { x: 10, y: 20, width: 100, height: 22 }
    const selection = {
      text: '今天晚上',
      cfi: 'epubcfi(/6/4!/4/2,/1:0,/1:4)',
      chapter: '狂人日记',
      fraction: 0.1,
      rect,
    }
    expect(parseMessage(JSON.stringify({ type: 'select', selection }))).toEqual({ type: 'select', selection })
    expect(parseMessage('{"type":"select","selection":null}')).toEqual({ type: 'select', selection: null })
    expect(parseMessage(JSON.stringify({ type: 'mark', cfi: selection.cfi, rect }))).toMatchObject({
      type: 'mark',
    })
    const script = commandScript({
      type: 'highlights',
      marks: [{ cfi: selection.cfi, color: '#5A9E96', note: true }],
    })
    expect(script).toContain('"type":"highlights"')
    expect(script).toContain('"note":true')
    expect(commandScript({ type: 'clearSelection' })).toContain('{"type":"clearSelection"}')
  })
  it('builds command scripts', () => {
    expect(commandScript({ type: 'goTo', target: 'ch1.xhtml#a' })).toBe(
      'window.__qjCommand && window.__qjCommand({"type":"goTo","target":"ch1.xhtml#a"}); true;',
    )
  })
  it('streams files in whole base64 chunks when the page cannot read them', () => {
    expect(CHUNK_BYTES % 3).toBe(0)
    const bytes = new Uint8Array(100_000).map((_, i) => (i * 7) % 256)
    const parts = [bytes.subarray(0, 30_000), bytes.subarray(30_000)].map((b) => toBase64(b))
    const back = parts.map((p) => fromBase64(p))
    expect(Buffer.concat(back)).toEqual(Buffer.from(bytes))
  })
})
