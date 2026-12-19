#!/usr/bin/env python3
"""Render the extension icons (PNG) and the editable SVG source.

Usage: python3 tools/render_icons.py
Outputs icons/icon{16,32,48,128}.png and icons/icon.svg next to the
extension manifest. Requires Pillow (pip install pillow).
"""
import os
from PIL import Image, ImageDraw, ImageFont

S, SS = 512, 4
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "icons")

def font(size):
    for path in ("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
                 "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"):
        if os.path.exists(path):
            return ImageFont.truetype(path, size)
    return ImageFont.load_default()

def base(color):
    im = Image.new("RGBA", (S * SS, S * SS), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([16 * SS, 16 * SS, 496 * SS, 496 * SS],
                        radius=104 * SS, fill=color)
    return im, d

def save(im, svg):
    os.makedirs(OUT, exist_ok=True)
    im = im.resize((S, S), Image.LANCZOS)
    for size in (16, 32, 48, 128):
        im.resize((size, size), Image.LANCZOS).save(
            os.path.join(OUT, f"icon{size}.png"))
    with open(os.path.join(OUT, "icon.svg"), "w", encoding="utf-8") as fh:
        fh.write(svg)
    print("Wrote icons to", OUT)

def main():
    # Purple rounded square (distinct from the other tools), white
    # { } brackets around a structured-data node graph.
    im, d = base((123, 31, 162, 255))
    f = font(300 * SS)
    d.text((92 * SS, 256 * SS), "{", font=f,
           fill=(255, 255, 255, 255), anchor="mm")
    d.text((420 * SS, 256 * SS), "}", font=f,
           fill=(255, 255, 255, 255), anchor="mm")
    pts = [(256, 170), (196, 256), (316, 256), (256, 342)]
    for a, b in [(0, 1), (0, 2), (1, 3), (2, 3), (1, 2)]:
        d.line([pts[a][0] * SS, pts[a][1] * SS,
                pts[b][0] * SS, pts[b][1] * SS],
               fill=(178, 223, 219, 255), width=16 * SS)
    for x, y in pts:
        d.ellipse([(x - 30) * SS, (y - 30) * SS, (x + 30) * SS, (y + 30) * SS],
                  fill=(52, 199, 123, 255), outline=(255, 255, 255, 255),
                  width=10 * SS)
    save(im, SVG)

SVG = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect x="16" y="16" width="480" height="480" rx="104" fill="#7b1fa2"/>
  <text x="92" y="356" font-family="Arial, sans-serif" font-size="300"
        font-weight="bold" fill="#ffffff" text-anchor="middle">{</text>
  <text x="420" y="356" font-family="Arial, sans-serif" font-size="300"
        font-weight="bold" fill="#ffffff" text-anchor="middle">}</text>
  <g stroke="#b2dfdb" stroke-width="16">
    <line x1="256" y1="170" x2="196" y2="256"/><line x1="256" y1="170" x2="316" y2="256"/>
    <line x1="196" y1="256" x2="256" y2="342"/><line x1="316" y1="256" x2="256" y2="342"/>
    <line x1="196" y1="256" x2="316" y2="256"/>
  </g>
  <g fill="#34c77b" stroke="#ffffff" stroke-width="10">
    <circle cx="256" cy="170" r="30"/><circle cx="196" cy="256" r="30"/>
    <circle cx="316" cy="256" r="30"/><circle cx="256" cy="342" r="30"/>
  </g>
</svg>
"""

if __name__ == "__main__":
    main()
