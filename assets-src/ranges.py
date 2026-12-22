"""Angularly sampled ridged multifractal. Save a vertex grid and a higher
resolution light map. No photos, terrain scans, or height data are inputs."""

import numpy as np
from PIL import Image
from pathlib import Path

out = Path("public/maps")
out.mkdir(exist_ok=True, parents=True)
seed = np.random.default_rng(1813)
random = seed.uniform(-1, 1, (1024, 1024)).astype("f")


def noise(x, y):
    i = np.floor(x).astype("i")
    j = np.floor(y).astype("i")
    u = x - i.astype("f")
    v = y - j.astype("f")
    u = u * u * (3 - 2 * u)
    v = v * v * (3 - 2 * v)

    def sample(a, b):
        return random[(j + b) & 1023, (i + a) & 1023]

    return (sample(0, 0) * (1 - u) + sample(1, 0) * u) * (1 - v) + (
        sample(0, 1) * (1 - u) + sample(1, 1) * u
    ) * v


def sat(x):
    return np.clip(x, 0, 1)


W, H = 4096, 768
a = np.linspace(-1.8, 1.8, W + 1, dtype="f")[None, :]
r = np.linspace(330, 1530, H + 1, dtype="f")[:, None]
x, z = np.sin(a) * r, np.cos(a) * r
# An irregular chain of knife edges. Warp the flanks so the high points
# split into secondary spurs and run down into fans of exposed rock.
u = x + noise(x / 137, z / 183) * 24 + noise(x / 42, z / 58) * 6
v = z + noise(x / 104 + 31, z / 120) * 29
shape = np.full_like(x, -700)
for angle, dist, top, steep in [
    (-1.46, 932, 204, 1),
    (-1.08, 860, 225, 1.3),
    (-0.78, 779, 108, 0.93),
    (-0.47, 1130, 160, 1),
    (-0.23, 910, 183, 1.42),
    (-0.107, 899, 245, 1.58),
    (0.06, 1040, 160, 1.33),
    (0.187, 1060, 213, 1.19),
    (0.33, 960, 175, 1.27),
    (0.59, 830, 96, 0.89),
    (0.89, 904, 180, 1.26),
    (1.18, 830, 237, 1.17),
    (1.52, 1040, 127, 1.04),
    (-0.66, 520, -12, 0.77),
    (0.51, 602, 33, 1.02),
    (-0.3, 465, -48, 0.89),
    (0.87, 570, 84, 0.99),
]:
    dx = u - dist * np.sin(angle)
    dz = v - dist * np.cos(angle)
    g = top - steep * np.sqrt(dx * dx + dz * dz * 0.52)
    shape = np.maximum(shape, g.astype("f"))
chain = -35 + 110 * noise(x / 221 + 5, z / 242) - 0.76 * np.abs(r - 1270)
h = np.maximum(shape, chain)
h = np.maximum(h, -155 - 0.26 * r + noise(u / 132, v / 131) * 85)
rough = 0
for k in range(8):
    f = 2.07**k / 129
    t = noise((u * 0.94 + v * 0.34) * f + 22, (v * 0.94 - u * 0.34) * f * 0.76 + 13)
    rough = rough + (0.34 - abs(t)) * (91 * 0.513**k)
h += rough
h -= sat((510 - r) / 180) * 270
# Approximate a sunward horizon test and local sky visibility at several scales.
light = np.ones_like(h)
occlusion = np.zeros_like(h)
for step in [1, 2, 4, 8, 16, 32, 64, 96]:
    left = np.roll(h, -step, 0)
    left = np.roll(left, int(step * 1.3), 1)
    light = np.minimum(light, sat(0.6 + (h - left + step * 0.69) / (step * 0.32 + 3.5)))
    broad = sum(np.roll(h, d, axis=ax) for ax in [0, 1] for d in [step, -step]) * 0.25
    occlusion += sat((broad - h) / step) * 0.18
dr, da = np.gradient(h)
da /= r * 3.6 / W
dr /= 1200 / H
ny = 1 / np.sqrt(1 + dr * dr + da * da)
sun = sat((0.39 + 0.82 * da - 0.62 * dr) * ny)
grain = noise(x * 0.69, z * 0.75)
cover = sat((ny - 0.45 + noise(x / 15, z / 27) * 0.16 + grain * 0.077 + np.clip(h / 900, -0.23, 0.2)) * 6)
texture = np.dstack([light * (sun * 0.86 + 0.14), cover, sat(0.95 - occlusion + grain * 0.12)])
Image.fromarray((texture * 255).astype("uint8")).save(out / "ridge.png", optimize=True)
((np.clip(h[::4, ::4], -720, 380) + 720) * 50).astype("<u2").tofile(out / "ridge.bin")
