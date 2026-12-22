"""Bake seamless material data for compacted soil, scree and erosion.
R/G tangent slope, B stone coverage with contact darkening, A fractal field.
No image inputs. Array coordinates wrap on both axes, including at chip edges.
"""
import numpy as np
from pathlib import Path
from PIL import Image

N = 1024
rng = np.random.default_rng(1403)
y, x = np.indices((N, N), dtype="f")


def lattice(n):
    a = rng.normal(size=(n, n)).astype("f")
    u, v = x * (n / N), y * (n / N)
    i, j = u.astype(int), v.astype(int)
    u -= i
    v -= j
    u, v = u*u*(3-2*u), v*v*(3-2*v)
    return ((a[j, i]*(1-u)+a[j, (i+1)%n]*u)*(1-v)
            + (a[(j+1)%n, i]*(1-u)+a[(j+1)%n, (i+1)%n]*u)*v)


field = sum(lattice(2**k)*.69**(k-2) for k in range(2, 10))
h = .46*lattice(86)+.24*lattice(221)+.088*lattice(512)
rock = np.zeros_like(h)
for _ in range(7400):
    i, j = rng.integers(0, N, 2)
    if field[j, i] < -0.48 and rng.random() < .79:
        continue
    a = 1.4 + 11*rng.random()**4
    b = a*(.35 + rng.random()*.5)
    angle = rng.uniform(0, np.pi)
    c, s = np.cos(angle), np.sin(angle)
    w = int(1.6*a)+1
    dy, dx = np.mgrid[-w:w+1, -w:w+1]
    index = (dy+j)%N, (dx+i)%N
    u, v = (c*dx-s*dy)/a, (s*dx+c*dy)/b
    z = np.maximum.reduce([abs(u), abs(v), abs(.78*u+.66*v), abs(.51*u-.84*v)])
    z += h[index]*.067
    profile = np.clip((1-z)*2.8, 0, 1) * (1-.31*u+.18*v)
    h[index] += profile*a*.25
    rock[index] += (profile*rng.uniform(.39,.78)-.35*np.clip((1.36-z)*4, 0, 1))

dx, dy = [(np.roll(h, 1, axis=k)-np.roll(h, -1, axis=k))*.59 for k in (1,0)]
length = np.sqrt(dx*dx+dy*dy+1)
data = np.dstack([.5+.5*dx/length, .5-.5*dy/length, .45+rock, .5+field*.155])
Image.fromarray(np.round(np.clip(data, 0, 1)*255).astype("uint8")).save(Path("public/maps/earth.png"))
