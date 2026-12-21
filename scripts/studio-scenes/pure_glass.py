"""Pure macro studio. Blender 4.3 Cycles. Distances and profiles are normalized.

Run blender --background -t 2 --python pure_glass.py -- pixels samples light [shot]
Light = key, rim, both, depth. Shot = glass, blucu, stack, glp1.
Glass uses 2048 12 both glass, and the remaining three use 2048 8 both [shot]. Use 1024 4 depth
for corresponding 8-bit raw, camera-space, front-surface depth passes.
For footage, use the camera across both beauty presets and interpolate light.
"""
import bpy, sys, os
from math import sin, cos, pi, radians
from mathutils import Vector, Euler
from pathlib import Path
out = Path(os.environ.get('PURE_STUDIO_OUT',
    Path(__file__).resolve().parent / 'renders')).expanduser().resolve() / 'glass'
out.mkdir(parents=True, exist_ok=True)
args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
w = int(args[0]) if args else 2048
samples = int(args[1]) if len(args) > 1 else 12
sets = args[2] if len(args) > 2 else 'both'
shot = args[3] if len(args) > 3 else 'glass'
depth = sets == 'depth'
blue = shot == 'blucu'
ember = shot == 'stack'
periwinkle = shot == 'glp1'
bpy.ops.wm.read_factory_settings(use_empty=True)
s = bpy.context.scene
s.render.engine = 'CYCLES'
s.render.threads_mode = 'FIXED'
s.render.threads = int(os.environ.get('CYCLES_THREADS', '2'))
s.cycles.samples = samples
s.cycles.use_adaptive_sampling = True
s.cycles.adaptive_threshold = 0.055
s.cycles.adaptive_min_samples = min(samples, 4)
s.cycles.max_bounces = 15
s.cycles.diffuse_bounces = 1
s.cycles.glossy_bounces = 7
s.cycles.transmission_bounces = 13
s.cycles.sample_clamp_indirect = 9
s.cycles.caustics_reflective = False
s.cycles.caustics_refractive = False
s.cycles.use_denoising = False
s.render.resolution_x = w
s.render.resolution_y = round(w * 1320 / 2048)
s.render.resolution_percentage = 100
s.render.image_settings.file_format = 'PNG'
s.render.image_settings.color_mode = 'RGB'
s.render.image_settings.color_depth = '8'
s.render.image_settings.compression = 20
s.render.film_transparent = False
s.view_settings.view_transform = 'AgX'
s.view_settings.look = 'AgX - Medium High Contrast'
s.world = bpy.data.worlds.new('Blacked-out cyc')
s.world.color = (5e-05, 6e-05, 8e-05)


def drop(obj):
    s.collection.objects.link(obj)
    return obj


def shader(name, col, rough, metal=0, trans=0, ior=1.49, grain=None):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    n = m.node_tree.nodes
    l = m.node_tree.links
    b = n.get('Principled BSDF')
    for f, v in [('Base Color', (*col, 1)), ('Metallic', metal), ('Roughness', rough), ('IOR',
        ior), ('Transmission Weight', trans)]:
        b.inputs[f].default_value = v
    if grain:
        amount, scale, depth = grain
        noise = n.new('ShaderNodeTexNoise')
        noise.inputs['Scale'].default_value = scale
        noise.inputs['Detail'].default_value = 1.4
        bump = n.new('ShaderNodeBump')
        bump.inputs['Strength'].default_value = amount
        bump.inputs['Distance'].default_value = depth
        tc = n.new('ShaderNodeTexCoord')
        l.new(tc.outputs['Object'], noise.inputs['Vector'])
        l.new(noise.outputs['Fac'], bump.inputs['Height'])
        l.new(bump.outputs['Normal'], b.inputs['Normal'])
    return m

cap = shader('graphite satin vinyl', (0.008, 0.009, 0.011), 0.098, 0, 0, 1.42, (0.05, 485, 0.00023))
seal = shader('matte', (0.005, 0.005, 0.006), 0.39)
paper = shader('black stock', (0.009, 0.009, 0.011), 0.122, 0, 0, 1.39, (0.07, 786, 0.00025))
silver = shader('silver', (0.84, 0.86, 0.91), 0.033, 1)
ring = shader('burnished lip', (0.73, 0.755, 0.8), 0.046, 1)
glass = shader('borosilicate', (0.98, 0.996, 1.0), 0.003, 0, 1, 1.478)
rubber = shader('internal seal', (0.04, 0.045, 0.05), 0.111)


def turn(name, mat, path, sub=1, N=256):
    verts = []
    faces = []
    for i, (z, r) in enumerate(path):
        for j in range(N):
            a = j * 2 * pi / N
            verts.append((cos(a) * r, sin(a) * r, z))
            if i:
                k = (i - 1) * N
                faces.append((k + j, k + (j + 1) % N, k + N + (j + 1) % N, k + N + j))
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.materials.append(mat)
    for f in mesh.polygons:
        f.use_smooth = True
    obj = drop(bpy.data.objects.new(name, mesh))
    if sub:
        mod = obj.modifiers.new('Precision radius', 'SUBSURF')
        mod.levels = sub
        mod.render_levels = sub
    return obj

turn('glass vial', glass, [(-.995, 0), (-.995, .402), (-.985, .449), (-.955, .465), (-.87, .465),
    (.224, .465), (.28, .465), (.304, .460), (.32, .456), (.342, .446), (.368, .424), (.394, .391),
    (.442, .324), (.460, .308), (.482, .302), (.515, .302), (.534, .304), (.538, .317), (.541, .325),
    (.545, .334), (.558, .34), (.58, .342), (.60, .34), (.61, .31), (.61, .225), (.606, .22), (.58, .22),
    (.56, .259), (.543, .267), (.52, .27), (.462, .27), (.422, .294), (.372, .365), (.328, .416),
    (.297, .43), (.249, .436), (-.86, .436), (-.947, .415), (-.949, 0)], 2)
turn('butyl seal', rubber, [(0.489, 0), (0.489, 0.197), (0.495, 0.217), (0.54, 0.219), (0.61, 0.219),
    (0.61, 0)])
turn('spun skirt', silver, [(.567, 0), (.567, .33), (.558, .335), (.552, .34), (.549, .344), (.548, .352),
    (.548, .357), (.549, .362), (.552, .369), (.558, .377), (.569, .384), (.579, .387), (.59, .388),
    (.6, .388), (.715, .388), (.745, .388), (.759, .379), (.765, .35), (.765, 0)], 2)
turn('rolled seal', ring, [(.545, .344), (.545, .358), (.548, .365), (.551, .369), (.553, .368),
    (.553, .348), (.55, .344), (.545, .344)])
turn('shadow seam', seal, [(.752, 0), (.752, .385), (.754, .394), (.765, .395), (.772, .393), (.775, .379),
    (.775, 0)])
crown = [(0.989, 0.2), (0.989, 0)]
if periwinkle or ember:
    # Precision concentric molding relief catches the thin overhead strip.
    crown = [(.99, .318), (.989, .314), (.986, .312), (.9835, .31),
            (.9835, .3065), (.986, .3045), (.988, .302), (.989, .298),
            (.989, .272), (.989, .239), (.989, .2), (.989, 0)]

turn('cap', cap, [(.771, 0), (.771, .395), (.772, .415), (.775, .426), (.78, .43), (.79, .4302), (.803, .43),
    (.896, .429), (.904, .4289), (.913, .428), (.923, .426), (.936, .418), (.977, .388), (.986, .376),
    (.989, .369), (.991, .362), (.991, .355), (.9905, .343), (.99, .328)] + crown, 2)
turn('black label', paper, [(-.6, .465), (-.6, .469), (-.57, .469), (.299, .469), (.305, .469), (.307, .469),
    (.3075, .4689), (.3075, .465), (.3075, .456), (.305, .456), (.299, .465)])
if periwinkle:
    # Linked wing vials, raked in a shallow triangular arrangement.
    for source in list(bpy.data.objects):
        if source.type != 'MESH':
            continue
        source.location.y = -0.24
        for x, y, h in [(-.995, .118, .09), (.995, .118, -.11)]:
            duplicate = drop(source.copy())
            duplicate.location = (x, y, h)

# Lens, roll and elevation are per setup, fixed within each lighting pair.
camdata = bpy.data.cameras.new('Macro')
cam = drop(bpy.data.objects.new('camera', camdata))
s.camera = cam
height, up, roll, lens, shift = {
    'glass': (.613, .63, 18, 125, -.111),
    'blucu': (.437, -.76, -27, 214, -.091),
    'stack': (.854, 3.22, 34, 169, -.1),
    'glp1': (.655, 5.47, -14, 91, -.013)
}[shot]
aim = Vector((0, 0, height))
cam.location = aim + Vector((0, -5.7, up))
cam.rotation_mode = 'QUATERNION'
cam.rotation_quaternion = (aim - cam.location).to_track_quat('-Z',
    'Y') @ Euler((0, 0, radians(roll))).to_quaternion()
camdata.lens = lens
camdata.sensor_width = 36
camdata.shift_x = shift
camdata.shift_y = -0.004


def depth_material():
    # The first surface carries unmodified Z. Glass counts as a solid boundary.
    mat = bpy.data.materials.new('linear depth')
    mat.use_nodes = True
    tree = mat.node_tree
    n = tree.nodes
    links = tree.links
    n.clear()
    for ob in list(bpy.data.objects):
        if ob.type == 'MESH':
            ob.data.materials[0] = mat
    view = n.new('ShaderNodeCameraData')
    scale = n.new('ShaderNodeMapRange')
    distance = (cam.location - aim).length
    near, far = {'glass': (-0.445, 0.072), 'blucu': (-0.497, 0.052), 'stack': (-0.443, 0.312),
        'glp1': (-0.704, 0.76)}[shot]
    scale.inputs[1].default_value = distance + near
    scale.inputs[2].default_value = distance + far
    scale.inputs[3].default_value = 0.95
    scale.inputs[4].default_value = 0.1
    scale.clamp = True
    links.new(view.outputs['View Z Depth'], scale.inputs[0])
    em = n.new('ShaderNodeEmission')
    links.new(scale.outputs[0], em.inputs[0])
    links.new(em.outputs[0], n.new('ShaderNodeOutputMaterial').inputs[0])
    s.view_settings.view_transform = 'Raw'
    s.view_settings.look = 'None'
    s.render.dither_intensity = 0
    s.world.color = (0, 0, 0)
    s.render.image_settings.color_mode = 'BW'
    s.cycles.max_bounces = 0

# Vertical stripboxes are integrated into the studio environment analytically.
# A matched ray at each glass interface adds the reflected softbox before
# tracing the next refractive boundary. Keep volumetric caustics disabled.


def illuminate(state, m=None):
    world = s.world
    world.use_nodes = True
    world.cycles.sampling_method = 'NONE'
    tree = (m or world).node_tree
    n = tree.nodes
    l = tree.links
    n.clear()

    def node(label):
        return n.new('ShaderNode' + label)

    def setplug(slot, value):
        if isinstance(value, (int, float)):
            slot.default_value = value
        else:
            l.new(value, slot)

    def mathnode(op, a, b):
        nod = node('Math')
        nod.operation = op
        setplug(nod.inputs[0], a)
        setplug(nod.inputs[1], b)
        return nod.outputs[0]

    def add(x, y):
        return mathnode('ADD', x, y)

    def mul(x, y):
        return mathnode('MULTIPLY', x, y)

    def sub(x, y):
        return mathnode('SUBTRACT', x, y)

    def absn(x):
        return mathnode('ABSOLUTE', x, 0.0)

    def sq(x):
        return mul(x, x)

    def ramp(x, a, b):
        nod = node('MapRange')
        nod.interpolation_type = 'SMOOTHSTEP'
        nod.clamp = True
        setplug(nod.inputs[0], x)
        setplug(nod.inputs[1], a)
        setplug(nod.inputs[2], b)
        return nod.outputs[0]
    tex = node('TexCoord')
    parts = node('SeparateXYZ')
    l.new(tex.outputs['Reflection' if m else 'Generated'], parts.inputs[0])
    x, y, z = parts.outputs[:3]
    azimuth = mathnode('ARCTAN2', x, mul(y, -1))

    def strip(az, width, softness):
        return ramp(absn(sub(azimuth, az)), width + softness, width)

    def bar(az, width, fall, intensity, top=.97, bottom=-.95):
        return mul(intensity, mul(strip(az, width, fall), mul(ramp(z, top, top - 0.16), ramp(z, bottom, bottom + 0.18))))
    k = state == 'key'
    value = 0.009
    for band in [
        bar(-2.64, .027, .085, 5),bar(-2.32, .061, .02, .63),bar(2.41, .07, .105, 6.5),
        bar(-1.52 if k else -1.74, .081, .367, .84),
        bar(-1.00 if k else -.475, .108, .075, 4 if k else .65, .76, -.62),
        bar(-.735 if k else -.247, .015, .012, 2 if k else .45, .65, -.58),
        bar(-.19 if k else .444, .0001, .62, .106),
        bar(.597 if k else 1.11, .05, .47, .48 if k else .84, .61, -.52),
        bar(.83 if k else 1.44, .05, .017, .84 if k else 4.75),
        bar(1.7 if k else .382, .034, .05, 1.45),
        bar(1.91, .153, .12, .53),
        mul(ramp(z, .15, .97), .67),
        mul(ramp(z, -.4, -.98), .78),
        mul(ramp(absn(azimuth), 2.78, 3.145),mul(3.5,ramp(z, .48, -.67))),
        mul(3.5,ramp(absn(add(z, .535)), .116, .024))
    ]:
        value = add(value, band)

    def palette(slot, original):
        if not (blue or ember or periwinkle):
            slot.default_value = original
            return

        # Crossed gels, pearl return, cyan edge or copper kicker.
        mix = node('MixRGB')
        mix.inputs[1].default_value = (0.012, 0.093, 0.66, 1) if blue else (0.73, 0.115, 0.024, 1)
        mix.inputs[2].default_value = (0.056, 0.89, 1.75, 1) if blue else (1.45, 0.71, 0.17, 1)
        if periwinkle:
            mix.inputs[1].default_value = (0.221, 0.149, 0.945, 1)
            mix.inputs[2].default_value = (0.75, 0.42, 1.38, 1)
        hue = ramp(azimuth, -1.1, 1.44)
        if periwinkle or ember:
            # Blend the wrapped azimuth on the rear diffusion panel.
            hue = add(0.5, mul(sub(hue, 0.5), ramp(absn(azimuth), 3.15, 2.7)))
        l.new(hue, mix.inputs[0])
        layer = node('MixRGB')
        l.new(mix.outputs[0], layer.inputs[1])
        layer.inputs[2].default_value = (0.72, 0.94, 1, 1) if blue else (1, 0.77, 0.58, 1)
        if periwinkle:
            layer.inputs[2].default_value = (0.77, 0.839, 1.0, 1)
        l.new(mathnode('MAXIMUM', mul(.92, strip(-1 if k else 1.44, .067, .055)), mul(.41, ramp(z, .18, .85))),
            layer.inputs[0])
        l.new(layer.outputs[0], slot)
    if m:
        if m == glass:
            ior = 1.478
            face = node('Fresnel')
            face.inputs[0].default_value = ior
            fac = mul(0.98, face.outputs[0])
            bounce = node('Emission')
            palette(bounce.inputs[0], (0.855, 0.928, 1.0, 1))
            l.new(mul(fac, value), bounce.inputs[1])
            trans = node('BsdfRefraction')
            trans.inputs['IOR'].default_value = ior
            trans.inputs['Roughness'].default_value = 0
            attenuation = sub(1, mul(0.96, fac))
            l.new(attenuation, trans.inputs['Color'])
            both = node('AddShader')
            l.new(trans.outputs[0], both.inputs[0])
            l.new(bounce.outputs[0], both.inputs[1])
            l.new(both.outputs[0], node('OutputMaterial').inputs[0])
            return
        face = node('Fresnel')
        face.inputs[0].default_value = 1.42
        glint = node('BsdfGlossy')
        glint.inputs['Roughness'].default_value = 0.102 if m == cap else 0.114
        l.new(mul(0.45 if m == cap else 0.05, face.outputs[0]), glint.inputs['Color'])
        charcoal = add(0.01, add(bar(-1.11 if k else 1.16, 0.01, 1.09, 0.016), bar(2 if k else -2, 0.04, 0.5, 0.032)))
        grain = node('TexNoise')
        grain.inputs['Scale'].default_value = 540
        grain.inputs['Detail'].default_value = 1.55
        l.new(tex.outputs['Object'], grain.inputs['Vector'])
        tint = add(mul(charcoal, add(0.5, grain.outputs[0])), mul(0.027, ramp(z, 0.4, 0.98)))
        if m == cap and (periwinkle or ember):
            pos = node('SeparateXYZ')
            l.new(tex.outputs['Object'], pos.inputs[0])
            u, v, w = pos.outputs[:3]
            crown = mul(ramp(w, 0.965, 0.989), ramp(z, 0.23, 0.45))
            angle = add(mul(1 if k else -1, u), mul(v, 0.78))
            toplight = mul(crown, add(mul(0.093, ramp(angle, -0.2, 0.53)), mul(0.26, ramp(v, 0.15, 0.378))))
            tint = add(tint, mul(toplight, add(0.82, mul(0.32, grain.outputs[0]))))
        em = node('Emission')
        palette(em.inputs[0], (0.86, 0.91, 1.0, 1))
        l.new(tint, em.inputs[1])
        total = node('AddShader')
        l.new(em.outputs[0], total.inputs[0])
        l.new(glint.outputs[0], total.inputs[1])
        l.new(total.outputs[0], node('OutputMaterial').inputs[0])
        return
    path = node('LightPath')
    value = mul(value, sub(1, path.outputs['Is Camera Ray']))
    bg = node('Background')
    palette(bg.inputs[0], (0.835, 0.91, 1, 1))
    l.new(value, bg.inputs['Strength'])
    l.new(bg.outputs[0], node('OutputWorld').inputs[0])


for state in (['key', 'rim'] if sets == 'both' else [sets]):
    if depth:
        depth_material()
    else:
        for m in [None, glass, cap, paper, seal]:
            illuminate(state, m)
    s.render.filepath = str(out / (shot + '-' + str(w) + '-' + state + '.png'))
    bpy.ops.render.render(write_still=True)
