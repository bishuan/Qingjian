#!/usr/bin/env python3
"""Regenerate 青简 app icons from the brand masters in assets/brand/.

  python3 scripts/brand-icons.py                     # web icons from the masters
  python3 scripts/brand-icons.py --derive SRC.png    # rebuild the masters first

Masters (assets/brand/):
  icon-1024.png           full-bleed square (iOS / App Store / desktop; the OS masks it)
  icon-rounded-1024.png   rounded square with transparent corners (PWA "any", README)
  icon-maskable-1024.png  art scaled into the 80% safe zone (PWA "maskable")
  icon-rounded-256.png    small rounded copy for the README
  mark.svg                simplified brush + open book mark for ≤ 32px (favicon, sidebar)

--derive takes the 1024² concept render (squircle roughly at 123..901 on a light
backdrop), crops the squircle, fits a smooth quadratic colour field to its inner
band and uses it to fill the corners, so the result is a clean full-bleed square.
Needs Pillow (+ numpy for --derive, + python playwright/chromium for the mark PNGs).
"""
import argparse
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
BRAND = ROOT / "assets/brand"
PUBLIC = ROOT / "apps/web/public"
SRC_ASSETS = ROOT / "apps/web/src/assets/brand"


def derive(src: Path) -> None:
    import numpy as np

    a = np.asarray(Image.open(src).convert("RGB")).astype(float)
    x0, x1, y0 = 123, 901, 127
    crop = a[y0 : y0 + (x1 - x0), x0:x1]
    n = crop.shape[0]
    yy, xx = np.mgrid[0:n, 0:n] / n
    d = np.minimum.reduce([xx, yy, 1 - xx, 1 - yy])
    r = 0.24
    cx, cy = np.clip(xx, r, 1 - r), np.clip(yy, r, 1 - r)
    inside = ((xx - cx) ** 2 + (yy - cy) ** 2) <= (r - 0.025) ** 2
    band = inside & (d > 0.035) & (d < 0.12)
    X = np.stack([np.ones_like(xx), xx, yy, xx * xx, yy * yy, xx * yy], -1)
    field = np.zeros_like(crop)
    for c in range(3):
        coef, *_ = np.linalg.lstsq(X[band], crop[..., c][band], rcond=None)
        field[..., c] = X @ coef
    m = Image.fromarray((inside * 255).astype("uint8")).filter(ImageFilter.MinFilter(11))
    m = np.asarray(m.filter(ImageFilter.GaussianBlur(8))) / 255.0
    full = crop * m[..., None] + field * (1 - m[..., None])
    big = Image.fromarray(np.clip(full, 0, 255).astype("uint8")).resize((1024, 1024), Image.LANCZOS)
    big.save(BRAND / "icon-1024.png")

    def up(arr, size, resample=Image.BICUBIC):
        return np.stack(
            [np.asarray(Image.fromarray(arr[..., c].astype("float32"), "F").resize((size, size), resample)) for c in range(3)],
            -1,
        )

    # maskable: move only the art (its difference from the colour field) into the safe zone
    f1024 = up(field, 1024)
    res = np.asarray(big).astype(float) - f1024
    s = int(1024 * 0.80)
    o = (1024 - s) // 2
    out = f1024.copy()
    out[o : o + s, o : o + s] += up(res, s, Image.LANCZOS)
    Image.fromarray(np.clip(out, 0, 255).astype("uint8")).save(BRAND / "icon-maskable-1024.png")

    mask = Image.new("L", (4096, 4096), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, 4095, 4095), radius=int(4096 * 0.225), fill=255)
    rounded = big.convert("RGBA")
    rounded.putalpha(mask.resize((1024, 1024), Image.LANCZOS))
    rounded.save(BRAND / "icon-rounded-1024.png")


def render_mark(sizes):
    from playwright.sync_api import sync_playwright

    svg = (BRAND / "mark.svg").read_text()
    out = {}
    with sync_playwright() as p:
        b = p.chromium.launch()
        for s in sizes:
            pg = b.new_page(viewport={"width": s, "height": s})
            sized = svg.replace('width="64" height="64"', f'width="{s}" height="{s}"', 1)
            pg.set_content(f'<body style="margin:0;background:transparent">{sized}</body>')
            path = Path(f"/tmp/qj-mark-{s}.png")
            pg.screenshot(path=str(path), omit_background=True, clip={"x": 0, "y": 0, "width": s, "height": s})
            out[s] = Image.open(path).convert("RGBA")
        b.close()
    return out


def web() -> None:
    full = Image.open(BRAND / "icon-1024.png").convert("RGB")
    rounded = Image.open(BRAND / "icon-rounded-1024.png").convert("RGBA")
    maskable = Image.open(BRAND / "icon-maskable-1024.png").convert("RGB")
    full.resize((180, 180), Image.LANCZOS).save(PUBLIC / "apple-touch-icon.png", optimize=True)
    for s in (192, 512):
        rounded.resize((s, s), Image.LANCZOS).save(PUBLIC / f"icon-{s}.png", optimize=True)
    maskable.resize((512, 512), Image.LANCZOS).save(PUBLIC / "icon-maskable-512.png", optimize=True)
    SRC_ASSETS.mkdir(parents=True, exist_ok=True)
    rounded.resize((256, 256), Image.LANCZOS).save(SRC_ASSETS / "logo-256.png", optimize=True)
    rounded.resize((256, 256), Image.LANCZOS).save(BRAND / "icon-rounded-256.png", optimize=True)  # README

    marks = render_mark([16, 32, 48])
    marks[16].save(PUBLIC / "favicon-16.png", optimize=True)
    marks[32].save(PUBLIC / "favicon-32.png", optimize=True)
    marks[48].save(PUBLIC / "favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)], append_images=[marks[16], marks[32]])
    (PUBLIC / "favicon.svg").write_text((BRAND / "mark.svg").read_text())


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--derive", type=Path, help="rebuild the masters from a 1024² concept render")
    args = ap.parse_args()
    if args.derive:
        derive(args.derive)
    web()
    print("brand icons written to", PUBLIC.relative_to(ROOT), "and", SRC_ASSETS.relative_to(ROOT))
