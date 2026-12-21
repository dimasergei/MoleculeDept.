# Front views for catalog, home and product pages. No markings are baked
# onto the glass. The same vector print is projected onto all three surfaces.
# CYCLES_THREADS=3 PURE_STUDIO_OUT=/tmp/pack blender -b --factory-startup --threads 3 --python-exit-code 1 --python pack-glass.py -- 1600 14
# The pack-glass.sh driver exports the transparent WebP assets.
import bpy, sys, os, math
from math import pi, sin, cos, radians
from mathutils import Vector, Quaternion
args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
W = int(args[0]) if args else 1600
S = int(args[1]) if len(args) > 1 else 14
base = os.environ.get('PURE_STUDIO_OUT', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'renders'))
out = os.path.join(os.path.abspath(os.path.expanduser(base)), 'front')
os.makedirs(out, exist_ok=True)


def setup():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    global sc
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.render.threads_mode = 'FIXED'
    sc.render.threads = int(os.environ.get('CYCLES_THREADS', '3'))
    sc.cycles.samples = S
    sc.cycles.use_denoising = False
    sc.cycles.use_adaptive_sampling = False
    sc.cycles.max_bounces = 8
    sc.cycles.transmission_bounces = 8
    sc.cycles.diffuse_bounces = 1
    sc.cycles.glossy_bounces = 2
    sc.cycles.caustics_reflective = False
    sc.cycles.caustics_refractive = False
    sc.cycles.sample_clamp_indirect = 1.8
    sc.cycles.blur_glossy = 0.42
    sc.cycles.pixel_filter_type = 'BLACKMAN_HARRIS'
    sc.cycles.filter_width = 1.4
    sc.render.resolution_percentage = 100
    sc.render.resolution_x = W
    sc.render.resolution_y = W
    sc.render.image_settings.file_format = 'PNG'
    sc.render.image_settings.color_mode = 'RGBA'
    sc.render.image_settings.color_depth = '8'
    sc.render.image_settings.compression = 22
    sc.render.use_persistent_data = True
    sc.world = bpy.data.worlds.new('Flag')
    sc.world.use_nodes = True
    sc.world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0
    sc.view_settings.view_transform = 'AgX'
    sc.view_settings.look = 'AgX - Medium High Contrast'
    sc.render.film_transparent = True


def put(nt, socket, v):
    if hasattr(v, 'node'):
        nt.links.new(v, socket)
    else:
        socket.default_value = v


def vec(nt, op, a, b):
    n = nt.nodes.new('ShaderNodeVectorMath')
    n.operation = op
    put(nt, n.inputs[0], a)
    if op == 'SCALE':
        put(nt, n.inputs['Scale'], b)
    else:
        put(nt, n.inputs[1], b)
    return n.outputs['Value' if op == 'DOT_PRODUCT' else 'Vector']


def mul(nt, op, a, b):
    n = nt.nodes.new('ShaderNodeMath')
    n.operation = op
    put(nt, n.inputs[0], a)
    put(nt, n.inputs[1], b)
    return n.outputs[0]


def curve(nt, val, arr):
    n = nt.nodes.new('ShaderNodeValToRGB')
    n.color_ramp.interpolation = 'EASE'
    put(nt, n.inputs['Fac'], val)
    for i, (u, c) in enumerate(arr):
        e = n.color_ramp.elements[i] if i < 2 else n.color_ramp.elements.new(u)
        e.position = u
        e.color = (*c, 1)
    return n.outputs['Color']


def gray(x):
    return (x, x, x)


def mat(name):
    # Expose the specular reflection and low-frequency body response separately.
    # A mirror lobe sees only real studio scrims, so even tiny edges stay clean.
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    g = nt.nodes.new('ShaderNodeNewGeometry')
    n = g.outputs['Normal']
    pos = g.outputs['Position']
    spec = nt.nodes.new('ShaderNodeBsdfAnisotropic')
    spec.inputs['Roughness'].default_value = .027 if name == 'Polished graphite' else .0
    spec.inputs['Color'].default_value = (0.95, 0.965, 0.99, 1)
    if name == 'Chrome':
        spec.inputs['Color'].default_value = (0.8, 0.825, 0.86, 1)
        fill = nt.nodes.new('ShaderNodeEmission')
        fill.inputs[0].default_value = (0.071, 0.077, 0.084, 1)
        add = nt.nodes.new('ShaderNodeAddShader')
        nt.links.new(fill.outputs[0], add.inputs[0])
        nt.links.new(spec.outputs[0], add.inputs[1])
        nt.links.new(add.outputs[0], nt.nodes.new('ShaderNodeOutputMaterial').inputs[0])
        return m

    # Directional diffuse response sampled continuously across the molded surface.
    N = vec(nt, 'DOT_PRODUCT', n, (-0.835 + 0.228 * STEP, -0.185 - 0.32 * STEP, 0.518 + 0.066 * STEP))
    N = mul(nt, 'ADD', 0.5, mul(nt, 'MULTIPLY', N, 0.5))
    if name == 'Porcelain white':
        grain = nt.nodes.new('ShaderNodeTexNoise')
        grain.inputs['Scale'].default_value = 360
        grain.inputs['Detail'].default_value = 1
        nt.links.new(pos, grain.inputs['Vector'])
        color=curve(nt, N, [(0, (.363,.35,.35)), (.22, (.52, .5, .5)), (.48, (.96,.96,.98)),
            (.78, (2.05,2.08,2.09)), (.98, (2.8,2.83,2.86))])

        # Grounding shadows at the junctions of the molded sections.
        sep = nt.nodes.new('ShaderNodeSeparateXYZ')
        nt.links.new(pos, sep.inputs[0])
        z = sep.outputs[2]
        profile = [(0,.78),(.145,1),(.181,.91),(.185,.43),(.19,.43),(.213,.92),(.273,.95),(.289,.6),(.305,.94),(.362,.89),(.405,.52),(.426,1),(.485,.95),(.53,1)]
        color = vec(nt, 'MULTIPLY', color, curve(nt, z, [(v, gray(c)) for v, c in profile]))
        color = vec(nt, 'SCALE', color, mul(nt, 'ADD', 0.922, mul(nt, 'MULTIPLY', grain.outputs[0], 0.146)))
        refl = 0.99
    else:
        color = curve(nt, N, [(0, gray(0.002)), (0.68, (0.007, 0.008, 0.01)), (0.98, (0.043, 0.046, 0.053))])
        refl = 0.84 if name == 'Polished graphite' else 0.452
    em = nt.nodes.new('ShaderNodeEmission')
    nt.links.new(color, em.inputs[0])
    fs = nt.nodes.new('ShaderNodeFresnel')
    fs.inputs['IOR'].default_value = 1.57
    if name == 'Polished graphite':
        top=vec(nt,'DOT_PRODUCT', n, (0,0,1))
        refl=mul(nt,'MULTIPLY',refl,curve(nt,top,[(0,gray(1)),(.85,gray(1)),(1,gray(.12))]))
    nt.links.new(mul(nt, 'MULTIPLY', fs.outputs[0], refl),spec.inputs['Color'])
    add = nt.nodes.new('ShaderNodeAddShader')
    nt.links.new(em.outputs[0], add.inputs[0])
    nt.links.new(spec.outputs[0], add.inputs[1])
    nt.links.new(add.outputs[0], nt.nodes.new('ShaderNodeOutputMaterial').inputs[0])
    return m


def lathe(name, p, m, ribs=0, depth=0):
    N = 512 if not ribs else ribs * 10
    v = []
    q = []
    for j, row in enumerate(p):
        z, r = row[:2]
        weight = row[2] if len(row) > 2 else 0
        for i in range(N):
            ang = 2 * pi * i / N
            w = r + depth * weight * (0.5 + 0.5 * cos(ang * ribs)) ** 1.18
            v.append((w * cos(ang), w * sin(ang), z))
            if j:
                a = (j - 1) * N + i
                b = (j - 1) * N + (i + 1) % N
                q.append((a, b, b + N, a + N))
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(v, [], q)
    mesh.update()
    for f in mesh.polygons:
        f.use_smooth = True
    obj = bpy.data.objects.new(name, mesh)
    sc.collection.objects.link(obj)
    obj.data.materials.append(m)
    return obj


def arc(r, z, R, a, b, n=7):
    return [(z + R * sin(radians(a + (b - a) * i / n)),
        r + R * cos(radians(a + (b - a) * i / n))) for i in range(n + 1)]


def disk(name, z0, z1, r, B, m):
    lathe(name, [(z0, 1e-05)] + arc(r - B, z0 + B, B, -90, 0) + arc(r - B, z1 - B, B, 0,
        90) + [(z1, 1e-05)], m)


def ridge(name, z0, z1, r, b, n, m):
    p=[(z0,.000001),(z0,r-b*.15),(z0+b*.13,r,.12),(z0+b*.3,r,.48),(z0+b*.57,r,.83),(z0+b,r,1),(z0+b*1.8,r,1),
        (z1-b*1.8,r,1),(z1-b,r,1),(z1-b*.57,r,.83),(z1-b*.3,r,.48),(z1-b*.13,r,.12),(z1,r-b*.15),(z1,.000001)]
    lathe(name, p, m, n, b)


def make(kind):
    jar = kind == 'jar'
    mist = kind == 'mist'
    cap = kind == 'caps'
    white = mat('Porcelain white')
    lid = mat('Polished graphite')
    polymer = mat('Graphite')
    silver = mat('Chrome')
    r = 1.15 if jar else .247 if mist else .636
    h = .091 if jar else -.169 if mist else .296
    R = .088 if jar else .144 if cap else .135
    b = .034 if mist else .056
    thickness = .028 if mist else .065 if cap else .111
    radius = r-thickness
    heel = .076 if mist else .106 if cap else .135
    rr=radius*.11
    wall = [(-1,.000001)]+arc(r-b, -1+b, b, -90, 0)+arc(r-R,h,R,0,90,16)+[(h+R,.000001)]
    inner=[(-1+heel,.000001)]+arc(radius-rr,-1+heel+rr,rr,-90,0)+arc(radius-rr,h+.008,rr,0,90,16)+[(h+.008+rr,.000001)]
    lathe('Frosted wall',wall+inner[::-1],frosted(heel,h+R,r))
    if jar:
        disk('Inset ring', 0.151, 0.191, 1.1, 0.011, polymer)
        disk('Polished collar', 0.187, 0.281, 1.11, 0.012, silver)
        disk('Shadow gap', 0.279, 0.287, 1.104, 0.002, polymer)
        lathe('Lid', [(.284, .000001)]+arc(1.125, .304, .020, -90, 0)+arc(1.103, .726, .042, 0, 90,
            18)+[(.768, .000001)], lid)
    elif cap:
        disk('Chrome lip', 0.418, 0.488, 0.496, 0.01, silver)
        disk('Inset', 0.491, 0.604, 0.53, 0.012, lid)
        disk('Shoulder', 0.574, 0.609, 0.548, 0.01, polymer)
        ridge('Grips', 0.595, 0.938, 0.546, 0.0064, 152, polymer)
        disk('Lid', 0.933, 0.991, 0.5495, 0.016, lid)
    else:
        disk('Neck', -.06, -.038, .169,.004,polymer)
        disk('White collar', -.046,.188,.196,.007,white)
        disk('White piston', .187,.294,.168,.006,white)
        disk('Stem', .293,.423,.152,.008,white)
        disk('Flange', .414,.452,.293,.014,white)
        lathe('Spray tip', [(.444,.112),(.451,.103),(.457,.096),(.468,.093),(.489,.091),(.511,.089),(.955,.05),(.976,.048),(.984,.046),(.99,.042),(.992,.039),(.992,.021),(.988,.018),(.969,.018)],white)
        disk('Orifice',.969,.972,.017,.001,polymer)


def point(obj, p):
    d = Vector(p) - obj.location
    obj.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()


def camera(kind):
    # Width follows the 800-unit catalog print. Contact pixels remain
    # at 649/800 for creams, 742/800 for capsules, 767/800 for spray.
    size,elev,foot,r = {'jar':(2.997,4.95,649,1.084),'caps':(2.334,2.2,742,.57),'mist':(2.191,3.1,767,.218)}[kind]
    a=radians(elev)
    cz = ((foot/800-.5)*size-r*sin(a))/cos(a)-1
    bpy.ops.object.camera_add(location=(0,-8,cz+8*math.tan(a)))
    cam=bpy.context.object
    point(cam,(0,0,cz))
    cam.data.type='ORTHO'
    cam.data.ortho_scale=size
    sc.camera=cam


def lighting(kind, step):
    # Studio panels are physical emissive planes with hand-shaped scrim falloff.
    # All are excluded from the camera ray, but visible to glossy reflections.
    z = {'jar': 0.27, 'caps': 0.37, 'mist': .1}[kind]
    scale = 1.0 if kind == 'jar' else 0.68 if kind == 'caps' else 0.44

    def card(ang, high, w, h, d, power, col=(1, 1, 1), mode=1, spin=0):
        a = radians(ang)
        p = Vector((sin(a) * d * scale, -cos(a) * d * scale, z + high * scale))
        bpy.ops.mesh.primitive_plane_add(size=1, location=p)
        ob = bpy.context.object
        ob.name = 'Strip'
        ob.rotation_euler = ((Vector((0, 0, z)) - p).to_track_quat('Z', 'Y') @ Quaternion((0, 0, 1),
            radians(spin))).to_euler()
        ob.scale = (w * scale, h * scale, 1)
        ob.visible_camera = False
        m = bpy.data.materials.new('Silk')
        m.use_nodes = True
        nt = m.node_tree
        nt.nodes.clear()
        uv = nt.nodes.new('ShaderNodeTexCoord')
        sep = nt.nodes.new('ShaderNodeSeparateXYZ')
        nt.links.new(uv.outputs['UV'], sep.inputs[0])
        stops={0:[(0,0),(.045,1),(.955,1),(1,0)],1:[(0,0),(.13,.07),(.48,.36),(.87,1),(1,0)],2:[(0,0),(.15,1),(.62,.16),(1,0)],
                3:[(0,0),(.52,1),(1,0)],4:[(0,0),(.04,.38),(.34,1),(.59,.7),(.88,.03),(1,0)]}[mode]
        edge = curve(nt, sep.outputs[0], [(t, gray(v)) for t, v in stops])
        falloff = curve(nt, sep.outputs[1],
            [(0, gray(0)), (0.24, gray(0.85)), (0.62, gray(1)), (0.98, gray(0))])
        light = vec(nt, 'MULTIPLY', vec(nt, 'MULTIPLY', edge, falloff), col)
        em = nt.nodes.new('ShaderNodeEmission')
        em.inputs['Strength'].default_value = power
        nt.links.new(light, em.inputs[0])
        nt.links.new(em.outputs[0], nt.nodes.new('ShaderNodeOutputMaterial').inputs[0])
        ob.data.materials.append(m)
    warm = (1, 0.945, 0.87)
    cool = (0.63, 0.786, 1)
    neutral = (0.945, 0.966, 1)
    k = step
    card(-63 + 34 * k, 0.43, 3.8, 5.7, 4.2, 7.5, neutral, 1, -2)
    card(-111 + 8 * k, 0.65, 0.28, 4.8, 3.2, 32, warm, 0)
    card(-142 + 12 * k, 0.5, 1.18, 5.3, 3.9, 16, neutral, 2)
    card(-165 + 9 * k, 1.1, 0.52, 4, 4, 14, neutral, 0)
    card(55 - 36 * k, 1.3, 2.96, 5.1, 4.6, 4.2, cool, 2, 3)
    card(103 - 18 * k, 0.22, 0.48, 3.5, 5.7, 18, neutral, 2, -1)
    card(146 - 9 * k, 0.97, 0.44, 4.6, 3.7, 40, cool, 3)
    card(170 - 7 * k, 0.83, 0.32, 3.9, 4.3, 33, neutral, 1)
    card(165 + 26 * k, 1.04, 5.0, 1.95, 2.04, .26, neutral, 2, 14)
    card(-6 - 48 * k, 3.0, 4, 2.6, 2.6, 5, cool, 3)
    card(175, -2.4, 2.9, 1.78, 3.6, 4, neutral, 3)
    card(16 - 35 * k, -1.29, 3.75, 0.46, 3.2, 1.6, neutral, 1)
    if kind != 'jar':
        card(146 - 3 * k, -0.32, 0.32, 2.3, 1.844, 8, cool, 3, 1)
    card(162 - 6 * k, -0.511, 0.31, 1.871, 1.629, 5, neutral, 3)


def frosted(heel,top,r):
    # The scattering layer is evaluated using cylindrical coordinates in
    # object space. The etched glass becomes clear at the thick ground heel.
    m=bpy.data.materials.new('Acid etched borosilicate')
    m.use_nodes=True
    nt=m.node_tree
    nt.nodes.clear()
    g=nt.nodes.new('ShaderNodeNewGeometry')
    xyz=nt.nodes.new('ShaderNodeSeparateXYZ')
    nt.links.new(g.outputs['Position'],xyz.inputs[0])
    x=mul(nt,'ADD',.5,mul(nt,'MULTIPLY',.5/r,xyz.outputs[0]))
    h=mul(nt,'ADD',1,xyz.outputs[2])
    height=mul(nt,'DIVIDE',h,1+top)
    spec=nt.nodes.new('ShaderNodeBsdfAnisotropic')
    spec.inputs['Roughness'].default_value=.055
    # Soft edge lighting wraps continuously around the wall. Each side
    # reflects its own studio card, preserving a clear zone for black ink.
    lights=[(0,.18),(.009,.31),(.019,1.39),(.03,.49),(.061,.48),(.079,.66),(.106,.685),(.14,.85),(.215,1.67),(.31,1.13),(.48,.82),(.615,.92),(.711,1.15),(.81,.79),(.877,.47),(.928,.42),(.956,.79),(.982,1.89),(.99,.30),(1,.24)]
    beam=curve(nt,x,[(i,gray(f)) for i,f in lights])
    rim=[(0,.32),(.035,.79),(.055,1.33),(.09,1.07),(.15,.875),(.36,.97),(.7,1),(.76,.962),(.835,.884),(.9,1.24),(.96,.59),(1,.16)]
    beam=vec(nt,'MULTIPLY',beam,curve(nt,height,[(i,gray(f)) for i,f in rim]))
    beam=vec(nt,'MULTIPLY',beam,(1,.962,.976) if KIND=="mist" else (.936,.966,1.012))
    grain=nt.nodes.new('ShaderNodeTexNoise')
    grain.inputs['Scale'].default_value=370/r
    grain.inputs['Detail'].default_value=1.1
    nt.links.new(g.outputs['Position'],grain.inputs['Vector'])
    beam=vec(nt,'SCALE',beam,mul(nt,'ADD',.833,mul(nt,'MULTIPLY',.333,grain.outputs[0])))
    fs=nt.nodes.new('ShaderNodeFresnel')
    fs.inputs['IOR'].default_value=1.48
    fac=mul(nt,'MULTIPLY',fs.outputs[0],.68)
    nt.links.new(fac,spec.inputs['Color'])
    emit=nt.nodes.new('ShaderNodeEmission')
    nt.links.new(beam,emit.inputs[0])
    add=nt.nodes.new('ShaderNodeAddShader')
    nt.links.new(emit.outputs[0],add.inputs[0])
    nt.links.new(spec.outputs[0],add.inputs[1])
    glass=nt.nodes.new('ShaderNodeBsdfGlass')
    glass.inputs['Color'].default_value=(.851,.896,.95,1)
    glass.inputs['IOR'].default_value=1.492
    glass.inputs['Roughness'].default_value=.006
    factor=curve(nt,h,[(0,gray(.12)),(heel*.24,gray(.06)),(heel*.81,gray(.18)),(heel*.985,gray(.79)),(heel*1.12,gray(1)),(1,gray(1))])
    mix=nt.nodes.new('ShaderNodeMixShader')
    nt.links.new(factor,mix.inputs[0])
    nt.links.new(glass.outputs[0],mix.inputs[1])
    nt.links.new(add.outputs[0],mix.inputs[2])
    nt.links.new(mix.outputs[0],nt.nodes.new('ShaderNodeOutputMaterial').inputs['Surface'])
    return m


STEP=0
for KIND in args[2:] or ['mist','jar','caps']:
    setup()
    sc.world.node_tree.nodes['Background'].inputs['Strength'].default_value=.46
    sc.world.node_tree.nodes['Background'].inputs[0].default_value=(.71,.73,.78,1)
    make(KIND)
    camera(KIND)
    lighting(KIND,0)
    sc.render.filepath=os.path.join(out,KIND+'.png')
    bpy.ops.render.render(write_still=True)
