"""Draw individual needles, branchlets and snow pillows, then project a
whole crown for the distant LOD. Also generate a lit billow sprite."""

import random, math
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageOps, ImageEnhance
from pathlib import Path

out = Path("public/maps")
out.mkdir(exist_ok=True, parents=True)
random.seed(78114)
R = random.random


def branch(snow):
    pic = Image.new("RGBA", (768, 384))
    draw = ImageDraw.Draw(pic)

    def wood(t):
        return (15 + 685 * t, 145 + 58 * math.sin(t * 2.9) + 43 * t)

    draw.line([wood(i / 30) for i in range(31)], fill="#544337", width=11)

    def frond(p, length, angle, depth):
        X, Y = p
        u, v = math.cos(angle), math.sin(angle)
        end = (X + length * u, Y + length * v)
        lum = 0.7 + R() * 0.6
        draw.line([p, end], fill=(67, 66, 33), width=2 + depth)
        for i in range(35 if depth == 0 else 14):
            t = (i + R()) / (35 if depth == 0 else 14)
            a = angle + (-1) ** i * (0.22 + 0.96 * R())
            x = X + t * length * u
            y = Y + t * length * v
            if depth:
                frond((x, y), length * (0.28 + 0.19 * R()) * (1.25 - t * 0.72), a, depth - 1)
            else:
                l = (9 + R() * 17) * (1.3 - 0.48 * t)
                f = (R() * 0.64 + 0.6) * lum
                base = (48, 76, 70) if snow else (73, 94, 39)
                draw.line(
                    [(x, y), (x + math.cos(a) * l, y + math.sin(a) * l)],
                    fill=tuple(int(c * f) for c in base),
                    width=random.randint(2, 4),
                )

    for i in range(63):
        t = (i + R()) / 65
        frond(wood(t), (164 - 78 * t) * (0.54 + 0.63 * R()), (-1) ** i * (0.34 + R() * 1.12) + 0.22, 1)
    if snow:
        # Accumulation envelope shaded from its height gradient.
        y, x = np.indices((384, 768), dtype="f")
        surface = np.zeros_like(y)
        for i in range(72):
            t = R()
            X, Y = wood(t)
            w = (1.32 - t * 0.58) * (0.65 + R() * 0.54)
            Y -= w * (54 + R() * 41)
            rr = 42 + R() * 42
            rad = ((x - X) / (rr * w * 1.14)) ** 2 + ((y - Y) / (rr * w * 0.95)) ** 2
            h = np.sqrt(np.maximum(0, 1 - rad)) * w * rr
            surface = np.maximum(surface, h)
        surface = np.asarray(
            Image.fromarray(surface.astype("uint8")).filter(ImageFilter.GaussianBlur(4)), dtype="f"
        )
        dy, dx = np.gradient(surface)
        value = np.clip(
            0.85
            + (0.39 * dy + 0.19 * dx) / np.sqrt(1 + dy * dy + dx * dx)
            + 0.08 * np.sin(x * 0.043 + y * 0.01),
            0,
            1,
        )
        layer = np.dstack(
            [value * 240, value * 244 + 4, value * 233 + 22, np.clip(surface * 0.25, 0, 1) * 255]
        )
        pic.alpha_composite(Image.fromarray(layer.astype("uint8")))
    return pic


for snow in [False, True]:
    key = "winter" if snow else "cedar"
    b = branch(snow)
    b.resize((512, 256), Image.Resampling.LANCZOS).save(out / (key + ".png"), optimize=True)
    tree = Image.new("RGBA", (640, 1280))
    d = ImageDraw.Draw(tree)
    d.polygon([(302, 1280), (316, 34), (328, 34), (339, 1280)], fill="#504139")
    for i in range(150):
        t = (i + R()) / 150
        w = int((276 - 225 * t) * (0.36 + R() * 0.82))
        side = (-1) ** i
        twig = b.resize((w, int(w * 0.59)), Image.Resampling.LANCZOS)
        twig = ImageEnhance.Brightness(twig).enhance(0.55 + R() * 0.55)
        twig = twig.rotate(-R() * 24 + 22 * t, expand=True, resample=Image.Resampling.BICUBIC)
        if side < 0:
            twig = ImageOps.mirror(twig)
        tree.alpha_composite(
            twig,
            (
                320 - int(twig.width * (0.89 if side < 0 else 0.11)),
                int(1040 - t * 1000 - twig.height * 0.46),
            ),
        )
    tree.resize((384, 768), Image.Resampling.LANCZOS).save(out / (key + "-far.png"), optimize=True)
# Irregular lobes with turbulent detail lit from above left.
rng = np.random.default_rng(93)


def fbm():
    return sum(
        (
            np.array(
                Image.fromarray(rng.normal(0, 1, (2**i, 2**i)).astype("f")).resize(
                    (512, 512), Image.Resampling.BICUBIC
                )
            )
            * 0.57 ** (i - 2)
        )
        for i in range(2, 10)
    )


y, x = np.indices((512, 512), dtype="f") / 256 - 1
f = fbm()
g = fbm()
radius = np.hypot(x + 0.084 * g, y + 0.086 * f)
density = np.clip((1 - radius) * 1.4 + f * 0.20, 0, 1) * np.clip((1 - np.hypot(x, y)) * 5, 0, 1)
shade = np.clip(0.82 - 0.22 * y - 0.13 * x + 0.075 * f + 0.038 * g, 0.36, 1.0)
Image.fromarray((np.dstack([shade * 0.96, shade * 0.98, shade, density]) * 255).astype("uint8")).save(
    out / "billow.png", optimize=True
)
