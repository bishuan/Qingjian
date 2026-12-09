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
  it('builds command scripts', () => {
    expect(commandScript({ type: 'goTo', target: 'ch1.xhtml#a' })).toBe(
      'window.__qjCommand && window.__qjCommand({"type":"goTo","target":"ch1.xhtml#a"}); true;',
    )
  })
})
