"""Erzeugt die App-Icons (benoetigt Pillow). Aufruf: python tools/make_icons.py"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

S = 1024
out = Path(__file__).resolve().parent.parent / "web" / "icons"
out.mkdir(parents=True, exist_ok=True)

img = Image.new("RGB", (S, S))
px = img.load()
for y in range(S):  # diagonaler Verlauf
    for x in range(S):
        t = (x + y) / (2 * S)
        px[x, y] = (int(13 + 20 * t), int(19 + 26 * t), int(40 + 60 * t))

glow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
g = ImageDraw.Draw(glow)
g.rounded_rectangle((232, 262, 792, 642), 56, outline=(79, 209, 255, 255), width=70)
glow = glow.filter(ImageFilter.GaussianBlur(40))
img.paste(glow, (0, 0), glow)

d = ImageDraw.Draw(img)
d.rounded_rectangle((232, 262, 792, 642), 56, outline=(79, 209, 255), width=44)  # Bildschirm
d.rounded_rectangle((300, 330, 724, 574), 24, fill=(22, 40, 78))
d.line((512, 642, 512, 742), fill=(79, 209, 255), width=44)  # Fuss
d.rounded_rectangle((372, 730, 652, 774), 22, fill=(79, 209, 255))
d.polygon([(400, 520), (470, 400), (520, 470), (570, 420), (624, 520)], fill=(124, 92, 255))

for size in (180, 192, 512):
    img.resize((size, size), Image.LANCZOS).save(out / f"icon-{size}.png", optimize=True)
print("Icons erstellt in", out)
