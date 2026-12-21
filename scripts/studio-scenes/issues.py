"""Pure Journal print studies. Blender 4.3, Cycles CPU.
From this directory, render and resolve the original set with:
blender -b --python-exit-code 1 -P issues.py -- 1600 14 silver
blender -b --python-exit-code 1 -P issues.py -- 1600 12 barcode serial transit blue cells
blender -b --python-exit-code 1 -P issues.py -- 1600 10 layers amber parcel chart prism vials
bash issues-export.sh

Set JOURNAL_MONO to the DM Mono Regular font path for the serial scene.
DENOISE defaults to 0 since the export step includes a CPU optical resolve.
PNG masters in $PURE_STUDIO_OUT/issues. Each scene is framed 4:3.
"""
import os, sys, pathlib, random
import bpy
from math import sin, cos, pi, radians
from mathutils import Vector, Quaternion

args = sys.argv[sys.argv.index('--')+1:]
width, samples = map(int, args[:2])
out = pathlib.Path(os.environ.get('PURE_STUDIO_OUT',
    str(pathlib.Path(__file__).parent / 'renders'))) / 'issues'
out.mkdir(exist_ok=True, parents=True)
white = (1,1,1)
cool = (.64,.82,1)
warm = (1,.68,.44)
gold = (1,.4,.11)
ink = (.009,.01,.015)
silver = (.65,.705,.76)
ivory = (.86,.82,.705)


def setup():
    global scene
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    random.seed(52)
    scene.render.engine='CYCLES'
    scene.cycles.device='CPU'
    scene.render.threads_mode='FIXED'
    scene.render.threads=int(os.getenv('CYCLES_THREADS','6'))
    scene.cycles.samples=samples
    scene.cycles.use_denoising=bool(int(os.getenv('DENOISE','0')))
    scene.cycles.use_adaptive_sampling=True
    scene.cycles.adaptive_threshold=.047
    scene.cycles.adaptive_min_samples=min(4,samples)
    scene.cycles.max_bounces=2
    scene.cycles.diffuse_bounces=1
    scene.cycles.glossy_bounces=1
    scene.cycles.transmission_bounces=6
    scene.cycles.sample_clamp_indirect=2.0
    scene.cycles.caustics_reflective=False
    scene.cycles.caustics_refractive=False
    scene.render.resolution_x=width
    scene.render.resolution_y=width*3//4
    scene.render.resolution_percentage=100
    scene.render.image_settings.file_format='PNG'
    scene.render.image_settings.color_mode='RGB'
    scene.render.image_settings.compression=10
    scene.render.filter_size=1.4
    scene.world=bpy.data.worlds.new('Seamless')
    scene.world.color=(.035,.038,.045)
    scene.view_settings.view_transform='AgX'
    scene.view_settings.look='AgX - Medium High Contrast'
    scene.view_settings.exposure=.2


def material(col, metal=0, rough=.33, grain=0, trans=0, glow=0):
    m=bpy.data.materials.new('Finish')
    m.use_nodes=True
    nodes=m.node_tree.nodes
    bs=nodes['Principled BSDF']
    bs.inputs['Base Color'].default_value=(*col,1)
    bs.inputs['Metallic'].default_value=metal
    bs.inputs['Roughness'].default_value=rough
    bs.inputs['Transmission Weight'].default_value=trans
    bs.inputs['Emission Color'].default_value=(*col,1)
    bs.inputs['Emission Strength'].default_value=glow
    if grain:
        noise=nodes.new('ShaderNodeTexNoise')
        noise.inputs['Scale'].default_value=110
        noise.inputs['Detail'].default_value=1
        bump=nodes.new('ShaderNodeBump')
        bump.inputs['Distance'].default_value=.003
        bump.inputs['Strength'].default_value=grain
        link=m.node_tree.links.new
        link(nodes.new('ShaderNodeNewGeometry').outputs['Position'],noise.inputs['Vector'])
        link(noise.outputs['Fac'],bump.inputs['Height'])
        link(bump.outputs['Normal'],bs.inputs['Normal'])
    return m


def attach(dat):
    obj=bpy.data.objects.new(dat.name,dat)
    scene.collection.objects.link(obj)
    return obj


def finish(mat,bevel,rot=0):
    ob=bpy.context.object
    ob.rotation_euler.z=rot
    if bevel:
        edge=ob.modifiers.new('Rolled edges','BEVEL')
        edge.width=bevel
        edge.segments=7
        edge.harden_normals=True
        ob.modifiers.new('Flat faces','WEIGHTED_NORMAL')
    ob.data.materials.append(mat)
    return ob


def block(pt,dims,mat,b=.03,rot=0):
    bpy.ops.mesh.primitive_cube_add(size=1,location=pt)
    ob=bpy.context.object
    ob.dimensions=dims
    bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
    return finish(mat,b,rot)


def cylinder(pt,r,h,mat,b=.02):
    bpy.ops.mesh.primitive_cylinder_add(vertices=144,radius=r,depth=h,location=pt)
    return finish(mat,b)


def ball(pt,r,mat):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=112,ring_count=64,radius=r,location=pt)
    bpy.ops.object.shade_smooth()
    return finish(mat,0)


def turn(pt,profile,mat):
    vertices=[]
    faces=[]
    n=192
    for radius,z in profile:
        for j in range(n):
            a=j*2*pi/n
            vertices.append((radius*cos(a),radius*sin(a),z))
    for i in range(len(profile)-1):
        for j in range(n):
            k,l=i*n+j,i*n+(j+1)%n
            faces.append((k,l,l+n,k+n))
    mesh=bpy.data.meshes.new('Lathe')
    mesh.from_pydata(vertices,[],faces)
    obj=attach(mesh)
    obj.location=pt
    mesh.materials.append(mat)
    for poly in mesh.polygons: poly.use_smooth=True
    return obj


def arc(points,r,mat):
    cur=bpy.data.curves.new('Extrusion','CURVE')
    cur.dimensions='3D'
    cur.bevel_depth=r
    cur.bevel_resolution=8
    cur.use_fill_caps=True
    path=cur.splines.new('POLY')
    path.points.add(len(points)-1)
    for p,pt in zip(path.points,points): p.co=(*pt,1)
    cur.materials.append(mat)
    return attach(cur)


def light(pt,dim,energy,col=white,aim=(0,0,0),roll=0):
    data=bpy.data.lights.new('Strip','AREA')
    data.shape='RECTANGLE'
    data.size,data.size_y=dim
    data.energy=energy
    data.color=col
    ob=attach(data)
    ob.location=pt
    ob.rotation_mode='QUATERNION'
    ob.rotation_quaternion=(Vector(aim)-Vector(pt)).to_track_quat('-Z','Y') @ Quaternion((0,0,1),radians(roll))


def camera(width,tilt=24,pan=20,roll=-12,aim=(0,0,0),stop=.33):
    data=bpy.data.cameras.new('Macro 96')
    data.lens=96
    data.clip_start=.01
    ob=attach(data)
    scene.camera=ob
    t,p=map(radians,[tilt,pan])
    normal=Vector((sin(p)*sin(t),-cos(p)*sin(t),cos(t)))
    distance=width*data.lens/36
    ob.location=Vector(aim)+normal*distance
    ob.rotation_mode='QUATERNION'
    ob.rotation_quaternion=(-normal).to_track_quat('-Z','Y') @ Quaternion((0,0,1),radians(roll))
    data.dof.use_dof=bool(stop)
    data.dof.focus_distance=distance
    data.dof.aperture_fstop=stop


def nine():
    # Nine tapered bores. The top surface runs into the neighbouring wells.
    shell=material((.46,.56,.67),.84,.3,.18)
    chrome=material(silver,.98,.112)
    base=material(ink,.15,.37,.24)
    for i in range(-2,3):
        for j in range(-2,3):
            x,y=1.97*i,1.97*j
            pts=[(.785,-1.5),(.785,-.13),(.797,-.07),(.823,-.035),(.856,-.01),(.9,0),(1.425,0)]
            obj=turn((x,y,0),pts[::-1],shell)
            for point in obj.data.vertices:
                pos=point.co
                if pos.length>1.4 and pos.z==0:
                    pos*=.985/max(abs(pos.x),abs(pos.y))
            cylinder((x,y,-.62),.795,.13,base)
    cylinder((0,0,-.23),.773,1.02,chrome,.048)
    cylinder((0,0,.26),.761,.226,material((.007,.032,.119),.75,.21),.068)
    cylinder((0,0,.37),.602,.032,material((.014,.13,.36),.83,.24,.09),.016)
    camera(5.75,38,13,-15,aim=(.24,-.1,0),stop=.19)
    light((-4,5,5),(3,7),750,cool,roll=20)
    light((3,1,1),(.45,5),64,(.22,.57,1))
    light((-5,-2,.9),(.3,7),37,white)
    light((2,-5,6),(6,4),83,white)


def clock():
    # The same counter has three hands, one per carrier event.
    dark=material((.009,.013,.022),.47,.26,.18)
    rim=material((.88,.63,.32),.81,.25,.1)
    line=material((.94,.93,.86),.5,.23)
    red=material((1,.077,.004),.31,.27,glow=.21)
    steel=material(silver,.94,.16)
    cylinder((0,0,-.68),4,.9,dark,.11)
    cylinder((0,0,-.31),3.85,.52,rim,.11)
    cylinder((0,0,-.056),3.59,.077,steel,.038)
    cylinder((0,0,-.046),3.48,.092,dark)
    for i in range(240):
        a=i*pi/120
        ll,w=(.34,.077) if i%20==0 else (.21,.035) if i%4==0 else (.108,.013)
        rr=3.29-ll/2
        block((rr*cos(a),rr*sin(a),.024),(ll,w,.034),line if i%4==0 else steel,.01,a)
    for i in range(7):
        bpy.ops.mesh.primitive_torus_add(major_radius=1.0+.02*i,minor_radius=.005,
            major_segments=168,minor_segments=6,location=(0,0,0))
        finish(steel,0)
    for i,(a,w,length,mat) in enumerate([(3.8,.18,1.86,steel),(-.1,.112,2.8,line),(1.28,.045,3.27,red)]):
        d=(length-.57)/2
        block((cos(a)*d,sin(a)*d,.108+.089*i),(length+.57,w,.059),mat,.017,a)
    cylinder((0,0,.192),.223,.35,rim,.012)
    cylinder((0,0,.361),.169,.083,red,.017)
    cylinder((0,0,.409),.063,.023,steel,.011)
    camera(5.78,43,-9,-22,aim=(-.004,.94,.15),stop=.19)
    light((-3,4,4),(2.7,4),163,(.36,.58,1))
    light((2,6,3),(.6,5),230,warm)
    light((4,-2,1),(1.6,6),54,gold)
    light((-1,-2,5),(8,8),128,white)


def barcode():
    m=material((.012,.015,.022),.64,.3,.14)
    scene.world.color=(.19,.17,.18)
    block((0,0,-.23),(20,20,.42),m,.04)
    x=-5
    while x<5:
        w=random.choice([.058,.087,.148,.063,.29])
        block((x,0,.21),(w,5.74,.42),material(ink,.92,.18),.019)
        x+=w+random.choice([.072,.12,.046,.076])
    glow=material((1,.023,.014),0,.21,glow=8)
    arc([(-6,-1,.432),(6,1,.432)],.0075,glow)
    light((0,0,.51),(11,.115),1.42,(1,.001,.002),roll=9.46)
    light((-2,1,3),(5,.33),137,(1,.033,.015),roll=10)
    light((1,5,6),(4,6),376,(.54,.67,1),roll=-15)
    light((-6,-.5,2),(.7,5),143,cool)
    camera(4.31,63,17,-20,aim=(0,0,.42),stop=.255)


def serial():
    # Example, non-operational type specimen.
    paper=material((.65,.525,.347),.22,.48,.41)
    plate=material((.28,.23,.16),.68,.39,.07)
    edges=material((.085,.054,.041),.88,.22)
    pigment=material((.018,.017,.019),.23,.41,.25)
    block((0,0,-.47),(16,13,.94),paper,.05)
    font=bpy.data.fonts.load(os.getenv('JOURNAL_MONO',
        '/usr/share/fonts/truetype/artifacts/dm-mono/DMMono_400Regular.ttf'))
    for i,letter in enumerate('2H50K8'):
        x=(i-2.5)*.896
        z=(.535,.47,.5,.562,.479,.53)[i]
        block((x,.04,z/2),(.884,1.77,z),edges,.063)
        block((x,.043,z+.007),(.863,1.72,.13),plate,.047)
        block((x,-.591,z+.075),(.5,.027,.014),edges,.006)
        for j,mat in enumerate([plate,pigment]):
            text=bpy.data.curves.new('Raised metal type','FONT')
            text.body=letter
            text.align_x='CENTER'
            text.align_y='CENTER'
            text.font=font
            text.size=1.192
            text.extrude=.079 if not j else .007
            text.bevel_depth=.018 if not j else .005
            text.bevel_resolution=4
            text.materials.append(mat)
            glyph=attach(text)
            glyph.location=(x,0,z+(.135 if not j else .228))
    camera(6.64,40,13,-29,aim=(0,.016,.69),stop=.123)
    light((-4,3,3),(2.4,1),480,warm)
    light((6,2,3),(3,5),317,white)
    light((-2,-7,3),(2,6),124,cool)


def blue():
    # A polished copper filament loops around an intensely blue sphere.
    wire=material((1,.355,.116),.927,.166,.091)
    enamel=material((.002,.063,.67),.54,.18,.022)
    ball((0,0,0),1.05,enamel)
    for j in range(4):
        rad=1.15+j*.135
        points=[(rad*cos(t*.01),.515*rad*sin(t*.01),.857*rad*sin(t*.01)) for t in range(632)]
        arc(points,.061,wire)
    block((0,0,-2.33),(48,48,.71),material((.002,.009,.053),.32,.28))
    light((3,5,6),(9,.55),930,(.53,.74,1),roll=-25)
    light((-4,.1,.9),(1,5),420,(.076,.4,1))
    light((6,-3,.57),(6,3),455,warm)
    light((-1,-5,4),(2,6),107,cool,roll=54)
    light((0,1,-1.76),(3,2),155,(.022,.086,1))
    camera(3.22,15,15,40,aim=(0,-.025,.24),stop=.33)


def cells():
    chrome=material((.56,.818,.73),.85,.17)
    inset=material((.004,.031,.024),.52,.26)
    lime=material((.54,.94,.099),.4,.24,glow=.21)
    block((0,0,-.82),(20,20,1),inset)
    for i in range(-5,6):
        for j in range(-5,6):
            cx,cy=i*.951,j*.951
            if i==j==0:
                block((0,0,-.18),(.92,.92,.28),lime,.08)
                continue
            block((cx,cy,-.055),(.914,.914,.547),chrome,.069)
    light((-5,3,7),(8,6),927,(.81,1,.95))
    light((3,4,2),(7,3),261,(.05,1,.58))
    light((-3,-5,3),(4,.5),191,(.61,.73,1))
    light((0,0,.15),(.59,.59),3,(.63,1,.028))
    camera(4.7,40,24,7,aim=(0,0,.09),stop=.117)


def parcel():
    # Four kraft boxes under a monochromatic sweep. Vellum ribbon and
    # a pressed metal eyelet distinguish the shipping tag from the lid.
    cardboard=material((.53,.276,.121),.03,.59,.61)
    paper=material((.834,.725,.508),.07,.52,.42)
    tape=material((.015,.038,.064),.35,.26,.16)
    ring=material((.72,.43,.19),.89,.28)
    twine=material((.791,.461,.262),.12,.36,.24)
    for i in range(-1,2):
        for j in range(-1,2):
            x,y=i*4.37,j*3.32
            block((x,y,-.78),(4.2,3.2,1.33),cardboard,.038)
            block((x,y,-.22),(4.236,3.237,.464),cardboard,.038)
            block((x+.58,y,.024),(.95,3.24,.016),tape,.006)
            block((x+.58,y-1.62,-.325),(.95,.016,.68),tape,.005)
            block((x+.58,y-1.603,-1.024),(.95,.016,.72),tape,.005)
            block((x,y,.033),(4.236,.094,.033),twine,.014)
    tag=block((.193,-.418,.088),(1.4,.671,.054),paper,.024,.43)
    p=(.614,-.22,.142)
    cylinder((p[0],p[1],.118),.118,.012,ring,.005)
    cylinder((p[0],p[1],.124),.076,.014,tape,.004)
    arc([(p[0],p[1],.13),(.624,-.185,.161),(.635,-.157,.17),(.641,-.073,.17),
        (.626,-.031,.147),(.585,0,.095)],.026,twine)
    for i in range(3):
        y=-.15+i*.143
        block((-.029-sin(.43)*y,-.516+cos(.43)*y,.116),(.571+i*.052,.021,.002),tape,.001,.43)
    camera(5.2,46,0,21,aim=(.341,-.152,0),stop=.19)
    light((-5,3,4),(.959,1.9),638,(1,.775,.536))
    light((4,-4,5),(4,5),204,cool)
    light((-2,-6,1),(2,4),98,gold)


def chart():
    # Both bars share a floor datum, with brushed top surfaces.
    tangerine=material((1,.079,.003),.57,.211,.07)
    coral=material((.885,.022,.141),.55,.186,.056)
    stage=material((.046,.002,.087),.25,.32)
    block((0,0,-.264),(60,60,.5),stage)
    for x,z,mat in [(-.715,1.57,tangerine),(.715,2.677,coral)]:
        block((x,0,z/2),(1.149,1.123,z),mat,.103)
    camera(4.87,67,28,-5,aim=(0,0,1.2),stop=.61)
    light((-4,-1,3),(1,4),480,(1,.28,.1),aim=(0,0,1))
    light((4,4,2),(.651,5),417,(.435,.066,1))
    light((-4,4,6),(2.4,5),493,(1,.89,.64))
    light((2,-9,1.7),(4.3,3),576,(1,.153,.117))
    light((0,1,1),(3,.03),103,(.88,.002,.274))


def vials():
    scene.cycles.max_bounces=9
    scene.cycles.transmission_bounces=9
    scene.cycles.glossy_bounces=3
    scene.world.color=(.23,.225,.218)
    # Clear and amber glass. Interior and exterior profiles, rolled lip and foot.
    glass=material((.918,.952,.978),.018,.032,trans=.953)
    amber=material((.88,.391,.072),.009,.067,trans=.96)
    wall=material((.911,.797,.656),0,.23,glow=.815)
    ring=material((.806,.677,.572),.958,.22)
    black=material((.011,.013,.014),.28,.22)
    block((0,0,-.1),(55,55,.197),material(ivory,.12,.17))
    block((0,4,4),(45,.15,15),wall)
    for i,(x,y,r,z) in enumerate([(-.724,0,.474,1.648),(.667,.222,.682,2.293)]):
        pts=[(.0001,.042),(.776,.042),(.87,0),(.931,.013),(.986,.068),(1,.14),
            (1,z-.529),(.991,z-.476),(.968,z-.433),(.922,z-.392),(.65,z-.295),
            (.571,z-.261),(.537,z-.222),(.532,z-.161),(.532,z-.088),(.61,z-.081),
            (.641,z-.069),(.651,z-.022),(.638,z),(.462,z),(.447,z-.036),
            (.448,z-.172),(.478,z-.261),(.551,z-.32),(.859,z-.45),
            (.902,z-.501),(.921,z-.575),(.921,.215),(.876,.127),(.812,.118),(.001,.139)]
        turn((x,y,0),[(r*a,b) for (a,b) in pts],amber if i else glass)
        cylinder((x,y,z+.049),.713*r,.188,ring,.014)
        cylinder((x,y,z+.155),.721*r,.07,black,.024)
    camera(4.128,85,7,-1,aim=(.103,0,1.2),stop=.78)
    light((-3,-2,1.71),(.317,5),74,white,aim=(0,0,1.44))
    light((3,2,2.52),(2.82,5),145,warm,aim=(0,0,1.42))
    light((1,-4,3.1),(2,.281),60,cool,aim=(0,0,1.77))


def layers():
    finishes=[material(c,.69,.265,.07) for c in [
        (.185,.099,.461),(.061,.268,.829),(.033,.565,.775),(.807,.185,.123)]]
    for j in range(4):
        points=[]
        faces=[]
        for i in range(181):
            x=(i-90)/28
            for y in [-1.67,1.67]:
                z=.535*(j-1.5)+.26*sin(1.4*x+j*.196)+.172*cos(x*.68)
                points.append((x,y,z))
            if i:
                k=2*i
                faces.append((k-2,k,k+1,k-1))
        mesh=bpy.data.meshes.new('Fold')
        mesh.from_pydata(points,[],faces)
        obj=attach(mesh)
        mesh.materials.append(finishes[j])
        for poly in mesh.polygons: poly.use_smooth=True
        solid=obj.modifiers.new('Acrylic thickness','SOLIDIFY')
        solid.thickness=.157
        b=obj.modifiers.new('Polished edge','BEVEL')
        b.width=.047
        b.segments=6
    block((0,0,-2.07),(100,100,.361),material((.018,.012,.037),.32,.24))
    camera(4.94,71,-38,-12,aim=(-.5,-1.295,-.062),stop=.305)
    light((4,2,5),(.635,6),693,white)
    light((3,-5,1.8),(3,6),490,(.491,.736,1))
    light((-3,-4,2.3),(.418,4),528,warm)
    light((0,-1.901,-1.626),(7,.24),155,(.18,.1,1))


def prism():
    # The point and the comma are magnified pieces of type.
    matte=material((.913,.796,.662),.027,.54,.33)
    accent=material((.953,.103,.008),.65,.154)
    dot=material((.164,.042,.012),.991,.267,.1)
    block((0,0,-1.1),(20,20,2),matte)
    cylinder((.645,.13,.12),.456,.452,accent,.094)
    # Circular-head comma with a continuous taper.
    cur=bpy.data.curves.new('Comma','CURVE')
    cur.dimensions='2D'
    cur.fill_mode='BOTH'
    cur.extrude=.136
    cur.bevel_depth=.084
    cur.bevel_resolution=9
    cur.resolution_u=24
    path=cur.splines.new('BEZIER')
    path.bezier_points.add(5)
    path.use_cyclic_u=True
    for p,(x,y,lx,ly,rx,ry) in zip(path.bezier_points,[
        (0,.38,.217,.38,-.214,.38),(-.382,0,-.382,.213,-.382,-.222),
        (.068,-.38,-.163,-.38,.069,-.535),(-.176,-.84,-.081,-.766,-.247,-.899),
        (-.103,-.956,-.181,-1.015,.193,-.755),(.38,-.049,.38,-.529,.38,.231)]):
        p.co=(x,y,0)
        p.handle_left_type=p.handle_right_type='FREE'
        p.handle_left=(lx,ly,0)
        p.handle_right=(rx,ry,0)
    cur.materials.append(dot)
    comma=attach(cur)
    comma.location=(-.542,.13,.121)
    camera(3.22,29,12,-28,aim=(0,-.14,.182),stop=.266)
    light((-4,1,3),(1.4,4),510,(1,.861,.788))
    light((2,5,4),(4,.4),210,cool)
    light((3,0,2),(.4,4),172,gold)


def amber():
    board=material((.414,.066,.007),.21,.52,.14)
    edge=material((1,.438,.054),.782,.22,.13)
    foil=material((.998,.805,.352),.927,.24,.112)
    block((0,0,-.243),(20,20,.4),board)
    paper=material((.96,.874,.646),.049,.5,.281)
    for i in range(21):
        a=radians(-17+1.83*i)
        x=2.35*sin(a)
        y=2.35*cos(a)
        block((x,y,.031*i),(2.765,4.8,.021),paper if i%4 else edge,.009,-a)
    # Sheet fastener, two bent continuous loops.
    coords=[(0,-1.3), (0,0)]
    for i in range(65):
        a=i*pi/64
        coords.append((.223-.223*cos(a),.223*sin(a)))
    for i in range(65):
        a=i*pi/64
        coords.append((.274+.172*cos(a),-1.2-.172*sin(a)))
    for i in range(65):
        a=i*pi/64
        coords.append((.214-.112*cos(a),-.14+.112*sin(a)))
    coords.append((.326,-.995))
    arc([(x+.668,y+4.72,.671) for x,y in coords],.037,foil)
    camera(5.071,43,-11,8,aim=(.158,3.641,.46),stop=.195)
    light((-4,5,3),(.67,2),598,(1,.674,.358))
    light((5,-3,2.4),(1,4),344,gold)
    light((-2,1,6),(4,7),178,white)


def render():
    cases={'silver':nine,'barcode':barcode,'serial':serial,'transit':clock,'blue':blue,'cells':cells,
           'parcel':parcel,'chart':chart,'vials':vials,'layers':layers,'prism':prism,'amber':amber}
    for slug in args[2:] or cases:
        setup()
        cases[slug]()
        scene.render.filepath=str(out/(slug+'.png'))
        bpy.ops.render.render(write_still=True)


render()
