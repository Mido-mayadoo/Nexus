"""Draws the NEXUS app icon: four nodes joined into an N, on a deep slate tile. Outputs PNGs and a multi-size .ico."""
from PIL import Image, ImageDraw, ImageFilter
import os

S = 1024
def tile():
    img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    # vertical slate gradient inside a rounded square
    grad = Image.new('RGBA', (S, S))
    gd = ImageDraw.Draw(grad)
    top, bot = (26, 36, 48), (12, 17, 23)
    for y in range(S):
        t = y / (S - 1)
        gd.line([(0, y), (S, y)], fill=tuple(int(top[i] + (bot[i] - top[i]) * t) for i in range(3)) + (255,))
    mask = Image.new('L', (S, S), 0)
    ImageDraw.Draw(mask).rounded_rectangle([40, 40, S - 40, S - 40], radius=230, fill=255)
    img.paste(grad, (0, 0), mask)
    d = ImageDraw.Draw(img)
    accent = (45, 212, 191, 255)
    # nodes
    pts = {'bl': (330, 700), 'tl': (330, 324), 'br': (694, 700), 'tr': (694, 324)}
    w = 64
    d.line([pts['bl'], pts['tl']], fill=accent, width=w)
    d.line([pts['tl'], pts['br']], fill=accent, width=w)
    d.line([pts['br'], pts['tr']], fill=accent, width=w)
    for k, (x, y) in pts.items():
        r = 74
        d.ellipse([x - r, y - r, x + r, y + r], fill=(18, 24, 31, 255))
        r2 = 52
        d.ellipse([x - r2, y - r2, x + r2, y + r2], fill=accent if k in ('tl', 'br') else (230, 236, 242, 255))
    # soft round caps at line ends are covered by the nodes; add a faint inner highlight line on the tile border
    ImageDraw.Draw(img).rounded_rectangle([40, 40, S - 40, S - 40], radius=230, outline=(255, 255, 255, 18), width=3)
    return img

os.makedirs('build', exist_ok=True)
base = tile()
base.resize((512, 512), Image.LANCZOS).save('build/icon.png')
base.resize((16, 16), Image.LANCZOS).save('build/tray.png')
base.resize((32, 32), Image.LANCZOS).save('build/tray@2x.png')
sizes = [(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (24, 24), (16, 16)]
base.resize((256, 256), Image.LANCZOS).save('build/icon.ico', sizes=sizes)
print('icons written')
