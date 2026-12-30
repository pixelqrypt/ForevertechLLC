#!/usr/bin/env python3
"""Make the logo and discovery PNG images that the Twitch console asks for.

The screenshot asset comes from a real render of panel.html. Use
render_screenshot.mjs for it (it needs Playwright + Chromium).

Run with Pillow installed:
  /tmp/pilvenv/bin/python twitch-extension/tools/make_assets.py
"""

from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "twitch-extension" / "assets"
FONTS = ROOT / "twitch-growth-os" / "public" / "fonts"
ORBITRON = str(FONTS / "Orbitron.ttf")
DEJAVU_BOLD = str(FONTS / "DejaVuSans-Bold.ttf")

# The bolt from panel.html / panel.css (24 x 24 box).
BOLT = [(13.4, 1.8), (4.2, 13.5), (10.1, 13.5), (8.9, 22.2), (18.2, 9.8), (12.2, 9.8)]

ACCENT = (255, 74, 51)
ACCENT_HOT = (255, 122, 89)
INK = (247, 244, 242)
MUTED = (185, 178, 185)
SOFT = (214, 207, 213)


def font(path, size):
    return ImageFont.truetype(path, int(round(size)))


def lerp(a, b, t):
    return tuple(int(round(a[i] + (b[i] - a[i]) * t)) for i in range(3))


def gradient(size, top_left, bottom_right):
    w, h = size
    img = Image.new("RGB", size, top_left)
    d = ImageDraw.Draw(img)
    for y in range(h):
        t = y / max(1, h - 1)
        d.line([(0, y), (w, y)], fill=lerp(top_left, bottom_right, t))
    return img


def add_glow(img, box, color, alpha, blur, mask=None):
    layer = Image.new("RGBA", img.size, (0, 0, 0, 0))
    ImageDraw.Draw(layer).ellipse(box, fill=color + (alpha,))
    layer = layer.filter(ImageFilter.GaussianBlur(blur))
    if mask is not None:
        layer.putalpha(ImageChops.multiply(layer.getchannel("A"), mask))
    return Image.alpha_composite(img.convert("RGBA"), layer)


def bolt_polygon(cx, cy, height):
    s = height / 20.4
    ox = cx - 11.2 * s
    oy = cy - 12.0 * s
    return [(ox + x * s, oy + y * s) for x, y in BOLT]


def red_disk(size, d, hot=ACCENT_HOT, mid=ACCENT, dark=(125, 18, 10)):
    img = Image.new("RGBA", (d, d), (0, 0, 0, 0))
    steps = 40
    for i in range(steps, 0, -1):
        t = i / steps
        r = int(d / 2 * t)
        color = lerp(hot, dark, t ** 0.85)
        cx = d / 2 - d * 0.10 * (1 - t)
        cy = d / 2 - d * 0.12 * (1 - t)
        ImageDraw.Draw(img).ellipse((cx - r, cy - r, cx + r, cy + r), fill=color + (255,))
    mask = Image.new("L", (d, d), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, d - 1, d - 1), fill=255)
    img.putalpha(mask)
    return img


def draw_tracked(draw, x, y, text, fnt, fill, tracking=0.0, anchor="la"):
    cur = x
    total = sum(draw.textlength(ch, font=fnt) + tracking for ch in text) - (tracking if text else 0)
    if anchor == "ma":
        cur = x - total / 2
    elif anchor == "ra":
        cur = x - total
    for ch in text:
        draw.text((cur, y), ch, font=fnt, fill=fill)
        cur += draw.textlength(ch, font=fnt) + tracking
    return total


def save_resized(img, w, h, path, mode=None):
    out = img.convert("RGBA").resize((w, h), Image.LANCZOS)
    if mode == "RGB":
        out = out.convert("RGB")
    out.save(path, optimize=True)
    print("wrote", path, out.size)


# ---------------------------------------------------------------------------
# 100 x 100 logo
# ---------------------------------------------------------------------------
def make_logo():
    s = 4
    size = 100 * s
    base = gradient((size, size), (38, 27, 35), (10, 9, 14)).convert("RGBA")
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, size - 1, size - 1), radius=24 * s, fill=255)
    base.putalpha(mask)

    base = add_glow(base, (40, 50, size - 40, size - 30), ACCENT, 150, 34 * s, mask)

    d = int(56 * s)
    disk = red_disk(size, d)
    cx, cy = size // 2, int(size / 2)
    base.alpha_composite(disk, (cx - d // 2, cy - d // 2))

    # Thin highlight ring.
    ring = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    rd = ImageDraw.Draw(ring)
    r = int(41 * s)
    rd.ellipse((cx - r, cy - r, cx + r, cy + r), outline=(255, 255, 255, 38), width=int(1.2 * s))
    ring.putalpha(ImageChops.multiply(ring.getchannel("A"), mask))
    base = Image.alpha_composite(base, ring)

    # Bolt with a soft shadow.
    bolt = bolt_polygon(cx, cy, 38 * s)
    shadow = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).polygon([(px + 1.5 * s, py + 2 * s) for px, py in bolt], fill=(40, 4, 0, 150))
    shadow = shadow.filter(ImageFilter.GaussianBlur(2.2 * s))
    base = Image.alpha_composite(base, shadow)
    ImageDraw.Draw(base).polygon(bolt, fill=(255, 250, 248, 255))

    save_resized(base, 100, 100, OUT / "logo-100.png")


# ---------------------------------------------------------------------------
# 300 x 200 discovery image (no transparency)
# ---------------------------------------------------------------------------
def make_discovery():
    s = 3
    w, h = 300 * s, 200 * s
    base = gradient((w, h), (30, 20, 30), (9, 8, 13)).convert("RGBA")

    # Warm glows: top right behind the badge, soft bottom left.
    base = add_glow(base, (w - 430, -210, w + 130, 350), ACCENT, 150, 100)
    base = add_glow(base, (-220, h - 150, 260, h + 190), ACCENT, 55, 100)

    # Badge on the right. Text stays to its left.
    cx, cy = int(w - 62 * s), int(h / 2)
    disk_d = int(96 * s)

    # Concentric decoration rings around the badge.
    deco = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    dd = ImageDraw.Draw(deco)
    for r_px, a in ((88, 24), (68, 40), (52, 62)):
        r = r_px * s
        dd.ellipse((cx - r, cy - r, cx + r, cy + r), outline=(255, 122, 89, a), width=int(1.2 * s))
    base = Image.alpha_composite(base, deco)

    # Glowing badge with the bolt and a soft shadow.
    disk = red_disk(w, disk_d)
    base.alpha_composite(disk, (cx - disk_d // 2, cy - disk_d // 2))
    bolt = bolt_polygon(cx, cy, 62 * s)
    shadow = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).polygon(
        [(px + 1.2 * s, py + 1.8 * s) for px, py in bolt], fill=(40, 4, 0, 140)
    )
    shadow = shadow.filter(ImageFilter.GaussianBlur(2.4 * s))
    base = Image.alpha_composite(base, shadow)
    ImageDraw.Draw(base).polygon(bolt, fill=(255, 250, 248, 255))

    d = ImageDraw.Draw(base)
    left = 22 * s
    max_w = (cx - disk_d // 2 - 8 * s) - left  # keep text left of the badge

    brand_font = font(ORBITRON, 10.5 * s)
    draw_tracked(d, left, 26 * s, "PIXELCLIP", brand_font, ACCENT_HOT + (255,), tracking=3.0 * s)

    # Fit the title and tagline so they never touch the badge.
    title = "BOOST"
    title_size = 44.0
    while title_size > 24 and d.textlength(title, font=font(ORBITRON, title_size * s)) > max_w:
        title_size -= 0.5
    d.text((left - 1 * s, 44 * s), title, font=font(ORBITRON, title_size * s), fill=(255, 255, 255, 255))

    tagline = "Use Bits to light the meter."
    tag_size = 11.5
    while tag_size > 8 and d.textlength(tagline, font=font(DEJAVU_BOLD, tag_size * s)) > max_w:
        tag_size -= 0.25
    d.text((left, 124 * s), tagline, font=font(DEJAVU_BOLD, tag_size * s), fill=SOFT + (255,))

    small_font = font(DEJAVU_BOLD, 8.6 * s)
    draw_tracked(d, left, 148 * s, "CHANNEL PANEL", small_font, (255, 138, 107, 255), tracking=1.8 * s)

    # Session meter bars at the bottom left.
    bx, by = left, 174 * s
    bar_w, bar_h, gap = 18 * s, 5 * s, 5 * s
    for ratio in (0.35, 0.55, 0.8, 1.0):
        d.rounded_rectangle((bx, by, bx + bar_w, by + bar_h), radius=2.5 * s, fill=(255, 255, 255, 30))
        d.rounded_rectangle(
            (bx, by, bx + max(bar_h, int(bar_w * ratio)), by + bar_h),
            radius=2.5 * s,
            fill=ACCENT + (255,),
        )
        bx += bar_w + gap

    save_resized(base, 300, 200, OUT / "discovery-300x200.png", mode="RGB")


# ---------------------------------------------------------------------------
# 24 x 24 taskbar icon (transparent outside the badge)
# ---------------------------------------------------------------------------
def make_taskbar_icon():
    s = 16
    size = 24 * s
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))

    # Red badge disk with the same bolt as the logo.
    disk = red_disk(size, size)
    img.alpha_composite(disk, (0, 0))
    cx, cy = size // 2, size // 2
    bolt = bolt_polygon(cx, cy, 14.5 * s)
    ImageDraw.Draw(img).polygon(bolt, fill=(255, 250, 248, 255))

    out = img.resize((24, 24), Image.LANCZOS)
    out.save(OUT / "taskbar-icon-24x24.png", optimize=True)
    print("wrote", OUT / "taskbar-icon-24x24.png", out.size)


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    make_logo()
    make_discovery()
    make_taskbar_icon()
    # screenshot-1024x768.png is made by render_screenshot.mjs.


if __name__ == "__main__":
    main()
