"""Draws Contesora Desk's icons: a fountain-pen nib.

The menu-bar icon is a template image (black on transparent; macOS tints it for
light and dark menu bars). The app icon is the same nib in ivory on the
product's burnt terracotta. Run from desk/: python3 scripts/make-icons.py
"""
import os
import subprocess
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSETS = os.path.join(HERE, 'assets')


def nib(draw, size, ink, cut, pad):
    """A nib pointing down: shoulders, a taper to the tip, the slit and its breather hole."""
    s = size
    left, right = s * pad, s * (1 - pad)
    top, tip = s * pad, s * (1 - pad * 0.6)
    mid = s / 2
    shoulder = top + (tip - top) * 0.30
    body = [
        (mid - (right - left) * 0.18, top),
        (mid + (right - left) * 0.18, top),
        (right - (right - left) * 0.06, shoulder),
        (mid + (right - left) * 0.05, tip - (tip - top) * 0.04),
        (mid, tip),
        (mid - (right - left) * 0.05, tip - (tip - top) * 0.04),
        (left + (right - left) * 0.06, shoulder),
    ]
    draw.polygon(body, fill=ink)
    hole_y = top + (tip - top) * 0.42
    r = (right - left) * 0.075
    draw.ellipse([mid - r, hole_y - r, mid + r, hole_y + r], fill=cut)
    w = max(1, (right - left) * 0.035)
    draw.rectangle([mid - w / 2, hole_y, mid + w / 2, tip], fill=cut)


def template(px, name):
    big = px * 8
    img = Image.new('RGBA', (big, big), (0, 0, 0, 0))
    nib(ImageDraw.Draw(img), big, (0, 0, 0, 255), (0, 0, 0, 0), 0.12)
    img.resize((px, px), Image.LANCZOS).save(os.path.join(ASSETS, name))


def app_icon():
    size = 1024
    img = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    # macOS app icon grid: an 824px rounded square centered on the 1024 canvas.
    inset = 100
    d.rounded_rectangle([inset, inset, size - inset, size - inset], radius=185, fill=(154, 52, 18, 255))
    nib_layer = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    nib(ImageDraw.Draw(nib_layer), size, (251, 250, 247, 255), (154, 52, 18, 255), 0.27)
    img.alpha_composite(nib_layer)
    iconset = os.path.join(ASSETS, 'icon.iconset')
    os.makedirs(iconset, exist_ok=True)
    for base in (16, 32, 128, 256, 512):
        for scale in (1, 2):
            px = base * scale
            suffix = '' if scale == 1 else '@2x'
            img.resize((px, px), Image.LANCZOS).save(os.path.join(iconset, f'icon_{base}x{base}{suffix}.png'))
    img.save(os.path.join(ASSETS, 'icon.png'))
    subprocess.run(['iconutil', '-c', 'icns', iconset, '-o', os.path.join(ASSETS, 'icon.icns')], check=True)


if __name__ == '__main__':
    template(18, 'trayTemplate.png')
    template(36, 'trayTemplate@2x.png')
    app_icon()
    print('icons written to', ASSETS)
