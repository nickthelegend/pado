"""Build the track crew in Blender. Bake 24 sampled shape keys into RGBA16F."""
import bpy
from math import sin, cos, tau
from mathutils import Vector as V
from pathlib import Path
import struct

bpy.ops.wm.read_factory_settings(use_empty=True)
frames = 24
ink, shell, boot, skin, snow, brass, lens, flag = range(8)


def pose(t):
    points, faces, colors = [], [], []

    def loft(rings, color, n=8):
        start = len(points)
        for center, u, v in rings:
            for i in range(n):
                a = tau * i / n
                points.append(V(center) + u * cos(a) + v * sin(a))
                colors.append(color)
        for j in range(len(rings)-1):
            for i in range(n):
                a = start + n*j + i
                b = start + n*j + (i+1) % n
                faces.append((a, b, b+n, a+n))
        end = len(points) - n
        faces.extend([tuple(reversed(range(start, start+n))), tuple(range(end, end+n))])

    def stack(x, z, rows, color, n=9):
        loft([((x, y, z), V((w, 0, 0)), V((0, 0, -d))) for y, w, d in rows], color, n)

    def limb(a, b, r, s, color, n=7):
        axis = (b-a).normalized()
        u = axis.cross(V((0, 0, 1))).normalized()
        v = axis.cross(u)
        loft([(a, u*r, v*r), (a.lerp(b, .44), u*r*1.05, v*r*1.05), (b, u*s, v*s)],color,n)

    bob = .045 * sin(2*t)
    sway = .058 * cos(t)
    for side in [-1,1]:
        ankle = V((side*.156,.14,side*.086))
        knee = V((side*.126,.51+bob*.45,.066+side*.07))
        hip = V((side*.096+sway*.6,.93+bob,-.045))
        stack(ankle.x, ankle.z+.062, [(0,.082,.159),(.048,.094,.161),(.103,.086,.145),(.19,.072,.089)],boot)
        limb(ankle,knee,.077,.095,ink)
        limb(knee,hip,.099,.122,ink)
    # Quilted down baffles, contrast hem and high collar.
    stack(sway,0,[(.8+bob,.213,.141),(.88+bob,.239,.161)],ink)
    for k in range(4):
        y=.855+bob+.139*k
        w=[.23,.215,.226,.258][k]
        stack(sway,0,[(y,w,.151),(y+.07,w+.015,.176),(y+.147,w,.157)],shell)
    stack(sway,0,[(1.37+bob,.253,.164),(1.45+bob,.208,.131),(1.49+bob,.14,.126)],ink)
    stack(sway,.037,[(1.456+bob,.065,.072),(1.52+bob,.103,.1),(1.64+bob,.119,.117),(1.712+bob,.108,.101)],skin)
    stack(sway,.118,[(1.563+bob,.101,.059),(1.623+bob,.117,.06)],lens)
    stack(sway,.025,[(1.634+bob,.14,.137),(1.72+bob,.131,.132),(1.784+bob,.085,.082),(1.81+bob,.031,.031)],shell)
    stack(sway,.025,[(1.644+bob,.142,.139),(1.684+bob,.143,.143)],snow)
    stack(sway,.025,[(1.79+bob,.029,.029),(1.83+bob,.046,.046),(1.87+bob,.021,.021)],ink,7)
    for side in (-1,1):
        arm=1.05+.75*sin(t+side*.83)
        shoulder=V((sway+side*.205,1.351+bob,.0))
        elbow=shoulder+V((side*.29*sin(arm),-.29*cos(arm),.11))
        hand=elbow+V((side*.258*sin(arm+1.24),-.258*cos(arm+1.24),.108))
        limb(shoulder,elbow,.114,.087,shell)
        limb(elbow,hand,.091,.065,shell)
        limb(hand.lerp(elbow,.17),hand,.075,.066,snow)
        limb(hand,hand+(hand-elbow)*.39,.068,.045,ink)
        if side<0:
            tip=hand+V((-.08,-.19,.064))
            limb(hand,tip,.034,.088,brass,6)
            limb(tip,tip+V((0,-.044,0)),.019,.021,boot)
        else:
            tip=hand+V((.16+.09*sin(t),.61,.02))
            limb(hand,tip,.014,.012,ink)
            # Double-sided pennant, rippling outwards from the pole.
            for j in range(6):
                p=tip+V((j*.083,.032*sin(t*2-j),.084*sin(t*3-j)))
                base=len(points)
                points.extend([p,p+(hand-tip)*(.41-j*.036)])
                colors.extend([flag,flag])
                if j: faces.append((base-2,base-1,base+1,base))
    return points, faces, colors


base, faces, colors = pose(0)
mesh = bpy.data.meshes.new('Race crew')
# Blender Z-up, facing -Y. Convert back to Y-up when writing the atlas.
mesh.from_pydata([(v.x,-v.z,v.y) for v in base],[],faces)
mesh.validate()
mesh.update()
fan = bpy.data.objects.new('Supporter',mesh)
bpy.context.collection.objects.link(fan)
fan.shape_key_add(name='Basis')
mesh.calc_loop_triangles()
idx = [i for tri in mesh.loop_triangles for i in tri.vertices]
with Path('public/models/cheer.vat').open('wb') as f:
    f.write(struct.pack('<III',len(base),frames,len(idx)))
    f.write(struct.pack('<'+'H'*len(idx),*idx))
    f.write(bytes(colors))
    for frame in range(frames):
        key = fan.shape_key_add(name='Cheer %02d'%frame,from_mix=False)
        positions,_,_=pose(tau*frame/frames)
        for k,v in enumerate(positions):
            key.data[k].co=(v.x,-v.z,v.y)
            p=key.data[k].co
            f.write(struct.pack('<eeee',p.x,p.z,-p.y,1))
print(len(base),'vertices',len(idx)//3,'triangles',frames,'poses')
