#!/usr/bin/env python3
"""Regenerates the e2e fixture library (e2e/fixtures/library).

  文档/Alice (excerpt).pdf   text PDF: Helvetica text layer, /Info metadata, an outline
  文档/背影（扫描版）.pdf      scanned PDF: one JPEG 2000 (JPXDecode) image per page, no text
  漫画/星海拾荒者 第7话.cbr    RAR 5 (store) repack of examples/library/漫画/星海拾荒者 第7话.cbz
  listen/听书边界样张.epub     听书 edge cases for the Android E2E (maestro/listen-edge.yaml):
                             a long paragraph without punctuation, an empty and an
                             image-only chapter, zero-width / no-break / ideographic
                             spaces, emoji, digits, Latin, a URL, symbols, ruby,
                             zhuyin, rare characters, vertical writing (not a server
                             library file: it lives outside library/)

Everything is written here from public-domain text (see README.md), so the
output is reproducible and carries no third-party licence.

Usage: pip install pillow && python3 e2e/fixtures/make_fixtures.py
"""
import importlib.util
import io
import os
import textwrap
import zipfile

from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
OUT = os.path.join(HERE, 'library')
SERIF = '/usr/share/fonts/opentype/noto/NotoSerifCJK-Regular.ttc'


# ---------------------------------------------------------------- PDF writer

class PDF:
    """A tiny PDF writer: numbered objects, xref table, trailer with /Info."""

    def __init__(self):
        self.objs = []

    def add(self, body):
        self.objs.append(body if isinstance(body, bytes) else body.encode('latin-1'))
        return len(self.objs)

    def reserve(self):
        self.objs.append(None)
        return len(self.objs)

    def set(self, n, body):
        self.objs[n - 1] = body if isinstance(body, bytes) else body.encode('latin-1')

    def stream(self, data, extra=''):
        return self.add(b'<< /Length %d %s >>\nstream\n' % (len(data), extra.encode()) + data + b'\nendstream')

    def write(self, path, root, info):
        out = io.BytesIO()
        out.write(b'%PDF-1.5\n%\xe2\xe3\xcf\xd3\n')
        offsets = []
        for i, body in enumerate(self.objs, 1):
            offsets.append(out.tell())
            out.write(b'%d 0 obj\n' % i + body + b'\nendobj\n')
        xref = out.tell()
        out.write(b'xref\n0 %d\n0000000000 65535 f \n' % (len(self.objs) + 1))
        for o in offsets:
            out.write(b'%010d 00000 n \n' % o)
        out.write(b'trailer\n<< /Size %d /Root %d 0 R /Info %d 0 R >>\nstartxref\n%d\n%%%%EOF\n'
                  % (len(self.objs) + 1, root, info, xref))
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, 'wb') as f:
            f.write(out.getvalue())
        print('wrote', os.path.relpath(path, ROOT), out.tell(), 'bytes')


def utf16(s):
    """A PDF text string in UTF-16BE with BOM (for non-Latin metadata)."""
    return '<FEFF' + s.encode('utf-16-be').hex().upper() + '>'


def lit(s):
    return '(' + s.replace('\\', '\\\\').replace('(', '\\(').replace(')', '\\)') + ')'


def pages_tree(pdf, kids_parent, kids):
    pdf.set(kids_parent, '<< /Type /Pages /Kids [%s] /Count %d >>' % (' '.join(f'{k} 0 R' for k in kids), len(kids)))


ALICE = [
    ('Chapter I. Down the Rabbit-Hole', [
        'Alice was beginning to get very tired of sitting by her sister on the bank, and of having nothing to do: '
        'once or twice she had peeped into the book her sister was reading, but it had no pictures or '
        'conversations in it, "and what is the use of a book," thought Alice "without pictures or conversations?"',
        'So she was considering in her own mind (as well as she could, for the hot day made her feel very sleepy '
        'and stupid), whether the pleasure of making a daisy-chain would be worth the trouble of getting up and '
        'picking the daisies, when suddenly a White Rabbit with pink eyes ran close by her.',
        'There was nothing so very remarkable in that; nor did Alice think it so very much out of the way to hear '
        'the Rabbit say to itself, "Oh dear! Oh dear! I shall be late!"',
    ]),
    ('Chapter II. The Pool of Tears', [
        '"Curiouser and curiouser!" cried Alice (she was so much surprised, that for the moment she quite forgot '
        'how to speak good English); "now I\'m opening out like the largest telescope that ever was! Good-bye, '
        'feet!" (for when she looked down at her feet, they seemed to be almost out of sight, they were getting so '
        'far off).',
        '"Oh, my poor little feet, I wonder who will put on your shoes and stockings for you now, dears? I\'m sure '
        'I shan\'t be able! I shall be a great deal too far off to trouble myself about you: you must manage the '
        'best way you can."',
    ]),
    ('Chapter III. A Caucus-Race and a Long Tale', [
        'They were indeed a queer-looking party that assembled on the bank, the birds with draggled feathers, the '
        'animals with their fur clinging close to them, and all dripping wet, cross, and uncomfortable.',
        'The first question of course was, how to get dry again: they had a consultation about this, and after a '
        'few minutes it seemed quite natural to Alice to find herself talking familiarly with them, as if she had '
        'known them all her life.',
    ]),
]


def text_pdf(path):
    pdf = PDF()
    catalog = pdf.reserve()
    pages = pdf.reserve()
    outlines = pdf.reserve()
    font = pdf.add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>')
    bold = pdf.add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>')
    kids = []
    for i, (heading, paras) in enumerate(ALICE):
        ops = ['BT', '/F2 18 Tf', '72 740 Td', lit(heading) + ' Tj', '/F1 11.5 Tf', '16 TL', 'T*', 'T*']
        for para in paras:
            for line in textwrap.wrap(para, 86):
                ops += [lit(line) + ' Tj', 'T*']
            ops.append('T*')
        ops += ['ET', 'BT', '/F1 9 Tf', '290 40 Td', lit(str(i + 1)) + ' Tj', 'ET']
        content = pdf.stream('\n'.join(ops).encode('latin-1'))
        kids.append(pdf.add(
            '<< /Type /Page /Parent %d 0 R /MediaBox [0 0 612 792] /Contents %d 0 R '
            '/Resources << /Font << /F1 %d 0 R /F2 %d 0 R >> >> >>' % (pages, content, font, bold)))
    pages_tree(pdf, pages, kids)
    # Outline: one entry per chapter.
    items = [pdf.reserve() for _ in ALICE]
    for i, (n, (heading, _)) in enumerate(zip(items, ALICE)):
        links = ''
        if i > 0:
            links += ' /Prev %d 0 R' % items[i - 1]
        if i < len(items) - 1:
            links += ' /Next %d 0 R' % items[i + 1]
        pdf.set(n, '<< /Title %s /Parent %d 0 R /Dest [%d 0 R /XYZ 0 792 0]%s >>'
                % (lit(heading), outlines, kids[i], links))
    pdf.set(outlines, '<< /Type /Outlines /First %d 0 R /Last %d 0 R /Count %d >>'
            % (items[0], items[-1], len(items)))
    pdf.set(catalog, '<< /Type /Catalog /Pages %d 0 R /Outlines %d 0 R /PageMode /UseOutlines >>'
            % (pages, outlines))
    info = pdf.add("<< /Title (Alice's Adventures in Wonderland \\(excerpt\\)) /Author (Lewis Carroll) "
                   "/Producer (qingjian e2e fixtures) /CreationDate (D:20261209000000Z) >>")
    pdf.write(path, catalog, info)


W, H, PER, LH, TOP, BOTTOM = 874, 1240, 25, 48, 110, 1240 - 130


def scan_lines(paras):
    """Lays the paragraphs out as (text, gap-after) lines, 25 characters per line."""
    lines = []
    for para in paras:
        text = '\u3000\u3000' + para
        chunks = [text[k:k + PER] for k in range(0, len(text), PER)]
        lines += [(c, i == len(chunks) - 1) for i, c in enumerate(chunks)]
    return lines


def scan_pages(lines):
    """Greyscale 'scans' (A5 at 150 dpi, paper tone, slight tilt) of the laid-out lines."""
    f = ImageFont.truetype(SERIF, 30)
    title = ImageFont.truetype(SERIF, 44)
    pages, i, n = [], 0, 0
    while i < len(lines):
        n += 1
        img = Image.new('L', (W, H), 236)
        d = ImageDraw.Draw(img)
        y = TOP
        if n == 1:
            d.text((W // 2, y), '背影', font=title, fill=30, anchor='mt')
            y += 110
        while i < len(lines) and y + LH <= BOTTOM:
            text, end_para = lines[i]
            d.text((90, y), text, font=f, fill=38)
            y += LH + (12 if end_para else 0)
            i += 1
        d.text((W // 2, H - 80), str(n), font=f, fill=90, anchor='mt')
        pages.append(img.rotate(0.4, resample=Image.BICUBIC, fillcolor=236))
    return pages


def scan_pdf(path):
    txt = open(os.path.join(ROOT, 'examples', 'library', '小说', '《背影》朱自清.txt'), encoding='utf-8').read()
    paras = [p.strip() for p in txt.split('\n') if p.strip()][1:6]
    pdf = PDF()
    catalog = pdf.reserve()
    pages = pdf.reserve()
    kids = []
    for img in scan_pages(scan_lines(paras)):
        buf = io.BytesIO()
        img.save(buf, 'JPEG2000', irreversible=True, quality_mode='rates', quality_layers=[24])
        data = buf.getvalue()
        xo = pdf.stream(data, '/Type /XObject /Subtype /Image /Width %d /Height %d /Filter /JPXDecode'
                        % img.size)
        # A5 at 150 dpi → 419.5 × 595.3 pt
        content = pdf.stream(b'q 419.5 0 0 595.3 0 0 cm /Im0 Do Q')
        kids.append(pdf.add('<< /Type /Page /Parent %d 0 R /MediaBox [0 0 419.5 595.3] /Contents %d 0 R '
                            '/Resources << /XObject << /Im0 %d 0 R >> >> >>' % (pages, content, xo)))
    pages_tree(pdf, pages, kids)
    pdf.set(catalog, '<< /Type /Catalog /Pages %d 0 R >>' % pages)
    info = pdf.add('<< /Title %s /Author %s /Producer (qingjian e2e fixtures) >>'
                   % (utf16('背影（扫描版）'), utf16('朱自清')))
    pdf.write(path, catalog, info)


# ---------------------------------------------------------------- CBR

def cbr(path):
    spec = importlib.util.spec_from_file_location(
        'rargen', os.path.join(ROOT, 'server', 'internal', 'archive', 'testdata', 'gen.py'))
    rargen = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(rargen)
    src = os.path.join(ROOT, 'examples', 'library', '漫画', '星海拾荒者 第7话.cbz')
    files = []
    with zipfile.ZipFile(src) as z:
        for name in sorted(z.namelist()):
            data = z.read(name)
            if name == 'ComicInfo.xml':
                data = data.replace('<Series>星海拾荒者</Series>'.encode(), '<Series>星海拾荒者（RAR）</Series>'.encode())
            files.append((name, data))
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'wb') as f:
        f.write(rargen.rar5(files))
    print('wrote', os.path.relpath(path, ROOT), os.path.getsize(path), 'bytes')


# ---------------------------------------------------------------- 听书 edge EPUB

EDGE_PNG = bytes.fromhex('89504e470d0a1a0a0000000d4948445200000001000000010806000000'
                         '1f15c4890000000d49444154789c6360000002000001e221bc330000000049454e44ae426082')


def edge_text(n):
    """`n` characters of plain Chinese with no punctuation at all (written for this fixture)."""
    words = ('清晨的河面上起了薄雾远处的石桥只露出半个弯弯的影子撑船的老人一边摇橹一边哼着听不清的小调'
             '岸边的柳树刚刚抽出新芽风一吹就轻轻摆动孩子们背着书包从桥上跑过去笑声落进水里很快就散开了')
    return (words * (n // len(words) + 1))[:n]


def edge_epub(path):
    xhtml = lambda title, body: (
        '<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n'
        '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="zh-CN" xml:lang="zh-CN">'
        f'<head><title>{title}</title></head><body>{body}</body></html>')
    chapters = [
        ('c1', '第一章 长段', '<h1>第一章 长段</h1>'
         f'<p>{edge_text(1500)}</p>'
         # A sentence across inline elements, still without punctuation.
         f'<p>{edge_text(90)}<span>{edge_text(120)}</span><em>{edge_text(80)}</em><a href="#x">{edge_text(60)}</a>{edge_text(50)}</p>'),
        ('c2', '第二章 空章', ''),
        ('c3', '第三章 插图', '<div><img src="dot.png" alt=""/></div>'),
        ('c4', '第四章 特殊字符', '<h1>第四章 特殊字符</h1>'
         '<p>他\u200b说\u200b话\u200b了\u200b没\u200b有\u200b人\u200b听\u200b见。</p>'
         '<p>\u3000\u3000风起的时候\u00a0\u00a0我们还在路上\u2003\u2003没有回头。</p>'
         '<p>今天很开心😀🎉👍我们一起去公园吧😀😀😀</p>'
         '<p>' + '0123456789' * 8 + '</p>'
         '<p>' + 'the quick brown fox jumps over the lazy dog and keeps on running ' * 4 + '</p>'
         '<p>请访问 https://example.com/qingjian/listen/edge?case=url&amp;n=1234567890 查看说明。</p>'
         '<p>※※※◆◆◆＊＊＊</p>'
         '<p>—— …… ——</p>'
         '<p><ruby>漢<rt>hàn</rt></ruby><ruby>字<rt>zì</rt></ruby>有注音也能读。</p>'
         '<p>ㄅㄆㄇㄈ ㄉㄊㄋㄌ</p>'
         '<p>𠀀𠀁𪚥𫝀这些字很少见。</p>'
         '<p>Ⅰ Ⅱ Ⅲ ①②③</p>'),
        ('c5', '第五章 竖排', '<h1>第五章 竖排</h1>'
         '<div style="writing-mode: vertical-rl; height: 12em">竖排的一行字从上往下读。</div>'
         '<p>到这里就读完了。谢谢收听。</p>'),
    ]
    opf = ('<?xml version="1.0" encoding="utf-8"?>\n'
           '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id" xml:lang="zh-CN">'
           '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">'
           '<dc:identifier id="id">urn:uuid:5b1e0d8e-1e2a-4c3b-9f00-20261213edge</dc:identifier>'
           '<dc:title>听书边界 Edge</dc:title><dc:creator>青简测试</dc:creator><dc:language>zh-CN</dc:language>'
           '<meta property="dcterms:modified">2026-12-13T00:00:00Z</meta></metadata><manifest>'
           '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>'
           '<item id="dot" href="dot.png" media-type="image/png"/>'
           + ''.join(f'<item id="{c}" href="{c}.xhtml" media-type="application/xhtml+xml"/>' for c, _, _ in chapters)
           + '</manifest><spine>' + ''.join(f'<itemref idref="{c}"/>' for c, _, _ in chapters) + '</spine></package>')
    nav = xhtml('目录', '<nav epub:type="toc"><ol>'
                + ''.join(f'<li><a href="{c}.xhtml">{t}</a></li>' for c, t, _ in chapters) + '</ol></nav>')
    os.makedirs(os.path.dirname(path), exist_ok=True)
    at = lambda name: zipfile.ZipInfo(name, date_time=(2026, 12, 13, 0, 0, 0))  # reproducible
    with zipfile.ZipFile(path, 'w') as z:
        z.writestr(at('mimetype'), 'application/epub+zip', compress_type=zipfile.ZIP_STORED)
        z.writestr(at('META-INF/container.xml'),
                   '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">'
                   '<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>'
                   '</rootfiles></container>', compress_type=zipfile.ZIP_DEFLATED)
        z.writestr(at('OEBPS/content.opf'), opf, compress_type=zipfile.ZIP_DEFLATED)
        z.writestr(at('OEBPS/nav.xhtml'), nav, compress_type=zipfile.ZIP_DEFLATED)
        z.writestr(at('OEBPS/dot.png'), EDGE_PNG)
        for c, t, body in chapters:
            z.writestr(at(f'OEBPS/{c}.xhtml'), xhtml(t, body), compress_type=zipfile.ZIP_DEFLATED)
    print('wrote', os.path.relpath(path, ROOT), os.path.getsize(path), 'bytes')


if __name__ == '__main__':
    text_pdf(os.path.join(OUT, '文档', 'Alice (excerpt).pdf'))
    scan_pdf(os.path.join(OUT, '文档', '背影（扫描版）.pdf'))
    cbr(os.path.join(OUT, '漫画', '星海拾荒者 第7话.cbr'))
    edge_epub(os.path.join(HERE, 'listen', '听书边界样张.epub'))
