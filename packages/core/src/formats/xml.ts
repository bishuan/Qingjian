/**
 * A small, forgiving XML reader for book metadata (EPUB container / OPF,
 * FB2 description, ComicInfo.xml). It runs where there is no DOMParser
 * (React Native's Hermes), keeps namespace prefixes out of element names
 * (`dc:title` → `title`) and never throws on sloppy markup: unknown
 * entities stay as they are and unclosed elements are closed at the end.
 */
export interface XMLElement {
  /** Local name, lower-cased (`dc:Title` → `title`). */
  name: string
  /** Attributes by local name, lower-cased (`xlink:href` → `href`). */
  attrs: Record<string, string>
  children: XMLElement[]
  /** Text directly inside this element (not its descendants). */
  text: string
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
  hellip: '…',
  mdash: '—',
  ndash: '–',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  copy: '©',
  middot: '·',
}

/** Decodes XML / common HTML character references. */
export function decodeEntities(s: string): string {
  if (!s.includes('&')) return s
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m
    }
    return ENTITIES[e.toLowerCase()] ?? m
  })
}

const localName = (qname: string): string => {
  const i = qname.indexOf(':')
  return (i >= 0 ? qname.slice(i + 1) : qname).toLowerCase()
}

const ATTR = /([^\s=/>]+)\s*(?:=\s*("[^"]*"|'[^']*'|[^\s>]+))?/g

/** Parses `xml` into a tree under a synthetic root named `#document`. */
export function parseXML(xml: string): XMLElement {
  const root: XMLElement = { name: '#document', attrs: {}, children: [], text: '' }
  const stack: XMLElement[] = [root]
  let i = 0
  const n = xml.length
  while (i < n) {
    const lt = xml.indexOf('<', i)
    const top = stack[stack.length - 1]!
    if (lt < 0) {
      top.text += decodeEntities(xml.slice(i))
      break
    }
    if (lt > i) top.text += decodeEntities(xml.slice(i, lt))
    if (xml.startsWith('<!--', lt)) {
      const end = xml.indexOf('-->', lt + 4)
      i = end < 0 ? n : end + 3
      continue
    }
    if (xml.startsWith('<![CDATA[', lt)) {
      const end = xml.indexOf(']]>', lt + 9)
      top.text += xml.slice(lt + 9, end < 0 ? n : end)
      i = end < 0 ? n : end + 3
      continue
    }
    if (xml[lt + 1] === '?' || xml[lt + 1] === '!') {
      const end = xml.indexOf('>', lt + 2)
      i = end < 0 ? n : end + 1
      continue
    }
    const gt = findTagEnd(xml, lt + 1)
    const raw = xml.slice(lt + 1, gt)
    i = gt + 1
    if (raw.startsWith('/')) {
      const name = localName(raw.slice(1).trim())
      // Close up to the matching element; a stray end tag is ignored.
      for (let k = stack.length - 1; k > 0; k--) {
        if (stack[k]!.name === name) {
          stack.length = k
          break
        }
      }
      continue
    }
    const selfClosing = raw.endsWith('/')
    const body = selfClosing ? raw.slice(0, -1) : raw
    const m = /^\s*([^\s/>]+)/.exec(body)
    if (!m) continue
    const el: XMLElement = { name: localName(m[1]!), attrs: {}, children: [], text: '' }
    ATTR.lastIndex = m[0].length
    for (let a = ATTR.exec(body); a; a = ATTR.exec(body)) {
      let v = a[2] ?? ''
      if (v.startsWith('"') || v.startsWith("'")) v = v.slice(1, -1)
      el.attrs[localName(a[1]!)] = decodeEntities(v)
    }
    top.children.push(el)
    if (!selfClosing) stack.push(el)
  }
  return root
}

/** Index of the `>` ending a tag that starts at `from`, skipping quoted attribute values. */
function findTagEnd(xml: string, from: number): number {
  let quote = ''
  for (let i = from; i < xml.length; i++) {
    const c = xml[i]!
    if (quote) {
      if (c === quote) quote = ''
    } else if (c === '"' || c === "'") quote = c
    else if (c === '>') return i
  }
  return xml.length
}

/** All descendants named `name` (depth first, document order). */
export function findAll(el: XMLElement, name: string, out: XMLElement[] = []): XMLElement[] {
  for (const c of el.children) {
    if (c.name === name) out.push(c)
    findAll(c, name, out)
  }
  return out
}

/** The first descendant named `name`, following a path of names (`'metadata', 'title'`). */
export function find(el: XMLElement | undefined, ...path: string[]): XMLElement | undefined {
  let cur = el
  for (const name of path) {
    if (!cur) return undefined
    cur = findAll(cur, name)[0]
  }
  return cur
}

/** Direct children named `name`. */
export const childrenNamed = (el: XMLElement | undefined, name: string): XMLElement[] =>
  el ? el.children.filter((c) => c.name === name) : []

/** All text inside an element, descendants included. */
export function textOf(el: XMLElement | undefined): string {
  if (!el) return ''
  return el.text + el.children.map(textOf).join('')
}

/** Collapses whitespace runs and trims (Go's strings.Fields + Join). */
export const clean = (s: string | undefined): string => (s ?? '').split(/\s+/).filter(Boolean).join(' ')

/** Removes markup, leaving the text (book descriptions often carry HTML). */
export const stripTags = (s: string): string => decodeEntities(s.replace(/<[^>]*>/g, ' '))
