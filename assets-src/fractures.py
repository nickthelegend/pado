"""Blender sculpt, decimate and tangent-space bake. All pieces share a 2K atlas."""
import bpy, math, os, random
from mathutils import noise, Vector as V
from math import sin, cos, pi
bpy.ops.wm.read_factory_settings(use_empty=True)
scene=bpy.context.scene
scene.render.engine='CYCLES'
scene.cycles.samples=1
random.seed(704)
noise.seed_set(704)
rand=random.uniform
source=[]
low=[]
atlas=bpy.data.images.new('Fracture normals',width=2048,height=2048,alpha=False)
atlas.colorspace_settings.name='Non-Color'
mat=bpy.data.materials.new('Bedrock')
mat.use_nodes=True
node=mat.node_tree.nodes.new('ShaderNodeTexImage')
node.image=atlas
mat.node_tree.nodes.active=node
def select(objects):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objects:o.select_set(True)
    bpy.context.view_layer.objects.active=objects[-1]
for i in range(12):
    slab=i>=8
    name=('Slab' if slab else 'Rock')+str(i if not slab else i-8)
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=7, radius=1, location=((i%4)*5,(i//4)*5,0))
    hi=bpy.context.object
    planes=[(V((rand(-1,1),rand(-1,1),rand(-1,1))).normalized(), rand(.64,.99)) for _ in range(16)]
    seed=V((i*3.731,3.8,2.9))
    stretch=V((rand(.84,1.25),rand(.74,1.15),rand(.77,1.12)))
    for v in hi.data.vertices:
        p=v.co.copy()
        p*=min([1]+[dist/p.dot(n) for n,dist in planes if p.dot(n)>.01])
        if slab:
            p.z=max(-.26,min(.26,p.z))
            p.x+=.19*p.y
        else:p=p*stretch
        q=p+seed
        ridge=abs(noise.noise(q*4.2))
        v.co=p+p.normalized()*(noise.noise(q*2.1)*.119+ridge*.052+noise.fractal(q*13,.8,2.3,4)*.041)
    hi.data.update()
    hi.name='Source '+name
    source.append(hi)
    obj=hi.copy()
    obj.data=hi.data.copy()
    obj.name=name
    bpy.context.collection.objects.link(obj)
    select([obj])
    mod=obj.modifiers.new('Collapse sculpt','DECIMATE')
    mod.ratio=.042 if not slab else .031
    bpy.ops.object.modifier_apply(modifier=mod.name)
    for f in obj.data.polygons:f.use_smooth=True
    obj.data.materials.append(mat)
    attr=obj.data.color_attributes.new(name='Color',type='BYTE_COLOR',domain='POINT')
    for v in obj.data.vertices:
        q=v.co+seed
        a=noise.noise(q*3.)+.5*noise.noise(q*11.)
        moss=a>.21 and v.normal.z>-.1
        face=abs(v.normal.x)>.74 or v.normal.z<-.25
        c=V((.66,.78,.87) if slab else (.19,.23,.07) if moss else (.34,.265,.194) if face else (.15,.121,.105))
        attr.data[v.index].color=(*[max(.01,x*(.95+.37*a+noise.noise(q*17)*.21)) for x in c],1)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=1.16,island_margin=.015)
    bpy.ops.object.mode_set(mode='OBJECT')
    for loop in obj.data.uv_layers.active.data:
        loop.uv.x=(loop.uv.x*.98+.01+i%4)/4
        loop.uv.y=(loop.uv.y*.98+.01+i//4)/3
    low.append(obj)
# Project each sculpt onto its low-resolution UV islands without cross-piece rays.
for i,(hi,obj) in enumerate(zip(source,low)):
    select([hi,obj])
    bpy.ops.object.bake(type='NORMAL',use_selected_to_active=True,cage_extrusion=.078,max_ray_distance=.16,
                        margin=3,use_clear=(i==0))
    obj.location=(0,0,0)
    hi.hide_render=True
    hi.hide_set(True)
atlas.filepath_raw=os.path.abspath('public/maps/fracture-nr.png')
atlas.file_format='PNG'
atlas.save()
select(low)
bpy.ops.export_scene.gltf(filepath=os.path.abspath('public/models/fractures.glb'),use_selection=True,
    export_format='GLB',export_vertex_color='ACTIVE',export_materials='NONE',export_yup=True)
