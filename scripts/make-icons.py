"""Draw the PNG app icons (sound bars on a dark tile). Run: python scripts/make-icons.py"""
from pathlib import Path
from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent.parent / "icons"
BG, BAR = (9, 11, 16, 255), (245, 158, 11, 255)
BARS = [(118, 84), (186, 192), (238, 280), (306, 192), (374, 84)]  # x, height on a 512 grid


def draw(size, radius, scale=1.0):
    s = 4  # supersample for smooth edges
    big = size * s
    img = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([0, 0, big - 1, big - 1], radius=radius * big / 512, fill=BG)
    k = big / 512
    for x, h in BARS:
        cx = 256 + ((x + 18) - 256) * scale
        hh = h * scale
        w = 36 * scale
        d.rounded_rectangle([(cx - w / 2) * k, (256 - hh / 2) * k, (cx + w / 2) * k, (256 + hh / 2) * k],
                            radius=w / 2 * k, fill=BAR)
    return img.resize((size, size), Image.LANCZOS)


draw(192, 112).save(OUT / "icon-192.png")
draw(512, 112).save(OUT / "icon-512.png")
draw(512, 0, scale=0.72).save(OUT / "maskable-512.png")       # full bleed, art inside the safe zone
draw(180, 0).convert("RGB").save(OUT / "apple-touch-icon.png")  # iOS rounds the corners itself
print("icons written to", OUT)
