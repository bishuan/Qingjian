#!/usr/bin/env python3
"""Desktop app icons (apps/desktop/build/) from the brand masters in assets/brand/.

  appicon.png   512² rounded icon: window / taskbar icon (embedded in the binary)
  qingjian.png  256² rounded icon for the Linux .desktop entry (hicolor theme)
  icon.ico      Windows executable icon (16–256)
  icon.icns     macOS app bundle icon (the rounded art inside Apple's 824/1024 grid)

Run after changing assets/brand: python3 scripts/desktop-icons.py (needs Pillow).
"""
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
BRAND = ROOT / "assets/brand"
OUT = ROOT / "apps/desktop/build"


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    rounded = Image.open(BRAND / "icon-rounded-1024.png").convert("RGBA")
    rounded.resize((512, 512), Image.LANCZOS).save(OUT / "appicon.png", optimize=True)
    rounded.resize((256, 256), Image.LANCZOS).save(OUT / "qingjian.png", optimize=True)
    rounded.save(OUT / "icon.ico", sizes=[(s, s) for s in (16, 24, 32, 48, 64, 128, 256)])
    # macOS: the artwork sits in an 824² square centred on a 1024² canvas.
    mac = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0))
    mac.alpha_composite(rounded.resize((824, 824), Image.LANCZOS), (100, 100))
    mac.save(OUT / "icon.icns", sizes=[(s, s) for s in (16, 32, 64, 128, 256, 512, 1024)])
    for f in ("appicon.png", "qingjian.png", "icon.ico", "icon.icns"):
        print(OUT / f, (OUT / f).stat().st_size)


if __name__ == "__main__":
    main()
