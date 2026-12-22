"""Blender -b -t 4 -P assets-src/gantries.py. Metres, Z up, approach from -Y."""
import bpy, math, os
from mathutils import Vector, Matrix
from math import sin,cos,pi
bpy.ops.wm.read_factory_settings(use_empty=True)
def group(name):
    global batches
    batches={}
def put(role,verts,faces):
    v,f=batches.setdefault(role,([],[]))
    n=len(v)
    v.extend(verts)
    f.extend([tuple(i+n for i in face) for face in faces])
def bar(role,a,b,r,sides=10,depth=None):
    a,b=Vector(a),Vector(b)
    direction=(b-a).normalized()
    u=direction.cross(Vector((0,1,0)))
    if u.length<.01:u=direction.cross(Vector((1,0,0)))
    u.normalize()
    v=direction.cross(u)
    pts=[]
    for origin in [a,b]:
        for j in range(sides):
            t=2*pi*j/sides
            if sides==4:t+=pi/4
            pts.append(origin+u*(r*cos(t))+v*((depth or r)*sin(t)))
    fs=[list(reversed(range(sides))),list(range(sides,2*sides))]
    for j in range(sides):
        k=(j+1)%sides
        fs.append((j,k,k+sides,j+sides))
    put(role,pts,fs)
def block(role,x,y,z,w,d,h):
    bar(role,(x,y,z-h/2),(x,y,z+h/2),w*.70711,4,d*.70711)
def cloth(x,z,sgn,length,height,role,point=False):
    vs=[]
    for i in range(25):
        u=i/24
        for j in range(5):
            t=j/4
            vs.append((x+sgn*length*u,-.36+.08*sin(u*14+t*.6)+.04*sin(u*25-t),z-.12*sin(u*pi)-height*(t if not point else t*(1-u*.93)+.46*u)))
    put(role,vs,[(i*5+j,i*5+j+1,i*5+j+6,i*5+j+5) for i in range(24) for j in range(4)])
def write(name):
    for role,(vs,fs) in batches.items():
        data=bpy.data.meshes.new(role)
        data.from_pydata(vs,[],fs)
        data.update()
        obj=bpy.data.objects.new(name+'_'+role,data)
        bpy.context.collection.objects.link(obj)
        if role=='Dark' and name.endswith('Board'):
            mod=obj.modifiers.new('Rolled housing','BEVEL')
            # Only round the housing. Beveling each cable segment adds thousands
            # of invisible faces and makes the slack leads look corrugated.
            housing=obj.vertex_groups.new(name='Housing')
            housing.add(list(range(8)),1,'REPLACE')
            mod.limit_method='VGROUP'
            mod.vertex_group=housing.name
            mod.width=.074
            mod.segments=3
        if role=='Rubber':
            for poly in data.polygons:poly.use_smooth=len(poly.vertices)==4
for mode in ['Avalanche','Trail','Moto']:
    group(mode)
    for j in [-1,1]:
        x=j*2.53
        if mode=='Avalanche':
            path=[(x,0,-1),(x,0,3.3)]
            for k in range(1,10):
                a=k*pi/18
                path.append((x-j*.94*(1-cos(a)),0,3.3+.94*sin(a)))
            for a,b in zip(path,path[1:]):bar('Rubber',a,b,.365,24)
            bar('Dark',(x,0,-.65),(x,0,1.02),.413,20)
            for z in [.3,.46,.95,2.9,3.04]:bar('White',(x,0,z),(x,0,z+.068),.386 if z>1 else .42,24)
            bar('Dark',(x+j*.52,0,-.6),(x+j*.52,0,4.65),.067)
            bar('Lamp',(x+j*.52,0,.83),(x+j*.52,0,4.52),.078)
            bar('Rubber',(0,0,4.24),(j*1.65,0,4.24),.365,24)
        if mode=='Trail':
            for y in [-.18,.28]:
                bar('Wood',(x+j*.13,y,-1.2),(x,y,6.95),.19,9)
                bar('Bark',(x+j*.14,y,-.6),(x+j*.12,y,.75),.216,9)
            for z in [.89,1.04,3.37,3.51,6.45]:
                block('Steel',x,0,z,.51,.92,.081)
            bar('Wood',(x,-.07,2.58),(x-j*1.28,-.07,3.98),.15,7)
            bar('Steel',(x-.4*j,-.17,6.82),(x-.4*j,-.17,5.93),.045)
            bar('Wood',(x,0,6.3),(x,0,8.23),.047)
            cloth(x,8.16,j,1.78,.94,'Accent',True)
            for k in range(3):
                z=1.55+.35*k
                bar('Lamp',(x-.14,-.49,z-.13*j),(x+.14,-.49,z+.13*j),.064,4)
            bar('Bark',(-3,0,6.94),(3,0,6.94),.225,10)
        if mode=='Moto':
            for y in [-.27,.27]:
                for dx in [-.27,.27]:
                    bar('Steel',(x+dx,y,-.86),(x+dx,y,6.5),.069)
                for k in range(10):
                    d=.27*(-1)**k
                    bar('Steel',(x+d,y,.65*k),(x-d,y,.65*(k+1)),.046,7)
            for k in range(11):
                for dx in [-.27,.27]:bar('Dark',(x+dx,-.27,.65*k),(x+dx,.27,.65*k),.041)
            block('Dark',x,0,.34,.77,.88,1.85)
            for z in [.53,.86,1.19]:block('Accent',x,-.01,z,.79,.9,.148)
            block('Lamp',x,-.35,2.48,.13,.11,2)
            for y in [-.2,.2]:
                for z in [6.42,7.02]:bar('Steel',(0,y,z),(j*2.87,y,z),.075)
                for k in range(5):
                    bar('Steel',(j*.55*k,y,6.42+.6*(k%2)),(j*.55*(k+1),y,7.02-.6*(k%2)),.045)
        for z in [3.56,6.38]:block('Steel',j*2.08,0,z,.26,.53,.11)
    if mode=='Avalanche':cloth(-2.11,3.66,1,4.22,.49,'Accent')
    # The LED face is a separate, recessed, depth-tested mesh at runtime.
    write(mode)
    group(mode)
    block('Dark',0,0,5.07,6.62,.53,2.89)
    for z in [3.67,6.47]:block('Lamp',0,-.28,z,6.59,.053,.073)
    for j in [-1,1]:
        # Brackets wrap the back rail. Two slack power cables drop to the legs.
        block('Steel',j*2.8,.32,5.02,.17,.82,3.21)
        for z in [3.76,6.34]:
            block('Steel',j*2.8,-.288,z,.39,.09,.086)
            bar('Steel',(j*2.8,.32,z),(j*2.42,.86,z-.55),.072)
        for line in range(2):
            def cable(t):
                return (j*(2.75-.73*t),-.12+.09*line,3.69-.91*sin(t*pi)+.11*line)
            for i in range(16):bar('Dark',cable(i/16),cable((i+1)/16),.029,7)
        for i in range(5):block('Steel',j*3.27,-.292,3.91+i*.55,.082,.08,.17)
    write(mode+'Board')
bpy.ops.export_scene.gltf(filepath=os.path.abspath('public/models/gantries.glb'),export_format='GLB',export_apply=True,export_materials='NONE',export_yup=True)
