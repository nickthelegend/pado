"""Pado kit. Metres, +Y forward and Z up. Skin weights, NLA takes and mechanical pivots."""

import bpy, math, random, os
from mathutils import Vector as V
from math import sin, cos, pi

season_kit = os.environ.get("PADO_KIT") == "1"
variant = -1
random.seed(588)
R = random.random
black = "111721"
dark = "29313a"
steel = "9cabb4"
white = "edf3ed"
gold = "eba343"
red = "ec3017"


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)


reset()
skin = None
bindings = []
verts = []
faces = []
colors = []
flat = []


def point(p, col, light=1):
    if skin is not None:
        bindings.append(skin)
    verts.append(p)
    colors.append(tuple((int(col[i : i + 2], 16) / 255) ** 2.2 * light for i in (0, 2, 4)) + (1,))
    return len(verts) - 1


def face(seq, sharp=False):
    faces.append(seq)
    flat.append(sharp)


def join(a, b, sharp=False):
    for i in range(len(a)):
        face((a[i - 1], a[i], b[i], b[i - 1]), sharp)


def loft(rows, col, n=16, sharp=False):
    old = None
    for x, y, z, rx, ry, *rest in rows:
        ring = [
            point((x + rx * cos(i * 2 * pi / n), y + ry * sin(i * 2 * pi / n), z), rest[0] if rest else col)
            for i in range(n)
        ]
        if old:
            join(old, ring, sharp)
        else:
            face(ring[::-1], True)
        old = ring
    face(old, True)


def oval(p, s, col, n=14):
    x, y, z = p
    a, b, c = s
    loft(
        [
            (x, y, z + sin(t) * c, max(0.015, cos(t)) * a, max(0.015, cos(t)) * b)
            for t in [(i / 10 - 0.5) * pi for i in range(11)]
        ],
        col,
        n,
    )


def rod(a, b, r, col, r2=None, n=10):
    a = V(a)
    b = V(b)
    axis = (b - a).normalized()
    u = axis.orthogonal().normalized()
    v = axis.cross(u)

    def ring(p, s):
        return [point(p + s * (u * cos(i * 2 * pi / n) + v * sin(i * 2 * pi / n)), col) for i in range(n)]

    A = ring(a, r)
    B = ring(b, r if r2 is None else r2)
    join(A, B)
    face(A[::-1], True)
    face(B, True)


def box(p, s, col, ang=0):
    x, y, z = p
    a, b, c = s
    A = [
        point(
            (x + j * a, y + k * b * cos(ang) - l * c * sin(ang), z + k * b * sin(ang) + l * c * cos(ang)),
            col,
        )
        for l in [-1, 1]
        for j, k in [(-1, -1), (1, -1), (1, 1), (-1, 1)]
    ]
    join(A[:4], A[4:], True)
    face(A[3::-1], True)
    face(A[4:], True)


def part(name, p=(0, 0, 0)):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([V(x) - V(p) for x in verts], [], faces)
    attr = mesh.color_attributes.new(name="Color", type="BYTE_COLOR", domain="POINT")
    for i, c in enumerate(colors):
        attr.data[i].color = c
    for i, f in enumerate(mesh.polygons):
        f.use_smooth = not flat[i]
    obj = bpy.data.objects.new(name, mesh)
    obj.location = p
    bpy.context.collection.objects.link(obj)
    verts.clear()
    colors.clear()
    faces.clear()
    flat.clear()
    return obj


def export(name):
    bpy.ops.export_scene.gltf(
        filepath=os.path.abspath(".tmp/" + name + ".glb"),
        export_format="GLB",
        export_yup=True,
        export_vertex_color="ACTIVE",
        export_materials="EXPORT",
        export_cameras=False,
        export_animations=True,
        export_animation_mode="NLA_TRACKS",
        export_force_sampling=True,
    )
    reset()


def wheel(y, z, m):
    def torus(radius, tube, col, x=0, width=1):
        rings = []
        for i in range(52):
            a = i * pi / 26
            rings.append(
                [
                    point(
                        (
                            x + width * tube * sin(b),
                            y + cos(a) * (radius + tube * cos(b)),
                            z + sin(a) * (radius + tube * cos(b)),
                        ),
                        col,
                    )
                    for b in [j * pi / 5 for j in range(10)]
                ]
            )
        for i in range(52):
            join(rings[i - 1], rings[i])

    t = 0.062 if m else 0.038
    torus(z - t, t, black, 0, 1.08)
    torus(z - 2 * t, 0.016, dark, 0, 1.8)
    torus(.092,.015,steel,-.057)
    torus(.079,.004,black,-.058)
    torus(z-t*1.97,.004,gold if m else "7abfb8",.021)
    for i in range(24):
        a=i*pi/12
        if not i%4:
            rod((-.057,y+.035*cos(a),z+.035*sin(a)),(-.057,y+.087*cos(a+.23),z+.087*sin(a+.23)),.009,steel,n=6)
        rod((-.071,y+.096*cos(a),z+.096*sin(a)),(-.075,y+.096*cos(a),z+.096*sin(a)),.004,black,n=6)
    if y<0:
        for i in range(5):torus(.052+i*.008,.005,steel,.079+i*.005)
    for i in range(12):
        a=i*pi/6
        box((t*.88,y+cos(a)*(z-t),z+sin(a)*(z-t)),(.009,.022,.005),"b8b49c",a)
    rod((-0.09, y, z), (0.09, y, z), 0.043, dark)
    for i in range(32):
        a = i * pi / 16
        rod(
            (0.036 * (-1) ** i, y + 0.028 * cos(a + 1), z + 0.028 * sin(a + 1)),
            (0, y + (z - 2 * t) * cos(a), z + (z - 2 * t) * sin(a)),
            0.0028,
            steel,
            n=4,
        )
    # Alternating centre blocks and tapered shoulder lugs, with a staggered
    # footprint. Keep both axles centred after meshopt recentres the bounds.
    rows = 42 if m else 54
    for i in range(rows):
        a = i * 2*pi / rows
        for j in [-1, 0, 1]:
            angle = a + (.054 if m else .032) * (j != 0)
            x = j*t*.81
            old = None
            for h,scale in [(-.014,1),(.011 if m else .006,.81)]:
                ring = []
                for u,v in [(-1,-.65),(-.72,-1),(.82,-1),(1,-.5),(1,.8),(.58,1),(-1,1)]:
                    rad = z+h-.011*abs(j)
                    d = angle + (v*.012 + u*j*.004)*scale/rad
                    ring.append(point((x+t*.406*u*scale,y+cos(d)*rad,z+sin(d)*rad),
                                      "393737" if h>0 else "1a1b1d"))
                if old: join(old,ring,True)
                old = ring
            face(old,True)
    part("Rear" if y < 0 else "Front", (0, y, z))


# The bind pose is already in riding stance. Bones point vertically so
# pelvis and knee travel can be keyed in metres in the same basis.
def rider(snow, m, c, trim):
    global skin
    hip = 0.655 if snow else 1.145 if m else 1.02
    hips = V((-0.128, -0.048, hip) if snow else (0, -0.108 if m else -0.183, hip))
    shoulder = V((0.054, 0.087, 1.127) if snow else (0, 0.211, 1.521 if m else 1.394))
    head = shoulder + V((0.049 if snow else 0, 0.097, 0.188))
    pivots = {
        "Feet": ((0, 0, 0), None),
        "Hips": (hips, "Feet"),
        "Spine": (hips, "Hips"),
        "Head": (shoulder, "Spine"),
    }

    def cloth(a, b, r1, r2, col, first, second, fold=1):
        global skin
        a = V(a)
        b = V(b)
        axis = (b - a).normalized()
        u = axis.orthogonal().normalized()
        v = axis.cross(u)
        prev = None
        for k in range(19):
            t = k / 18
            mid = a.lerp(b, t)
            w = r1 * (1 - t) + r2 * t
            skin = {first: 1 - t, second: t} if first != second else {first: 1}
            ring = []
            for i in range(21):
                ang = i * pi * 2 / 21
                ridge = (
                    sin(t * 31 + sin(ang * 2 + t * 5) * 1.6) * 0.053
                    + sin(ang * 5 - t * 15) * 0.038
                    + 0.036 * sin(ang * 3 + t * 45)
                )
                r = w * (1 + fold * ridge) * (0.95 + 0.11 * sin(t * pi))
                ring.append(
                    point(
                        mid + (u * cos(ang) + v * sin(ang)) * r,
                        col,
                        (0.71 + 0.24 * sin(t * pi) + ridge * 1.6) * (0.79 if i == 5 else 1),
                    )
                )
            if prev:
                join(prev, ring)
            else:
                face(ring[::-1])
            prev = ring
        face(prev)

    for j in [-1, 1]:
        side = "L" if j < 0 else "R"
        foot = V((j * 0.142, j * 0.346, 0.128) if snow else (j * (.217 if m else .164), 0 if m else j * .15, .41))
        knee = V(
            (0.135 + j * 0.098, j * 0.302 - 0.014, 0.409) if snow else (j * (.223 if m else .179), .196 if m else .143 + j*.10, .794 if m else .72)
        )
        thigh = hips + V((j * 0.046, j * 0.094, 0) if snow else (j * 0.112, 0, 0))
        leg = "Knee" + side
        pivots[leg] = (knee, "Feet")
        # All four limb segments are solved relative to Feet in frame space.
        if not snow:
            pivots["Thigh"+side] = (thigh, "Feet")
            pivots["Boot"+side] = (foot, "Feet")
        pant = (["253445","211926","172343","181c24"][variant] if season_kit else "646974" if snow else "202b35")
        cloth(thigh, knee, 0.128 if snow or m else .094, 0.101 if snow or m else .073, pant, "Hips" if snow else "Thigh"+side, leg if snow else "Thigh"+side)
        skin = {leg: 1}
        oval(knee, (0.106, 0.106, 0.103), pant)
        cloth(knee, foot, 0.104 if snow or m else .078, 0.085 if snow or m else .057, pant, leg, "Feet" if snow else leg)
        if not snow:
            oval(knee+V((0,.061,0)),(.098,.073,.132),"344451")
            for i in range(4):
                box(knee+V((0,.132-.006*abs(2-i),.029*i-.054)),(.058,.008,.007),trim if i==3 else black,.1)
        skin = {"Feet" if snow else leg: 1}
        sock = foot.lerp(knee, 0.89 if m else 0.42)
        rod(foot, sock, 0.094 if m else 0.078, white if m else black, 0.115 if m else 0.095)
        if m:
            for t in [.47,.66,.84]:
                p = foot.lerp(knee,t)
                rod(p, p+V((0,0,.026)), .113, c if t>.8 else black, n=14)
                box(p+V((j*.105,0,.009)),(.014,.058,.018),steel)
        for t in [0.07, 0.21, 0.33, 0.4]:
            pt = foot.lerp(knee, t)
            rod(pt, pt + V((0, 0, 0.017)), 0.092, "465263" if snow else red if m else dark)
        if snow:
            oval(foot, (0.159, 0.083, 0.076), black)
            rod(foot + V((-0.127, 0, -0.036)), foot + V((0.122, 0, -0.036)), 0.05, dark)
            for a in [-0.065, 0.07]:
                rod(foot + V((a, -0.087, -0.026)), foot + V((a, -0.052, 0.064)), 0.019, "6d7881")
                rod(foot + V((a, -0.052, 0.064)), foot + V((a, 0.056, 0.063)), 0.019, black)
        else:
            skin = {"Boot"+side: 1}
            # Layered heel cup, contrasting rand, toe cap and sole.
            loft([(* (foot+V((0,y,z))), w,d,tone) for y,z,w,d,tone in [
                (.052,-.08,.084,.169,black),(.05,-.064,.088,.178,dark),
                (.049,-.052,.089,.179,"b6ac98"),(.045,-.046,.088,.17,black),
                (.039,-.018,.086,.166,white if m else dark),
                (.02,.029,.08,.121,black),(0,.061,.07,.092,dark)]],black,24)
            for i in range(3):
                rod(foot+V((-.058,.058+.027*i,.05-.014*i)),
                    foot+V((.058,.058+.027*i,.05-.014*i)),.007,c if m else trim,n=7)
            rod(foot+V((-.052,-.107,-.028)),foot+V((.052,-.107,-.028)),.012,c)

    skin = {"Hips": 1}
    oval(hips, (0.19, 0.187, 0.137), "283443")
    skin = {"Spine": 1}
    across = V((0.78, -0.625, 0) if snow else (1, 0, 0))
    forward = V((-across.y, across.x, 0))

    def jacket(t, x=0, y=0):
        return hips.lerp(shoulder, t) + across * x + forward * y

    prev = None
    for k in range(33):
        t = k / 28 - 0.1
        w = (.216 if snow else .217 if m else .186) + 0.02 * cos(2 * pi * t) + 0.026 * t
        ring = []
        for i in range(36):
            a = i * pi / 18
            drape = (
                0.009 * sin(5 * a + 7 * t)
                + 0.008 * cos(13 * a + 4 * t)
                + 0.007 * sin(43 * t + 2.7 * cos(3 * a))
            )
            pt = jacket(t, cos(a) * (w + drape), sin(a) * ((.169 if snow else .164 if m else .143) + drape))
            pt.z += 0.011 * sin(3 * a + t * 16)
            shade = (0.82 + drape * 7) * (0.73 if i in [0, 18] else 1)
            panel = c if snow else white if m else black
            stripe = 19 <= k <= 25 if snow or m else 8 <= k <= 11 or 16 <= k <= 19
            ring.append(point(pt, black if k < 2 else panel if stripe else c, shade))
        if prev:
            join(prev, ring)
        else:
            face(ring[::-1])
        prev = ring
    face(prev)
    # Webbing, waist belt, a hood and a ripstop pack with a rolled top and
    # two independent pockets. All trim follows the jacket twist.
    for j in [-1, 1]:
        rod(jacket(0.19, j * 0.147, -0.112), jacket(0.91, j * 0.167, -0.132), 0.03, black)
        rod(jacket(0.91, j * 0.167, -0.132), jacket(0.91, j * 0.149, 0.139), 0.031, dark)
        rod(jacket(0.86, j * 0.15, 0.132), jacket(0.16, j * 0.162, 0.131), 0.026, black)
        rod(jacket(0.2, j * 0.177, -0.135), jacket(0.25, j * 0.22, 0.059), 0.027, black)
        rod(jacket(0.2, j * 0.218, 0.059), jacket(0.17, 0, 0.18), 0.024, black)
    oval(jacket(1.007, 0, -0.052), (0.212, 0.188, 0.094), trim if snow else dark)
    if not snow:
        # Vented back protector with flexible, overlapping splines. The
        # downhill shell carries a narrow hydration bladder underneath.
        for k in range(8):
            t = .12 + k*.106
            w = .128 + .053*sin(pi*t)
            for j in [-1,1]:
                old = None
                for dt, depth, col in [(0,.178,black),(.019,.209,dark),(.093,.213,"485663" if m else "164471"),(.108,.197,black)]:
                    row=[]
                    for i in range(10):
                        u=i/9
                        pt=jacket(t+dt+.063*u,j*(.008+u*w),-depth+.094*u*u)
                        row.append(point(pt, trim if (i==8 or k in [1,6] and i>4) else col))
                    if old:
                        for i in range(9): face((old[i],old[i+1],row[i+1],row[i]))
                    old=row
                if k%2:
                    rod(jacket(t+.101,j*.113,-.183),jacket(t+.106,j*.115,-.191),.009,steel,n=6)
        for j in [-1,1]:
            rod(jacket(.25,j*.144,-.139),jacket(.92,j*.159,-.135),.013,black)
        if not m:
            for j in [-1,1]:
                rod(jacket(.2,0,-.22),jacket(.28,j*.058,-.206),.01,trim)
                rod(jacket(.69,0,-.22),jacket(.78,j*.083,-.203),.014,trim)
    else:
        prev = None
        for t, w, deep, tone in [
            (0.175, 0.112, 0.052, black),
            (0.24, 0.169, 0.088, "283440"),
            (0.39, 0.158, 0.102, "334450"),
            (0.41, 0.158, 0.1, black),
            (0.45, 0.158, 0.096, "28323c"),
            (0.86, 0.158, 0.092, "354351"),
            (0.9, 0.155, 0.092, black),
            (1.043, 0.114, 0.058, "293644"),
        ]:
            ring = [
                point(jacket(t, w * cos(i * pi / 14), -0.198 + deep * sin(i * pi / 14)), tone, 0.82 + 0.23 * R())
                for i in range(28)
            ]
            if prev:
                join(prev, ring)
            else:
                face(ring[::-1])
            prev = ring
        face(prev)
        for j in [-1, 1]:
            rod(jacket(0.35, j * 0.113, -0.248), jacket(0.88, j * 0.096, -0.256), 0.013, black)
            rod(jacket(0.35, j * 0.102, -0.257), jacket(0.84, j * 0.093, -0.26), 0.004, "94a2a7")
            for t in [0.33, 0.62, 0.82]:
                rod(jacket(t, j * 0.081, -0.269), jacket(t + 0.022, j * 0.146, -0.24), 0.013, dark)
                oval(jacket(t, j * 0.108, -0.26), (0.016, 0.016, 0.021), steel)
            rod(jacket(0.46, j * 0.053, -0.274), jacket(0.72, -j * 0.053, -0.275), 0.006, "84929a")
        rod(jacket(0.73, -0.138, -0.205), jacket(1.23, -0.155, -0.178), 0.008, black)
        oval(jacket(0.794, 0, -0.277), (0.025, 0.012, 0.03), c)
    # Weatherproof placket, offset radio clip, seam tape and removable torso armour.
    for j in [-1,1]:
        for i in range(16):
            t=.13+i*.044
            q=jacket(t,j*.009,.178+.009*sin(34*t))
            rod(q,q+V((0,0,.026)),.007,black if j<0 else steel,n=6)
        rod(jacket(.68,.025*j,.182),jacket(.75,.139*j,.145),.007,white)
        rod(jacket(.29,.05*j,.176),jacket(.42,.16*j,.139),.009,dark)
        if not snow:
            for i in range(5):
                t=.29+i*.111
                rod(jacket(t,.012*j,.192),jacket(t+.059,(.114+i*.009)*j,.158),.032,"374659" if m else "1e3037",.024,7)
            rod(jacket(.83,.02*j,.196),jacket(.905,.165*j,.157),.011,trim)
            rod(jacket(.32,j*.056,-.212),jacket(.79,j*.092,-.198),.009,c)
    if m:
        # Overlapping rigid vest segments with a split sternum.
        for j in [-1,1]:
            for i in range(4):
                t=.31+i*.157
                rod(jacket(t,.018*j,.213),jacket(t+.064,j*(.139+.02*i),.162),.047,white,.042,8)
            rod(jacket(.87,j*.05,.229),jacket(.96,j*.236,.11),.061,c,.048,10)
    if not snow and not m:
        path=[jacket(.7,-.11,-.18),jacket(1.09,-.166,-.097),jacket(.918,-.175,.143),jacket(.57,-.13,.19),jacket(.61,-.05,.218)]
        for a,b in zip(path,path[1:]):rod(a,b,.009,"4fd4ff")
    if season_kit:
        # Topstitched colour blocking. The premium shell has separate down
        # baffles on snow and stepped impact plates for the two bike rigs.
        for j in [-1, 1]:
            rod(jacket(.15,j*.17,-.15),jacket(.83,j*.169,-.15),.014,trim)
            for k in range(4):
                t=.41+k*.095
                rod(jacket(t,0,-.289 if snow else -.217),jacket(t+.075,j*.111,-.27 if snow else -.18),.011,c if k<3 else trim)
        if variant == 3:
            for k in range(6):
                lo=.03+k*.155
                prev=None
                for l in range(7):
                    u=l/6
                    w=.223+.024*sin(pi*u)+.026*lo
                    d=.18+.027*sin(pi*u)
                    ring=[]
                    for i in range(40):
                        a=i*pi/20
                        tone=black if l==0 or k==0 else trim if k==4 else c
                        if not snow and i%20 in [0,1,19]: tone=black
                        ring.append(point(jacket(lo+.154*u+.038*abs(cos(a)),w*cos(a),d*sin(a)),tone,.67+.33*sin(pi*u)))
                    if prev: join(prev,ring,not snow)
                    prev=ring
            oval(jacket(1.03,0,-.117),(.271,.222,.112),c if snow else black,32)
            for j in [-1,1]:
                rod(jacket(.056,j*.012,.195),jacket(.97,j*.012,.212),.009,black)
                for k in range(4):
                    rod(jacket(.28+.13*k,j*.027,.213),jacket(.38+.13*k,j*.171,.173),.014,black if snow else steel)
                rod(jacket(.32,j*.123,-.239 if snow else -.174),jacket(.79,j*.103,-.273 if snow else -.178),.015,c)
    skin = {"Head": 1}
    # The mirrored lens uses a reserved vertex colour. Recessed vents break
    # the silhouette of the ABS shell and curve with the crown.
    def H(x,y,z):return head+V((x,y,z))
    shell="ebf2ec" if snow else ("e9361f" if m else "132735")
    oval(H(0,-.012,-.048),(.141,.17,.142),black,32)
    loft([(*H(0,-.008,z),w,d,col) for z,w,d,col in [
        (-.065,.139,.17,black),(-.018,.158,.184,dark),(.001,.163,.192,shell),
        (.054,.161,.19,shell),(.067,.159,.185,trim),(.08,.153,.177,shell),
        (.119,.13,.149,shell),(.148,.084,.106,shell),(.156,.043,.068,shell)]],shell,36)
    for j in [-1,1]:
        oval(H(j*.14,-.022,-.062),(.02,.073,.071),dark)
        rod(H(j*.14,-.088,-.005),H(j*.154,.078,-.021),.019,black)
        rod(H(j*.153,-.086,-.013),H(j*.165,.058,-.023),.007,trim)
        for i in range(3):
            x=j*(.031+i*.034)
            oval(H(x,.042,.154-.017*i),(.01,.062,.006),black)
            oval(H(x,-.135,.101-.013*i),(.01,.029,.009),dark)
        rod(H(j*.158,-.018,-.038),H(j*.168,-.018,-.038),.015,steel)
        rod(H(j*.168,-.018,-.038),H(j*.17,-.018,-.038),.008,black)
    if snow:
        # Exposed white crown and elastic goggle strap. The folded collar
        # rides on the shoulders, leaving the head free to turn.
        for i in range(28):
            a = 1.05 + i * (2*pi-2.10)/28
            b = 1.05 + (i+1) * (2*pi-2.10)/28
            def strap(t):
                return H(.159*sin(t), -.01+.187*cos(t), -.022+.022*cos(t))
            rod(strap(a), strap(b), .019, "181f2a", n=8)
        skin = {"Spine": 1}
        for i in range(3):
            oval(jacket(.963+i*.042,0,-.097),(.193-.008*i,.143,.05),c,32)
        skin = {"Head": 1}
    else:
        # Laminated peak. A swept lip and raised ribs leave a shadow above
        # the goggle seal. The rear strap wraps the shell below twin vents.
        last=None
        for i in range(29):
            u=i/14-1
            row=[]
            for y,z,tone in [(.07,.075,shell),(.175,.079,c),(.276,.089,c),
                             (.325,.105,trim),(.328,.094,black),(.17,.063,dark),(.07,.061,black)]:
                row.append(point(H(.158*u,y*(1-.27*u**4),z-.049*u*u),tone))
            if last: join(last,row,True)
            last=row
        prev=None
        for i in range(51):
            a=.94+(2*pi-1.88)*i/50
            col=trim if i%17 in (2,3,5) else black
            row=[point(H(.166*sin(a),-.01+.193*cos(a),z+.013*cos(a)),tone)
                 for z,tone in [(-.029,col),(-.022,col),(.006,col),(.012,c)]]
            if prev:
                for k in range(3):face([prev[k],prev[k+1],row[k+1],row[k]])
            prev=row
        for j in [-1,1]:
            for i in range(3):
                x=j*(.031+.038*i)
                rod(H(x,-.187+i*.013,.04),H(x*1.27,-.162+.014*i,.092),.012,black,.007,8)
            rod(H(.016*j,-.106,.144),H(.127*j,-.117,.085),.013,trim,.009,9)
            rod(H(.016*j,-.102,.146),H(.033*j,.142,.116),.012,trim,.009,9)
            rod(H(j*.144,-.082,-.057),H(j*.067,-.168,-.065),.017,c,.022)
    # Wraparound cylindrical shield with a raised nose and moulded rim.
    for inset,tone in [(0,black),(.009,"00fffd")]:
        old=None
        for k in range(9):
            u=k/8
            strip=[]
            for i in range(33):
                a=(i/16-1)*(1.16-inset*6)
                z=-.098+inset+u*(.124-2*inset)+.026*(1-u)*math.exp(-a*a*33)
                v=.007*sin(pi*u)-.015*abs(a)**5
                strip.append(point(H((.164+v+inset)*sin(a),.042+(.172+v+inset)*cos(a),z),tone))
            if old:
                for i in range(32):face([old[i+1],old[i],strip[i],strip[i+1]])
            old=strip
    for j in [-1,1]:
        if not snow:
            rod(H(j*.129,.014,-.085),H(j*.061,.211,-.132),.046,shell,.039,8)
            rod(H(j*.138,-.016,.035),H(j*.099,.264,.079),.016,trim,.018)
            rod(H(j*.142,.043,.024),H(j*.137,.224,.061),.013,black)
            if m:
                rod(H(j*.112,.197,-.038),H(j*.115,.207,-.037),.009,white)
                rod(H(j*.112,.201,-.037),H(j*.173,.119,-.051),.004,white)
        else:
            rod(H(j*.048,.17,-.126),H(j*.119,.111,-.092),.012,dark)
    if not snow:
        oval(H(0,.21,-.127),(.093,.047,.043),shell,20)
        for i in range(-3,4):box(H(.016*i,.245,-.125),(.004,.004,.023),black,.23)

    for j in [-1, 1]:
        side = "L" if j < 0 else "R"
        arm = "Arm" + side
        lower = "Hand" + side
        top = jacket(0.92, j * 0.214, 0)
        elbow = V(
            (j * .462, -j * .246 + .045, .967 + j * .072) if snow else (j * (.47 if m else .488), .147, 1.316 if m else 1.258)
        )
        hand = V(
            (j * .664 + .051, -j * .243 + .214, .817 + j * .129) if snow else (j * 0.361, 0.423, 1.113)
        )
        pivots[arm] = (top, "Spine" if snow else "Feet")
        pivots[lower] = (elbow, arm if snow else "Feet")
        skin = {arm: 1}
        oval(top, (0.103, 0.097, 0.101), c)
        cloth(top, elbow, .108 if snow or m else .085, .084 if snow or m else .067, c, arm, arm)
        if snow or m:
            rod(top.lerp(elbow,.24),top.lerp(elbow,.31),.109,trim,.106,24)
            if m:
                oval(top,(.129,.125,.111),white,20)
                oval(top+V((j*.035,0,.039)),(.126,.127,.103),c,20)
        skin = {arm: 1}
        if season_kit:
            if variant==3:
                for k in range(5):
                    u=k*.176
                    rod(top.lerp(elbow,u),top.lerp(elbow,u+.166),.133-k*.007,c if k!=2 else black,.124-k*.006,18)
                oval(top,(.139,.134,.126),c if snow else "343c4a",24)
                for k in range(3):
                    t=.12+k*.133
                    rod(top.lerp(elbow,t),top.lerp(elbow,t+.053),.137-.007*k,trim if k==0 else black,n=16)
            else:
                for k in range(3):
                    t=.46+k*.12
                    rod(top.lerp(elbow,t),top.lerp(elbow,t+.057),.105-k*.004,trim if k!=1 else black,n=15)
        oval(elbow, (0.083, 0.083, 0.081), c)
        rod(top.lerp(elbow,.22),top.lerp(elbow,.36),.112 if snow else .105 if m else .089,black)
        rod(top.lerp(elbow,.371),top.lerp(elbow,.41),.109 if snow else .104 if m else .09,trim)
        if not snow:
            skin = {lower: 1}
            oval(elbow+V((.041*j,-.022,0)),(.068,.092,.085),dark)
            for k in range(3):rod(elbow.lerp(hand,.17+.11*k),elbow.lerp(hand,.21+.11*k),.091-.003*k,black)
        cloth(elbow, hand, .09 if snow or m else .076, .061 if snow or m else .052, white if m else c, arm if snow else lower, lower)
        skin = {lower: 1}
        rod(elbow.lerp(hand, 0.64), elbow.lerp(hand, 0.75), 0.073, trim)
        rod(elbow.lerp(hand, 0.85), hand, 0.064, black)
        oval(hand, (0.061, 0.073, 0.07), dark if snow else black)
        for i in range(4):
            oval(hand+V((.022*i-.033,.056,.019)),(.011,.015,.021),trim if i==1 else "52616a")
            start = hand + V((0.023 * i - 0.032, 0, -0.028))
            rod(start, start + V((0.008, 0.014, -0.074 if snow else -0.035)), 0.015, black, 0.012, 7)
        oval(hand + V((-0.053 * j, 0.037, -0.024)), (0.024, 0.026, 0.046), black)
    obj = part("Rider")
    uv = obj.data.uv_layers.new()
    for lp in obj.data.loops:
        p = obj.data.vertices[lp.vertex_index].co
        uv.data[lp.index].uv = (p.x * 2.1 + p.y * 0.97, p.z * 2 + p.y * 0.35)
    for key in pivots:
        group = obj.vertex_groups.new(name=key)
        for index, weights in enumerate(bindings):
            if key in weights and weights[key] > 0:
                group.add([index], weights[key], "REPLACE")
    bindings.clear()
    skin = None
    rig = bpy.data.armatures.new("Downhill")
    ob = bpy.data.objects.new("RidingRig", rig)
    bpy.context.collection.objects.link(ob)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.mode_set(mode="EDIT")
    for key, (p, parent) in pivots.items():
        b = rig.edit_bones.new(key)
        b.head = p
        b.tail = V(p) + V((0, 0, 0.19))
        if parent:
            b.parent = rig.edit_bones[parent]
    bpy.ops.object.mode_set(mode="OBJECT")
    mod = obj.modifiers.new("Skin", "ARMATURE")
    mod.object = ob
    obj.parent = ob
    ob.animation_data_create()
    for key in ["Stance", "CarveL", "CarveR", "Pump", "Balance", "Grab", "Land", "Tumble"] + (["Salute", "Invert"] if season_kit else []):
        action = bpy.data.actions.new(key)
        ob.animation_data.action = action
        for k in range(5):
            f = k / 4
            frame = 1 + 6 * k
            a = sin(f * 2 * pi)
            pulse = sin(pi * f)
            lean = {"CarveL": -1, "CarveR": 1}.get(key, 0) * (0.9 + 0.1 * pulse)
            grab = pulse if key == "Grab" else 0
            fall = f if key == "Tumble" else 0
            crouch = {
                "Stance": 0.1 + 0.06 * a,
                "Pump": 0.56 + 0.4 * a,
                "Land": pulse,
                "Grab": grab,
                "Tumble": pulse,
            }.get(key, 0.2 * abs(lean))
            swing = a if key == "Balance" else 0.08 * a
            for b in ob.pose.bones:
                b.rotation_mode = "XYZ"
                b.rotation_euler = (0, 0, 0)
                b.location = (0, 0, 0)
                j = 1 if b.name.endswith("R") else -1
                if b.name == "Hips":
                    b.location = (0.113 * lean, -0.133 * crouch, 0.041 * crouch)
                if b.name.startswith("Knee"):
                    b.location = (0.066 * lean + 0.085 * crouch * int(snow), -0.045 * crouch, -0.04 * crouch)
                if b.name == "Spine":
                    b.rotation_euler = (
                        -0.37 * crouch - 0.04 * a - 0.54 * fall,
                        0.24 * lean,
                        0.37 * lean + 0.067 * swing - 0.36 * grab,
                    )
                if b.name == "Head":
                    b.rotation_euler = (0.17 * crouch, -0.29 * lean + (0.21 if snow else 0), -0.12 * lean)
                if b.name.startswith("Arm"):
                    if snow:
                        b.rotation_euler = (
                            j * 0.31 * swing + j * 0.36 * grab + j * 1.32 * fall,
                            j * 0.15 * lean,
                            0.49 * lean - j * (0.04 + 0.34 * swing) + j * 0.77 * grab,
                        )
                    else:
                        b.location = (lean * 0.043, -0.069 * crouch, 0.039 * crouch)
                if b.name.startswith("Hand") and snow:
                    b.rotation_euler = (0.38 * grab + 0.48 * fall, 0.09 * swing, j * 0.41 * grab)
                if b.name == "Feet" and fall:
                    b.rotation_euler = (fall * 2 * pi, 0, 0.53 * sin(pi * fall))
                if key in ("Salute","Invert"):
                    if b.name=="Spine":
                        b.rotation_euler.x-=pulse*(.49 if key=="Invert" else .2)
                        b.rotation_euler.z+=.26*pulse
                    if b.name=="Hips":b.location.y=-.126*pulse
                    if b.name=="ArmR" and key=="Salute":b.rotation_euler.x=1.91*pulse
                    if b.name=="ArmL" and snow:b.rotation_euler.z=-.72*pulse
                    if b.name=="Head":b.rotation_euler.x=.36*pulse
                b.keyframe_insert(data_path="rotation_euler", frame=frame)
                b.keyframe_insert(data_path="location", frame=frame)
        track = ob.animation_data.nla_tracks.new()
        track.name = key
        track.strips.new(key, 1, action)
        track.mute = True
        ob.animation_data.action = None


if season_kit:
    exec(compile(open("assets-src/season.py").read(), "assets-src/season.py", "exec"))
    bpy.ops.wm.quit_blender()
    raise SystemExit(0)

for name in ["Avalanche", "Trail", "Moto"]:
    snow = name == "Avalanche"
    m = name == "Moto"
    c = "ff5310" if snow else "fb4318" if m else "088fd9"
    trim = "ff8625" if snow else white if m else "d9fcf9"
    if snow:
        # A twin-tip board with a narrow waist, laminated edges and cambered nose.
        last = None
        for i in range(33):
            a = i / 16 - 1
            w = (0.139 + 0.017 * a * a) * max(0.035, 1 - max(0, abs(a) - 0.84) ** 2 / 0.0257) ** 0.5
            z = 0.025 + 0.125 * (max(0, abs(a) - 0.79) / 0.21) ** 2
            ring = [
                point((a * 0.324 + b * 0.926, a * 0.79 - b * 0.379, z + h), col)
                for b, h, col in [(-w, 0, black), (-w, 0.022, trim), (w, 0.022, dark), (w, 0, black)]
            ]
            if last:
                join(last, ring, True)
                if i%9 in [0,1,4] and 2<i<31:
                    for side in [-1,1]:
                        def graphic(f,b):
                            return point((f*.324+b*.926,f*.79-b*.379,.049+.125*(max(0,abs(f)-.79)/.21)**2),white if i%9==1 else "0bd7c6")
                        face([graphic(a-.065,0),graphic(a-.021,w*side*.96),graphic(a+.012,w*side*.96),graphic(a-.034,0)])
            for b in [-w,w]:
                if abs(a)<.86: rod((a*.324+b*.926,a*.79-b*.379,z+.02),((a+.063)*.324+b*.926,(a+.063)*.79-b*.379,z+.02),.003,steel,n=5)
            last = ring
        for j in [-1, 1]:
            for k in [-1,1]:
                box((j*.142+k*.062,j*.346-.09,.126),(.031,.014,.021),steel)
                box((j*.142+k*.062,j*.346-.106,.132),(.021,.006,.01),trim)
                rod((j*.142+k*.062,j*.346-.085,.121),(j*.142+k*.062,j*.346+.085,.153),.022,trim)
            box((j * 0.142, j * 0.346, 0.054), (0.118, 0.088, 0.024), black)
            rod(
                (j * 0.142 - 0.111, j * 0.346, 0.06),
                (j * 0.142 - 0.085, j * 0.346, 0.189),
                0.036,
                dark,
                0.045,
            )
            rod((j * 0.142 - 0.102, j * 0.346, 0.077), (j * 0.142 - 0.112, j * 0.346, 0.129), 0.041, trim)
    else:
        for j in [-1, 1]:
            wheel(j * (0.73 if m else 0.626), 0.36 if m else 0.354, m)
        axle = 0.73 if m else 0.626
        for j in [-1, 1]:
            x = j * 0.075
            rod((x, -axle, 0.36), (x, 0.01, 0.33), 0.04 if m else 0.02, dark)
            rod((x, -axle, 0.36), (x, -0.2, 0.74), 0.017, black)
            rod((x, -0.2, 0.74), (x, -0.02, 0.67), 0.022, c)
            rod((x - 0.012, -axle, 0.36), (x + 0.012, -axle, 0.36), 0.039, steel)
        # Chain plates, rollers, sprocket and return path.
        # The derailleur, cage and lower chain move with the rear axle.
        route = [(-axle, .446), (0,.391), (0,.249)]
        if not m:
            pulleys=[(-axle+.033,.243),(-axle+.134,.16)]
            for y,z in pulleys:
                for x,r,tone in [(.104,.034,black),(.125,.023,dark),(.136,.009,steel)]:
                    rod((x,y,z),(x+.014,y,z),r,tone,n=14)
            rod((.138,-axle,.36),(.138,*pulleys[0]),.028,dark,.019)
            rod((.146,*pulleys[0]),(.146,*pulleys[1]),.014,steel,.011)
            rod((.094,*pulleys[0]),(.094,*pulleys[1]),.011,black)
            route.extend([(-axle+.14,.126),(-axle+.102,.15),(-axle+.063,.248)])
        route.extend([(-axle,.274),(-axle-.085,.36),route[0]])
        for a,b in zip(route, route[1:]):
            if a[0]==b[0] and not a[0]: continue
            n=max(2,round(math.dist(a,b)/.021))
            start=V((.109,*a))
            end=V((.109,*b))
            for i in range(n):
                pt = start.lerp(end,i/n)
                rod(pt,start.lerp(end,(i+1)/n),.007,"b69a5e" if i%2 else steel,n=5)
                rod((.1,pt.y,pt.z),(.118,pt.y,pt.z),.005,steel,n=6)
        part("Swing")
        for j in [-1, 1]:
            x = j * 0.075
            rod((x, axle, 0.36), (x, 0.55, 0.73), 0.023, steel)
            rod((x, axle, 0.35), (x, 0.588, 0.59), 0.038, white if m else dark)
        part("Fork")
        rod((0, -0.2, 0.54), (0, 0.11, 0.787), 0.032, "36404b")
        rod((0, -0.185, 0.555), (0, 0.046, 0.738), 0.027, steel)
        spring = V((0, -0.18, 0.557))
        axis = V((0, 0.226, 0.178))
        for i in range(110):

            def coil(t):
                return (
                    spring + axis * t + V((0.047 * cos(t * 50), 0.031 * sin(t * 50), -0.037 * sin(t * 50)))
                )

            rod(coil(i / 110), coil((i + 1) / 110), 0.009, gold, n=6)
        part("Shock")
        for j in [-1, 1]:
            x = j * 0.075
            rod((0.02 * j, 0.485, 1.07), (0.38 * j, 0.42, 1.112), 0.017, dark)
            rod((0.29 * j, 0.438, 1.112), (0.438 * j, 0.413, 1.112), 0.026, black)
            rod((0.28 * j, 0.48, 1.111), (0.421 * j, 0.47, 1.11), 0.008, steel)
            rod((0, 0.32, 0.39), (0.12 * j, 0.25, 0.77), 0.031, steel)
        rod((0, -0.21, 0.78), (0, 0.46, 0.94), 0.045, c)
        rod((0, -0.22, 0.92), (0, 0, 0.32), 0.033, black)
        rod((0, 0, 0.32), (0, 0.47, 0.865), 0.049, c)
        for j in [-1, 1]:
            rod((0.075 * j, 0.609, 0.573), (0.075 * j, 0.48, 1.07), 0.036, gold if m else black)
        oval((0, -0.23, 0.899), (0.093, 0.194, 0.035), black)
        rod((-0.14, 0, 0.32), (0.14, 0, 0.32), 0.047, dark)
        for j in [-1, 1]:
            if m:
                rod((j*.105,0,.32),(j*.282,0,.32),.021,steel)
            else:
                rod((j*.11,0,.32),(j*.11,j*.15,.32),.017,steel)
            for k in [-1,0,1]:
                rod((j*(.154 if m else .11),(.0 if m else j*.15)+k*.038,.32),
                    (j*(.28 if m else .215),(.0 if m else j*.15)+k*.038,.32),.009,black,n=7)
        for i in range(26):
            a=i*pi/13
            rod((.109,.071*cos(a),.32+.071*sin(a)),(.109,.071*cos(a+.243),.32+.071*sin(a+.243)),.009,steel,n=5)
        for j in [-1,1]:
            for i in range(3):
                rod((j*.075,.52+i*.012, .954-i*.045),(j*.075,.526+i*.012,.934-i*.045),.042,trim,n=12)
            rod((j*.255,.454,1.12),(j*.176,.615,.91),.006,black)
            rod((j*.176,.615,.91),(j*.097,axle,.418),.006,black)
            box((j*.077,axle-.059,.422),(.022,.039,.042),dark)
        if m:
            for j in [-1,1]:
                for i in range(6):
                    box((j*.112,.165,.53+.028*i),(.068,.092,.006),steel,.19)
                    a=i*pi/3
                    rod((j*.201,.063+.078*cos(a),.508+.078*sin(a)),(j*.21,.063+.078*cos(a),.508+.078*sin(a)),.009,black,n=6)
                rod((j*.206,.063,.508),(j*.212,.063,.508),.066,dark,n=24)
                rod((j*.214,.063,.508),(j*.219,.063,.508),.045,"6b737b",n=24)
                path=[(.118,.154,.62),(.149,.32,.5),(.174,.24,.367),(.184,.013,.389),(.193,-.274,.58),(.153,-.52,.79)]
                for a,b in zip(path,path[1:]):rod((j*a[0],*a[1:]),(j*b[0],*b[1:]),.028,"9f774e")
                for i in range(3):
                    rod((j*.161,-.72+i*.095,.836-i*.027),(j*.161,-.746+i*.095,.843-i*.027),.069,dark)
                for i in range(14):
                    y=.06+.018*i
                    rod((j*.169,y,.78+.06*sin(i*7)),(j*.17,y+.057,.808+.06*sin(i*7)),.0017,"edc9b6",n=4)
                for i in range(32):
                    y=.08+R()*.27
                    oval((j*.17,y,.70+R()*.099),(.002,.004+R()*.014,.004+R()*.009),"623723",6)
            oval((0, 0.08, 0.52), (0.185, 0.228, 0.19), dark)
            for j in [-1, 1]:
                rod((j * 0.15, 0.063, 0.508), (j * 0.204, 0.063, 0.508), 0.108, steel)
                rod((j * 0.139, -0.31, 0.72), (j * 0.162, -0.8, 0.857), 0.064, steel)
                rod((j * 0.162, -0.8, 0.857), (j * 0.162, -0.82, 0.868), 0.045, black)
                # Sculpted radiator shrouds and tapered side covers.
                for ys,col in [([(-.61,.824,.036),(-.42,.777,.096),(-.21,.735,.104),(-.1,.76,.07)],white),
                               ([(.018,.786,.101),(.155,.779,.141),(.331,.86,.115),(.392,.895,.027)],c)]:
                    old=None
                    for y,z,h in ys:
                        row=[point((j*x,y,z+h*u),tone) for x,u,tone in [
                            (.106,-1,black),(.164,-.89,col),(.194,.32,col),(.189,.49,black),
                            (.177,.57,white),(.145,1,col),(.102,.82,black)]]
                        if old:join(old,row,True)
                        old=row
                for k in range(4):
                    rod((j*.163,-.813+k*.007,.866-k*.003),(j*.164,-.82+k*.007,.869-k*.003),.052,steel if k%2 else dark,n=24)
                rod((j*.164,-.824,.87),(j*.164,-.831,.873),.035,"06080a",n=22)
            # Creased mudguards, a gripper saddle and steering head.
            for section in [[(.36,.748,.088),(.63,.821,.115),(.78,.831,.132),(1.02,.784,.096),(1.126,.763,.065)],
                            [(-.165,.824,.129),(-.49,.891,.151),(-.72,.937,.112),(-.99,.974,.091),(-1.04,.978,.061)]]:
                old=None
                for y,z,w in section:
                    row=[point((w*u,y,z+h),tone) for u,h,tone in [
                        (-1,-.013,black),(-1,0,red),(-.66,.025,c),(-.55,.029,white),(-.46,.033,c),
                        (0,.042,c),(.46,.033,c),(.55,.029,white),(.66,.025,c),(1,0,red),(1,-.013,black),(0,.021,dark)]]
                    if old:join(old,row,True)
                    old=row
                face(old,True)
            oval((0,-.113,.914),(.134,.403,.057),black,24)
            for i in range(7):
                rod((-.108,-.36+i*.051,.954),(.108,-.36+i*.051,.954),.008,c)
            loft([(0,.607,.875,.096,.031),(0,.592,.942,.161,.038),(0,.547,1.145,.16,.027)],black)
    part("Kit")
    rider(snow, m, c, trim)
    if not snow:
        # Handlebar camera kit in eye space, complete with knurled grips, cables and brake levers.
        rod((-0.14, 0.66, -0.36), (0.14, 0.66, -0.36), 0.021, dark)
        rod((0, 0.67, -0.53), (0, 0.66, -0.36), 0.038, black)
        box((0, 0.667, -0.359), (0.081, 0.037, 0.033), red if m else black)
        for j in [-1, 1]:
            rod((j * 0.133, 0.66, -0.36), (j * 0.23, 0.65, -0.315), 0.019, black)
            rod((j * 0.227, 0.65, -0.315), (j * 0.492, 0.596, -0.309), 0.016, steel if m else dark)
            rod((j * 0.31, 0.634, -0.315), (j * 0.498, 0.593, -0.307), 0.026, black)
            rod((j * 0.25, 0.651, -0.316), (j * 0.26, 0.718, -0.312), 0.015, black)
            rod((j * 0.26, 0.718, -0.312), (j * 0.42, 0.717, -0.315), 0.008, steel)
            box((j * 0.26, 0.646, -0.304), (0.028, 0.027, 0.031), dark)
            for u in [0.048, 0.11, 0.26]:
                rod(
                    (j * u, 0.658, -0.338 if u < 0.2 else -0.28),
                    (j * u, 0.658, -0.33 if u < 0.2 else -0.275),
                    0.008,
                    steel,
                )
            for a in range(10):

                def cable(t):
                    return (j * (0.29 - 0.388 * t), 0.675 + t * 0.08, -0.31 + 0.109 * sin(pi * t) - 0.09 * t)

                rod(cable(a / 10), cable((a + 1) / 10), 0.004, black, n=6)
            rod((j * 0.63, 0.18, -0.632), (j * 0.407, 0.554, -0.334), 0.088, "17283b", 0.062, 22)
            rod((j * 0.63, 0.18, -0.572), (j * 0.418, 0.534, -0.295), 0.046, c, 0.023, 20)
            for i in range(5):
                pos = V((j * 0.628, 0.18, -0.632)).lerp(V((j * 0.407, 0.554, -0.334)), 0.56 + i * 0.033)
                rod(pos, pos + V((-0.004 * j, 0.006, 0.005)), 0.076, trim if i == 0 else dark, n=20)
            for i in range(10):
                x = j * (0.301 + i * 0.022)
                rod(
                    (x, 0.639 - (abs(x) - 0.3) * 0.21, -0.31),
                    (x + j * 0.004, 0.638 - (abs(x) - 0.3) * 0.21, -0.31),
                    0.027,
                    dark,
                    n=16,
                )
            for i in range(19):

                def cable2(t):
                    return (
                        j * (0.26 - 0.411 * t),
                        0.667 + t * 0.154,
                        -0.32 + 0.062 * sin(pi * t) - 0.127 * t,
                    )

                rod(cable2(i / 19), cable2((i + 1) / 19), 0.0027, black, n=6)
            rod((j * 0.098, 0.67, -0.352), (j * 0.252, 0.65, -0.315), 0.018, "798793", 0.014, 18)
            rod((j * 0.242, 0.639, -0.31), (j * 0.263, 0.639, -0.31), 0.031, "233645", n=20)
            rod((j * 0.44, 0.49, -0.371), (j * 0.399, 0.556, -0.34), 0.063, black, 0.057)
            # Articulated glove around the grip. Vary the cross section
            # from the sleeve closure to the metacarpals and knuckles.
            shell = "e73321" if m else "c4ccca"
            prev = None
            for cy, cx, cz, w, thick, tone in [
                (0.493, 0.438, -0.354, 0.063, 0.053, black),
                (0.511, 0.428, -0.342, 0.067, 0.054, black),
                (0.519, 0.424, -0.333, 0.067, 0.051, c),
                (0.526, 0.421, -0.329, 0.065, 0.049, dark),
                (0.541, 0.415, -0.319, 0.062, 0.045, "273448"),
                (0.548, 0.411, -0.311, 0.061, 0.044, "273448"),
                (0.55, 0.41, -0.309, 0.062, 0.044, shell),
                (0.572, 0.401, -0.295, 0.071, 0.042, shell),
                (0.602, 0.396, -0.286, 0.071, 0.037, shell),
                (0.62, 0.396, -0.282, 0.068, 0.031, shell),
                (0.636, 0.395, -0.287, 0.063, 0.022, black),
            ]:
                row = []
                for k in range(32):
                    a = k * pi / 16
                    offset = math.copysign(abs(cos(a)) ** 0.71, cos(a))
                    thickness = math.copysign(abs(sin(a)) ** 0.63, sin(a))
                    col = tone if sin(a) > 0.12 else "1a273a"
                    row.append(
                        point(
                            (j * (cx + w * offset), cy, cz + thick * thickness - 0.008 * offset),
                            col,
                            0.82 + 0.15 * sin(a),
                        )
                    )
                if prev:
                    join(prev, row)
                prev = row
            face(prev)
            # Index finger covers the hydraulic brake, other fingers curl
            # down and back under the rubber grip.
            for k in range(4):
                x = 0.342 + k * 0.034
                reach = 0.715 if k == 0 else 0.669 - k * 0.004
                base = V((j * x, 0.601, -0.274 - 0.004 * k))
                tip = V((j * (x - 0.007), reach, -0.279 - 0.006 * k))
                joint = V((j * (x - 0.004), 0.647, -0.268 - 0.006 * k))
                rod(base, joint, 0.019, shell, 0.016, 14)
                oval(joint, (0.016, 0.017, 0.016), shell)
                rod(joint, tip, 0.016, shell, 0.014, 14)
                rod(tip, tip + V((0, -0.006, -0.037)), 0.014, black, 0.012, 12)
                oval(tip, (0.014, 0.014, 0.014), dark)
                oval((j * x, 0.619, -0.25 - 0.004 * k), (0.009, 0.018, 0.006), dark)
                rod((j * x, 0.61, -0.249 - 0.004 * k), (j * x, 0.632, -0.255 - 0.004 * k), 0.002, trim, n=6)
            oval((j * 0.341, 0.587, -0.325), (0.029, 0.049, 0.024), dark)
            rod((j * 0.336, 0.565, -0.25), (j * 0.394, 0.581, -0.244), 0.005, "243146")
            rod((j * 0.394, 0.581, -0.244), (j * 0.451, 0.576, -0.26), 0.005, "243146")
            for k in range(3):
                x = j * (0.382 + k * 0.013)
                rod((x, 0.562, -0.256), (x - 0.009 * j, 0.578, -0.248), 0.0036, c, n=6)
            rod((j * 0.263, 0.663, -0.302), (j * 0.29, 0.704, -0.282), 0.012, dark, 0.009)
            rod((j * 0.29, 0.704, -0.282), (j * 0.382, 0.714, -0.288), 0.009, steel, 0.006)
            for k in range(2):
                x = j * (0.248 + 0.024 * k)
                rod((x, 0.623, -0.291), (x, 0.61, -0.289), 0.006, steel, n=8)
            for k in range(3):
                rod(
                    (j * (0.139 + k * 0.013), 0.642, -0.349 + k * 0.006),
                    (j * (0.146 + k * 0.013), 0.642, -0.345 + k * 0.006),
                    0.02,
                    c if k == 0 else steel,
                    n=15,
                )
            rod((j * 0.115, 0.708, -0.53), (j * 0.115, 0.708, -0.36), 0.033, gold)
        rod((0, 0.606, -0.391), (0, 0.494, -0.708), 0.046, c, 0.071, 24)
        rod((0, 0.62, -0.422), (0, 0.568, -0.413), 0.045, "374553", n=24)
        rod((0, 0.568, -0.413), (0, 0.565, -0.413), 0.022, steel, n=24)
        for j in [-1, 1]:
            rod((j * 0.084, 0.702, -0.62), (j * 0.084, 0.702, -0.431), 0.038, "172028", n=22)
            rod((j * 0.084, 0.702, -0.431), (j * 0.084, 0.702, -0.42), 0.039, red if m else c, n=22)
        if m:
            oval((0, 0.99, -0.51), (0.113, 0.385, 0.028), c)
        else:
            for i in range(56):

                def knob(t):
                    return (0, 1.05 + 0.36 * sin(t), -0.726 + 0.36 * cos(t))

                t = i * pi / 28
                rod(knob(t), knob(t + pi / 28), 0.042, black, n=10)
                for j in [-1, 1]:
                    box(V(knob(t)) + V((0.021 * j, 0, 0.033)), (0.017, 0.009, 0.01), dark, -t)
        part("Cockpit")
    export(name)
# Layered spires, rock slabs, trees, understory and slalom markers.
# A whorl has both radial and drooping side cards. All variants share an
# atlas island. The lower third has a sparser skirt of old branches.
rod((0, 0, -1), (0, 0, 4.5), 0.213, "614835", 0.115, 11)
rod((0, 0, 4.5), (0, 0, 10.5), 0.115, "493327", 0.018, 9)
for i in range(55):
    a = i * 2.4
    z = 1 + i * 0.15
    rod((0, 0, z), (0.39 * cos(a), 0.39 * sin(a), z + 0.08), 0.039, "413025", 0.008, 5)
part("Trunk")
for snow in [False, True]:
    uvs = []
    for i in range(132):
        f = (i + R()) / 132
        z = (1.48 if snow else 2.89) + (8.98 if snow else 7.57) * f
        angle = i * 2.4 + R() * 0.66
        u = V((cos(angle), sin(angle), 0))
        v = V((-u.y, u.x, 0))
        length = (2.12 - 1.81 * f**1.6) * (0.54 + R() * 0.84)
        root = V((0, 0, z)) - u * 0.1
        tip = root + u * length + V((0, 0, length * (f * 0.45 - 0.33 - R() * 0.28)))
        for j in range(2):
            # Fold down along the spine to catch the light on the shoulder.
            width = (
                (v * 0.43 + V((0, 0, 0.91)) if j == 0 else -v + V((0, 0, 0.18)))
                * length
                * (0.266 if snow else 0.19)
            )
            prev = None
            for t in [0, 0.53, 1]:
                p = root.lerp(tip, t) + V((0, 0, 0.104 * length * sin(t * pi)))
                col = "ffffff" if snow else "ffffdf"
                pair = []
                for side in [-1, 1]:
                    pair.append(
                        point(p + side * width, col, (0.62 + 0.29 * f + 0.27 * t) * (0.87 + side * 0.13))
                    )
                    uvs.append((t, 0.5 + side * 0.5))
                if prev:
                    face((*prev, *pair[::-1]))
                prev = pair
    ob = part("SnowFir" if snow else "Fir")
    uv = ob.data.uv_layers.new()
    for lp in ob.data.loops:
        uv.data[lp.index].uv = uvs[lp.vertex_index]
for i in range(13):
    a = i * 2.4
    u = V((cos(a), sin(a), 0))
    v = V((-sin(a), cos(a), 0))
    start = V((0, 0, -0.06))
    length = R() * 0.45 + 0.33

    def fern(t):
        return start + length * (u * t + V((0, 0, 0.54 * sin(t * 2.53) + t * 0.24)))

    for k in range(15):
        t = (k + 1) / 16
        mid = fern(t)
        w = 0.115 * (1 - t * 0.7)
        for side in [-1, 1]:
            face(
                [
                    point(pos, "799636", light)
                    for pos, light in [
                        (mid, 0.45),
                        (mid + v * w * side + u * 0.056, 1.08),
                        (fern(t + 0.046), 0.55),
                    ]
                ]
            )
part("Fern")
for i in range(28):
    a = i * 2.4
    start = V((0, 0, -0.09))
    end = V((cos(a) * R() * 0.62, sin(a) * R() * 0.62, R() * 0.57 + 0.11))
    rod(start, end, 0.014, "574c42", 0.004, 4)
    for j in range(3):
        p = start.lerp(end, 0.3 + R() * 0.61)
        tip = p + V((R() * 0.22 - 0.11, R() * 0.22 - 0.11, R() * 0.24))
        rod(p, tip, 0.008, "8b735e", 0.003, 3)
part("Shrub")
for name in ["Rock", "Mesa"]:
    mesa = name == "Mesa"
    n = 49 if mesa else 29
    shape = [R() * 0.24 + 0.91 for i in range(n)]
    old = None
    for k in range(29 if mesa else 14):
        z = k / (28 if mesa else 13) * 1.26 - 0.26
        r = (
            0.93 - 0.28 * z + 0.04 * sin(z * 19) + 0.024 * sin(z * 53)
            if mesa
            else (0.99 - max(z, 0) ** 3 * 0.95) ** 0.46
        )
        ring = []
        for i in range(n):
            a = i * 2 * pi / n
            rad = r * shape[i] * (0.904 + R() * 0.193 + 0.055 * sin(a * 7 + z * 15))

            def corner(q):
                return math.copysign(abs(q) ** 0.84, q)

            ring.append(
                point(
                    (
                        corner(cos(a)) * rad + z * 0.19,
                        corner(sin(a)) * rad,
                        z + R() * (0.021 if mesa else 0.14),
                    ),
                    "fbf8f5",
                    0.68 + 0.32 * R(),
                )
            )
        if old:
            join(old, ring, mesa and k % 7 == 2)
        old = ring
    face(old, True)
    part(name)
for name, col in [("Grass", "92a24d"), ("Dry", "c5974f")]:
    for i in range(35):
        a = R() * 6.28
        u = V((cos(a), sin(a), 0))
        v = V((-sin(a), cos(a), 0))
        start = u * (R() * 0.202)
        h = R() ** 1.42 * 0.43 + 0.085
        width = 0.004 + R() * 0.016
        tint = 0.64 + 0.72 * R()
        prev = None
        for k in range(4):
            t = k / 3
            mid = start + u * h * t**1.6 * 0.67 + V((0, 0, h * (t - 0.14 * t**3)))
            pair = [
                point(mid + v * (1 - t * 0.98) * j * width, col, (0.29 + 1.16 * t) * tint) for j in [-1, 1]
            ]
            if prev:
                face((*prev, *pair[::-1]))
            prev = pair
    part(name)
for i in range(5):
    rod((-0.22 + i * 0.1, 0, 0.01), (-0.11 + i * 0.1, 0.2 * sin(i * 3), 0.045), 0.046, "6b4934", 0.032, 6)
part("Root")
rod((0, 0, -0.18), (0, 0, 1.59), 0.023, dark)
for a, b, color in [(0.5, 0.96, red), (0.96, 1.02, white), (1.02, 1.52, red)]:
    box((0, 0, (a + b) / 2), (0.092, 0.022, (b - a) / 2), color)
part("Flag")
export("biomes")
