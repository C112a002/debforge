from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parents[1] / "assets" / "images"
ROOT.mkdir(parents=True, exist_ok=True)
S = 3
SIZE = 1024


def mark(scale=1.0, color="#F7FAF4", accent="#C5F17A", violet="#8775F4"):
    canvas = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    d = ImageDraw.Draw(canvas)
    # Balanced isometric package mark; no lettering and no baked-in rounded corners.
    p_top = [(512, 208), (756, 345), (512, 485), (268, 345)]
    p_left = [(268, 345), (512, 485), (512, 770), (268, 630)]
    p_right = [(756, 345), (512, 485), (512, 770), (756, 630)]
    d.polygon(p_left, fill="#29434A")
    d.polygon(p_right, fill="#20343B")
    d.polygon(p_top, fill="#345A58")
    edge = (197, 226, 208, 255)
    d.line(p_top + [p_top[0]], fill=edge, width=25, joint="curve")
    d.line([p_left[0], p_left[1], p_left[2], p_left[3], p_left[0]], fill=edge, width=25, joint="curve")
    d.line([p_right[0], p_right[1], p_right[2], p_right[3], p_right[0]], fill=edge, width=25, joint="curve")
    d.line([(512, 485), (512, 770)], fill=accent, width=27)
    d.line([(268, 345), (512, 485), (756, 345)], fill=accent, width=24, joint="curve")
    # A compact mint package seal on the right face ties the cube to signing/package metadata.
    d.rounded_rectangle((566, 534, 693, 620), radius=22, fill=violet)
    d.line([(596, 574), (621, 598), (663, 554)], fill=color, width=18, joint="curve")
    # Small top seam for a clear carton silhouette at small launcher sizes.
    d.line([(512, 208), (512, 345), (756, 345)], fill=(226, 241, 215, 255), width=18, joint="curve")
    if scale != 1.0:
        canvas = canvas.resize((int(SIZE * scale), int(SIZE * scale)), Image.Resampling.LANCZOS)
    return canvas


def background():
    im = Image.new("RGBA", (SIZE, SIZE), (18, 35, 41, 255))
    px = im.load()
    for y in range(SIZE):
        t = y / (SIZE - 1)
        for x in range(SIZE):
            r = (x + y) / (2 * (SIZE - 1))
            px[x, y] = (int(18 + 8 * r), int(35 + 14 * t), int(41 + 10 * (1 - r)), 255)
    glow = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse((650, -40, 1120, 430), fill=(135, 117, 244, 35))
    glow = glow.filter(ImageFilter.GaussianBlur(95))
    return Image.alpha_composite(im, glow)


base = background()
base.alpha_composite(mark())
base.convert("RGB").save(ROOT / "icon.png", quality=95)

# Splash uses the same symbol on a transparent canvas, with a safe margin.
splash = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
splash_mark = mark(scale=0.76)
splash.alpha_composite(splash_mark, ((SIZE - splash_mark.width) // 2, (SIZE - splash_mark.height) // 2))
splash.save(ROOT / "splash-icon.png")

# Adaptive Android foreground: transparent symbol with the required central safe zone.
foreground = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
fg = mark(scale=0.78)
foreground.alpha_composite(fg, ((SIZE - fg.width) // 2, (SIZE - fg.height) // 2))
foreground.save(ROOT / "android-icon-foreground.png")

Image.new("RGB", (SIZE, SIZE), (20, 35, 41)).save(ROOT / "android-icon-background.png")

# Monochrome adaptive layer, one solid silhouette for themed Android icons.
mono = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
md = ImageDraw.Draw(mono)
p_top = [(512, 190), (790, 350), (512, 510), (234, 350)]
p_left = [(234, 350), (512, 510), (512, 835), (234, 675)]
p_right = [(790, 350), (512, 510), (512, 835), (790, 675)]
md.polygon(p_top, fill=(255, 255, 255, 255))
md.polygon(p_left, fill=(255, 255, 255, 255))
md.polygon(p_right, fill=(255, 255, 255, 255))
mono.save(ROOT / "android-icon-monochrome.png")

base.resize((64, 64), Image.Resampling.LANCZOS).convert("RGB").save(ROOT / "favicon.png")
print("Generated DebForge brand assets in", ROOT)
