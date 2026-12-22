"""Bake seamless 4D procedural fields in Cycles. One RGBA color+AO and
one RGBA tangent normal+roughness PNG per surface, all channels linear.
Run this from the repository root in headless Blender.
"""

import bpy as b
import numpy as np
from pathlib import Path
from math import pi

out = Path("public/maps").resolve()
out.mkdir(exist_ok=True, parents=True)
b.ops.wm.read_factory_settings(use_empty=True)
s = b.context.scene
s.render.engine = "CYCLES"
s.cycles.samples = 1
s.render.bake.margin = 0
b.ops.mesh.primitive_plane_add()
obj = b.context.object
mat = b.data.materials.new("Torus synthesis")
mat.use_nodes = True
obj.data.materials.append(mat)
nodes = mat.node_tree.nodes
nodes.clear()


def node(kind, **kw):
    a = nodes.new("ShaderNode" + kind)
    for k, v in kw.items():
        setattr(a, k, v)
    return a


def link(a, d, k=0):
    mat.node_tree.links.new(a, d.inputs[k])


def math(op, x, y=0):
    a = node("Math", operation=op)
    link(x, a)
    a.inputs[1].default_value = y
    return a.outputs[0]


uv = node("SeparateXYZ")
link(node("TexCoord").outputs["UV"], uv)
xyz = node("CombineXYZ")
angles = [math("MULTIPLY", uv.outputs[i], 2 * pi) for i in [0, 1]]
for i in range(3):
    link(math(["SINE", "COSINE"][i % 2], angles[i // 2]), xyz, i)
w = math("COSINE", angles[1])
rgb = node("CombineXYZ")
fields = []
for k in range(3):
    a = node("TexNoise", noise_dimensions="4D") if k != 1 else node("TexVoronoi", voronoi_dimensions="4D")
    link(xyz.outputs[0], a, "Vector")
    link(w, a, "W")
    fields.append(a)
    link(a.outputs[0], rgb, k)
emit = node("Emission")
link(rgb.outputs[0], emit, "Color")
link(emit.outputs[0], node("OutputMaterial"), "Surface")
im = node("TexImage")


def save(name, rgba):
    pic = b.data.images.new(name, N, N, alpha=True)
    pic.colorspace_settings.name = "Non-Color"
    pic.alpha_mode = "CHANNEL_PACKED"
    pic.pixels.foreach_set(np.ascontiguousarray(np.clip(rgba, 0, 1), dtype=np.float32).ravel())
    pic.filepath_raw = str(out / (name + ".png"))
    pic.file_format = "PNG"
    pic.save()
    b.data.images.remove(pic)


def wrap(x, a=1, b=0):
    return np.roll(x, (a, b), axis=(0, 1))


def blur(x, k):
    return (wrap(x, k) + wrap(x, -k) + wrap(x, 0, k) + wrap(x, 0, -k) + x * 4) / 8


def sat(x):
    return np.clip(x, 0, 1)


for index, (name, scale, cell, fine, strength, col) in enumerate(
    [
        ("snow", 3.8, 31, 65, 3.2, [0.79, 0.85, 0.91]),
        ("granite", 3.4, 3.7, 42, 6.3, [0.215, 0.204, 0.205]),
        ("soil", 4.2, 19, 46, 4.6, [0.42, 0.246, 0.122]),
        ("sandstone", 3.3, 6, 38, 4.7, [0.56, 0.235, 0.105]),
        ("weave", 5.6, 9, 43, 2.9, [0.70, 0.73, 0.78]),
    ]
):
    N = 512 if name == "weave" else 1024
    img = b.data.images.new("Fields", N, N, float_buffer=True)
    img.colorspace_settings.name = "Non-Color"
    im.image = img
    nodes.active = im
    im.select = True
    for a, sc in zip(fields, [scale, cell, fine]):
        a.inputs["Scale"].default_value = sc
    for a in fields[0::2]:
        a.inputs["Detail"].default_value = 7 if a == fields[0] else 3
        a.inputs["Distortion"].default_value = 0.31
        a.inputs["Roughness"].default_value = 0.67
    b.ops.object.bake(type="EMIT", use_clear=True, margin=0)
    raw = np.empty(N * N * 4, "f")
    img.pixels.foreach_get(raw)
    b.data.images.remove(img)
    field, cell, grain, _ = raw.reshape(N, N, 4).transpose(2, 0, 1)
    print(name, field.mean(), field.std(), cell.mean(), grain.std(), flush=True)
    y, x = np.indices((N, N), dtype="f") / N * (2 * pi)
    g = grain - 0.5
    f = field - 0.5
    layers = y + np.sin(x * 2) * 0.086 + np.sin(y * 3 - x) * 0.04 + blur(blur(f, 5), 3) * 0.24
    scree = sat((0.49 - cell) * 5)
    if name == "snow":
        ridge = (0.5 + 0.5 * np.sin(layers * 14 + np.sin(x * 6 + y) * 1.3)) ** 4
        h = 0.34 * f + 0.18 * g + 0.043 * ridge + 0.029 * scree
        tint = 1 + f * 0.83 + g * 0.53 + ridge * 0.04
    elif name == "soil":
        h = 0.72 * f + g * 0.46 + 0.19 * scree
        tint = 0.85 + f * 2.7 + g * 1.47 + 0.28 * scree
    elif name == "weave":
        h = (
            0.17 * abs(np.sin(layers * 6 + 2 * np.sin(x * 2 + y)))
            + 0.36 * f
            + 0.12 * g
            + 0.011 * np.sin(x * 218) * np.sin(y * 236)
        )
        tint = 0.9 + f * 0.77 + g * 0.8
    else:
        bands = np.sin(layers * 19) + 0.61 * np.sin(layers * 55) + 0.34 * np.sin(layers * 122)
        vein = sat((0.09 - abs(cell - 0.69)) * 12)
        h = 0.9 * f + 0.39 * g + 0.048 * bands - 0.12 * vein
        tint = 0.89 + f * 3 + g * 1.2 + 0.083 * bands - 0.28 * vein
    occlusion = sum(np.maximum(blur(h, k) - h, 0) for k in [1, 3, 8, 17])
    ao = sat(1 - occlusion * 1.48)
    dx = (wrap(h, 0, 1) - wrap(h, 0, -1)) * strength
    dy = (wrap(h, 1) - wrap(h, -1)) * strength
    n = np.stack((dx, dy, np.ones_like(dx)), axis=-1)
    n /= np.linalg.norm(n, axis=-1)[:, :, None] + 1e-6
    color = np.dstack([col[i] * tint * (1 + (i - 1) * f * 0.32) for i in range(3)] + [ao])
    if name != "weave":
        save(name, color)
    save(
        name + "-nr",
        np.dstack([n * 0.5 + 0.5, sat((0.72 if name == "snow" else 0.85) - g * 0.45 - f * 0.42)]),
    )
