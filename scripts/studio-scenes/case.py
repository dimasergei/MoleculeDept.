'Pure — open clear ten-position case. Render via blender -b -t 2 -P case.py -- 2048 8 0 1 -1'
import bpy, bmesh, sys, os
from math import pi, sin, cos
from mathutils import Vector
base = os.environ.get('PURE_STUDIO_OUT', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'renders'))
folder = os.path.join(os.path.abspath(os.path.expanduser(base)), 'case')
os.makedirs(folder, exist_ok=True)
argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
width = int(argv[0]) if argv else 780
samples = int(argv[1]) if len(argv) > 1 else 3
poses = [int(x) for x in argv[2:]] or [0]
bpy.ops.wm.read_factory_settings(use_empty=True)
S = bpy.context.scene
S.render.engine = 'CYCLES'
S.render.threads_mode = 'FIXED'
S.render.threads = int(os.environ.get('CYCLES_THREADS', '2'))
R = S.render
C = S.cycles
R.resolution_x = width
R.resolution_y = round(1320 * width / 2048)
R.resolution_percentage = 100
R.image_settings.file_format = 'PNG'
R.image_settings.color_mode = 'RGB'
R.image_settings.color_depth = '8'
R.use_persistent_data = True
C.device = 'CPU'
C.samples = samples
C.use_denoising = False
C.max_bounces = 5
C.min_light_bounces = 5
C.transmission_bounces = 5
C.glossy_bounces = 3
C.diffuse_bounces = 1
C.caustics_reflective = False
C.caustics_refractive = False
C.sample_clamp_indirect = 18
C.use_adaptive_sampling = True
C.adaptive_min_samples = 4
C.adaptive_threshold = 0.018
C.blur_glossy = 0.0
R.filter_size = 1.28
R.dither_intensity = 0.62
S.view_settings.view_transform = 'AgX'
S.view_settings.look = 'AgX - Medium High Contrast'
S.view_settings.exposure = -0.39
S.world = bpy.data.worlds.new('Ink')
S.world.color = (0, 0, 0)


def obj(name, data):
    o = bpy.data.objects.new(name, data)
    S.collection.objects.link(o)
    return o

# Smooth, polished optical polymer. Each strip is a reflected softbox
# projected around the surface. Pure refraction retains the geometry of
# the molded wall, its edge refraction, and the matching tray below it.


def make_mat(name, color, ior=1.487):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    n = m.node_tree.nodes
    ln = m.node_tree.links
    n.clear()

    def get(t):
        return n.new('ShaderNode' + t)
    refr = get('BsdfRefraction')
    refr.inputs['Color'].default_value = (*color, 1)
    refr.inputs['Roughness'].default_value = 0
    refr.inputs['IOR'].default_value = ior
    emission = get('Emission')
    fr = get('Fresnel')
    fr.inputs[0].default_value = ior
    base = get('TexCoord')
    geo = get('NewGeometry')
    position = get('VectorMath')
    position.operation = 'SCALE'
    ln.new(geo.outputs['Position'], position.inputs[0])
    position.inputs['Scale'].default_value = 0.01
    vec = get('VectorMath')
    vec.operation = 'ADD'
    ln.new(base.outputs['Reflection'], vec.inputs[0])
    ln.new(position.outputs['Vector'], vec.inputs[1])
    shift = get('Value')
    shift.name = 'slide'

    def mathop(a, b, op):
        nd = get('Math')
        nd.operation = op
        for i, v in enumerate([a, b]):
            if isinstance(v, (int, float)):
                nd.inputs[i].default_value = v
            else:
                ln.new(v, nd.inputs[i])
        return nd.outputs[0]

    def strip(axis, width, offset, shift_gain, tint, power):
        proj = get('VectorMath')
        proj.operation = 'DOT_PRODUCT'
        proj.inputs[1].default_value = axis
        ln.new(vec.outputs[0], proj.inputs[0])
        axisP = mathop(proj.outputs['Value'], mathop(shift.outputs[0], shift_gain, 'MULTIPLY'), 'ADD')
        scale = get('MapRange')
        scale.clamp = True
        scale.inputs[1].default_value = offset - width * 0.5
        scale.inputs[2].default_value = offset + width * 0.5
        ln.new(axisP, scale.inputs[0])
        ramp = get('ValToRGB')
        ramp.color_ramp.interpolation = 'EASE'
        for k, (t, v) in enumerate([(0, 0), (.10, 1), (.24, .84), (.65, .15), (1, 0)]):
            c = ramp.color_ramp.elements[k] if k < 2 else ramp.color_ramp.elements.new(t)
            c.position = t
            c.color = (*[v * a * power for a in tint], 1)
        ln.new(scale.outputs[0], ramp.inputs[0])
        return ramp.outputs[0]
    lights=[
    strip((.9,-.435,0),.72,-.32,-.36,(.68,.82,1),1.6),
    strip((.945,.322,0),.14,.4,.18,(1,.979,.96),6.8),
    strip((.3,.954,.0),.25,-.58,.23,(.66,.795,1),4.1),
    strip((.7,.71,0),.065,.76,-.13,(1,.81,.65),8.4),
    strip((.83,-.55,.0),.051,-.905,.15,(.925,.96,1),9.4),
    strip((.15,.72,-.67),.18,.04,-.24,(.98,.989,1),1.5),
    ]
    light = lights[0]
    for l in lights[1:]:
        add = get('VectorMath')
        add.operation = 'ADD'
        ln.new(light, add.inputs[0])
        ln.new(l, add.inputs[1])
        light = add.outputs[0]
    ln.new(light, emission.inputs[0])
    lightPath = get('LightPath')
    attenuation = mathop(mathop(0.61, lightPath.outputs['Ray Depth'], 'POWER'), 0.63, 'MULTIPLY')
    strength = mathop(fr.outputs[0], attenuation, 'MULTIPLY')
    ln.new(strength, emission.inputs[1])
    addShader = get('AddShader')
    ln.new(emission.outputs[0], addShader.inputs[0])
    ln.new(refr.outputs[0], addShader.inputs[1])
    ln.new(addShader.outputs[0], get('OutputMaterial').inputs[0])
    m.cycles.emission_sampling = 'NONE'
    return m

clear = make_mat('Clear molded resin', (0.937, 0.97, 0.992))
shell = make_mat('Outer wall', (0.954, 0.977, 0.991))
bottom = make_mat('Base', (0.68, 0.79, 0.9))


def shape(name, verts, faces, mat, smooth=True):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=3e-05)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bm.to_mesh(mesh)
    bm.free()
    mesh.materials.append(mat)
    for p in mesh.polygons:
        p.use_smooth = smooth and abs(p.normal.z) < 0.99999
    return obj(name, mesh)


def roundedBox(name, p, dim, bevel, mat):
    bpy.ops.mesh.primitive_cube_add(size=1, location=p)
    ob = bpy.context.active_object
    ob.name = name
    ob.dimensions = dim
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    mod = ob.modifiers.new('Soft mold radius', 'BEVEL')
    mod.width = bevel
    mod.segments = 12
    mod.harden_normals = True
    ob.modifiers.new('Normals', 'WEIGHTED_NORMAL')
    ob.data.materials.append(mat)
    for f in ob.data.polygons:
        f.use_smooth = True
    return ob


def join(rows, close=False):
    n = len(rows[0])
    for u, v in zip(rows, rows[1:]+([rows[0]] if close else [])):
        faces.extend(((u[j], u[(j + 1) % n], v[(j + 1) % n], v[j]) for j in range(n)))

# Machined tooling for a single continuous vacuum-formed insert.
verts = []
faces = []
N = 160
pitch = 13.0
depth = 19.4


for i in range(5):
    for j in range(2):
        x = (i - 2) * pitch
        y = (j - 0.5) * depth

        def loop(z, r=None):
            ids = []
            for a in range(N):
                theta = 2 * pi * a / N
                xx, yy = (cos(theta), sin(theta))
                if r is None:
                    s = 1 / max(abs(xx), abs(yy))
                    dx = xx * pitch * 0.5 * s
                    dy = yy * depth * 0.5 * s
                else:
                    dx = r * xx
                    dy = r * yy
                ids.append(len(verts))
                verts.append((x + dx, y + dy, z))
            return ids

        # Subtle rolled lip, tapered cavity walls, and rounded heel.
        profile=[(0, 6.46), (-.014, 6.43), (-.038, 6.409), (-.039, 6.38), (-.014, 6.366), (0, 6.34), (.015,
            6.23), (.055, 6.16), (.168, 6.09), (.275, 6.02), (.31, 5.96), (.317, 5.905), (.307,
            5.85), (.283, 5.80), (.239, 5.758), (.182, 5.726), (.109, 5.705), (.0, 5.698), (-.23,
            5.69), (-.53, 5.683), (-.555, 5.675), (-.585, 5.655), (-.61, 5.624), (-.65, 5.621), (-.675,
            5.65), (-.725, 5.67), (-.825, 5.665), (-16.85, 5.38), (-17.18, 5.36), (-17.41, 5.31), (-17.6,
            5.21), (-17.72, 5.08), (-17.81, 4.88), (-17.84, 4.64), (-17.84, 4.24), (-17.84, 0), (-18.54,
            0), (-18.54, 4.44), (-18.54, 4.84), (-18.47, 5.22), (-18.33, 5.55), (-18.04, 5.84), (-17.64,
            5.97), (-17.22, 6), (-.93, 6.18), (-.8, 6.19), (-.745, 6.25), (-.72, 6.36)]
        top = loop(0)
        bot = loop(-0.72)
        join([top] + [loop(z, r) for z, r in profile] + [bot])
        for k in range(N):
            a, b = (top[k], top[(k + 1) % N])
            c, d = (bot[k], bot[(k + 1) % N])
            if any(abs(abs(verts[a][m])-L)<.0001 and abs(abs(verts[b][m])-L)<.0001 for m,
                L in enumerate([32.5, 19.4])):
                faces.append((a, b, d, c))

insert = shape('Ten wells • clear polymer', verts, faces, clear)

# A perimeter with crisp reflected edges, rounded at corners.


def wall(name, profile, mat):
    global verts, faces
    verts = []
    faces = []
    rows = []
    for z, rx, ry, r in profile:
        row = []
        for i, (sx, sy) in enumerate([(1, 1), (-1, 1), (-1, -1), (1, -1)]):
            for k in range(17):
                theta = pi * 0.5 * (i + k / 16)
                row.append(len(verts))
                verts.append((sx * (rx - r) + r * cos(theta), sy * (ry - r) + r * sin(theta), z))
        rows.append(row)
    join(rows, True)
    return shape(name, verts, faces, mat)

wall('Rounded case edge', [(.18, 33.17, 20.07, 1.85), (.21, 33.5, 20.4, 2.13), (.17, 33.84, 20.74, 2.46),
    (.075, 33.98, 20.88, 2.58), (-.07, 34.05, 20.95, 2.62), (-.52, 34.05, 20.95, 2.62),
    (-1.15, 34.05, 20.95, 2.62), (-18.6, 33.83, 20.73, 2.55), (-19.27, 33.72, 20.62, 2.5),
    (-19.5, 33.5, 20.4, 2.3), (-19.5, 32.8, 19.7, 1.66), (-18.7, 32.78, 19.68, 1.66),
    (-.23, 32.94, 19.84, 1.74), (-.04, 32.95, 19.85, 1.73), (.10, 33.025, 19.925, 1.82)], shell)
roundedBox('Clear case floor', (0, 0, -19.52), (67.3, 41.1, 1.01), 0.47, bottom)

# Camera float above the rear edge.
cam = obj('Macro camera', bpy.data.cameras.new('Macro 90'))
S.camera = cam
target = Vector((15, -1, -1))
cam.location = target + Vector((31, -53, 102))
cam.rotation_euler = (target - cam.location).to_track_quat('-Z', 'Y').to_euler()
cam.data.lens = 96
cam.data.dof.use_dof = False  # Match the associated depth pass for interactive focus.


for pose in poses:
    if pose == -1:
        R.dither_intensity = 0

        # A clamped linear camera Z pass for a rack focus.
        S.view_layers[0].use_pass_z = True
        S.view_settings.view_transform = 'Raw'
        S.view_settings.look = 'None'
        S.view_settings.exposure = 0
        C.samples = 1
        R.resolution_x = 1024
        R.resolution_y = 660
        R.image_settings.color_mode = 'BW'
        S.use_nodes = True
        n = S.node_tree.nodes
        ln = S.node_tree.links
        n.clear()
        source = n.new('CompositorNodeRLayers')
        scale = n.new('CompositorNodeMapRange')
        scale.use_clamp = True
        for k, val in enumerate([109.6, 142.6, .95, .1]):
            scale.inputs[k + 1].default_value = val
        ln.new(source.outputs['Depth'], scale.inputs[0])
        apply = n.new('CompositorNodeMath')
        apply.operation = 'MULTIPLY'
        ln.new(scale.outputs[0], apply.inputs[0])
        mask = n.new('CompositorNodeMath')
        mask.operation = 'LESS_THAN'
        mask.inputs[1].default_value = 180
        ln.new(source.outputs['Depth'], mask.inputs[0])
        ln.new(mask.outputs[0], apply.inputs[1])
        ln.new(apply.outputs[0], n.new('CompositorNodeComposite').inputs[0])
        R.filepath = os.path.join(folder, 'case-depth.png')
        bpy.ops.render.render(write_still=True)
        break
    for m in (clear, shell, bottom):
        m.node_tree.nodes['slide'].outputs[0].default_value = float(pose)
    R.filepath = os.path.join(folder, 'case-%d-%d.png' % (width, pose))
    bpy.ops.render.render(write_still=True)
