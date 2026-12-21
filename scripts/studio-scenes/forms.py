# Pure — registered studio reflections and linear optical depth, Blender 4.3
# Run blender -b -t 3 --factory-startup --python forms.py -- [width] [spp] [jar-a caps-a mist-a jar-b caps-b mist-b jar-z caps-z mist-z]
# Without arguments, build all six hero plates and three linear Z passes.
# To preview, use '-- 650 5'. Angles, profiles and scrim power are below.
# Geometry follows the packaging silhouettes of scripts/collection/orbit.js.
import bpy, sys, os, math
from math import pi, sin, cos, radians
from mathutils import Vector, Quaternion
args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
W = int(args[0]) if args else 2048
S = int(args[1]) if len(args) > 1 else 12
base = os.environ.get('PURE_STUDIO_OUT', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'renders'))
out = os.path.join(os.path.abspath(os.path.expanduser(base)), 'forms')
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
    sc.cycles.max_bounces = 3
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
    sc.render.resolution_y = int(round(W * 1320 / 2048))
    sc.render.image_settings.file_format = 'PNG'
    sc.render.image_settings.color_mode = 'RGB'
    sc.render.image_settings.color_depth = '8'
    sc.render.image_settings.compression = 22
    sc.render.use_persistent_data = True
    sc.world = bpy.data.worlds.new('Flag')
    sc.world.use_nodes = True
    sc.world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0
    sc.view_settings.view_transform = 'AgX'
    sc.view_settings.look = 'AgX - Medium High Contrast'
    sc.render.film_transparent = False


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
    spec.inputs['Roughness'].default_value = 0.0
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
    if name == 'Frosted wall':
        # The rounded outer wall bends transmitted rays into a diffusive
        # inner surface. A very fine, etched grain scatters the studio cards.
        tc = nt.nodes.new('ShaderNodeTexNoise')
        tc.inputs['Scale'].default_value = 550
        tc.inputs['Detail'].default_value = 1
        nt.links.new(pos, tc.inputs['Vector'])
        grain = mul(nt, 'SUBTRACT', tc.outputs[0], .5)
        # Distance along the refracted ray to the inner wall. Analytically
        # integrate its soft, scattered response before the studio reflection
        # so that interpolating two light passes cannot magnify path noise.
        wall = {'jar':.037, 'caps':.04, 'mist':.02}[KIND]
        incoming = vec(nt, 'SCALE',g.outputs['Incoming'],-1)
        refract = nt.nodes.new('ShaderNodeVectorMath')
        refract.operation = 'REFRACT'
        nt.links.new(incoming,refract.inputs[0])
        nt.links.new(n,refract.inputs[1])
        refract.inputs['Scale'].default_value = 1/1.47
        mu = vec(nt, 'DOT_PRODUCT',n,refract.outputs[0])
        distance = mul(nt, 'DIVIDE',-wall,mu)
        inside = vec(nt, 'ADD',pos, vec(nt,'SCALE',refract.outputs[0],distance))
        # Light transmitted by a sandblasted interior, integrated over the
        # softboxes. The rolled shoulder has a clear rim at the neck.
        c = curve(nt,N,[(0,(.051,.064,.075)),(.19,(.133,.165,.183)),
            (.39,(.21,.253,.279)),(.67,(.343,.391,.412)),(.89,(.66,.69,.73)),(1,(1.11,1.175,1.3))])
        sep = nt.nodes.new('ShaderNodeSeparateXYZ')
        nt.links.new(inside, sep.inputs[0])
        z = mul(nt,'ADD',.45, sep.outputs[2])
        top={'jar': .179, 'caps': .44, 'mist': -.034}[KIND] + .45 - wall
        h = {'jar': .088, 'caps': .144, 'mist': .095}[KIND]
        lip = mul(nt, 'DIVIDE', mul(nt, 'SUBTRACT', top, z), 2.05*h)
        shape = curve(nt, lip, [(0,gray(.12)),(.049,gray(.27)),(.117,gray(1.16)),(.30,gray(.88)),(.52,gray(.69)),(.92,gray(1.01)),(1,gray(1))])
        exposure = vec(nt, 'MULTIPLY', c, shape)
        side = mul(nt,'ADD',.5,mul(nt,'MULTIPLY',sep.outputs[0], .5 / ({'jar':1.15,'caps':.636,'mist':.247}[KIND]-wall)))
        # A white sidecard, flag and backlit interior read through the etch.
        bounce = curve(nt,side, [(0,gray(.46)),(.041,gray(.23)),(.082,gray(.78)),(.24,gray(1.07)),(.52,gray(.89)),(.78,gray(1.2)),(.95,gray(.54)),(1,gray(.38))])
        exposure = vec(nt, 'MULTIPLY', exposure,bounce)
        spread = curve(nt,side, [(0, (.082,.127,.155)),(.013, (.67,.845,.924)),(.043, (.13,.189,.25)),(.094,gray(.03)),
            (.223,(.26,.26,.241)),(.40,gray(.056)),(.51, (.11,.105,.126)),(.56,(.167,.158,.156)),(.71,gray(.025)),
            (.868,(.385,.417,.45)),(.95,(.105,.153,.178)),(.99,(.59,.655,.694)),(1,gray(.12))])
        emission = vec(nt, 'ADD',exposure, vec(nt,'MULTIPLY',spread,shape))
        strength=mul(nt,'ADD',1,mul(nt,'MULTIPLY',grain,.292))
        color = vec(nt,'SCALE',emission, strength)
        refl = mul(nt,'ADD',.36,mul(nt,'MULTIPLY',grain,.85))
    elif name == 'Porcelain white':
        grain = nt.nodes.new('ShaderNodeTexNoise')
        grain.inputs['Scale'].default_value = 360
        grain.inputs['Detail'].default_value = 1
        nt.links.new(pos, grain.inputs['Vector'])
        color=curve(nt, N, [(0, (.045, .052, .078)), (.22, (.158, .174, .216)), (.48, (.322, .35, .414)),
            (.78, (.861, .891, .935)), (.98, (1.4, 1.42, 1.45))])

        # Grounding shadows at the junctions of the molded sections.
        sep = nt.nodes.new('ShaderNodeSeparateXYZ')
        nt.links.new(pos, sep.inputs[0])
        z = sep.outputs[2]
        profile={'jar':[(0,1),(.061,.91),(.144,.41),(.18,.26),(.2,.12),(.273,.045),(.29,.04),(.35,1)],
        'caps':[(0,.87),(.25,1),(.384,.77),(.442,.074),(.456,.065),(.56,1)],
        'mist':[(0,.93),(.172,.91),(.19,.54),(.219,.95),(.284,.77),(.296,.46),(.34,.84),(.412,.61),(.449,.94),(.48,.87),(.62,1)]}[KIND]
        color = vec(nt, 'MULTIPLY', color, curve(nt, z, [(v, gray(c)) for v, c in profile]))
        color = vec(nt, 'SCALE', color, mul(nt, 'ADD', 0.922, mul(nt, 'MULTIPLY', grain.outputs[0], 0.146)))
        refl = 0.46
    else:
        color = curve(nt, N, [(0, gray(0.002)), (0.68, (0.007, 0.008, 0.01)), (0.98, (0.043, 0.046, 0.053))])
        refl = 0.84 if name == 'Polished graphite' else 0.452
    em = nt.nodes.new('ShaderNodeEmission')
    nt.links.new(color, em.inputs[0])
    fs = nt.nodes.new('ShaderNodeFresnel')
    fs.inputs['IOR'].default_value = 1.57
    nt.links.new(mul(nt, 'MULTIPLY', fs.outputs[0], refl), spec.inputs['Color'])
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
    r = 1.15 if jar else 0.247 if mist else 0.636
    h = 0.091 if jar else -0.129 if mist else 0.296
    R = 0.088 if jar else 0.144 if cap else 0.095
    lathe('Body', [(-1, .000001)]+arc(r-.066, -.934, .066, -90, 0)+arc(r-R, h, R, 0, 90,
        16)+[(h+R, .000001)], mat('Frosted wall'))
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
        # Proportions taken from the hand-held NeuroMist photograph.
        disk('Ferrule', -.043, .188, .196, .006, white)
        disk('Valve cap', .183, .294, .168, .007, white)
        disk('Stem', .289, .416, .152, .005, white)
        disk('Flange', .414, .452, .293, .016, white)
        lathe('Spray tip', [(.450, .136), (.452, .125), (.455, .116), (.462, .107), (.474, .102),
            (.49, .098), (.953, .046), (.965, .045), (.976, .043), (.983, .04), (.988, .036), (.99, .034),
            (.99, .015), (.988, .012), (.985, .01), (.97, .01)], white)
        disk('Orifice', .966, .975, .01, .001, polymer)

def point(obj, p):
    d = Vector(p) - obj.location
    obj.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()


def camera(kind):
    size, angle, elev, cz, xshift={'jar':(3.13, 24, 10, .391, .014), 'caps':(1.79, -28, 13, .712, .04),
        'mist':(1.82, 31, 9, .414, 0)}[kind]
    pos = (0, -8, cz + 8 * math.tan(radians(elev)))
    bpy.ops.object.camera_add(location=pos)
    cam = bpy.context.object
    point(cam, (0, 0, cz))
    cam.rotation_euler = (cam.rotation_euler.to_quaternion() @ Quaternion((0, 0, 1),
        radians(angle))).to_euler()
    cam.data.type = 'ORTHO'
    cam.data.ortho_scale = size
    cam.data.shift_x = xshift
    sc.camera = cam


def lighting(kind, step):
    # Studio panels are physical emissive planes with hand-shaped scrim falloff.
    # All are excluded from the camera ray, but visible to glossy reflections.
    z = {'jar': 0.49, 'caps': 0.68, 'mist': 0.29}[kind]
    scale = 1.0 if kind == 'jar' else 0.68 if kind == 'caps' else 0.363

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
    card(165 + 26 * k, 1.04, 5.0, 1.95, 2.04, 1.44, neutral, 2, 14)
    card(-6 - 48 * k, 3.0, 4, 2.6, 2.6, 5, cool, 3)
    card(16 - 35 * k, -1.29, 3.75, 0.46, 3.2, 1.6, neutral, 1)
    if kind != 'jar':
        card(146 - 3 * k, -0.32, 0.32, 2.3, 1.844, 8, cool, 3, 1)
    card(162 - 6 * k, -0.511, 0.31, 1.871, 1.629, 5, neutral, 3)


def depth(kind):
    # Cycles Z pass uses the same camera as both lighting plates. The backdrop
    # (Z=1e10) clips to black. Reserve the 10 to 95 percent range for geometry.
    sc.cycles.samples = 1
    sc.cycles.max_bounces = 0
    sc.render.resolution_percentage = 50
    sc.render.image_settings.color_mode = 'BW'
    sc.view_settings.view_transform = 'Raw'
    sc.view_settings.look = 'None'
    sc.render.dither_intensity = 0
    sc.view_layers[0].use_pass_z = True
    sc.use_nodes = True
    nt = sc.node_tree
    nt.nodes.clear()
    passes = nt.nodes.new('CompositorNodeRLayers')
    lo, hi = {'jar': (6.939, 9.151), 'caps': (7.601, 8.664), 'mist': (7.786, 8.388)}[kind]
    mapping = nt.nodes.new('CompositorNodeMapRange')
    mapping.use_clamp = False
    mapping.inputs[1].default_value = lo
    mapping.inputs[2].default_value = hi
    mapping.inputs[3].default_value = 0.95
    mapping.inputs[4].default_value = 0.1
    nt.links.new(passes.outputs['Depth'], mapping.inputs[0])
    clip = nt.nodes.new('CompositorNodeMath')
    clip.operation = 'MULTIPLY'
    clip.use_clamp = True
    mask = nt.nodes.new('CompositorNodeMath')
    mask.operation = 'LESS_THAN'
    mask.inputs[1].default_value = 32
    nt.links.new(passes.outputs['Depth'], mask.inputs[0])
    nt.links.new(mask.outputs[0], clip.inputs[1])
    nt.links.new(mapping.outputs[0], clip.inputs[0])
    nt.links.new(clip.outputs[0], nt.nodes.new('CompositorNodeComposite').inputs[0])


for kind in ('jar', 'caps', 'mist'):
    wanted = args[2:] or [kind + '-a', kind + '-b', kind + '-z']
    if not any(x.startswith(kind) for x in wanted):
        continue
    KIND = kind
    for i, frame in enumerate(['a', 'b', 'z']):
        stem = kind + '-' + frame
        if stem not in wanted:
            continue
        STEP = i % 2
        setup()
        make(kind)
        camera(kind)
        if frame == 'z':
            depth(kind)
        else:
            lighting(kind, i)
        sc.render.filepath = os.path.join(out, stem + ('-draft' if W < 2048 else '') + '.png')
        bpy.ops.render.render(write_still=True)
