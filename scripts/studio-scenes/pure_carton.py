"""Original Pure paperboard macro. Run blender -b -t 2 -noaudio -P pure_carton.py -- carton 100 22
Depth pass: blender -b -t 2 -noaudio -P pure_carton.py -- carton 100 1 z
All units millimetres, keyline matched to the Pen carton artwork. Nimbus Sans Bold font.
"""
import os, sys, math
import bpy
from mathutils import Vector, Quaternion, Matrix
bpy.ops.wm.read_factory_settings(use_empty=True)
args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
base = os.environ.get('PURE_STUDIO_OUT', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'renders'))
root = os.path.join(os.path.abspath(os.path.expanduser(base)), 'carton')
os.makedirs(root, exist_ok=True)
name = os.path.basename(args[0]) if args else 'carton'
percent = int(args[1]) if len(args) > 1 else 100
samples = int(args[2]) if len(args) > 2 else 22
single = args[3] if len(args) > 3 else 'ab'
s = bpy.context.scene
s.render.engine = 'CYCLES'
s.cycles.device = 'CPU'
s.render.threads_mode = 'FIXED'
s.render.threads = int(os.environ.get('CYCLES_THREADS', '2'))
s.cycles.samples = samples
s.cycles.use_denoising = False
s.cycles.use_adaptive_sampling = True
s.cycles.adaptive_threshold = 0.034
s.cycles.adaptive_min_samples = min(6, samples)
s.cycles.max_bounces = 1
s.cycles.diffuse_bounces = 0
s.cycles.glossy_bounces = 0
s.cycles.transmission_bounces = 0
s.cycles.transparent_max_bounces = 0
s.render.resolution_x = 2048
s.render.resolution_y = 1320
s.render.resolution_percentage = percent
s.render.image_settings.file_format = 'PNG'
s.render.image_settings.color_mode = 'RGB'
s.render.image_settings.color_depth = '8'
s.render.image_settings.compression = 24
s.render.film_transparent = False
s.render.filter_size = 1.2
s.world = bpy.data.worlds.new('Black sweep')
s.world.use_nodes = True
s.world.node_tree.nodes['Background'].inputs[0].default_value = (0, 0, 0, 1)
s.view_settings.view_transform = 'AgX'
s.view_settings.look = 'AgX - Medium High Contrast'
s.view_settings.exposure = 0.67
s.render.use_persistent_data = True


def stock(name, color, rough, metal, grain):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nodes = m.node_tree.nodes
    link = m.node_tree.links.new
    b = nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*color, 1)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    p = nodes.new('ShaderNodeNewGeometry').outputs['Position']

    def noise(scale, aspect, detail):
        v = nodes.new('ShaderNodeVectorMath')
        v.operation = 'MULTIPLY'
        link(p, v.inputs[0])
        v.inputs[1].default_value = aspect
        n = nodes.new('ShaderNodeTexNoise')
        link(v.outputs[0], n.inputs[0])
        n.inputs['Scale'].default_value = scale
        n.inputs['Detail'].default_value = detail
        n.inputs['Roughness'].default_value = 0.63
        return n.outputs[0]

    def relief(tex, distance, strength, normal=None):
        bump = nodes.new('ShaderNodeBump')
        bump.inputs['Strength'].default_value = strength
        bump.inputs['Distance'].default_value = distance
        link(tex, bump.inputs['Height'])
        if normal:
            link(normal, bump.inputs['Normal'])
        return bump.outputs[0]
    n1 = noise(4.4, (0.52, 1, 1), 1.6)
    n2 = noise(14.8, (1, 1, 1), 0.6)
    normal = relief(n2, 0.011 * grain, 0.75, relief(n1, 0.019 * grain, 0.52))
    link(normal, b.inputs['Normal'])
    return m

ivory = stock('Cotton vellum | satin', (0.84, 0.814, 0.767), 0.54, 0.0, 0.68)
ink = stock('Black foil', (0.0101, 0.0105, 0.0115), 0.375, 0.24, 0.18)
shadow = stock('Sleeve inset', (0.196, 0.184, 0.17), 0.68, 0.0, 0.85)


def cube(name, center, dim, radius, material):
    bpy.ops.mesh.primitive_cube_add(size=1, location=center)
    o = bpy.context.object
    o.name = name
    o.dimensions = dim
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    b = o.modifiers.new('Wrapped radius', 'BEVEL')
    b.width = radius
    b.segments = 10
    b.harden_normals = True
    n = o.modifiers.new('Plane normal', 'WEIGHTED_NORMAL')
    n.keep_sharp = True
    o.data.materials.append(material)
    return o

cube('Sleeve', (78, -37.5, -12.78), (156, 75, 25.56), 0.54, ivory)
cube('Assembly', (78, -37.5, -25.805), (154.9, 73.9, 0.59), 0.12, shadow)
cube('Tray', (78, -37.5, -27.01), (155.94, 74.94, 1.91), 0.43, ivory)

# Pure mark, in the same thirty-unit grid as the online artwork


def mark_shape(name, pts):
    c = bpy.data.curves.new(name, 'CURVE')
    c.dimensions = '2D'
    c.fill_mode = 'BOTH'
    c.resolution_u = 16
    c.bevel_depth = 0.033
    c.extrude = 0.029
    c.bevel_resolution = 5
    a = c.splines.new('POLY')
    a.points.add(3)
    a.use_cyclic_u = True
    for i in range(4):
        a.points[i].co = (9.45 + pts[2 * i] * 0.365, -8.96 - pts[2 * i + 1] * 0.365, 0, 1)
    c.materials.append(ink)
    o = bpy.data.objects.new(name, c)
    s.collection.objects.link(o)
    o.location.z = 0.056


for n, pts in enumerate([[5, 6, 11, 6, 6, 21, 0, 21], [16, 0, 22, 0, 13, 27, 7, 27],
    [24, 3, 30, 3, 23, 24, 17, 24]]):
    mark_shape('Pure logo stroke ' + str(n), pts)

font=os.path.abspath(os.path.expanduser(os.environ.get('NIMBUS_BOLD',
    '/usr/share/fonts/opentype/urw-base35/NimbusSans-Bold.otf')))
if not os.path.isfile(font):
    raise FileNotFoundError('Set NIMBUS_BOLD to the installed NimbusSans-Bold.otf file')

c = bpy.data.curves.new('Pure logotype', 'FONT')
c.body = 'Pure'
c.align_x = 'LEFT'
c.align_y = 'TOP_BASELINE'
c.font = bpy.data.fonts.load(font)
c.size = 15.1
c.space_character = 0.997
c.bevel_depth = 0.032
c.extrude = 0.029
c.bevel_resolution = 6
c.resolution_u = 40
c.materials.append(ink)
o = bpy.data.objects.new('Pure logotype', c)
s.collection.objects.link(o)
o.location = (21.72, -18.1, 0.056)
bpy.context.view_layer.update()

# Fixed studio bounce from a large reflector on the camera-left edge of frame.
board = ivory.node_tree.nodes
geometry = board.new('ShaderNodeNewGeometry')
dot = board.new('ShaderNodeVectorMath')
dot.operation = 'DOT_PRODUCT'
dot.inputs[1].default_value = (-2.4, 0, 0)
add = board.new('ShaderNodeMath')
add.operation = 'ADD'
add.inputs[1].default_value = 0.55
connect = ivory.node_tree.links.new
connect(geometry.outputs['Normal'], dot.inputs[0])
connect(dot.outputs['Value'], add.inputs[0])
connect(add.outputs[0], board['Principled BSDF'].inputs['Emission Strength'])

# Perspective long macro and a tilted image plane to follow the impression.
cam = bpy.data.cameras.new('Pure 126 mm')
camera = bpy.data.objects.new('Studio camera', cam)
s.collection.objects.link(camera)
s.camera = camera
aim = Vector((20, -10, 0))
normal = Vector((-0.25, 0.35, 1)).normalized()
camera.location = aim + normal * 247
camera.rotation_mode = 'QUATERNION'
right = Vector((0, 1, 0)).cross(normal).normalized()
camera.rotation_quaternion=Matrix((right, normal.cross(right), normal)).transposed().to_quaternion()@Quaternion((0, 0, 1),
    math.radians(-14))
cam.lens = 126
cam.clip_start = 0.1
cam.clip_end = 1000
cam.dof.use_dof = True
cam.dof.focus_distance = (camera.location - Vector((23, -14, 0))).length
cam.dof.aperture_fstop = 0.085
cam.dof.aperture_blades = 10
lights = []


def area(name, pos, aim, size, power, color=(1., 1., 1.), angle=0):
    data = bpy.data.lights.new(name, 'AREA')
    data.shape = 'RECTANGLE'
    data.size, data.size_y = size
    data.energy = power
    data.color = color
    ob = bpy.data.objects.new(name, data)
    s.collection.objects.link(ob)
    ob.location = Vector(pos)
    ob.rotation_mode = 'QUATERNION'
    ob.rotation_quaternion = (Vector(aim) - ob.location).to_track_quat('-Z', 'Y') @ Quaternion((0, 0, 1),
        math.radians(angle))
    lights.append(ob)


for mode in single.replace('z', ''):
    for lamp in lights:
        bpy.data.objects.remove(lamp, do_unlink=True)
    lights.clear()
    if mode == 'a':
        area('Grazing key', (-35, 18, 36), (17, -12, 0), (10, 28), 29000, (0.96, 0.98, 1), -25)
        ivory.node_tree.nodes['Principled BSDF'].inputs['Emission Color'].default_value = (0.026, 0.032,
            0.04, 1)
        ivory.node_tree.nodes['Principled BSDF'].inputs['Emission Strength'].default_value = 0.6
    if mode == 'b':
        area('Grazing key', (71, -42, 33), (32, -9, 0), (10, 30), 24200, (1, 0.972, 0.944), 10)
        ivory.node_tree.nodes['Principled BSDF'].inputs['Emission Color'].default_value = (0.088, 0.099,
            0.119, 1)
        ivory.node_tree.nodes['Principled BSDF'].inputs['Emission Strength'].default_value = 0.6
    s.render.filepath = os.path.join(root, name + '-' + mode + '.png')
    bpy.ops.render.render(write_still=True)

if 'z' in single:
    # Linear reverse depth, optical axis in mm. Near corner 239.4, rear tray lip 277.2.
    s.cycles.samples = 1
    s.cycles.use_adaptive_sampling = False
    cam.dof.use_dof = False
    s.render.use_persistent_data = False
    s.render.dither_intensity = 0
    s.render.film_transparent = True
    s.render.image_settings.color_mode = 'BW'
    s.view_settings.look = 'None'
    s.view_settings.view_transform = 'Raw'
    s.view_settings.exposure = 0
    s.view_layers[0].use_pass_z = True
    black = bpy.data.materials.new('Depth override')
    black.use_nodes = True
    s.view_layers[0].material_override = black
    for lamp in lights:
        bpy.data.objects.remove(lamp, do_unlink=True)
    s.render.use_compositing = True
    s.use_nodes = True
    nt = s.node_tree
    nt.nodes.clear()
    rl = nt.nodes.new('CompositorNodeRLayers')
    remap = nt.nodes.new('CompositorNodeMapRange')
    out = nt.nodes.new('CompositorNodeComposite')
    remap.use_clamp = False
    remap.inputs[1].default_value = 239.4
    remap.inputs[2].default_value = 277.2
    remap.inputs[3].default_value = 0.95
    remap.inputs[4].default_value = 0.1
    nt.links.new(rl.outputs['Depth'], remap.inputs[0])
    masked = nt.nodes.new('CompositorNodeMath')
    masked.operation = 'MULTIPLY'
    nt.links.new(remap.outputs[0], masked.inputs[0])
    nt.links.new(rl.outputs['Alpha'], masked.inputs[1])
    nt.links.new(masked.outputs[0], out.inputs['Image'])
    s.render.filepath = os.path.join(root, name + '-depth.png')
    bpy.ops.render.render(write_still=True)
