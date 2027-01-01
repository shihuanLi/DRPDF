"""Generate 5 distinct DRPDF logo candidates for user review.
Does NOT overwrite the current icon; outputs only to qa-logo-candidates/.
Each candidate reflects PDF reading + read-aloud + read-along highlight,
but with a different color, composition and visual language.
"""
from PIL import Image, ImageDraw, ImageFilter, ImageFont
import math, os

S = 1024
OUT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CAND = os.path.join(OUT, "qa-logo-candidates")
os.makedirs(CAND, exist_ok=True)


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def base_tile(top, bottom, radius=0.23):
    """Rounded-square vertical gradient with a soft top-left sheen."""
    grad = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    gd = ImageDraw.Draw(grad)
    for y in range(S):
        t = y / S
        c = lerp(top, bottom, t) + (255,)
        gd.line([(0, y), (S, y)], fill=c)
    # soft radial sheen
    sheen = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    sd = ImageDraw.Draw(sheen)
    sd.ellipse((-S * 0.35, -S * 0.45, S * 0.75, S * 0.55), fill=(255, 255, 255, 42))
    sheen = sheen.filter(ImageFilter.GaussianBlur(110))
    grad = Image.alpha_composite(grad, sheen)
    mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, S - 1, S - 1), radius=int(S * radius), fill=255)
    grad.putalpha(mask)
    return grad


def rr(d, box, r, fill):
    d.rounded_rectangle(box, radius=r, fill=fill)


def sound_arcs(d, cx, cy, radii, color, start=-55, end=55, width=16, x_off=0):
    for r, w in zip(radii, width if isinstance(width, (list, tuple)) else [width] * len(radii)):
        d.arc((cx + x_off - r, cy - r, cx + x_off + r, cy + r), start=start, end=end, fill=color, width=w)


def shadow_for(img, box, blur=26, alpha=70, dy=22):
    sh = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    sd = ImageDraw.Draw(sh)
    x1, y1, x2, y2 = box
    sd.rounded_rectangle((x1 + 8, y1 + dy, x2 + 8, y2 + dy), radius=36, fill=(10, 18, 40, alpha))
    sh = sh.filter(ImageFilter.GaussianBlur(blur))
    return Image.alpha_composite(img, sh)


# ── A: 声浪书页 (Open book + rising sound waves) ──────────────────────────
def cand_a():
    img = base_tile((30, 64, 168), (14, 165, 233))
    img = shadow_for(img, (190, 300, 834, 800))
    d = ImageDraw.Draw(img)
    # open book: two pages meeting at spine x=512
    spine = 512
    top, bot = 350, 770
    left = (200, top, spine, bot)
    right = (spine, top, 824, bot)
    # left page (slight perspective)
    d.polygon([(200, top + 26), (spine - 10, top), (spine - 10, bot), (200, bot - 26)], fill=(255, 255, 255, 255))
    d.polygon([(spine + 10, top), (824, top + 26), (824, bot - 26), (spine + 10, bot)], fill=(236, 244, 255, 255))
    # spine shadow
    d.rectangle((spine - 10, top, spine + 10, bot), fill=(120, 170, 235, 255))
    # text lines on left page
    for i, w in enumerate([0.62, 0.72, 0.50]):
        y = top + 120 + i * 84
        col = (255, 214, 102, 255) if i == 1 else (90, 112, 160, 255)
        x0 = 236 - (0 if i == 1 else 0)
        if i == 1:
            rr(d, (x0 - 8, y - 12, x0 + (spine - 60 - x0) * w + 8, y + 34), 12, col)
        rr(d, (x0, y, x0 + (spine - 60 - x0) * w, y + 22), 9, (70, 92, 140, 255) if i != 1 else (70, 92, 140, 255))
    # text lines on right page
    for i, w in enumerate([0.68, 0.55, 0.72]):
        y = top + 120 + i * 84
        rr(d, (spine + 46, y, spine + 46 + (824 - 60 - spine - 46) * w, y + 22), 9, (120, 145, 185, 255))
    # rising sound waves above the book
    for r, w in [(70, 18), (128, 16), (186, 13)]:
        d.arc((spine - r, top - 110 - r, spine + r, top - 110 + r), start=200, end=340, fill=(255, 224, 130, 255), width=w)
    d.ellipse((spine - 22, top - 132, spine + 22, top - 88), fill=(255, 224, 130, 255))
    return img


# ── B: D 卷页 (Letter D as a curled page + equalizer bars) ─────────────────
def cand_b():
    img = base_tile((255, 122, 89), (214, 52, 40))
    # Build the letter D as a true alpha mask so the gradient shows through the counter
    shape = Image.new("L", (S, S), 0)
    sm = ImageDraw.Draw(shape)
    sm.rounded_rectangle((228, 210, 330, 814), radius=40, fill=255)
    sm.pieslice((228, 210, 796, 814), start=-90, end=90, fill=255)
    sm.pieslice((330, 312, 694, 712), start=-90, end=90, fill=0)
    sm.rectangle((330, 312, 424, 712), fill=0)
    white = Image.new("RGBA", (S, S), (255, 255, 255, 255))
    white.putalpha(shape)
    img = Image.alpha_composite(img, white)
    d = ImageDraw.Draw(img)
    # curled page corner accent at top-right of D
    d.polygon([(690, 210), (796, 210), (796, 316)], fill=(255, 224, 130, 255))
    # 3 sound/equalizer bars inside the D counter
    bx = 456
    for h, w in [(170, 46), (250, 46), (120, 46)]:
        y = 512 - h // 2
        rr(d, (bx, y, bx + w, y + h), 23, (255, 224, 130, 255))
        bx += w + 24
    return img


# ── C: 高亮光束 (Dark indigo + glowing highlight line + equalizer) ─────────
def cand_c():
    img = base_tile((38, 30, 104), (79, 52, 184))
    d = ImageDraw.Draw(img)
    # frosted card
    card = (170, 200, 854, 824)
    rr(d, card, 40, (255, 255, 255, 240))
    # text lines
    lx = 232
    for i, w in enumerate([0.84, 0.70, 0.78, 0.52]):
        y = 286 + i * 88
        if i == 1:
            # glowing highlight bar
            glow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
            gd = ImageDraw.Draw(glow)
            rr(gd, (lx - 14, y - 16, lx + (800 - lx) * w + 14, y + 44), 18, (99, 102, 241, 150))
            glow = glow.filter(ImageFilter.GaussianBlur(22))
            img = Image.alpha_composite(img, glow)
            d = ImageDraw.Draw(img)
            rr(d, (lx - 12, y - 12, lx + (800 - lx) * w + 12, y + 40), 14, (250, 204, 21, 255))
        rr(d, (lx, y, lx + (800 - lx) * w, y + 24), 11, (71, 78, 110, 255))
    # equalizer / sound bars badge at bottom-right
    cx, cy = 760, 760
    d.ellipse((cx - 108, cy - 108, cx + 108, cy + 108), fill=(56, 40, 150, 255), outline=(255, 255, 255, 220), width=8)
    bars = [40, 68, 96, 62, 38]
    x = cx - 74
    for h in bars:
        rr(d, (x, cy - h // 2, x + 16, cy + h // 2), 8, (250, 204, 21, 255))
        x += 30
    return img


# ── D: 折页扬声 (Teal folded page, corner itself emits sound waves) ────────
def cand_d():
    img = base_tile((15, 118, 110), (20, 184, 166))
    img = shadow_for(img, (230, 190, 760, 820), alpha=60)
    d = ImageDraw.Draw(img)
    fold = 150
    px1, py1, px2, py2 = 230, 190, 760, 820
    white = (255, 255, 255, 255)
    pts = [(px1, py1 + 32), (px1 + 32, py1), (px2 - fold, py1),
           (px2, py1 + fold), (px2, py2 - 32), (px2 - 32, py2),
           (px1 + 32, py2), (px1, py2 - 32)]
    d.polygon(pts, fill=white)
    # folded corner (amber)
    d.polygon([(px2 - fold, py1), (px2 - fold, py1 + fold), (px2, py1 + fold)], fill=(255, 200, 87, 255))
    d.line([(px2 - fold, py1), (px2 - fold, py1 + fold), (px2, py1 + fold)], fill=(230, 150, 50, 255), width=5)
    # text lines + one highlight
    lx = px1 + 74
    for i, w in enumerate([0.86, 0.68, 0.78]):
        y = py1 + 190 + i * 100
        if i == 1:
            rr(d, (lx - 10, y - 14, lx + (px2 - 80 - lx) * w + 10, y + 38), 14, (255, 224, 130, 255))
        rr(d, (lx, y, lx + (px2 - 80 - lx) * w, y + 24), 11, (38, 62, 62, 255))
    # sound waves radiating from the folded corner outward (no badge)
    cx, cy = px2 + 6, py1 + fold + 6
    sound_arcs(d, cx, cy, [70, 120, 170], (255, 214, 102, 255), start=-60, end=60, width=[18, 15, 12])
    return img


# ── E: D 音波印章 (Rounded letter-D seal + concentric sound rings) ─────────
def cand_e():
    img = base_tile((147, 51, 234), (219, 39, 119))
    # True alpha-mask D outline so the gradient shows cleanly through the counter
    shape = Image.new("L", (S, S), 0)
    sm = ImageDraw.Draw(shape)
    sm.ellipse((190, 190, 834, 834), fill=255)
    sm.rectangle((190, 190, 340, 834), fill=255)
    sm.ellipse((262, 262, 762, 762), fill=0)
    sm.rectangle((262, 262, 340, 762), fill=0)
    white = Image.new("RGBA", (S, S), (255, 255, 255, 255))
    white.putalpha(shape)
    img = Image.alpha_composite(img, white)
    d = ImageDraw.Draw(img)
    # concentric sound rings centered inside D
    cx, cy = 560, 512
    for r, w in [(60, 22), (118, 20), (176, 18)]:
        d.arc((cx - r, cy - r, cx + r, cy + r), start=-62, end=62, fill=(255, 224, 130, 255), width=w)
    d.ellipse((cx - 34, cy - 34, cx + 34, cy + 34), fill=(255, 224, 130, 255))
    return img


CANDS = [
    ("A", "声浪书页", "书本 + 上扬声波", cand_a),
    ("B", "D 卷页", "字母 D + 卷角 + 音柱", cand_b),
    ("C", "高亮光束", "深色卡 + 发光高亮", cand_c),
    ("D", "折页扬声", "折角自发声波", cand_d),
    ("E", "D 音波印章", "字母 D + 同心音环", cand_e),
]


def main():
    masters = {}
    for code, name, desc, fn in CANDS:
        im = fn()
        masters[code] = im
        im.resize((512, 512), Image.LANCZOS).save(os.path.join(CAND, f"{code}.png"))

    # contact sheet with big + 64px + 32px previews
    try:
        font = ImageFont.truetype("C:/Windows/Fonts/msyh.ttc", 26)
        font_s = ImageFont.truetype("C:/Windows/Fonts/msyh.ttc", 18)
    except Exception:
        font = font_s = ImageFont.load_default()

    cw, ch = 340, 430
    sheet = Image.new("RGB", (cw * len(CANDS) + 40, ch + 40), (244, 245, 248))
    sd = ImageDraw.Draw(sheet)
    for i, (code, name, desc, fn) in enumerate(CANDS):
        x0 = 20 + i * cw
        # card header
        sd.text((x0 + 16, 14), f"方案 {code} · {name}", fill=(30, 34, 44), font=font)
        sd.text((x0 + 16, 48), desc, fill=(110, 116, 128), font=font_s)
        # big 220px
        big = masters[code].resize((220, 220), Image.LANCZOS)
        sheet.paste(big, (x0 + 60, 86), big)
        # small sizes on a light bar
        sd.rounded_rectangle((x0 + 16, 322, x0 + cw - 16, 408), radius=12, fill=(255, 255, 255))
        for j, s in enumerate([64, 48, 32]):
            sm = masters[code].resize((s, s), Image.LANCZOS)
            sx = x0 + 34 + j * 96
            sheet.paste(sm, (sx, 344), sm)
            sd.text((sx + s + 6, 368), f"{s}", fill=(130, 134, 145), font=font_s)
    sheet.save(os.path.join(CAND, "ALL-candidates.png"))
    print("generated 5 candidates + ALL-candidates.png")


if __name__ == "__main__":
    main()
