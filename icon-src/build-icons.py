#!/usr/bin/env python3
"""ZL-app-icoon (medewerkersapp): bouwt icon.svg en alle PNG's + favicon.ico.

Achtergrond: antraciet-oranje/magenta strepen zoals het Hornbach-patroon,
inclusief de 'waaier' van haaks geplaatste strepen rechtsonder (v4.2: teruggezet
uit het oude icoon van vóór v4, exact nagemeten: periode 106 px, streep 31 px,
grens van de waaier op x+y = 709).
Letters: 'ZL' in fonts/rubik-distressed.ttf, oranje #F99D27 met zwarte rand.

Gebruik: python3 icon-src/build-icons.py   (vereist fontTools, Pillow en Chrome)
"""
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.misc.transform import Transform
from fontTools.ttLib import TTFont
from PIL import Image

ROOT = Path(__file__).resolve().parent
REPO = ROOT.parent
ICONS = REPO / "icons"
SVG_PATH = ROOT / "icon.svg"
FONT = REPO / "fonts" / "rubik-distressed.ttf"

CANVAS = 512
BG = "#503D21"        # oranje streep (op antraciet), vlak
GAP = "#351D2E"       # magenta streep (op antraciet), vlak
ORANGE = "#F99D27"
OUTLINE = "#000000"
PERIOD = 106
GAP_START = 75        # streep loopt van 75 tot 106 binnen elke periode
FAN_EDGE = 709        # x+y waarboven de haakse waaier begint
STROKE = 36           # zichtbare zwarte rand = STROKE/2 = 18 px bij 512
INK_W = 349           # breedte van de oranje letters bij 512 px (zoals het v4-icoon)
INK_H = 205           # hoogte van de oranje letters bij 512 px
CENTER = (255.5, 254.5)

SIZES = {
    "icon-512.png": 512,
    "icon-192.png": 192,
    "icon-maskable-512.png": 512,
    "icon-maskable-192.png": 192,
    "apple-touch-icon.png": 180,
    "favicon-32.png": 32,
    "favicon-16.png": 16,
}


def letters(tracking):
    font = TTFont(FONT)
    gs = font.getGlyphSet()
    cmap = font.getBestCmap()
    parts, x, y_min, y_max = [], 0.0, 0.0, 0.0
    for i, ch in enumerate("ZL"):
        if i:
            x += tracking
        name = cmap[ord(ch)]
        adv, _ = font["hmtx"].metrics[name]
        bp = BoundsPen(gs)
        gs[name].draw(bp)
        x0, y0, x1, y1 = bp.bounds
        y_min, y_max = min(y_min, y0), max(y_max, y1)
        if i == 0:
            ink_x0 = x + x0
        ink_x1 = x + x1
        pen = SVGPathPen(gs)
        gs[name].draw(TransformPen(pen, Transform(1, 0, 0, 1, x, 0)))
        parts.append(pen.getCommands())
        x += adv
    font.close()
    return " ".join(parts), ink_x0, ink_x1, y_max, y_min


def band_up_clip(k):
    a, b = k * PERIOD + GAP_START, (k + 1) * PERIOD
    # polygon van de lijn x+y=a tot x+y=b over het hele vlak (ruim)
    return f"M{a + 1000} {-1000}L{b + 1000} {-1000}L{b - 1000} 1000L{a - 1000} 1000Z"


def band_down(k):
    # ↘-streep: x-y tussen a en b (a<b)
    a, b = k * PERIOD + GAP_START, (k + 1) * PERIOD
    return f"M{a - 1000} -1000L{b - 1000} -1000L{b + 1000} 1000L{a + 1000} 1000Z"


def build_svg():
    _d, a0, a1, cap, y_min = letters(0)
    scale = INK_H / (cap - y_min)
    tracking = (INK_W / scale - (a1 - a0)) / 1  # tracking-eenheden die de breedte aanvullen
    d, x0, x1, cap, y_min = letters(tracking)
    tf = (f"translate({CENTER[0]} {CENTER[1]}) scale({scale:.6f} {-scale:.6f}) "
          f"translate({-(x0 + x1) / 2:.2f} {-(y_min + cap) / 2:.2f})")
    up = "".join(band_up_clip(k) for k in range(-6, 12))
    down = "".join(band_down(k) for k in range(-12, 6))
    return f"""<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {CANVAS} {CANVAS}" width="{CANVAS}" height="{CANVAS}">
  <title>Zeiklijst Live</title>
  <defs>
    <clipPath id="links-boven"><path d="M0 0H{FAN_EDGE}L0 {FAN_EDGE}Z"/></clipPath>
    <clipPath id="waaier"><path d="M{FAN_EDGE} 0H{CANVAS}V{CANVAS}H0V{FAN_EDGE}Z"/></clipPath>
    <clipPath id="canvas"><rect width="{CANVAS}" height="{CANVAS}"/></clipPath>
  </defs>
  <g clip-path="url(#canvas)">
    <rect width="{CANVAS}" height="{CANVAS}" fill="{BG}"/>
    <g clip-path="url(#links-boven)"><path d="{up}" fill="{GAP}"/></g>
    <g clip-path="url(#waaier)"><path d="{down}" fill="{GAP}"/></g>
  </g>
  <g transform="{tf}">
    <path d="{d}" fill="{OUTLINE}" stroke="{OUTLINE}" stroke-width="{STROKE / scale:.3f}" stroke-linejoin="round" stroke-linecap="round"/>
    <path d="{d}" fill="{ORANGE}"/>
  </g>
</svg>
"""


def render(svg: Path, dest: Path, size: int):
    chrome = shutil.which("google-chrome") or shutil.which("chromium")
    if not chrome:
        sys.exit("Chrome nodig om de SVG te renderen")
    html = (f"<!DOCTYPE html><meta charset=utf-8><style>html,body{{margin:0;width:{size}px;height:{size}px;"
            f"overflow:hidden;background:#231F20}}img{{display:block;width:{size}px;height:{size}px}}</style>"
            f"<img src='{svg.name}' alt=''>")
    with tempfile.TemporaryDirectory() as tmp:
        t = Path(tmp)
        shutil.copy(svg, t / svg.name)
        (t / "i.html").write_text(html)
        shot = t / "s.png"
        subprocess.check_call([chrome, "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-sandbox",
                               "--force-device-scale-factor=1", f"--window-size={size},{size}",
                               f"--screenshot={shot}", f"file://{t / 'i.html'}"],
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        im = Image.open(shot).convert("RGB")
        if im.size != (size, size):
            im = im.resize((size, size), Image.Resampling.LANCZOS)
        im.save(dest, "PNG", optimize=True)


def main():
    SVG_PATH.write_text(build_svg(), encoding="utf-8")
    ICONS.mkdir(exist_ok=True)
    for name, size in SIZES.items():
        render(SVG_PATH, ICONS / name, size)
        print("geschreven", name, size)
    im32 = Image.open(ICONS / "favicon-32.png").convert("RGBA")
    im16 = Image.open(ICONS / "favicon-16.png").convert("RGBA")
    im32.save(REPO / "favicon.ico", format="ICO", sizes=[(32, 32), (16, 16)], append_images=[im16])
    # favicon-16 is alleen tussenproduct voor het .ico
    (ICONS / "favicon-16.png").unlink()
    print("geschreven favicon.ico")


if __name__ == "__main__":
    main()
