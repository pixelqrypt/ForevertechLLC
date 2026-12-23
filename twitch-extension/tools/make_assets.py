#!/usr/bin/env python3
"""Make the PNG images that the Twitch console asks for.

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
    base = gradient((w, h), (26, 18, 26), (9, 8, 13)).convert("RGBA")
    base = add_glow(base, (w - 330, -150, w + 150, 330), ACCENT, 150, 90)
    base = add_glow(base, (-180, h - 160, 300, h + 200), ACCENT, 60, 90)

    # Concentric decoration rings on the right.
    deco = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    dd = ImageDraw.Draw(deco)
    rcx, rcy = int(w - 172), int(h / 2 - 6)
    for r, a in ((176, 26), (138, 40), (102, 60)):
        dd.ellipse((rcx - r, rcy - r, rcx + r, rcy + r), outline=(255, 122, 89, a), width=2 * s)
    base = Image.alpha_composite(base, deco)

    # Glowing badge with the bolt.
    bd = int(104 * s)
    disk = red_disk(w, bd)
    base.alpha_composite(disk, (rcx - bd // 2, rcy - bd // 2))
    bolt = bolt_polygon(rcx, rcy, 68 * s)
    ImageDraw.Draw(base).polygon(bolt, fill=(255, 250, 248, 255))

    d = ImageDraw.Draw(base)
    brand_font = font(ORBITRON, 10.5 * s)
    draw_tracked(d, 24 * s, 30 * s, "PIXELCLIP", brand_font, ACCENT_HOT + (255,), tracking=3.2 * s)
    title_font = font(ORBITRON, 46 * s)
    d.text((22 * s, 54 * s), "BOOST", font=title_font, fill=(255, 255, 255, 255))
    tag_font = font(DEJAVU_BOLD, 11.5 * s)
    d.text((24 * s, 137 * s), "Use Bits to light the meter.", font=tag_font, fill=SOFT + (255,))
    small_font = font(DEJAVU_BOLD, 8.6 * s)
    draw_tracked(d, 24 * s, 163 * s, "CHANNEL PANEL", small_font, (255, 138, 107, 255), tracking=1.8 * s)

    # Small meter bars at the bottom left.
    bars = [(24, 4, 0.45), (32, 4, 0.62), (40, 4, 0.80), (48, 4, 1.0)]
    for i, (x, bar_w, fill_ratio) in enumerate(bars):
        bx = x * s
        by = 178 * s
        bw = 26 * s
        bh = 4 * s
        d.rounded_rectangle((bx, by, bx + bw, by + bh), radius=2 * s, fill=(255, 255, 255, 26))
        d.rounded_rectangle(
            (bx, by, bx + int(bw * fill_ratio), by + bh), radius=2 * s, fill=ACCENT + (255,)
        )

    save_resized(base, 300, 200, OUT / "discovery-300x200.png", mode="RGB")


# ---------------------------------------------------------------------------
# 1024 x 768 screenshot (4:3, shows the panel on a mock channel page)
# ---------------------------------------------------------------------------
def make_screenshot():
    s = 2
    W, H = 1024 * s, 768 * s
    base = gradient((W, H), (17, 16, 24), (8, 8, 12)).convert("RGBA")
    base = add_glow(base, (-260, -260, 520, 520), ACCENT, 40, 130)
    d = ImageDraw.Draw(base)

    # Top bar.
    mark_d = int(26 * s)
    mark = red_disk(W, mark_d)
    base.alpha_composite(mark, (56 * s, 28 * s))
    mb = bolt_polygon(56 * s + mark_d // 2, 28 * s + mark_d // 2, 26 * s * 0.62)
    ImageDraw.Draw(base).polygon(mb, fill=(255, 250, 248, 255))
    d = ImageDraw.Draw(base)
    d.text((92 * s, 31 * s), "Channel page preview", font=font(DEJAVU_BOLD, 15 * s), fill=INK + (255,))
    pill_text = "PANEL EXTENSION"
    pf = font(DEJAVU_BOLD, 8.5 * s)
    pw = d.textlength(pill_text, font=pf) + 22 * s
    d.rounded_rectangle(
        (W - 56 * s - pw, 27 * s, W - 56 * s, 51 * s),
        radius=12 * s,
        fill=(42, 24, 27, 255),
        outline=(126, 53, 42, 255),
        width=1 * s,
    )
    d.text((W - 56 * s - pw + 11 * s, 34 * s), pill_text, font=pf, fill=(255, 225, 218, 255))

    # ---- Video mock -------------------------------------------------------
    vx, vy, vw, vh = 56 * s, 68 * s, 608 * s, 262 * s
    vid = gradient((vw, vh), (46, 30, 42), (18, 14, 24)).convert("RGBA")
    vid = add_glow(vid, (-160, 80, 360, 460), ACCENT, 110, 90, None)
    vid = add_glow(vid, (vw - 300, -240, vw + 160, 260), (120, 76, 255), 80, 100, None)
    # Play triangle in the centre.
    vd = ImageDraw.Draw(vid)
    cxp, cyp = vw // 2, vh // 2 - 4 * s
    tri = [(cxp - 20 * s, cyp - 26 * s), (cxp - 20 * s, cyp + 26 * s), (cxp + 28 * s, cyp)]
    vd.polygon(tri, fill=(255, 255, 255, 210))
    # LIVE pill.
    lf = font(DEJAVU_BOLD, 9 * s)
    lw = vd.textlength("LIVE", font=lf) + 30 * s
    vd.rounded_rectangle((16 * s, 16 * s, 16 * s + lw, 38 * s), radius=8 * s, fill=(255, 74, 51, 235))
    vd.ellipse((25 * s, 24 * s, 31 * s, 30 * s), fill=(255, 255, 255, 255))
    vd.text((38 * s, 21 * s), "LIVE", font=lf, fill=(255, 255, 255, 255))
    # Bottom controls.
    vd.rectangle((0, vh - 42 * s, vw, vh), fill=(8, 8, 12, 190))
    vd.rounded_rectangle((18 * s, vh - 26 * s, 32 * s, vh - 14 * s), radius=2 * s, fill=(255, 255, 255, 220))
    vd.rounded_rectangle((18 * s, vh - 24 * s, vw - 18 * s, vh - 21 * s), radius=2 * s, fill=(255, 255, 255, 45))
    vd.rounded_rectangle((18 * s, vh - 24 * s, vw * 0.42, vh - 21 * s), radius=2 * s, fill=(255, 74, 51, 255))
    vd.text((vw - 58 * s, vh - 31 * s), "12:48", font=font(DEJAVU_BOLD, 9 * s), fill=(255, 255, 255, 190))
    mask_v = Image.new("L", (vw, vh), 0)
    ImageDraw.Draw(mask_v).rounded_rectangle((0, 0, vw - 1, vh - 1), radius=16 * s, fill=255)
    vid.putalpha(ImageChops.multiply(vid.getchannel("A"), mask_v))
    base.alpha_composite(vid, (vx, vy))

    # ---- Panel (native 320 x 300, drawn at 1.25x -> 400 x 375) -----------
    px, py = 56 * s, 352 * s
    pw_out, ph_out = 400 * s, 375 * s
    k = 1.25

    pbg = gradient((pw_out, ph_out), (27, 21, 29), (11, 10, 15)).convert("RGBA")
    pbg = add_glow(pbg, (int(pw_out * 0.48), int(-ph_out * 0.52), int(pw_out * 1.34), int(ph_out * 0.52)), ACCENT, 150, 64 * s)
    pbg = add_glow(pbg, (-int(pw_out * 0.4), int(ph_out * 0.6), int(pw_out * 0.4), int(ph_out * 1.5)), ACCENT_HOT, 30, 60 * s)
    mask_p = Image.new("L", (pw_out, ph_out), 0)
    ImageDraw.Draw(mask_p).rounded_rectangle((0, 0, pw_out - 1, ph_out - 1), radius=14 * s, fill=255)
    pbg.putalpha(mask_p)
    # Border.
    border = Image.new("RGBA", (pw_out, ph_out), (0, 0, 0, 0))
    ImageDraw.Draw(border).rounded_rectangle((0, 0, pw_out - 1, ph_out - 1), radius=14 * s, outline=(255, 255, 255, 30), width=1 * s)
    pbg = Image.alpha_composite(pbg, border)

    pd = ImageDraw.Draw(pbg)

    def X(v):
        return int(round(v * k * s))

    def Y(v):
        return int(round(v * k * s))

    def F(v):
        return font(DEJAVU_BOLD, v * k * s)

    def FO(v):
        return font(ORBITRON, v * k * s)

    # Header.
    md = int(30 * k * s)
    disk = red_disk(W, md)
    pbg.alpha_composite(disk, (X(12), Y(12)))
    bolt = bolt_polygon(X(12) + md / 2, Y(12) + md / 2, 18 * k * s)
    pd.polygon(bolt, fill=(255, 250, 248, 255))

    draw_tracked(
        pd,
        X(50),
        Y(13),
        "PIXELCLIP",
        FO(8.5 * 0.98),
        (255, 122, 89, 255),
        tracking=1.9 * k * s,
    )
    pd.text((X(50), Y(24)), "Boost", font=FO(19), fill=(247, 244, 242, 255))

    pill = "BITS ON"
    pf2 = font(DEJAVU_BOLD, 8.5 * k * s)
    pillw = pd.textlength(pill, font=pf2) + 14 * k * s
    px0 = X(320 - 12) - pillw
    pd.rounded_rectangle(
        (px0, Y(13), X(308), Y(13) + 24 * k * s),
        radius=12 * k * s,
        fill=(255, 74, 51, 46),
        outline=(255, 90, 65, 140),
        width=1 * s,
    )
    pd.text((px0 + 7 * k * s, Y(13) + 6 * k * s), pill, font=pf2, fill=(255, 225, 218, 255))

    # Meter.
    mx, my, mw, mh = X(12), Y(50), X(296), Y(64)
    pd.rounded_rectangle(
        (mx, my, mx + mw, my + mh),
        radius=12 * k * s,
        fill=(23, 20, 26, 255),
        outline=(255, 255, 255, 22),
        width=1 * s,
    )
    rd_size = int(50 * k * s)
    ring = red_disk(W, rd_size)
    pbg.alpha_composite(ring, (mx + int(10 * k * s), my + int(7 * k * s)))
    bbolt = bolt_polygon(mx + int(10 * k * s) + rd_size / 2, my + int(7 * k * s) + rd_size / 2, 27 * k * s)
    pd.polygon(bbolt, fill=(255, 250, 248, 255))
    pd.text((mx + int(72 * k * s), my + int(10 * k * s)), "4", font=FO(30), fill=(247, 244, 242, 255))
    draw_tracked(
        pd,
        mx + int(72 * k * s),
        my + int(42 * k * s),
        "BOOSTS THIS SESSION",
        font(DEJAVU_BOLD, 9 * k * s),
        (185, 178, 185, 255),
        tracking=0.7 * k * s,
    )

    # Hint.
    pd.text((X(12), Y(122)), "Use Bits to light the boost meter.", font=F(10.5 * 1.02), fill=SOFT + (255,))

    # Buttons.
    buttons = [
        ("Boost", "Use 100 Bits", True),
        ("Super Boost", "Use 500 Bits", False),
        ("Mega Boost", "Use 1,000 Bits", False),
    ]
    by = Y(139)
    bh = int(31 * k * s)
    gap = int(5 * k * s)
    for idx, (name, amount_txt, primary) in enumerate(buttons):
        bx = X(12)
        bw = X(296)
        top = by + idx * (bh + gap)
        if primary:
            # Vertical gradient inside the button.
            bt = gradient((bw, bh), (255, 95, 69), (217, 44, 24)).convert("RGBA")
            bm = Image.new("L", (bw, bh), 0)
            ImageDraw.Draw(bm).rounded_rectangle((0, 0, bw - 1, bh - 1), radius=9 * k * s, fill=255)
            bt.putalpha(bm)
            pbg.alpha_composite(bt, (bx, top))
            pd.rounded_rectangle(
                (bx, top, bx + bw, top + bh),
                radius=9 * k * s,
                outline=(255, 255, 255, 52),
                width=1 * s,
            )
            pd = ImageDraw.Draw(pbg)
        else:
            pd.rounded_rectangle(
                (bx, top, bx + bw, top + bh),
                radius=9 * k * s,
                fill=(43, 26, 29, 255),
                outline=(255, 90, 65, 95),
                width=1 * s,
            )
        pd = ImageDraw.Draw(pbg)
        pad = int(10 * k * s)
        nf = F(11.5)
        af = F(10.5)
        # Vertically centre the text.
        nbbox = pd.textbbox((0, 0), name, font=nf)
        abbox = pd.textbbox((0, 0), amount_txt, font=af)
        nh = nbbox[3] - nbbox[1]
        ah = abbox[3] - abbox[1]
        pd.text((bx + pad, top + (bh - nh) // 2 - nbbox[1]), name, font=nf, fill=(255, 255, 255, 255))
        aw = pd.textlength(amount_txt, font=af)
        pd.text(
            (bx + bw - pad - aw, top + (bh - ah) // 2 - abbox[1]),
            amount_txt,
            font=af,
            fill=(255, 255, 255, 212),
        )

    # Status line.
    pd.text(
        (X(12), Y(244)),
        "Boost added. 4 boosts this session.",
        font=F(10),
        fill=(255, 180, 164, 255),
    )

    base.alpha_composite(pbg, (px, py))

    # ---- Chat mock --------------------------------------------------------
    chx, chy, chw, chh = 700 * s, 68 * s, 268 * s, 640 * s
    d = ImageDraw.Draw(base)
    d.rounded_rectangle((chx, chy, chx + chw, chy + chh), radius=16 * s, fill=(18, 16, 23, 255), outline=(255, 255, 255, 22), width=1 * s)
    d.text((chx + 20 * s, chy + 20 * s), "Chat", font=font(DEJAVU_BOLD, 15 * s), fill=INK + (255,))
    d.line((chx + 20 * s, chy + 58 * s, chx + chw - 20 * s, chy + 58 * s), fill=(42, 37, 46, 255), width=1 * s)
    lines = [
        ("pixelpal", "that boost looked clean", (255, 155, 122)),
        ("nightowl", "Use Bits to light it up", (122, 215, 255)),
        ("mika", "Boost!", (182, 243, 154)),
        ("jojo", "the meter is flying", (255, 209, 102)),
        ("sam", "Super Boost", (215, 179, 255)),
        ("cody", "nice one", (255, 155, 122)),
        ("luna", "again!", (122, 215, 255)),
        ("kai", "Mega Boost!!", (182, 243, 154)),
        ("ari", "look at that glow", (255, 209, 102)),
        ("rem", "Boost", (215, 179, 255)),
        ("nori", "so many boosts", (255, 155, 122)),
        ("vale", "clean panel", (122, 215, 255)),
    ]
    cf = font(DEJAVU_BOLD, 10.5 * s)
    lf2 = font(DEJAVU_BOLD, 10.5 * s)
    yy = chy + 76 * s
    for name, msg, color in lines:
        label = name + ":"
        d.text((chx + 20 * s, yy), label, font=cf, fill=color + (255,))
        nw = d.textlength(label, font=cf)
        d.text((chx + 20 * s + nw + 6 * s, yy), msg, font=lf2, fill=(207, 200, 206, 255))
        yy += 32 * s
    # A muted input box at the bottom.
    d.rounded_rectangle(
        (chx + 16 * s, chy + chh - 52 * s, chx + chw - 16 * s, chy + chh - 16 * s),
        radius=10 * s,
        fill=(28, 24, 34, 255),
        outline=(51, 45, 57, 255),
        width=1 * s,
    )
    d.text((chx + 30 * s, chy + chh - 41 * s), "Send a message", font=font(DEJAVU_BOLD, 10 * s), fill=(140, 133, 142, 255))

    # Caption.
    d.text(
        (56 * s, 740 * s),
        "PixelClip Boost — panel preview below a stream on a channel page",
        font=font(DEJAVU_BOLD, 10 * s),
        fill=(143, 136, 145, 255),
    )

    save_resized(base, 1024, 768, OUT / "screenshot-1024x768.png", mode="RGB")


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    make_logo()
    make_discovery()
    make_screenshot()


if __name__ == "__main__":
    main()
