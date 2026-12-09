#!/usr/bin/env python3
"""Regenerates the comic archive fixtures in this directory.

There is no free RAR encoder, so RAR fixtures are written here directly in
the "store" (uncompressed) method of both RAR 1.5–4 and RAR 5, following the
format notes in RARLAB's technote.txt and the RAR 5.0 archive format page.
Compressed RAR decoding is covered by rar3-solid.rar / rar5-solid.rar from the
rarfile project (ISC licence, see README.md). The 7z fixture is written with
py7zr (LZMA2, solid).

Usage: pip install py7zr pillow && python3 gen.py
"""
import io
import os
import struct
import time
import zlib

from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
STAMP = time.mktime((2024, 1, 2, 3, 4, 6, 0, 0, -1))


def page(n, w=120, h=180, color=(40, 110, 100)):
    """A small PNG with the page number drawn on it."""
    img = Image.new('RGB', (w, h), color)
    d = ImageDraw.Draw(img)
    d.rectangle([6, 6, w - 7, h - 7], outline=(245, 240, 230), width=3)
    d.text((w // 2 - 8, h // 2 - 6), str(n), fill=(245, 240, 230))
    out = io.BytesIO()
    img.save(out, 'PNG', optimize=True)
    return out.getvalue()


COMICINFO = '''<?xml version="1.0" encoding="utf-8"?>
<ComicInfo><Series>Store Test</Series><Number>3</Number><Title>Pages</Title>
<Writer>Fixture</Writer><Manga>No</Manga></ComicInfo>'''.encode()


# ---- RAR 1.5–4 (store) ----

def dos_time(t):
    lt = time.localtime(t)
    return ((lt.tm_year - 1980) << 25) | (lt.tm_mon << 21) | (lt.tm_mday << 16) | \
        (lt.tm_hour << 11) | (lt.tm_min << 5) | (lt.tm_sec // 2)


def rar4_block(head_type, flags, body):
    size = 7 + len(body)
    head = struct.pack('<BHH', head_type, flags, size) + body
    return struct.pack('<H', zlib.crc32(head) & 0xFFFF) + head


def rar4(files):
    out = b'Rar!\x1a\x07\x00'
    out += rar4_block(0x73, 0, struct.pack('<HI', 0, 0))  # archive header
    for name, data in files:
        n = name.replace('/', '\\').encode('ascii')
        body = struct.pack('<IIBIIBBHI', len(data), len(data), 2, zlib.crc32(data),
                           dos_time(STAMP), 29, 0x30, len(n), 0x20) + n
        out += rar4_block(0x74, 0x8000, body) + data   # 0x8000: data follows
    out += rar4_block(0x7B, 0x4000, b'')               # end of archive
    return out


# ---- RAR 5 (store) ----

def vint(n):
    b = bytearray()
    while True:
        byte = n & 0x7F
        n >>= 7
        if n:
            b.append(byte | 0x80)
        else:
            b.append(byte)
            return bytes(b)


def rar5_header(htype, hflags, fields, data_size=None):
    body = vint(htype) + vint(hflags)
    if data_size is not None:
        body += vint(data_size)
    body += fields
    sized = vint(len(body)) + body
    return struct.pack('<I', zlib.crc32(sized)) + sized


def rar5(files):
    out = b'Rar!\x1a\x07\x01\x00'
    out += rar5_header(1, 0, vint(0))  # main archive header, no flags
    for name, data in files:
        n = name.encode('utf-8')
        fields = (vint(0x0002 | 0x0004)        # file flags: mtime, CRC32 present
                  + vint(len(data))             # unpacked size
                  + vint(0x20)                  # attributes
                  + struct.pack('<I', int(STAMP))
                  + struct.pack('<I', zlib.crc32(data))
                  + vint(0)                     # compression: version 0, store
                  + vint(0)                     # host OS: Windows
                  + vint(len(n)) + n)
        out += rar5_header(2, 0x0002, fields, data_size=len(data)) + data
    out += rar5_header(5, 0, vint(0))  # end of archive
    return out


def write(name, data):
    with open(os.path.join(HERE, name), 'wb') as f:
        f.write(data)
    print('wrote', name, len(data), 'bytes')


if __name__ == '__main__':
    # Natural order must put p2 before p10; ComicInfo sets the title.
    flat = [(f'pages/p{n}.png', page(n)) for n in (10, 1, 2, 9, 3)] + [('ComicInfo.xml', COMICINFO)]
    write('store-rar4.cbr', rar4(flat))
    # Two episodes as sub-folders with Chinese names; one tall page.
    eps = [('第1话/001.png', page(1)), ('第1话/002.png', page(2)),
           ('第2话/001.png', page(3, color=(150, 90, 60))), ('第2话/002.png', page(4, 120, 400))]
    write('store-rar5.cbr', rar5(eps))

    import py7zr
    p = os.path.join(HERE, 'solid.cb7')
    if os.path.exists(p):
        os.remove(p)
    with py7zr.SevenZipFile(p, 'w', filters=[{'id': py7zr.FILTER_LZMA2, 'preset': 9}]) as z:
        for n in (12, 1, 2, 11):
            z.writestr(page(n), f'Ch.{1 if n < 10 else 2}/img{n}.png')
    print('wrote solid.cb7', os.path.getsize(p), 'bytes')
