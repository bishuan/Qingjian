#!/usr/bin/env python3
"""Builds examples/library (run from the repo root: python3 examples/tools/build_examples.py).

Texts: public-domain works by 鲁迅 (1881–1936) and 朱自清 (1898–1948), taken
from Chinese Wikisource (zh.wikisource.org, simplified-script rendering).
Comics: the original sample art from the design prototype (proto/comic,
AI-generated, no dialogue); dialogue bubbles are drawn here from the
prototype's script. Covers are generated with Noto Serif / Sans CJK (OFL).

Requires: Pillow, network access to zh.wikisource.org, Noto CJK fonts and the
prototype images (pass --proto <dir>, default ../../proto relative to repo).
"""
import argparse, html, io, json, os, re, sys, urllib.parse, urllib.request, zipfile
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT = os.path.join(ROOT, 'examples', 'library')
FONT_SERIF = '/home/sandbox/.fonts/NotoSerifCJKsc-SemiBold.otf'
FONT_SANS = '/home/sandbox/.fonts/NotoSansCJKsc-Bold.otf'
FONT_SANS_R = '/home/sandbox/.fonts/NotoSansCJKsc-Regular.otf'
UA = {'User-Agent': 'Mozilla/5.0 qingjian-example-builder'}


def font(path, size):
    for p in (path, FONT_SANS_R, '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc'):
        if os.path.exists(p):
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()


def wikisource(title, cache='/tmp/lx'):
    os.makedirs(cache, exist_ok=True)
    path = os.path.join(cache, title + '.full.html')
    if not os.path.exists(path):
        url = 'https://zh.wikisource.org/zh-hans/' + urllib.parse.quote(title)
        with urllib.request.urlopen(urllib.request.Request(url, headers=UA)) as r:
            open(path, 'wb').write(r.read())
    s = open(path, encoding='utf-8').read()
    body = s[s.index('mw-parser-output'):]
    out = []
    for p in re.findall(r'<p>(.*?)</p>', body, re.S):
        x = re.sub(r'<sup.*?</sup>', '', p, flags=re.S)
        x = html.unescape(re.sub(r'<[^>]+>', '', x)).replace('\u200b', '').strip()
        if not x:
            continue
        if x.startswith(('《鲁迅全集》', '鲁迅《', 'Public domain', '本作品')) or '纪念委员会' in x:
            break
        out.append(x)
    return out


def cover(title, author, bg, fg, sub=''):
    W, H = 600, 900
    im = Image.new('RGB', (W, H), bg)
    d = ImageDraw.Draw(im)
    # spine shadow and a thin frame, echoing the prototype's covers
    for i in range(48):
        a = int(70 * (1 - i / 48))
        d.line([(i, 0), (i, H)], fill=tuple(max(0, c - a // 2) for c in bg))
    d.rectangle([66, 54, W - 42, H - 54], outline=fg, width=2)
    ft = font(FONT_SERIF, 92)
    y = 150
    for ch in title:
        if ch in '（）':
            continue
        d.text((W - 170, y), ch, font=ft, fill=fg, anchor='mt')
        y += 104
    if sub:
        fs = font(FONT_SERIF, 30)
        y2 = 170
        for ch in sub:
            d.text((W - 270, y2), ch, font=fs, fill=fg, anchor='mt')
            y2 += 38
    fa = font(FONT_SERIF, 34)
    d.text((110, H - 130), author, font=fa, fill=fg)
    d.text((110, H - 86), '青简 · 示例书库', font=font(FONT_SANS_R, 20), fill=fg)
    buf = io.BytesIO()
    im.save(buf, 'JPEG', quality=88)
    return buf.getvalue()


def xhtml(title, body):
    return f'''<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="zh-CN" xml:lang="zh-CN">
<head><meta charset="UTF-8"/><title>{html.escape(title)}</title><link rel="stylesheet" type="text/css" href="../style.css"/></head>
<body>
{body}
</body>
</html>
'''


def epub(path, title, author, chapters, cover_jpg, subjects, ident, description):
    zf = zipfile.ZipFile(path, 'w')
    zf.writestr(zipfile.ZipInfo('mimetype'), 'application/epub+zip', compress_type=zipfile.ZIP_STORED)
    def put(n, s):
        zf.writestr(n, s, compress_type=zipfile.ZIP_DEFLATED)
    put('META-INF/container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>')
    put('OEBPS/style.css', 'h2{text-align:center;margin:1em 0 1.5em}p{text-indent:2em;margin:0 0 .6em;text-align:justify}.note{color:#777;font-size:.9em}\n')
    put('OEBPS/images/cover.jpg', cover_jpg)
    put('OEBPS/text/cover.xhtml', xhtml(title, f'<div style="text-align:center"><img src="../images/cover.jpg" alt="{html.escape(title)}" style="max-width:100%"/></div>'))
    manifest = ['<item id="css" href="style.css" media-type="text/css"/>',
                '<item id="cover-image" href="images/cover.jpg" media-type="image/jpeg" properties="cover-image"/>',
                '<item id="cover" href="text/cover.xhtml" media-type="application/xhtml+xml"/>',
                '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
                '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>']
    spine = ['<itemref idref="cover" linear="no"/>']
    nav, ncx = [], []
    for i, (ct, paras) in enumerate(chapters):
        n = f'text/c{i:02d}.xhtml'
        body = f'<h2>{html.escape(ct)}</h2>\n' + '\n'.join(f'<p>{html.escape(p)}</p>' for p in paras)
        put('OEBPS/' + n, xhtml(ct, body))
        manifest.append(f'<item id="c{i:02d}" href="{n}" media-type="application/xhtml+xml"/>')
        spine.append(f'<itemref idref="c{i:02d}"/>')
        nav.append(f'<li><a href="{n}">{html.escape(ct)}</a></li>')
        ncx.append(f'<navPoint id="n{i}" playOrder="{i+1}"><navLabel><text>{html.escape(ct)}</text></navLabel><content src="{n}"/></navPoint>')
    put('OEBPS/nav.xhtml', '<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="zh-CN"><head><meta charset="UTF-8"/><title>目录</title></head><body><nav epub:type="toc" id="toc"><h1>目录</h1><ol>' + ''.join(nav) + '</ol></nav></body></html>')
    put('OEBPS/toc.ncx', f'<?xml version="1.0" encoding="UTF-8"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head><meta name="dtb:uid" content="{ident}"/></head><docTitle><text>{html.escape(title)}</text></docTitle><navMap>' + ''.join(ncx) + '</navMap></ncx>')
    subj = ''.join(f'<dc:subject>{html.escape(s)}</dc:subject>' for s in subjects)
    put('OEBPS/content.opf', f'''<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="zh-CN">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="bookid">{ident}</dc:identifier>
<dc:title>{html.escape(title)}</dc:title>
<dc:creator>{html.escape(author)}</dc:creator>
<dc:language>zh-CN</dc:language>
<dc:publisher>青简示例书库（公版，来源：中文维基文库）</dc:publisher>
<dc:description>{html.escape(description)}</dc:description>
<dc:rights>Public domain</dc:rights>
{subj}
<meta name="cover" content="cover-image"/>
<meta property="dcterms:modified">2026-12-09T00:00:00Z</meta>
</metadata>
<manifest>
{chr(10).join(manifest)}
</manifest>
<spine toc="ncx">
{chr(10).join(spine)}
</spine>
</package>''')
    zf.close()


# ---------------- comics ----------------
NO_LINE_START = set('，。！？、；：…—）」』”’,.!?')


def wrap(d, text, f, max_w):
    lines, cur = [], ''
    for ch in text:
        if d.textlength(cur + ch, font=f) > max_w and cur and ch not in NO_LINE_START:
            lines.append(cur)
            cur = ch
        else:
            cur += ch
    if cur:
        lines.append(cur)
    return lines


def wrap_words(d, text, f, max_w):
    if ' ' not in text:
        return wrap(d, text, f, max_w)
    lines, cur = [], ''
    for w in text.split(' '):
        t = (cur + ' ' + w).strip()
        if d.textlength(t, font=f) > max_w and cur:
            lines.append(cur)
            cur = w
        else:
            cur = t
    if cur:
        lines.append(cur)
    return lines


def bubbles(img, bubs, style):
    im = img.convert('RGB')
    W, H = im.size
    d = ImageDraw.Draw(im)
    for b in bubs:
        x, y, w = b['x'] / 100 * W, b['y'] / 100 * H, b['w'] / 100 * W
        text = b['o']
        vertical, narr = b.get('v'), b.get('n')
        size = int(W * (0.029 if vertical else 0.0275 if style != 'webtoon' else 0.04))
        f = font(FONT_SANS if style != 'webtoon' else FONT_SANS_R, size)
        pad = size * 0.8
        if vertical:
            h = b['h'] / 100 * H
            per_col = max(1, int((h - 2 * pad) // (size * 1.08)))
            cols = [text[i:i + per_col] for i in range(0, len(text), per_col)]
            box = [x, y, x + w, y + h]
        else:
            lines = wrap_words(d, text, f, w - 2 * pad)
            h = len(lines) * size * 1.35 + 2 * pad
            box = [x, y, x + w, y + h]
        fill = (251, 251, 248) if narr else (255, 255, 255)
        if style == 'color' and narr:
            fill = (246, 231, 180)
        if style == 'webtoon':
            fill = (255, 255, 255) if not narr else (255, 255, 255)
            r = int(size * 0.9)
            d.rounded_rectangle(box, radius=r if not narr else int(size * 0.3), fill=fill)
        elif narr:
            d.rectangle(box, fill=fill, outline=(17, 17, 17), width=3)
        else:
            d.ellipse([box[0] - w * 0.08, box[1] - (h * 0.06), box[2] + w * 0.08, box[3] + h * 0.06], fill=fill, outline=(17, 17, 17), width=3)
        if vertical:
            cx = box[2] - pad - size / 2
            for col in cols:
                cy = box[1] + pad
                for ch in col:
                    if ch in '…—':
                        d.text((cx, cy + size / 2), '︙' if ch == '…' else '︱', font=f, fill=(17, 17, 17), anchor='mm')
                    else:
                        d.text((cx, cy + size / 2), ch, font=f, fill=(17, 17, 17), anchor='mm')
                    cy += size * 1.08
                cx -= size * 1.25
        else:
            ty = box[1] + pad
            for ln in lines:
                d.text(((box[0] + box[2]) / 2, ty + size * 0.6), ln, font=f, fill=(17, 17, 17), anchor='mm')
                ty += size * 1.35
    return im


def jpg(im, q=86):
    buf = io.BytesIO()
    im.convert('RGB').save(buf, 'JPEG', quality=q, optimize=True)
    return buf.getvalue()


def comicinfo(**kw):
    parts = ''.join(f'<{k}>{html.escape(str(v))}</{k}>' for k, v in kw.items() if k != 'Pages')
    pages = kw.get('Pages', '')
    return f'<?xml version="1.0" encoding="utf-8"?>\n<ComicInfo xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema">{parts}{pages}</ComicInfo>\n'


def cbz(path, files):
    with zipfile.ZipFile(path, 'w', compression=zipfile.ZIP_STORED) as z:
        for n, data in files:
            z.writestr(n, data)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--proto', default=os.path.join(ROOT, '..', '..', 'proto'))
    a = ap.parse_args()
    comic_dir = os.path.join(a.proto, 'comic')
    os.makedirs(os.path.join(OUT, '小说'), exist_ok=True)
    os.makedirs(os.path.join(OUT, '漫画'), exist_ok=True)

    chapters = [(t, wikisource(src)) for t, src in [('狂人日记', '狂人日記'), ('孔乙己', '孔乙己'), ('故乡', '故鄉')]]
    for t, p in chapters:
        assert len(p) > 10, (t, len(p))
    epub(os.path.join(OUT, '小说', '呐喊（选）.epub'), '呐喊（选）', '鲁迅', chapters,
         cover('呐喊', '鲁迅', (29, 68, 52), (228, 205, 148), sub='选本'), ['小说', '中国现代文学'],
         'urn:qingjian:example:nahan', '鲁迅小说集《呐喊》选篇：狂人日记、孔乙己、故乡。公版文本，来自中文维基文库。')

    beiying = wikisource('背影')
    assert len(beiying) > 5
    with open(os.path.join(OUT, '小说', '《背影》朱自清.txt'), 'w', encoding='utf-8') as f:
        f.write('背影\n\n' + '\n\n'.join(beiying) + '\n')

    data = {
        'fox': [('cm_m1.jpg', [
            {'x': 9.5, 'y': 2, 'w': 10, 'h': 19, 'v': 1, 'n': 1, 'o': '海辺の町、夏の終わり。'},
            {'x': 49, 'y': 29, 'w': 11.5, 'h': 14.5, 'v': 1, 'o': 'えっ…火が勝手に！？'},
            {'x': 42, 'y': 60.5, 'w': 12.5, 'h': 15.5, 'v': 1, 'o': 'やっと来たね、灯守り。'},
            {'x': 9, 'y': 60.5, 'w': 15, 'h': 17, 'v': 1, 'o': 'き、きつねが…しゃべった！？'}]),
            ('cm_m2.jpg', [
                {'x': 65.5, 'y': 8, 'w': 9, 'h': 11, 'v': 1, 'o': 'こっちだよ！'},
                {'x': 9.5, 'y': 39.8, 'w': 8.5, 'h': 16, 'v': 1, 'n': 1, 'o': '鳥居の向こうは——'},
                {'x': 10, 'y': 66, 'w': 13, 'h': 15, 'v': 1, 'o': 'ここが…妖怪の夜市？'}])],
        'xinghai': [('cm_c1.jpg', [
            {'x': 5, 'y': 3, 'w': 30, 'n': 1, 'o': 'DAY 214. OUTER BELT.'},
            {'x': 5, 'y': 28.5, 'w': 33, 'o': 'A signal… from an empty sector?'},
            {'x': 58, 'y': 52.5, 'w': 36, 'o': "BEEP. It's not on any chart, Captain."},
            {'x': 5, 'y': 76.5, 'w': 38, 'n': 1, 'o': 'And it was calling her name.'}])],
        'yu': [('cm_w1.jpg', [
            {'x': 5, 'y': 2, 'w': 42, 'n': 1, 'o': '周四，晚上七点十分。下雨。'},
            {'x': 52, 'y': 35, 'w': 32, 'o': '她今天……还会来吗？'},
            {'x': 50, 'y': 64.5, 'w': 44, 'n': 1, 'o': '玻璃上，映出一把黄色的伞。'}]),
            ('cm_w2.jpg', [
                {'x': 6, 'y': 3, 'w': 26, 'o': '雨好大——'},
                {'x': 8, 'y': 36, 'w': 28, 'o': '……是你？'},
                {'x': 6, 'y': 68, 'w': 42, 'o': '上次的伞，谢谢你。这杯我请。'}])],
    }
    page = lambda name, bubs, style: bubbles(Image.open(os.path.join(comic_dir, name)), bubs, style)
    cov = lambda name: Image.open(os.path.join(comic_dir, name))
    front = '<Pages><Page Image="0" Type="FrontCover"/></Pages>'

    # 狐灯夜行: Japanese manga, read right-to-left (ComicInfo Manga=YesAndRightToLeft)
    fox = [page(n, b, 'manga') for n, b in data['fox']]
    cbz(os.path.join(OUT, '漫画', '狐灯夜行 第3话.cbz'), [
        ('ComicInfo.xml', comicinfo(Title='鸟居的另一边', Series='狐灯夜行', Number=3, Writer='青简示例', Penciller='青简示例（AI 生成画面）',
                                     Genre='奇幻, 日常', LanguageISO='ja', Manga='YesAndRightToLeft', PageCount=3,
                                     Summary='原创示例漫画：海边小镇的夏末，少女跟着会说话的狐狸穿过鸟居。', Pages=front)),
        ('000_cover.jpg', jpg(cov('cm_cov_fox.jpg'))),
        ('001.jpg', jpg(fox[0])), ('002.jpg', jpg(fox[1])),
    ])
    # 星海拾荒者: western colour comic, left-to-right
    xh = [page(n, b, 'color') for n, b in data['xinghai']]
    cbz(os.path.join(OUT, '漫画', '星海拾荒者 第7话.cbz'), [
        ('ComicInfo.xml', comicinfo(Title='无名信号', Series='星海拾荒者', Number=7, Writer='青简示例', Genre='科幻', LanguageISO='en',
                                     Manga='No', PageCount=2, Summary='原创示例漫画：外环带的拾荒者收到一段来自空白星区的信号。', Pages=front)),
        ('000_cover.jpg', jpg(cov('cm_cov_space.jpg'))), ('001.jpg', jpg(xh[0])),
    ])
    # 雨停之前: vertical webtoon — the two pages are stitched into one tall strip (ratio > 2.5)
    w1, w2 = [page(n, b, 'webtoon') for n, b in data['yu']]
    strip = Image.new('RGB', (w1.width, w1.height + w2.height), 'white')
    strip.paste(w1, (0, 0))
    strip.paste(w2, (0, w1.height))
    half = strip.height // 2
    cbz(os.path.join(OUT, '漫画', '雨停之前 第12话.cbz'), [
        ('ComicInfo.xml', comicinfo(Title='黄伞', Series='雨停之前', Number=12, Writer='青简示例', Genre='爱情, 日常', LanguageISO='zh',
                                     Manga='No', PageCount=2, Summary='原创示例条漫：每个下雨的周四，他都坐在靠窗的位置等。', Pages=front)),
        ('000_cover.jpg', jpg(cov('cm_cov_rain.jpg'))), ('001.jpg', jpg(strip)),
    ])
    print('examples written to', OUT)


if __name__ == '__main__':
    main()
