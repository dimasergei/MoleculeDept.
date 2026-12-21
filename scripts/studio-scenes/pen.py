"""Pure pearl-white pen. Blender 4.3, Cycles.
Rebuild via bash scripts/studio-scenes/render.sh pen, then export.sh.
Draft: blender --background --threads 3 --python-exit-code 1 --python pen.py -- 640 5 a b cutout z

Camera 1 produces two registered black-sweep lighting exposures and linear
camera-space depth, 0.95 near to 0.10 far. Camera 2 frames the full pen on
transparent for catalog pages. Coordinates are illustrative millimetres.
"""
import os
import sys
from math import pi, sin, cos, radians
from pathlib import Path
import bpy
from mathutils import Quaternion, Vector

args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
width = int(args[0]) if args else 2048
samples = int(args[1]) if len(args) > 1 else 22
passes = args[2:] or ['a', 'b', 'cutout', 'z']
directory = Path(os.environ.get('PURE_STUDIO_OUT', Path(__file__).parent / 'renders')).expanduser().resolve() / 'pen'
directory.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.render.engine = 'CYCLES'
sc.render.threads_mode = 'FIXED'
sc.render.threads = int(os.environ.get('CYCLES_THREADS', '3'))
sc.render.use_persistent_data = True
sc.render.image_settings.file_format = 'PNG'
sc.render.image_settings.color_depth = '8'
sc.render.image_settings.compression = 24
sc.render.resolution_percentage = 100
sc.cycles.device = 'CPU'
sc.cycles.samples = samples
sc.cycles.use_denoising = False
sc.cycles.use_adaptive_sampling = True
sc.cycles.adaptive_threshold = 0.020
sc.cycles.adaptive_min_samples = min(10, samples)
sc.cycles.max_bounces = 12
sc.cycles.transmission_bounces = 9
sc.cycles.transparent_max_bounces = 9
sc.cycles.film_transparent_glass = True
sc.cycles.film_transparent_roughness = .1
sc.cycles.glossy_bounces = 2
sc.cycles.diffuse_bounces = 1
sc.cycles.caustics_reflective = False
sc.cycles.caustics_refractive = False
sc.cycles.sample_clamp_indirect = 1.9
sc.cycles.filter_width = 1.35
sc.view_settings.view_transform = 'AgX'
sc.view_settings.look = 'AgX - Medium High Contrast'
sc.world = bpy.data.worlds.new('Black sweep')
sc.world.use_nodes = True
sc.world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0


response = []


def surface(name, rgb, gray, high, sheen, grain=0):
    # Separate continuous directional fill from the finite panel reflections.
    # The physical transfer function in the silver varies along the brush.
    mat=bpy.data.materials.new(name)
    mat.use_nodes=True
    nt=mat.node_tree
    nt.nodes.clear()
    def node(kind):
        return nt.nodes.new('ShaderNode'+kind)
    def feed(a,b):
        if hasattr(a,'node'):
            nt.links.new(a,b)
        else:
            b.default_value=a
    def math(op,a,b):
        m=node('Math')
        m.operation=op
        feed(a,m.inputs[0])
        feed(b,m.inputs[1])
        return m.outputs[0]
    def vector(op,a,b):
        m=node('VectorMath')
        m.operation=op
        feed(a,m.inputs[0])
        feed(b,m.inputs[1])
        return m.outputs[0]
    geo=node('NewGeometry')
    dot=node('VectorMath')
    dot.operation='DOT_PRODUCT'
    feed(geo.outputs['Normal'],dot.inputs[0])
    response.append(dot.inputs[1])
    factor=math('ADD',.5,math('MULTIPLY',.5,dot.outputs[1]))
    gain=math('ADD',gray,math('MULTIPLY',high-gray,math('POWER',factor,3.62)))
    if grain:
        noise=node('TexNoise')
        axes=(1,1,34) if name=='Brushed silver' else (1,1,1)
        feed(vector('MULTIPLY',geo.outputs['Position'],axes),noise.inputs['Vector'])
        noise.inputs['Scale'].default_value=7.8
        noise.inputs['Detail'].default_value=.7
        gain=math('MULTIPLY',gain,math('ADD',1.-grain*.5,math('MULTIPLY',grain,noise.outputs[0])))
    if name in ('Pearl satin','Button','Porcelain'):
        # Soft light wrapping around the right flank of the cylinder.
        fill=node('VectorMath')
        fill.operation='DOT_PRODUCT'
        feed(geo.outputs['Normal'],fill.inputs[0])
        fill.inputs[1].default_value=(.99,-.06,.07)
        gain=math('ADD',gain,math('MULTIPLY',.63,math('POWER',math('MAXIMUM',fill.outputs[1],0),13)))
        coord=node('SeparateXYZ')
        feed(geo.outputs['Position'],coord.inputs[0])
        north=math('MULTIPLY',.003,coord.outputs[2])
        gain=math('MULTIPLY',gain,math('ADD',.94,north))
        if name=='Pearl satin':
            # Machined shoulder and seams occlude adjacent white surfaces.
            for z,r,depth in [(-59.1,.68,.48),(42.1,.55,.62),(17.52,.42,.5),(19.54,.38,.44)]:
                dist=math('ABSOLUTE',math('SUBTRACT',coord.outputs[2],z),0)
                shade=math('POWER',math('MAXIMUM',math('SUBTRACT',1,math('DIVIDE',dist,r)),0),2)
                gain=math('MULTIPLY',gain,math('SUBTRACT',1.,math('MULTIPLY',depth,shade)))
    color=node('Emission')
    color.inputs['Color'].default_value=(*rgb,1.)
    feed(gain,color.inputs['Strength'])
    spec=node('BsdfAnisotropic')
    spec.inputs['Roughness'].default_value=.105 if name in ('Pearl satin','Button','Porcelain') else .025
    if name in ['Pearl satin','Button','Clear window','Porcelain','Shadow ring','Foil']:
        fresnel=node('Fresnel')
        fresnel.inputs['IOR'].default_value=1.48
        feed(math('MULTIPLY',fresnel.outputs[0],sheen),spec.inputs['Color'])
    else:
        spec.inputs['Color'].default_value=(sheen,sheen,sheen,1)
    combine=node('AddShader')
    feed(spec.outputs[0],combine.inputs[0])
    feed(color.outputs[0],combine.inputs[1])
    feed(combine.outputs[0],node('OutputMaterial').inputs[0])
    return mat


ceramic=surface('Pearl satin',(.967,.975,1.),.15,2.15,.91,.048)
button=surface('Button',(.979,.985,1.),.225,2.12,.69,.047)
white_core=surface('Porcelain',(.989,.991,1.),.21,1.97,.41,.074)
black=surface('Shadow ring',(.97,.985,1),.005,.012,.05)
joint=surface('Gasket',(.97,.985,1),.037,.083,.009)
chrome=surface('Bright palladium',(.95,.964,1),.046,.108,.83)
silver=surface('Brushed silver',(1,.983,.979),.35,1.20,.135,.36)
ink=surface('Foil',(.97,.979,1),.002,.01,.094,.05)
lens=surface('Clear window',(.913,.937,.96),.19,1.14,.318)


def crystal():
    # A continuous die-cut optical sleeve. Trace the refracted primary and
    # integrate the panel highlights analytically along the clear wall. A
    # stochastic split between a dozen glossy and transmission paths would
    # cause temporal sparkle as the lighting crossfades.
    mat=bpy.data.materials.new('Crown • optical clear polymer')
    mat.use_nodes=True
    nt=mat.node_tree
    nt.nodes.clear()
    def node(kind):
        return nt.nodes.new('ShaderNode'+kind)
    def feed(a,b):
        if hasattr(a,'node'):
            nt.links.new(a,b)
        else:
            b.default_value=a
    def math(op,a,b):
        m=node('Math')
        m.operation=op
        feed(a,m.inputs[0])
        feed(b,m.inputs[1])
        return m.outputs[0]
    def dot(normal,direction):
        m=node('VectorMath')
        m.operation='DOT_PRODUCT'
        feed(normal,m.inputs[0])
        feed(direction,m.inputs[1])
        return m.outputs[1]
    def peak(normal,direction,power,energy):
        traced=math('MAXIMUM',dot(normal,Vector(direction).normalized()),0)
        return math('MULTIPLY',energy,math('POWER',traced,power))
    geo=node('NewGeometry')
    normal=geo.outputs['Normal']
    key=peak(normal,(-.51,-.86,.01),115,2.0)
    fill=peak(normal,(-.814,-.581,.012),960,9.)
    edge=peak(normal,(.834,-.55,.005),620,9.2)
    narrow=peak(normal,(.991,-.134,.007),430,4.5)
    narrow=math('ADD',narrow, peak(normal,(-.976,-.19,.01),390,3.5))
    narrow=math('ADD',narrow, peak(normal,(.95,-.31,.01),990,2.8))
    secondary=peak(normal,(.645,-.737,.012),245,.46)
    axial=peak(normal,(.0,-.2,.98),53,2.)
    top=peak(normal,(.0,-.68,.72),27,1.9)
    panels=math('ADD',key,math('ADD',fill,math('ADD',edge,math('ADD',narrow,secondary))))
    panels=math('ADD',panels,math('ADD',axial,top))
    facing=dot(normal,geo.outputs['Incoming'])
    fresnel=math('ADD',.046,math('MULTIPLY',.954,math('POWER',math('SUBTRACT',1.,facing),4.62)))
    reflection=node('Emission')
    reflection.inputs['Color'].default_value=(.964,.989,1.,1.)
    feed(math('MULTIPLY',fresnel,math('ADD',.127,panels)),reflection.inputs['Strength'])
    glass=node('BsdfRefraction')
    opacity=math('MULTIPLY',.992,math('SUBTRACT',1.,fresnel))
    feed(opacity,glass.inputs['Color'])
    glass.inputs['IOR'].default_value=1.485
    glass.inputs['Roughness'].default_value=0.
    mix=node('AddShader')
    feed(glass.outputs[0],mix.inputs[0])
    feed(reflection.outputs[0],mix.inputs[1])
    feed(mix.outputs[0],node('OutputMaterial').inputs['Surface'])
    return mat


def mesh(name, v, f, material):
    data = bpy.data.meshes.new(name)
    data.from_pydata(v, [], f)
    data.update()
    obj = bpy.data.objects.new(name, data)
    sc.collection.objects.link(obj)
    data.materials.append(material)
    for polygon in data.polygons:
        polygon.use_smooth = True
    return obj


def revolved(name, profile, material, segments=320):
    # Profile is base-to-crown. Extra profile samples preserve the glints.
    v, f = [], []
    for j, (z, r) in enumerate(profile):
        for i in range(segments):
            a = i * 2 * pi / segments
            v.append((sin(a) * r, -cos(a) * r, z))
            if j:
                k = segments * (j - 1) + i
                l = segments * (j - 1) + (i + 1) % segments
                f.append((k, l, l + segments, k + segments))
    return mesh(name, v, f, material)


def arc(z, r, edge, start, stop, count=12):
    return [(z + edge * sin(radians(start + (stop-start)*i/count)),
             r + edge * cos(radians(start + (stop-start)*i/count))) for i in range(count+1)]


def section(name, a, b, r, bevel, material):
    return revolved(name, [(a, .00001)] + arc(a+bevel,r-bevel,bevel,-90,0)
                    + arc(b-bevel,r-bevel,bevel,0,90) + [(b, .00001)], material)


# Coordinates are millimetres, +Z at the clear crown. The shoulders and the
# sight window are measured against the supplied 1536-wide product reference.
R = 8.68
section('Foot button', -64, -58.42, 7.04, .30, ceramic)
section('Foot joint', -59.49,-57.48,7.14,.14,black)
section('Pearl barrel', -59.03,17.42,R,.225,ceramic)
section('Lower hairline',17.388,17.635,R-.16,.042,black)
section('Brushed separator',17.625,19.49,R-.018,.103,silver)
section('Upper hairline',19.473,19.652,R-.112,.035,black)
section('Housing',19.642,42.18,R,.228,ceramic)
section('Crown seat',42.12,42.41,R-.245,.044,joint)
section('Ring',42.35,43.84,R-.126,.18,chrome)
section('Core support',42.92,44.36,7.79,.39,white_core)
revolved('Ceramic core',[(43.2,.001)]+arc(43.58,5.49,.38,-90,0)
         +[(45.03,5.87),(45.18,5.86),(45.4,5.62),(45.55,5.59),(45.7,5.58)]
         +arc(55.97,2.81,2.77,0,90,32)+[(58.74,.001)],white_core)

# The crown has longitudinal flutes below its domed top.
for i in range(12):
    a=i*(2*pi/12)
    bpy.ops.mesh.primitive_cube_add(size=1,location=(5.56*sin(a),-5.56*cos(a),49.05))
    rib=bpy.context.object
    rib.name='Crown flute'
    rib.dimensions=(.64,.53,5.24)
    bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
    rib.rotation_euler.z=a
    mod=rib.modifiers.new('Soft flute edge','BEVEL')
    mod.segments=5
    mod.width=.246
    mod.harden_normals=True
    rib.data.materials.append(button)

# A double-walled transparent lens is closed across the top, with a shallow
# molded inset in its face. Bevels define the glints on the lip.
shell=arc(43.15,8.13,.25,-90,0) + arc(62.38,6.76,1.62,0,90,36)
shell += [(64,6.22),(63.978,5.91),(63.94,5.84),(63.856,5.79),
          (63.75,5.75),(63.69,5.67),(63.66,5.54),(63.655,.001),(62.41,.001)]
shell += arc(61.22,6.26,1.19,90,0,24) + arc(43.065,7.615,.165,180,270)
shell += [(42.90,8.13)]
revolved('Clear cap',shell,crystal(),432)


def wrap(x,z,offset):
    return ((R+offset)*sin(x/R),-(R+offset)*cos(x/R),z)

# Cylindrical mapping of the exact three paths from the 30 x 27 mark.
for index, pts in enumerate([((5,6),(11,6),(6,21),(0,21)),
                             ((16,0),(22,0),(13,27),(7,27)),
                             ((24,3),(30,3),(23,24),(17,24))]):
    v, f = [], []
    for j in range(31):
        for i in range(13):
            u, t = i/12, j/30
            x,y = (pts[0][k]*(1-u)*(1-t)+pts[1][k]*u*(1-t)+
                   pts[2][k]*u*t+pts[3][k]*(1-u)*t for k in (0,1))
            v.append(wrap((x-15)*.222, -14.08+(13.5-y)*.222, .015))
            if i and j:
                a = j*13+i
                f.append((a-14,a-1,a,a-13))
    mesh('Ink stroke %d' % index, v, f, ink)


def capsule(name, radius, length, center_z, outline, mat, x0=0, angle=0):
    # Extrude each button, contact and aperture on the curved housing.
    v, f = [], []
    def project(x, z, depth):
        return wrap(x0+x*cos(angle)-z*sin(angle),
                    center_z+x*sin(angle)+z*cos(angle), depth)
    # Close solid profiles on a shared pair of axial vertices so that a
    # specular sweep across the center has no seam in its normals.
    n=33
    m=2*n
    for j,(scale,depth) in enumerate(outline):
        if scale==0:
            end=len(v)
            for sign in (1,-1):
                v.append(project(0,sign*length/2,depth))
            for i in range(m):
                a=end-m+i
                b=end-m+(i+1)%m
                c=end+i//n
                d=end+((i+1)%m)//n
                f.append((a,b,c) if c==d else (a,b,d,c))
            break
        for sign in (1,-1):
            for k in range(n):
                theta=sign*pi/2+pi*(k/(n-1)-.5)
                v.append(project(radius*scale*cos(theta),
                                 sign*length/2+radius*scale*sin(theta),depth))
        if j:
            for i in range(m):
                a=(j-1)*m+i
                b=(j-1)*m+(i+1)%m
                f.append((a,b,b+m,a+m))
    mesh(name,v,f,mat)


# Oval trigger with a narrow seam and a rounded, light-catching upper shoulder.
capsule('Button seat',3.61,10.31,31.76,[(1.,.001),(.974,.025),(.940,.037),(.90,.037)],joint)
capsule('Button',3.61,10.31,31.76,[(.963,.008),(.956,.149),(.931,.222),
     (.907,.284),(.865,.333),(.79,.368),(.742,.383),(.67,.395),(.505,.421),
     (.32,.439),(.15,.447),(0,.45)],button)
# The readout is a physical curved recess. Its alignment indicator and zero
# sit under a gloss finish and remain part of the pen when the label is removed.
zc=-43.53
xc=5.10
capsule('Window seam',2.56,4.8,zc,[(1,.005),(.974,.051),(.904,.076),(.77,.005)],joint,xc)
capsule('Window bevel',2.56,4.8,zc,[(.920,.03),(.903,.093),(.874,.12),(.852,.117),(.838,.067),(.797,.025)],silver,xc)
capsule('Indicator',2.56,4.8,zc,[(.842,.016),(.773,.021),(.561,.03),(.25,.035),(0,.035)],lens,xc)
capsule('Index line',.064,6.25,zc,[(1,.046),(0,.05)],joint,xc+.81)
capsule('Zero',.46,.54,zc,[(1,.05),(.73,.057)],joint,xc-.51,pi/2)
for sign in (-1,1):
    capsule('Tick',.062,.91,zc+sign*2.34,[(1,.05),(0,.056)],joint,xc-.45,pi/2)

# Long-lens portrait with the optical axis crossing the middle of the shaft.
cam = bpy.data.cameras.new('Studio lens')
camera = bpy.data.objects.new('Camera', cam)
sc.collection.objects.link(camera)
sc.camera=camera
cam.clip_start=.1
cam.clip_end=1300


def camera_pose(catalog):
    angle = 6.5 if catalog else 12
    rot = 45 if catalog else 63
    dist = 680 if catalog else 453
    span = 125 if catalog else 142
    camera.location=(0,-dist*cos(radians(angle)),dist*sin(radians(angle)))
    camera.rotation_mode='QUATERNION'
    camera.rotation_quaternion=(-camera.location).to_track_quat('-Z','Y') @ Quaternion((0,0,1),radians(rot))
    cam.shift_x=0 if catalog else -.021
    cam.lens=36*dist/span
    cam.sensor_fit='HORIZONTAL'
    cam.sensor_width=36
    light_margin=67*abs(sin(radians(angle)))+8*cos(radians(angle))
    return dist-light_margin,dist+light_margin


lights=[]
cool=(.764,.859,1.)
white=(.965,.981,1.)
warm=(1.,.938,.873)


def add_light(name,pos,aim,spin):
    bpy.ops.mesh.primitive_plane_add(size=1)
    obj=bpy.context.object
    obj.name=name
    obj.location=Vector(pos)
    obj.rotation_mode='QUATERNION'
    obj.rotation_quaternion=(Vector(aim)-obj.location).to_track_quat('-Z','Y') @ Quaternion((0,0,1),radians(spin))
    lights.append(obj)
    return obj


def card(angle, height, size, power, color, stops, spin=0, radius=95):
    # Reflected scrims are finite planes, feathered vertically and horizontally.
    loc=(radius*sin(radians(angle)),-radius*cos(radians(angle)),height)
    obj=add_light('Silk',loc,(0,0,height),spin)
    obj.scale=(*size,1)
    obj.visible_camera=False
    obj.visible_shadow=False
    obj.visible_diffuse=False
    obj.visible_transmission=False
    mat=bpy.data.materials.new('Scrim gradient')
    mat.use_nodes=True
    nt=mat.node_tree
    nt.nodes.clear()
    tex=nt.nodes.new('ShaderNodeTexCoord')
    uv=nt.nodes.new('ShaderNodeSeparateXYZ')
    nt.links.new(tex.outputs['UV'],uv.inputs[0])
    mul=nt.nodes.new('ShaderNodeMath')
    mul.operation='MULTIPLY'
    for channel,arr in enumerate([stops,[(0,0),(.29,.84),(.56,1.),(.82,.78),(1.,0)]]):
        node=nt.nodes.new('ShaderNodeValToRGB')
        ramp=node.color_ramp
        ramp.interpolation='EASE'
        nt.links.new(uv.outputs[channel],node.inputs['Fac'])
        for i,(t,c) in enumerate(arr):
            el=ramp.elements[i] if i<2 else ramp.elements.new(t)
            el.position=t
            el.color=(c,c,c,1.)
        nt.links.new(node.outputs[0],mul.inputs[channel])
    em=nt.nodes.new('ShaderNodeEmission')
    em.inputs['Color'].default_value=(*(v*power for v in color),1.)
    nt.links.new(mul.outputs[0],em.inputs['Strength'])
    nt.links.new(em.outputs[0],nt.nodes.new('ShaderNodeOutputMaterial').inputs[0])
    obj.data.materials.append(mat)


def studio(side):
    for lamp in lights:
        bpy.data.objects.remove(lamp,do_unlink=True)
    lights.clear()

    soft=[(0.,0.),(.36,.64),(.72,1.),(1.,0.)]
    feather=[(0.,0.),(.24,.44),(.59,1.),(1.,0.)]
    strip=[(0.,0.),(.31,1.),(.66,.31),(1.,0.)]
    for socket in response:
        socket.default_value=(-.83+1.18*side,-.465-.407*side,.268)
    card(-69+89*side,51,(154,290),10.4,white,feather,3)
    card(-125+10*side,25,(10,272),12.0,warm,soft)
    card(-145+11*side,47,(52,275),13.5,white,strip)
    card(-164+5*side,13,(8,277),17.,white,soft)
    card(52+43*side,63,(59,240),4.4,cool,strip,-6)
    card(106-18*side,54,(12,271),9.6,white,feather,2)
    card(132-9*side,22,(65,276),11.6,cool,soft,1)
    card(162-6*side,22,(8,257),16.,white,soft)
    card(155+33*side,-78,(74,99),2.,cool,strip)
    card(177+6*side,-79,(22,31),3.9,white,soft,-37,52)
    card(180,55,(37,195),.83,white,soft,0,117)


def focus_pass(lo,hi):
    sc.cycles.use_denoising=False
    sc.cycles.samples=1
    sc.cycles.use_adaptive_sampling=False
    sc.cycles.max_bounces=0
    sc.render.image_settings.color_mode='BW'
    sc.render.resolution_percentage=50
    sc.render.dither_intensity=0
    sc.view_settings.look='None'
    sc.view_settings.view_transform='Raw'
    sc.view_layers[0].use_pass_z=True
    sc.use_nodes=True
    nt=sc.node_tree
    nt.nodes.clear()
    passes=nt.nodes.new('CompositorNodeRLayers')
    remap=nt.nodes.new('CompositorNodeMapRange')
    remap.use_clamp=False
    remap.inputs[1].default_value=lo
    remap.inputs[2].default_value=hi
    remap.inputs[3].default_value=.95
    remap.inputs[4].default_value=.1
    nt.links.new(passes.outputs['Depth'],remap.inputs[0])
    clamp=nt.nodes.new('CompositorNodeMath')
    clamp.operation='MAXIMUM'
    clamp.inputs[1].default_value=0.
    nt.links.new(remap.outputs[0],clamp.inputs[0])
    nt.links.new(clamp.outputs[0],nt.nodes.new('CompositorNodeComposite').inputs[0])


for step in ('a','b','cutout','z'):
    if step not in passes:
        continue
    square=step=='cutout'
    lo,hi=camera_pose(square)
    sc.render.resolution_x=min(1400,width) if square else width
    sc.render.resolution_y=min(1400,width) if square else round(1320*width/2048)
    sc.render.film_transparent=square
    sc.render.image_settings.color_mode='RGBA' if square else 'RGB'
    sc.render.filepath=str(directory / ('pen-'+step+('.png' if width==2048 else '-draft.png')))
    if step=='z':
        focus_pass(lo,hi)
    else:
        studio(int(step=='b'))
    bpy.ops.render.render(write_still=True)
