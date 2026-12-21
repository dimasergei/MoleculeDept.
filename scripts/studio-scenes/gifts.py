r"""Pure gift guide. Run from scripts/studio-scenes with Blender 4.3 and ImageMagick 7.
The studio's existing edge-aware resolve expects dimensions at compile time.

tmp=$(mktemp -d)
blender -b -t 8 --python-exit-code 1 -P gifts.py -- "$tmp/gifts.png" 100 40
sed 's/1600/1800/g;s/1200/1450/g' issue-resolve.cpp > "$tmp/resolve.cpp"
g++ -std=c++17 -fopenmp -O3 -ffast-math "$tmp/resolve.cpp" -o "$tmp/resolve"
magick "$tmp/gifts.png" -alpha off -depth 8 rgb:- | "$tmp/resolve" .91 | \
  magick -size 1800x1450 -depth 8 rgb:- -strip -quality 96 \
    -define webp:method=6 ../../images/studio/gifts.webp
"""
import sys
from math import pi, sin, cos, exp, atan2, radians
import bpy
from mathutils import Vector as V, Matrix as M

path,scale,budget=sys.argv[sys.argv.index('--')+1:][:3]
bpy.ops.wm.read_factory_settings(use_empty=True)
s=bpy.context.scene
s.render.engine='CYCLES'
s.cycles.samples=int(budget)
s.cycles.use_denoising=False
s.cycles.use_adaptive_sampling=True
s.cycles.adaptive_threshold=.042
s.cycles.adaptive_min_samples=min(int(budget),5)
s.cycles.max_bounces=2
s.cycles.diffuse_bounces=1
s.cycles.glossy_bounces=1
s.cycles.sample_clamp_indirect=1.6
s.render.resolution_x=1800
s.render.resolution_y=1450
s.render.resolution_percentage=int(scale)
s.render.image_settings.file_format='PNG'
s.render.image_settings.color_mode='RGB'
s.render.image_settings.compression=12
s.render.filter_size=1.4
s.view_settings.view_transform='Standard'
s.world=bpy.data.worlds.new('Paper white')
s.world.color=(.33,.336,.36)
def material(name,col,rough=.4,metal=0,grain=0):
    mat=bpy.data.materials.new(name)
    mat.use_nodes=True
    nw=mat.node_tree
    bs=nw.nodes['Principled BSDF']
    bs.inputs['Base Color'].default_value=(*col,1)
    bs.inputs['Roughness'].default_value=rough
    bs.inputs['Metallic'].default_value=metal
    if grain:
        noise=nw.nodes.new('ShaderNodeTexNoise')
        noise.inputs['Scale'].default_value=180
        noise.inputs['Detail'].default_value=1.0
        bump=nw.nodes.new('ShaderNodeBump')
        bump.inputs['Distance'].default_value=.0016
        bump.inputs['Strength'].default_value=grain
        nw.links.new(nw.nodes.new('ShaderNodeNewGeometry').outputs['Position'],noise.inputs['Vector'])
        nw.links.new(noise.outputs['Fac'],bump.inputs['Height'])
        nw.links.new(bump.outputs['Normal'],bs.inputs['Normal'])
    return mat

stock=material('Warm white cotton paper',(.73,.723,.719),.53,.01,.22)
foil=material('Black debossed foil',(.014,.012,.014),.32,.45)
red=material('Satin',(.591,.0035,.0115),.246,.42,.05)
selvage=material('Woven edge',(.57,.006,.016),.32,.38)
for mat in (red,selvage):
    bs=mat.node_tree.nodes['Principled BSDF']
    bs.inputs['Sheen Weight'].default_value=.26
    bs.inputs['Sheen Roughness'].default_value=.325
    bs.inputs['Sheen Tint'].default_value=(1,.18,.12,1)
    bs.inputs['Specular Tint'].default_value=(1,.5,.42,1)
    bs.inputs['Anisotropic'].default_value=.35
def make(name,verts,faces,mat,smooth=True):
    data=bpy.data.meshes.new(name)
    data.from_pydata(verts,[],faces)
    data.update()
    obj=bpy.data.objects.new(name,data)
    s.collection.objects.link(obj)
    obj.data.materials.append(mat)
    if smooth:
        for f in data.polygons:f.use_smooth=True
    return obj
def box(name,pt,dims,mat,b=.032):
    bpy.ops.mesh.primitive_cube_add(size=1,location=pt)
    obj=bpy.context.object
    obj.name=name
    obj.dimensions=dims
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.data.materials.append(mat)
    edge=obj.modifiers.new('Rolled edge','BEVEL')
    edge.width=b
    edge.segments=8
    edge.harden_normals=True
    obj.modifiers.new('Flat faces','WEIGHTED_NORMAL')
    return obj
H=2.14
box('Wrapped base',(0,0,.8),(3.926,3.926,1.6),stock)
box('Inlay',(0,0,1.606),(3.845,3.845,.08),stock)
box('Lid',(0,0,(H+1.613)/2),(4,4,H-1.613),stock)
# Pure icon above the lower left corner, using the same artwork as the shop.
for i,xy in enumerate([[5,6,11,6,6,21,0,21],[16,0,22,0,13,27,7,27],[24,3,30,3,23,24,17,24]]):
    pts=[(-1.154+(u-15)*.014,-1.964,.807+(13.5-v)*.014) for u,v in zip(xy[::2],xy[1::2])]
    make('Pure foil stroke %i'%i,pts,[(0,3,2,1)],foil,False)
def strip(name,fn,n,m=36,angle=0,notch=0):
    rot=M.Rotation(angle,3,'Z')
    verts=[]
    faces=[]
    for i in range(n+1):
        t=i/n
        for j in range(m+1):
            w=j*2/m-1
            a=t+notch*(abs(w)-.5)*t**7
            p,cross,fold=fn(a)
            axis=(V(fn(a+.0001)[0])-V(fn(a-.0001)[0])).normalized()
            cross=V(cross)
            length=cross.length
            width=(cross-axis*cross.dot(axis)).normalized()
            outward=axis.cross(width)
            ripple=.004*(1-w*w)+.002*exp(-((abs(w)-.95)/.048)**2)
            v=V(p)+width*length*w+outward*(ripple+fold*(.55*cos(pi*w*1.65+.42)+.45*w*w))
            verts.append(rot@v)
            if i and j:
                k=i*(m+1)+j
                faces.append((k-m-2,k-m-1,k,k-1))
    o=make(name,verts,faces,red)
    o.data.materials.append(selvage)
    for i,f in enumerate(o.data.polygons):
        if i%m in [0,m-1]:f.material_index=1
    q=o.modifiers.new('Woven thickness','SOLIDIFY')
    q.thickness=.006
    q.offset=0
    return o
def spline(points):
    pts=[V(a) for a in points]
    def at(t):
        i=max(0,min(int((len(pts)-1)*t),len(pts)-2))
        f=t*(len(pts)-1)-i
        a,b,c,d=pts[max(i-1,0)],pts[i],pts[i+1],pts[min(i+2,len(pts)-1)]
        if i==len(pts)-2:d=c*2-b
        return b+((c-a)+(a*2-b*5+c*4-d+(b*3-a-c*3+d)*f)*f)*(.5*f)
    return at
def wrap(t):
    u=abs(2*t-1)
    sign=1 if t>.5 else -1
    if u<.46:x,z=u*1.968/.46,H+.009
    elif u<.475:
        a=(u-.46)*pi/.03
        x,z=1.968+.046*sin(a),H-.037+.046*cos(a)
    else:
        f=(u-.475)/.525
        x,z=2.014-.043*min(1,max(0,(f-.223)/.124)),H-.037-(H-.050)*f
    return (sign*x,0,z),(0,.272,0),.003
strip('Cross band',wrap,426)
def second(t):
    (x,y,z),cross,fold=wrap(t)
    return (x,y,z+.016*exp(-(x/.46)**6)),cross,fold
strip('Lengthwise band',second,426,angle=pi/2)
# Two asymmetric folded loops. Shape is defined in local bow space.
def loop(sign,twist,stretch,lift):
    at=spline([(.025,0,.18),(.4,.02,.375),(.88,.046,.78),(1.33,.05,.936),(1.54,.02,.803),
               (1.55,.008,.48),(1.365,-.044,.213),(.984,-.046,.116),(.516,-.016,.119),(.03,0,.173)])
    def fn(t):
        x,y,z=at(t)
        p=sin(t*pi)
        a=twist*(.92-.68*t)+.29*sin(3*t*pi)
        w=.165+.196*max(0,p)**.62
        return (sign*x*stretch,y,H+.056+z*lift),(0,w*cos(a),w*sin(a)),sign*(.018+.086*(1-p)**3)
    strip('Folded satin loop',fn,160,angle=radians(23+sign*6))
loop(-1,.53,.916,1.02)
loop(1,.28,1.05,.885)
def tail(points,yaw,notch=.102,on_lid=False):
    at=spline(points)
    def fn(t):
        x,y,z=at(t)
        a=.125*sin(t*2*pi)+.07*sin(t*3*pi)
        axis=at(t+.0001)-at(t-.0001)
        # Keep the short end flat on the lid. Parallel transport along
        # the hanging end lets it fall over the front of the box.
        theta=atan2(axis[1],axis[0]) if on_lid else 0
        return (x,y,z+H),(-.265*sin(theta)*cos(a),.265*cos(theta)*cos(a),.265*sin(a)),.009+.084*(1-t)**6
    strip('Cut tails',fn,166,angle=radians(yaw),notch=notch)
tail([(.06,0,.165),(.43,.03,.12),(.82,.17,.116),(1.24,.46,.069),(1.61,.7,.089),
      (1.91,.811,.138),(2.117,.851,.07),(2.2,.918,-.146),(2.175,1.067,-.429),
      (2.175,1.205,-.673),(2.23,1.28,-.84),(2.29,1.37,-.99)],-90)
tail([(.06,0,.165),(.4,-.04,.108),(.82,-.2,.098),(1.18,-.55,.07),(1.51,-.924,.111),
      (1.712,-1.217,.264),(1.705,-1.51,.197),(1.686,-1.79,.077)],-90,notch=.081,on_lid=True)
def tie(t):
    a=2*pi*t
    return (0,-.25*sin(a),H+.246+.198*cos(a)),(.192+.014*cos(2*a+.18),0,0),-.017
strip('Center knot',tie,88,angle=radians(13))
def lamp(name,p,power,a,b,color):
    light=bpy.data.lights.new(name,'AREA')
    light.energy=power
    light.shape='RECTANGLE'
    light.size=a
    light.size_y=b
    light.color=color
    o=bpy.data.objects.new(name,light)
    s.collection.objects.link(o)
    o.location=p
    o.rotation_euler=(V((0,0,1.3))-V(p)).to_track_quat('-Z','Y').to_euler()
lamp('Broad key',(-4,-5,7),435,5.1,5.6,(1,.967,.92))
lamp('Strip edge',(4,4,6),245,1.2,5,(1,.985,.97))
lamp('High fill',(2,-2,9),65,5,4,(.88,.94,1))
lamp('Front bounce',(4,-6,2),95,3,5,(.94,.96,1))
# Seamless cyclorama with shadow falloff at the crop.
sweep=material('Cove',(.8,.8,.8))
nw=sweep.node_tree
link=nw.links.new
ao=nw.nodes.new('ShaderNodeAmbientOcclusion')
ao.samples=5
ao.inputs['Distance'].default_value=.92
curve=nw.nodes.new('ShaderNodeValToRGB')
curve.color_ramp.elements[0].color=(.176,.177,.181,1)
curve.color_ramp.elements[1].color=(1.003,1.003,1.003,1)
link(ao.outputs['AO'],curve.inputs[0])
emit=nw.nodes.new('ShaderNodeEmission')
uv=nw.nodes.new('ShaderNodeTexCoord')
span=nw.nodes.new('ShaderNodeSeparateXYZ')
link(uv.outputs['Window'],span.inputs[0])
def safe_edge(src):
    ramp=nw.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.interpolation='EASE'
    ramp.color_ramp.elements[0].position=.016
    ramp.color_ramp.elements[1].position=.079
    ramp.color_ramp.elements.new(.921).color=(1,1,1,1)
    ramp.color_ramp.elements.new(.984).color=(0,0,0,1)
    link(src,ramp.inputs[0])
    return ramp.outputs[0]
mask=nw.nodes.new('ShaderNodeMath')
mask.operation='MULTIPLY'
link(safe_edge(span.outputs['X']),mask.inputs[0])
link(safe_edge(span.outputs['Y']),mask.inputs[1])
blend=nw.nodes.new('ShaderNodeMixRGB')
blend.inputs[1].default_value=(1.02,1.02,1.02,1)
link(mask.outputs[0],blend.inputs[0])
link(curve.outputs[0],blend.inputs[2])
link(blend.outputs[0],emit.inputs['Color'])
link(emit.outputs[0],nw.nodes['Material Output'].inputs['Surface'])
floor=box('Seamless',(0,0,-.1),(200,200,.2),sweep,.01)
floor.visible_diffuse=False
floor.visible_glossy=False
cam=bpy.data.cameras.new('Long lens')
camera=bpy.data.objects.new('Hero',cam)
s.collection.objects.link(camera)
s.camera=camera
cam.lens=102
aim=V((0,0,1.04))
direction=V((.55,-1,.51)).normalized()
camera.location=aim+direction*19.6
camera.rotation_euler=(-direction).to_track_quat('-Z','Y').to_euler()
s.render.filepath=path
bpy.ops.render.render(write_still=True)
