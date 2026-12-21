import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { unzipSync, strFromU8, zipSync, strToU8 } from 'fflate'
import { describe, expect, it } from 'vitest'
import {
  BookImportError,
  buildEPUB,
  decodeBytes,
  decodeText,
  detectFormat,
  formatOf,
  imageSize,
  isChapterHeading,
  memoryReader,
  parseBook,
  parseComicInfo,
  parseFB2,
  parseMOBI,
  parseXML,
  promoteTitle,
  readZipDirectory,
  readZipEntry,
  resolvePath,
  sniffImage,
  splitText,
  suggestType,
  titleAuthorFromName,
  txtToEPUB,
} from '.'

const ROOT = join(__dirname, '../../../..')
const fixture = (...p: string[]) => new Uint8Array(readFileSync(join(ROOT, ...p)))
const parse = (bytes: Uint8Array, name: string) => parseBook(memoryReader(bytes), bytes.length, name)

/** A JPEG header with a SOF0 frame of the given size. */
function jpeg(width: number, height: number): Uint8Array {
  return new Uint8Array([
    0xff,
    0xd8,
    0xff,
    0xe0,
    0,
    4,
    0,
    0,
    0xff,
    0xc0,
    0,
    17,
    8,
    height >> 8,
    height & 255,
    width >> 8,
    width & 255,
    3,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0xff,
    0xd9,
  ])
}

describe('format detection', () => {
  it('names formats from extensions', () => {
    expect(formatOf('a.EPUB')).toBe('epub')
    expect(formatOf('x.zip')).toBe('cbz')
    expect(formatOf('x.azw')).toBe('azw3')
    expect(formatOf('x.doc')).toBeNull()
  })
  it('trusts the content for comic archives and unnamed files', () => {
    const zip = strToU8('PK\x03\x04rest')
    const rar = new Uint8Array([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0])
    expect(detectFormat('misnamed.cbr', zip)).toBe('cbz')
    expect(detectFormat('real.cbr', rar)).toBe('cbr')
    expect(detectFormat('shared', strToU8('%PDF-1.7'))).toBe('pdf')
    expect(detectFormat('shared', zip)).toBeNull() // EPUB or comic: decided by looking inside
  })
  it('reads title and author from TXT file names', () => {
    expect(titleAuthorFromName('《背影》朱自清')).toEqual({ title: '背影', authors: ['朱自清'] })
    expect(titleAuthorFromName('三体 - 刘慈欣')).toEqual({ title: '三体', authors: ['刘慈欣'] })
    expect(titleAuthorFromName('单名')).toEqual({ title: '单名', authors: [] })
  })
  it('suggests professional books from keywords', () => {
    expect(suggestType('epub', '深度学习导论')).toBe('pro')
    expect(suggestType('epub', '边城')).toBe('novel')
    expect(suggestType('cbz', '深度学习')).toBe('comic')
  })
})

describe('xml', () => {
  it('parses namespaces, entities, CDATA and sloppy markup', () => {
    const doc = parseXML(
      '<?xml version="1.0"?><dc:Title id=\'t\'>A &amp; B &#x4E2D;</dc:Title><x><![CDATA[<raw>]]></x><open>',
    )
    expect(doc.children[0]).toMatchObject({ name: 'title', attrs: { id: 't' }, text: 'A & B 中' })
    expect(doc.children[1]!.text).toBe('<raw>')
    expect(doc.children[2]!.name).toBe('open')
  })
  it('resolves hrefs against the OPF directory', () => {
    expect(resolvePath('OEBPS', '../images/c%20v.jpg#x')).toBe('images/c v.jpg')
    expect(resolvePath('', 'cover.jpg')).toBe('cover.jpg')
  })
})

describe('zip', () => {
  it('lists and reads stored and deflated entries without loading the archive', async () => {
    const z = zipSync({
      'a.txt': [strToU8('stored'), { level: 0 }],
      'b/c.txt': strToU8('deflated '.repeat(50)),
    })
    const read = memoryReader(z)
    const entries = await readZipDirectory(read, z.length)
    expect(entries.map((e) => [e.name, e.method])).toEqual([
      ['a.txt', 0],
      ['b/c.txt', 8],
    ])
    expect(strFromU8(await readZipEntry(read, entries[1]!))).toBe('deflated '.repeat(50))
  })
})

describe('EPUB', () => {
  it('reads the sample book', async () => {
    const { meta } = await parse(fixture('examples/library/小说/呐喊（选）.epub'), '呐喊（选）.epub')
    expect(meta.title).toBe('呐喊（选）')
    expect(meta.authors).toEqual(['鲁迅'])
    expect(meta.format).toBe('epub')
    expect(meta.type).toBe('novel')
    expect(meta.pageCount).toBeGreaterThan(0)
  })
})

describe('MOBI', () => {
  function buildMOBI(title: string, author: string, cover: Uint8Array): Uint8Array {
    const enc = (s: string) => strToU8(s)
    const rec0 = new Uint8Array(16 + 232)
    const dv = new DataView(rec0.buffer)
    rec0.set(enc('MOBI'), 16)
    dv.setUint32(20, 232)
    dv.setUint32(28, 65001)
    dv.setUint32(108, 1)
    dv.setUint32(128, 0x40)
    const recs: [number, Uint8Array][] = [
      [100, enc(author)],
      [503, enc(title)],
      [201, new Uint8Array(4)],
      [524, enc('zh')],
    ]
    const body = recs.flatMap(([t, d]) => {
      const h = new Uint8Array(8)
      new DataView(h.buffer).setUint32(0, t)
      new DataView(h.buffer).setUint32(4, 8 + d.length)
      return [...h, ...d]
    })
    const exthHead = new Uint8Array(12)
    exthHead.set(enc('EXTH'))
    new DataView(exthHead.buffer).setUint32(4, 12 + body.length)
    new DataView(exthHead.buffer).setUint32(8, recs.length)
    const full = enc('Full Name Ignored')
    let r0 = new Uint8Array([...rec0, ...exthHead, ...body])
    const d0 = new DataView(r0.buffer)
    d0.setUint32(84, r0.length)
    d0.setUint32(88, full.length)
    r0 = new Uint8Array([...r0, ...full])
    const records = [r0, cover]
    const head = new Uint8Array(78 + 8 * records.length + 2)
    head.set(enc('pdb-name'))
    head.set(enc('BOOKMOBI'), 60)
    const hv = new DataView(head.buffer)
    hv.setUint16(76, records.length)
    let off = head.length
    records.forEach((r, i) => {
      hv.setUint32(78 + 8 * i, off)
      off += r.length
    })
    return new Uint8Array([...head, ...records.flatMap((r) => [...r])])
  }
  it('reads EXTH title, author, language and the cover record', async () => {
    const cover = jpeg(30, 45)
    const file = buildMOBI('边城', '沈从文', cover)
    const m = await parseMOBI(memoryReader(file), file.length, 'azw3')
    expect(m).toMatchObject({ format: 'azw3', title: '边城', authors: ['沈从文'], lang: 'zh' })
    expect(m.cover?.bytes).toEqual(cover)
    expect(m.cover?.type).toBe('image/jpeg')
  })
  it('refuses other files', async () => {
    const bad = strToU8('MZ not a mobi file at all, just some bytes padding the header out to 80 bytes......')
    await expect(parse(bad, 'bad.mobi')).rejects.toBeInstanceOf(BookImportError)
  })
})

describe('FB2', () => {
  it('reads title-info and the cover binary', () => {
    const cover = jpeg(20, 30)
    const b64 = Buffer.from(cover).toString('base64')
    const doc = `<?xml version="1.0" encoding="utf-8"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink">
<description><title-info><genre>prose</genre>
<author><first-name>Лев</first-name><last-name>Толстой</last-name></author>
<book-title>Война и мир</book-title><annotation><p>Роман.</p></annotation>
<coverpage><image l:href="#cover.jpg"/></coverpage><lang>ru</lang>
<sequence name="Классика" number="1"/></title-info></description>
<body><section><p>Text</p></section></body>
<binary id="other" content-type="image/png">AAAA</binary>
<binary id="cover.jpg" content-type="image/jpeg">${b64}</binary>
</FictionBook>`
    const m = parseFB2(strToU8(doc))
    expect(m).toMatchObject({
      title: 'Война и мир',
      authors: ['Лев Толстой'],
      lang: 'ru',
      series: 'Классика',
      description: 'Роман.',
      subjects: ['prose'],
    })
    expect(m.cover?.bytes).toEqual(cover)
    expect(() => parseFB2(strToU8('<html><body/></html>'))).toThrow()
  })
  it('decodes windows-1251 documents', () => {
    expect(decodeBytes(new Uint8Array([0xc2, 0xee, 0xe9, 0xed, 0xe0]), 'windows-1251')).toBe('Война')
  })
})

describe('comics', () => {
  it('lays out the sample comics with ComicInfo', async () => {
    const dir = join(ROOT, 'examples/library/漫画')
    for (const f of readdirSync(dir)) {
      const { meta, comic } = await parse(fixture('examples/library/漫画', f), f)
      expect(meta.type).toBe('comic')
      expect(comic!.entries.length).toBe(meta.pageCount)
      // "狐灯夜行 第3话.cbz": series 狐灯夜行, volume 3 → "狐灯夜行 3".
      expect(meta.series).toBe(f.split(' ')[0])
      expect(meta.title).toBe(`${f.split(' ')[0]} ${/第(\d+)话/.exec(f)![1]}`)
    }
  })
  it('refuses RAR comics with a clear code', async () => {
    const err = await parse(fixture('e2e/fixtures/library/漫画/星海拾荒者 第7话.cbr'), 'x.cbr').catch(
      (e) => e,
    )
    expect(err).toBeInstanceOf(BookImportError)
    expect(err.code).toBe('rar')
  })
  it('refuses Office documents instead of taking their pictures for a comic', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
    const docx = zipSync({
      '[Content_Types].xml': strToU8('<Types/>'),
      'word/document.xml': strToU8('<w:document/>'),
      'word/media/image1.png': png,
    })
    for (const name of ['荒屿-方案.docx', 'no-extension', 'renamed.zip']) {
      const err = await parse(docx, name).catch((e) => e)
      expect(err, name).toBeInstanceOf(BookImportError)
      expect(err.code, name).toBe('document')
    }
    const notes = zipSync({ 'readme.md': strToU8('# hi') })
    const err = await parse(notes, 'archive').catch((e) => e)
    expect(err.code).toBe('unsupported')
  })
  it('parses ComicInfo pages and manga direction', () => {
    const ci = parseComicInfo(
      '<ComicInfo><Series>S</Series><Manga>YesAndRightToLeft</Manga><Pages><Page Image="2" Type="FrontCover"/></Pages></ComicInfo>',
    )
    expect(ci).toMatchObject({ series: 'S', manga: 'YesAndRightToLeft', frontCover: 2 })
  })
  it('measures page images', () => {
    expect(imageSize(jpeg(800, 2400))).toEqual({ width: 800, height: 2400 })
    const png = new Uint8Array(24)
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    new DataView(png.buffer).setUint32(16, 640)
    new DataView(png.buffer).setUint32(20, 960)
    expect(sniffImage(png)).toBe('image/png')
    expect(imageSize(png)).toEqual({ width: 640, height: 960 })
  })
})

describe('TXT', () => {
  it('detects UTF-8, GBK and Big5', () => {
    expect(decodeText(strToU8('你好')).encoding).toBe('utf-8')
    expect(decodeText(new Uint8Array([0xc4, 0xe3, 0xba, 0xc3]))).toEqual({
      text: '你好',
      encoding: 'gb18030',
    })
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, 0x41])).text).toBe('A')
  })
  it('splits chapters by heading lines like the server', () => {
    expect(isChapterHeading('第一章 风起')).toBe(true)
    expect(isChapterHeading('Chapter 12: Home')).toBe(true)
    expect(isChapterHeading('第一章　风起')).toBe(false) // a full-width space is not RE2's \s
    const secs = splitText('前言文字\n第一章 开始\n　　正文一\n\n第二章 继续\r\n正文二')
    expect(secs).toEqual([
      { title: '', paras: ['前言文字'] },
      { title: '第一章 开始', paras: ['正文一'] },
      { title: '第二章 继续', paras: ['正文二'] },
    ])
    const parts = splitText('a'.repeat(30000) + '\n' + 'b'.repeat(30000), 20000)
    expect(parts.map((p) => p.title)).toEqual(['第 1 部分', '第 2 部分'])
    expect(promoteTitle([{ title: '', paras: ['背影', '正文'] }], '背影')).toEqual([
      { title: '背影', paras: ['正文'] },
    ])
  })
  it('converts the sample TXT to an EPUB foliate can read', async () => {
    const epub = txtToEPUB(fixture('examples/library/小说/《背影》朱自清.txt'), '《背影》朱自清.txt')
    const files = unzipSync(epub)
    expect(Object.keys(files)[0]).toBe('mimetype')
    expect(strFromU8(files['OEBPS/content.opf']!)).toContain('<dc:title>背影</dc:title>')
    expect(strFromU8(files['OEBPS/content.opf']!)).toContain('<dc:creator>朱自清</dc:creator>')
    const { meta } = await parse(epub, 'x.epub')
    expect(meta.title).toBe('背影')
    // The same markup as the server's TXTToEPUB, so CFIs match across clients.
    const c0 = strFromU8(files['OEBPS/text/c0000.xhtml']!)
    expect(c0).toContain('<link rel="stylesheet" type="text/css" href="../style.css"/></head>\n<body>\n')
  })
  it('builds a valid package for any sections', () => {
    const epub = buildEPUB({
      title: 'T & "q"',
      authors: [],
      lang: 'und',
      sections: [{ title: '', paras: ["it's"] }],
    })
    const files = unzipSync(epub)
    expect(strFromU8(files['OEBPS/text/c0000.xhtml']!)).toContain('<p>it&#39;s</p>')
    expect(strFromU8(files['OEBPS/content.opf']!)).toContain('<dc:title>T &amp; &#34;q&#34;</dc:title>')
  })
  it('names TXT books from the file name on import', async () => {
    const { meta } = await parse(fixture('examples/library/小说/《背影》朱自清.txt'), '《背影》朱自清.txt')
    expect(meta).toMatchObject({ title: '背影', authors: ['朱自清'], format: 'txt', lang: 'zh' })
  })
})
