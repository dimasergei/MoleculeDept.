"""Original capped pen illustration. Blender 4.3, Cycles.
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
sc.cycles.max_bounces = 3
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
    gain=math('ADD',gray,math('MULTIPLY',high-gray,math('POWER',factor,1.82)))
    if grain:
        noise=node('TexNoise')
        axes=(1,1,34) if name=='Brushed silver' else (1,1,1)
        feed(vector('MULTIPLY',geo.outputs['Position'],axes),noise.inputs['Vector'])
        noise.inputs['Scale'].default_value=7.8
        noise.inputs['Detail'].default_value=.7
        gain=math('MULTIPLY',gain,math('ADD',1.-grain*.5,math('MULTIPLY',grain,noise.outputs[0])))
    color=node('Emission')
    color.inputs['Color'].default_value=(*rgb,1.)
    feed(gain,color.inputs['Strength'])
    spec=node('BsdfAnisotropic')
    spec.inputs['Roughness'].default_value=0.
    if name in ['Satin graphite','Ivory transfer','Clear window']:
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


ceramic=surface('Satin graphite',(.95,.965,1),.0035,.038,.218,.309)
black=surface('Charcoal groove',(.97,.985,1),.001,.003,.001)
chrome=surface('Bright palladium',(.95,.964,1),.046,.108,.83)
silver=surface('Brushed silver',(1,.983,.979),.041,.308,.183,.48)
machined=surface('Cut knurl',(1,.981,.951),.04,.395,.135,.22)
gunmetal=surface('Brushed gunmetal',(.95,.965,1),.007,.047,.12)
ink=surface('Ivory transfer',(1,.982,.966),.52,1.4,.17,.08)
lens=surface('Clear window',(.885,.953,.922),.132,.615,1.66)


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


def knurl(lo, hi, r, height):
    # Real intersecting helical cuts. The specular pinpoints move between
    # lighting passes on the tiny angled faces of each pyramid.
    segments, rings = 24 * 20, 5 * 20
    v, f = [], []
    for j in range(rings+1):
        z = lo + (hi-lo)*j/rings
        edge = min(1., j/3., (rings-j)/3.)
        for i in range(segments):
            a = i * 2 * pi / segments
            left = abs(((i+j) % 20) / 10 - 1)
            right = abs(((i-j) % 20) / 10 - 1)
            radius = r + height * edge * min(.89, 1. - max(left, right))
            v.append((sin(a)*radius,-cos(a)*radius,z))
            if j:
                k = segments*(j-1)+i
                l = segments*(j-1)+(i+1)%segments
                f.append((k,l,l+segments,k+segments))
    mesh('Diamond-cut grip', v, f, machined)


def arc(z, r, edge, start, stop, count=12):
    return [(z + edge * sin(radians(start + (stop-start)*i/count)),
             r + edge * cos(radians(start + (stop-start)*i/count))) for i in range(count+1)]


def section(name, a, b, r, bevel, material):
    return revolved(name, [(a, .00001)] + arc(a+bevel,r-bevel,bevel,-90,0)
                    + arc(b-bevel,r-bevel,bevel,0,90) + [(b, .00001)], material)


# Tapered, single-piece satin sleeve with a short rounded end. Profile
# references the black pen pictured on the hand study in the catalog.
section('Grip core', -52.,-42.23,4.98,.08,black)
section('Cap core', 53.,56.,4.98,.08,black)
barrel=revolved('Injection molded barrel', [(-42.47,.001)]
         + arc(-42.12,5.79,.35,-90,0) + arc(54.12,5.26,.25,0,90)
         + [(54.37,.001)],ceramic)
section('Cap reveal',54.36,54.68,5.3,.053,black)
revolved('Rounded cap', [(54.68,.001)] + arc(54.89,5.30,.21,-90,0)
         + [(60.94,5.482)] + arc(61.142,.035,5.448,0,90,38)
         + [(66.59,.00001)],ceramic)
section('Sleeve inset', -42.83,-42.47,5.81,.05,black)
section('Trim',-43.15,-42.8,6.035,.09,chrome)
section('Knurl core',-51.1,-43.14,6.022,.11,silver)
knurl(-50.99,-43.27,6.031,.218)
section('Polished bevel',-51.26,-50.99,6.123,.064,chrome)
section('Button reveal',-51.58,-51.26,5.941,.065,black)
revolved('Brushed silver dial',[(-66.66,.001),(-66.66,4.95),(-66.622,5.403)] +
         arc(-66.106,5.529,.519,-90,0)+arc(-51.87,5.83,.265,0,90) +
         [(-51.605,.001)],silver)


def wrap(x,z,offset):
    r=6.14-(z+42.12)*.63/96.24
    return ((r+offset)*sin(x/r),-(r+offset)*cos(x/r),z)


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
            v.append(wrap((x-15)*.178, 22+(13.5-y)*.178, .013))
            if i and j:
                a = j*13+i
                f.append((a-14,a-1,a,a-13))
    mesh('Ink stroke %d' % index, v, f, ink)


def capsule(name, radius, length, center_z, outline, mat):
    # Glass window, bezel and black reveal share the curvature of the barrel.
    v, f = [], []
    for j,(scale,depth) in enumerate(outline):
        points=[]
        for sign in (1,-1):
            for a in range(33):
                angle = sign*pi/2 + pi*(a/32-.5)
                points.append((radius*scale*cos(angle),center_z+
                               sign*length/2+radius*scale*sin(angle)))
        m = len(points)
        for i,(x,z) in enumerate(points):
            v.append(wrap(x,z,depth))
            if j:
                a=(j-1)*m+i
                b=(j-1)*m+(i+1)%m
                f.append((a,b,b+m,a+m))
    mesh(name,v,f,mat)


def cut_window():
    # The aperture is machined into the housing. The internal cylinder is a
    # separate object so its specular strip sits behind the dark lip.
    vertices,faces=[],[]
    for y in (-12.,-1.8):
        for sign in (1,-1):
            for i in range(65):
                theta=pi*(sign/2+i/64-.5)
                vertices.append((2.67*cos(theta),y,-26.67+7.27*sign+2.67*sin(theta)))
    count=130
    faces.append(tuple(range(count)))
    faces.append(tuple(reversed(range(count,2*count))))
    for i in range(count):
        j=(i+1)%count
        faces.append((j,i,i+count,j+count))
    tool=mesh('Aperture tool',vertices,faces,black)
    cut=barrel.modifiers.new('Sight window','BOOLEAN')
    cut.operation='DIFFERENCE'
    cut.object=tool
    cut.solver='EXACT'
    bpy.context.view_layer.objects.active=barrel
    bpy.ops.object.modifier_apply(modifier=cut.name)
    bpy.data.objects.remove(tool,do_unlink=True)
    # Reconstruct the analytic surface normals around the aperture. Boolean
    # cut edges otherwise pinch highlights along the entire tapered sidewall.
    housing=barrel.data
    normals=[]
    for loop in housing.loops:
        point=housing.vertices[loop.vertex_index].co
        r=6.14-(point.z+42.12)*.63/96.24
        length=(point.x**2+point.y**2)**.5
        if -42.121 <= point.z <= 54.121 and length >= r-.01:
            normals.append(Vector((point.x/length,point.y/length,.63/96.24)).normalized())
        else:
            normals.append((0.,0.,0.))
    housing.normals_split_custom_set(normals)
    for label,start,end,mat in [('Upper insert',-19.1,-14.85,gunmetal),
                                ('Upper trim',-19.55,-19.1,silver),
                                ('Inset',-33.78,-19.55,lens),
                                ('Lower trim',-34.19,-33.78,chrome),
                                ('Lower insert',-38.,-34.19,gunmetal)]:
        section(label,start,end,3.41,.07,mat).location.y=-1.923


cut_window()
capsule('Window reveal', 3.23,14.54,-26.67,[(1.,-.022),(.978,.036),(.95,.067)], black)
capsule('Window bevel', 3.23,14.54,-26.67,[(.951,.063),(.912,.099),(.84,.101),(.786,.043)], gunmetal)
capsule('Window gasket', 3.23,14.54,-26.67,[(.788,.04),(.755,.009),(.745,-.52)], black)


# Long-lens portrait with the optical axis crossing the middle of the shaft.
cam = bpy.data.cameras.new('Studio lens')
camera = bpy.data.objects.new('Camera', cam)
sc.collection.objects.link(camera)
sc.camera=camera
cam.clip_start=.1
cam.clip_end=1300


def camera_pose(catalog):
    angle = -8 if catalog else -20
    rot = 45 if catalog else 63
    dist = 680 if catalog else 453
    span = 125 if catalog else 136
    camera.location=(0,-dist*cos(radians(angle)),dist*sin(radians(angle)))
    camera.rotation_mode='QUATERNION'
    camera.rotation_quaternion=(-camera.location).to_track_quat('-Z','Y') @ Quaternion((0,0,1),radians(rot))
    cam.shift_x=0 if catalog else -.042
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
        socket.default_value=(-.746+.95*side,-.577-.25*side,.288)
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
