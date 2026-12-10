import { describe, expect, it } from 'vitest'
import { commandScript, parseMessage, readerDocument, type ReaderConfig } from './protocol'

const cfg: ReaderConfig = {
  fileUrl: '/api/books/b1/file',
  token: 'tok',
  format: 'epub',
  lastLocation: 'epubcfi(/6/2!/4/1:0)',
  theme: { name: 'sepia', fontSize: 19, font: 'serif', spacing: 'standard' },
}

describe('reader protocol', () => {
  it('fills the configuration into the page', () => {
    const html = readerDocument('<script>/*__QJ_CONFIG__*/</script>', cfg)
    const json = /window\.__QJ__ = (.*);<\/script>/.exec(html)?.[1]
    expect(JSON.parse(json!)).toEqual(cfg)
  })
  it('cannot be broken out of the inline script', () => {
    const html = readerDocument('<script>/*__QJ_CONFIG__*/</script>', {
      ...cfg,
      lastLocation: '</script><script>alert(1)</script><!--',
    })
    expect(html.match(/<\/script>/g)).toHaveLength(1)
    expect(html).not.toContain('<!--')
  })
  it('keeps $ patterns in values literal', () => {
    const html = readerDocument('/*__QJ_CONFIG__*/', { ...cfg, token: "$&$'$`" })
    expect(html).toContain("$&$'$`")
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
  it('passes a passage to flash in the configuration', () => {
    const html = readerDocument('<script>/*__QJ_CONFIG__*/</script>', { ...cfg, flash: 'epubcfi(/6/4!/4/2)' })
    expect(html).toContain('"flash":"epubcfi(/6/4!/4/2)"')
  })
  it('builds command scripts', () => {
    expect(commandScript({ type: 'goTo', target: 'ch1.xhtml#a' })).toBe(
      'window.__qjCommand && window.__qjCommand({"type":"goTo","target":"ch1.xhtml#a"}); true;',
    )
  })
})
