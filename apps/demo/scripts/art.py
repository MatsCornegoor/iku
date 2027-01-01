"""Renders the pictures of the example shop, from nothing but this file. Only needed to change them:

  blender --background --python scripts/art.py -- [--draft] [name ...]

Made with Blender 4.2. Everything is built around the outline of the logo: three soft layers and two slanted eyes.
"""
import bpy, math, os, re, sys
from mathutils import Vector, geometry, noise

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'images')
args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
DRAFT = '--draft' in args
only = [a for a in args if not a.startswith('--')]

INK, CHALK, STONE, COAL, AMBER = (.0105, .0100, .0092), (.80, .785, .75), (.56, .545, .515), (.030, .029, .027), (.72, .33, .045)

# --- The logo ---

OUTLINE = 'M14.00 8.00C18.56 7.06 25.16 7.20 32.00 7.20C38.84 7.20 45.44 7.06 50.00 8.00C54.56 8.94 54.86 9.91 56.00 12.16C57.14 14.41 56.80 17.59 56.00 19.84C55.20 22.09 51.52 22.37 51.80 24.00C52.08 25.63 56.42 26.03 57.50 28.42C58.58 30.81 58.49 34.19 57.50 36.58C56.51 38.97 52.49 39.37 52.30 41.00C52.11 42.63 55.70 42.91 56.50 45.16C57.30 47.41 57.64 50.59 56.50 52.84C55.36 55.09 55.16 56.10 50.50 57.00C45.84 57.90 39.03 57.60 32.00 57.60C24.97 57.60 18.16 57.90 13.50 57.00C8.84 56.10 8.64 55.09 7.50 52.84C6.36 50.59 6.70 47.41 7.50 45.16C8.30 42.91 11.89 42.63 11.70 41.00C11.51 39.37 7.49 38.97 6.50 36.58C5.51 34.19 5.42 30.81 6.50 28.42C7.58 26.03 11.91 25.63 12.20 24.00C12.48 22.37 8.80 22.09 8.00 19.84C7.20 17.59 6.86 14.41 8.00 12.16C9.14 9.91 9.44 8.94 14.00 8.00Z'
EYES = [((24.06, 30.0), (26.06, 37.6), 3.1), ((38.94, 27.4), (40.94, 35.0), 3.1)]
unit = lambda x, y: ((x - 32) / 52, (32.4 - y) / 52)  # One wide and about one high, around 0, 0.

def outline(steps=10):
    n = [float(v) for v in re.findall(r'-?\d+\.\d+', OUTLINE)]
    points, at = [], Vector(n[:2])
    for i in range(2, len(n), 6):
        a, b, c = (Vector(n[j:j + 2]) for j in (i, i + 2, i + 4))
        points += [Vector(unit(*p[:2])) for p in geometry.interpolate_bezier(at.to_3d(), a.to_3d(), b.to_3d(), c.to_3d(), steps + 1)[:-1]]
        at = c
    return points

def capsule(a, b, r, steps=12):
    a, b = Vector(unit(*a)), Vector(unit(*b)); r /= 52
    turn = math.atan2(*(b - a).yx)
    arc = lambda c, start: [c + Vector((math.cos(start + math.pi * i / steps), math.sin(start + math.pi * i / steps))) * r for i in range(steps + 1)]
    return arc(a, turn + math.pi / 2) + arc(b, turn - math.pi / 2)

def grown(points, by):
    """The same outline, a little larger on all sides: the white edge of a sticker."""
    by *= 1 if sum(a.x * b.y - b.x * a.y for a, b in zip(points, points[1:] + points[:1])) < 0 else -1
    return [p + Vector((t.y, -t.x)) * by for p, t in ((p, (points[(i + 1) % len(points)] - points[i - 1]).normalized() * -1) for i, p in enumerate(points))]

def mask():
    """The logo as a picture, to print on things. White is ink; it covers -0.75 to 0.75 both ways."""
    size = 1024
    image = bpy.data.images.new('mask', size, size, is_data=True)
    shapes = [outline(), *(capsule(*e) for e in EYES)]
    rows = [[0.0] * size for _ in range(size)]
    for k, shape in enumerate(shapes):
        for row in range(size):
            for sub in (.25, .75):
                y = ((row + sub) / size - .5) * 1.5
                hits = sorted(a.x + (y - a.y) * (b.x - a.x) / (b.y - a.y) for a, b in zip(shape, shape[1:] + shape[:1]) if (a.y > y) != (b.y > y))
                for l, r in zip(hits[::2], hits[1::2]):
                    l, r = ((v / 1.5 + .5) * size for v in (l, r))
                    for x in range(int(l), int(r) + 1):
                        cover = max(0, min(r, x + 1) - max(l, x)) / 2
                        rows[row][x] += -cover if k else cover
    image.pixels = [c for row in rows for v in row for c in (v, v, v, 1)]
    image.pack()
    return image

# --- Materials ---

def material(color, rough=.5, print_color=None, weave=0, coat=0, grain=0):
    m = bpy.data.materials.new('m'); m.use_nodes = True
    nodes, link = m.node_tree.nodes, m.node_tree.links.new
    shader = nodes['Principled BSDF']
    shader.inputs['Base Color'].default_value = (*color, 1)
    shader.inputs['Roughness'].default_value = rough
    shader.inputs['Coat Weight'].default_value = coat
    shader.inputs['Coat Roughness'].default_value = .15
    if weave: shader.inputs['Sheen Weight'].default_value, shader.inputs['Sheen Roughness'].default_value = .25, .4
    if print_color:
        picture, mix = nodes.new('ShaderNodeTexImage'), nodes.new('ShaderNodeMix')
        picture.image, picture.extension = bpy.data.images['mask'], 'CLIP'
        mix.data_type = 'RGBA'
        mix.inputs['A'].default_value, mix.inputs['B'].default_value = (*color, 1), (*print_color, 1)
        link(picture.outputs['Color'], mix.inputs['Factor']); link(mix.outputs['Result'], shader.inputs['Base Color'])
    if weave or grain:
        bump, where = nodes.new('ShaderNodeBump'), nodes.new('ShaderNodeTexCoord')
        texture = nodes.new('ShaderNodeTexNoise')
        texture.inputs['Scale'].default_value = weave or grain
        bump.inputs['Strength'].default_value, bump.inputs['Distance'].default_value = (.25 if weave else .08), .01
        link(where.outputs['Object'], texture.inputs['Vector']); link(texture.outputs['Fac'], bump.inputs['Height']); link(bump.outputs['Normal'], shader.inputs['Normal'])
    return m

# --- Building blocks ---

def add(name, verts, faces, mat, uv=None, smooth=True):
    mesh = bpy.data.meshes.new(name); mesh.from_pydata(verts, [], faces); mesh.update()
    item = bpy.data.objects.new(name, mesh); bpy.context.collection.objects.link(item)
    item.data.materials.append(mat)
    if uv:
        layer = mesh.uv_layers.new()
        for loop in mesh.loops: layer.data[loop.index].uv = [v / 1.5 + .5 for v in uv(mesh.vertices[loop.vertex_index].co)]
    if smooth: mesh.polygons.foreach_set('use_smooth', [True] * len(mesh.polygons))
    return item

def modify(item, kind, **values):
    modifier = item.modifiers.new(kind, kind)
    for key, value in values.items(): setattr(modifier, key, value)
    return item

def flat(shapes, depth, mat, bevel=.006, z=0):
    """A plate in the shape of the first outline, with the others as holes."""
    curve = bpy.data.curves.new('plate', 'CURVE'); curve.dimensions = '2D'; curve.fill_mode = 'BOTH'
    curve.extrude, curve.bevel_depth, curve.bevel_resolution = max(0, depth / 2 - bevel), bevel, 3
    for points in shapes:
        spline = curve.splines.new('POLY'); spline.points.add(len(points) - 1); spline.use_cyclic_u = True
        for p, q in zip(spline.points, points): p.co = (q[0], q[1], 0, 1)
    item = bpy.data.objects.new('plate', curve); bpy.context.collection.objects.link(item)
    curve.materials.append(mat); item.location.z = z + depth / 2
    return item

def box(w, d, r):
    """An outline with round corners."""
    return [Vector((sx * (w / 2 - r) + math.cos(a) * r, sy * (d / 2 - r) + math.sin(a) * r)) for sx, sy, start in ((1, 1, 0), (-1, 1, 1), (-1, -1, 2), (1, -1, 3)) for a in (math.pi / 2 * (start + i / 10) for i in range(11))]

def lathe(profile, mat, steps=192, uv=None, shape=lambda p, a: p):
    verts = [shape(Vector((r * math.sin(a), -r * math.cos(a), z)), a) for a in (2 * math.pi * i / steps for i in range(steps)) for r, z in profile]
    n = len(profile)
    return add('lathe', verts, [(i * n + j, (i + 1) % steps * n + j, (i + 1) % steps * n + j + 1, i * n + j + 1) for i in range(steps) for j in range(n - 1)], mat, uv)

def tube(points, mat, thick, flatten=1.0, cyclic=False):
    curve = bpy.data.curves.new('tube', 'CURVE'); curve.dimensions = '3D'; curve.resolution_u = 24
    section = bpy.data.curves.new('section', 'CURVE'); section.dimensions = '2D'
    ring = section.splines.new('POLY'); ring.points.add(31); ring.use_cyclic_u = True
    for i, p in enumerate(ring.points):
        a = 2 * math.pi * i / 32; c, s = math.cos(a), math.sin(a)
        p.co = (math.copysign(abs(c) ** .6, c) * thick, math.copysign(abs(s) ** .6, s) * thick * flatten, 0, 1)
    shape = bpy.data.objects.new('section', section); bpy.context.collection.objects.link(shape); shape.hide_render = True
    curve.bevel_mode, curve.bevel_object, curve.use_fill_caps = 'OBJECT', shape, True
    spline = curve.splines.new('BEZIER'); spline.bezier_points.add(len(points) - 1); spline.use_cyclic_u = cyclic
    for p, q in zip(spline.bezier_points, points): p.co = q; p.handle_left_type = p.handle_right_type = 'AUTO'
    item = bpy.data.objects.new('tube', curve); bpy.context.collection.objects.link(item); curve.materials.append(mat)
    for spline in curve.splines: spline.use_smooth = True
    return item

def group(items, at=(0, 0, 0), turn=(0, 0, 0), scale=1):
    parent = bpy.data.objects.new('group', None); bpy.context.collection.objects.link(parent)
    for item in items:
        if item.parent is None: item.parent = parent
    parent.location, parent.rotation_euler, parent.scale = at, [math.radians(t) for t in turn], (scale,) * 3
    return parent

def eyes(mat, surface, scale=1, thick=.03, deep=.012):
    """Two pillows on a surface: `surface(x, y)` says where a point of the logo is in space, and what points outwards."""
    items = []
    for a, b, r in EYES:
        rim = capsule(a, b, r, 16)
        middle = sum(rim, Vector((0, 0))) / len(rim)
        rings, verts, faces = 8, [], []
        for k in range(rings + 1):
            t = k / rings
            for p in rim:
                q = (middle + (p - middle) * math.cos(t * math.pi / 2)) * scale
                place, normal = surface(q.x, q.y)
                verts.append(place + normal * (math.sin(t * math.pi / 2) ** .7 * thick - (deep if k == 0 else 0)))
        n = len(rim)
        for k in range(rings): faces += [(k * n + i, k * n + (i + 1) % n, (k + 1) * n + (i + 1) % n, (k + 1) * n + i) for i in range(n)]
        items.append(add('eye', verts, faces, mat))
    return items

def soft_layers():
    """Half the width of the logo at each height, from bottom to top: what turns into a mug or a figure."""
    right = sorted((p for p in outline(14) if p.x > 0), key=lambda p: p.y)
    def width(y):
        near = [(a, b) for a, b in zip(right, right[1:]) if a.y <= y <= b.y]
        return max((a.x + (b.x - a.x) * (y - a.y) / max(1e-6, b.y - a.y) for a, b in near), default=0)
    return width

# --- The products. Each stands on z = 0 and faces the camera, towards -y ---

def figure(body=INK, eye=CHALK):
    """The logo as something to put on a desk: three pillows that grew together."""
    skin = material(body, .42, coat=.12)
    parts = []
    for z, w, d, h, x, turn in ((.17, .99, .74, .375, .0, -3), (.50, 1.04, .78, .36, .012, 4), (.825, .97, .72, .36, -.008, -2)):
        # A box with very round sides.
        verts, faces, n, m = [], [], 96, 48
        power = lambda v, e: math.copysign(abs(v) ** e, v)
        for j in range(m + 1):
            v = -math.pi / 2 + math.pi * j / m
            for i in range(n):
                u = 2 * math.pi * i / n
                verts.append((w / 2 * power(math.cos(v), .5) * power(math.cos(u), .62), d / 2 * power(math.cos(v), .5) * power(math.sin(u), .62), h / 2 * power(math.sin(v), .75)))
        faces = [(j * n + i, j * n + (i + 1) % n, (j + 1) * n + (i + 1) % n, (j + 1) * n + i) for j in range(m) for i in range(n)]
        part = add('layer', verts, faces, skin); part.location = (x, 0, z + .018); part.rotation_euler.z = math.radians(turn); parts.append(part)
    bpy.ops.object.select_all(action='DESELECT')
    for part in parts: part.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    whole = bpy.context.object
    bpy.ops.object.transform_apply(location=True, rotation=True)
    modify(whole, 'REMESH', mode='VOXEL', voxel_size=.011, use_smooth_shade=True)
    modify(whole, 'SMOOTH', factor=.5, iterations=14)
    bpy.context.view_layer.update()
    shape = whole.evaluated_get(bpy.context.evaluated_depsgraph_get())
    def surface(x, y):
        # A little flatter than the round layer, so the eyes stay straight.
        depth = [shape.ray_cast(Vector((x + .012, -3, z)), Vector((0, 1, 0)))[1].y for z in (.50, y * .9 + .50)]
        return Vector((x + .012, depth[0] * .35 + depth[1] * .65, y + .52)), Vector((0, -1, 0))
    return group([whole, *eyes(material(eye, .3, coat=.3), surface, .86, .016, .1)])

def mug(body=INK, eye=CHALK):
    """Its side is the outline of the logo."""
    width, high = soft_layers(), .95
    wall = [(width(-.475 + .95 * i / 90) * .86, high * i / 90) for i in range(1, 88)]
    rim = [(wall[-1][0] - .008 - .018 * (1 - math.cos(a)), wall[-1][1] + .018 * math.sin(a)) for a in (math.pi * i / 8 for i in range(1, 8))]
    profile = [(0, 0), (.30, 0), (.345, .004), *[w for w in wall if w[1] > .03], *rim, (wall[-1][0] - .05, .88), (.36, .7), (.36, .12), (.30, .07), (0, .065)]
    item = modify(lathe(profile, material(body, .3, coat=.35)), 'SUBSURF', levels=1, render_levels=1)
    def surface(x, y):
        r, a = (width(0) + width(y * .6)) * .43, x / .44
        return Vector((r * math.sin(a), -r * math.cos(a), y + .475)), Vector((math.sin(a), -math.cos(a), 0))
    handle = tube([(.38, 0, .76), (.60, 0, .78), (.715, 0, .58), (.68, 0, .34), (.54, 0, .20), (.38, 0, .19)], item.data.materials[0], .052, 1.35)
    return group([item, handle, *eyes(material(eye, .3, coat=.3), surface, .78, .010, .08)])

def notebook(cover=INK, band=AMBER, printed=CHALK, w=1.0, h=1.36):
    """Lies flat. The logo is pressed into the cover."""
    skin, d = material(cover, .62, grain=180), .13
    plates = [flat([box(w, h, .07)], .022, skin, .008, z) for z in (0, d)]
    pages = flat([box(w - .05, h - .05, .05)], d - .02, material(CHALK, .8), .002, .021)
    spine = flat([box(.06, h, .025)], d + .02, skin, .01); spine.location.x = -w / 2 + .032
    logo = flat([[p * .36 for p in s] for s in [outline(), *(capsule(*e) for e in EYES)]], .006, material(printed, .5), .002, d + .0205)
    strap = flat([box(.045, h + .03, .01)], d + .055, material(band, .7, weave=300), .01, -.008); strap.location.x = w / 2 - .14
    return group([*plates, pages, spine, logo, strap])

def sheet(shape, printed):
    """One sticker, with the white edge that is left when it is cut out."""
    white = material((.86, .85, .83), .5, coat=.08)
    items = [flat([grown(shape, .045)], .008, white, .002)]
    for points, color in printed: items.append(flat(points, .003, material(color, .5, coat=.08), .001, .0075))
    return group(items)

def stickers():
    logo, pair = outline(), [capsule(*e) for e in EYES]
    round_ = [Vector((math.cos(a), math.sin(a))) * .46 for a in (2 * math.pi * i / 96 for i in range(96))]
    pill = [Vector((math.copysign(abs(math.cos(a)) ** .45, math.cos(a)) * .62, math.copysign(abs(math.sin(a)) ** .6, math.sin(a)) * .30)) for a in (2 * math.pi * i / 128 for i in range(128))]
    mini = lambda s, x, y: [[p * s + Vector((x, y)) for p in points] for points in (logo, *pair)]
    look = [[p * 1.35 for p in e] for e in pair]
    small = [[p * .95 + Vector((.01, 0)) for p in e] for e in pair]
    return [
        sheet(logo, [([logo, *pair], INK)]),
        sheet(round_, [([round_, *look], AMBER)]),
        sheet(pill, [([pill, *small], INK)]),
        sheet(logo, [([logo], STONE), (pair, INK)]),
        sheet(pill, [([pill], (.86, .85, .83)), (mini(.34, -.38, 0), INK), (mini(.34, 0, 0), INK), (mini(.34, .38, 0), INK)]),
    ]

def cloth_noise(p, scale, seed): return noise.noise(Vector(p) * scale + Vector((seed, 0, 0)))

def tote(body=CHALK, printed=INK):
    """Hangs from its handles. Cloth is a plate with soft folds that run down from where it hangs."""
    w, h, n = 1.12, 1.22, 220
    verts, faces = [], []
    def front(x, z, side):
        u, v = x / (w / 2), z / h
        edge = max(0, 1 - abs(u) ** 5) ** .5 * max(0, 1 - (1 - v) ** 14) ** .5
        puff = .085 * edge * (1 - .55 * v)
        pull = sum(math.exp(-((x - c - (c * .25) * (1 - v)) / (.035 + .10 * (1 - v))) ** 2) for c in (-.27, .27))
        folds = (.036 * pull * v ** 1.1 + .040 * cloth_noise((x * 1.0, 0, z * .55), 3.2, side * 9) + .014 * cloth_noise((x, 0, z * .6), 9, side * 4)) * edge
        sag = -.018 * math.sin(math.pi * min(1, max(0, (u + .48) / .96))) * v ** 8
        return Vector((x * (1 - .025 * math.sin(math.pi * v)), side * (puff + folds + .004), z + sag))
    for side in (-1, 1):
        base = len(verts)
        verts += [front(-w / 2 + w * i / n, h * j / n, side) for j in range(n + 1) for i in range(n + 1)]
        faces += [tuple((base + j * (n + 1) + i + k for k in ((0, 1, n + 2, n + 1) if side < 0 else (n + 1, n + 2, 1, 0)))) for j in range(n) for i in range(n)]
    cloth = material(body, .9, printed, weave=260)
    plain = material(body, .9, weave=260)
    bag = add('bag', verts, faces, cloth, lambda p: (p.x / .66, (p.z - .55) / .66) if p.y < 0 else (9, 9))
    straps = []
    for side, lift in ((-1, 0), (1, .03)):
        y = side * .035
        straps.append(tube([(-.27, side * .058, h - .16), (-.268, y * 1.3, h + .04), (-.20, y, h + .36), (0, y * .5, h + .56 + lift), (.20, y, h + .36), (.268, y * 1.3, h + .04), (.27, side * .058, h - .16)], plain, .007, 6))
    return group([bag, *straps])

def dome(w, d, h, steps=96, rows=64, shape=lambda p, a, t: p, power=2.0):
    """The upper half of an egg, from the edge to the top."""
    return [shape(Vector((w * math.cos(t) ** (2 / power) * math.sin(a), -d * math.cos(t) ** (2 / power) * math.cos(a), h * math.sin(t) ** (2 / power))), a, t) for t in (math.pi / 2 * .9995 * j / rows for j in range(rows + 1)) for a in (2 * math.pi * i / steps for i in range(steps))]

def grid(steps, rows): return [(j * steps + i, j * steps + (i + 1) % steps, (j + 1) * steps + (i + 1) % steps, (j + 1) * steps + i) for j in range(rows) for i in range(steps)]

def cap(body=INK, printed=CHALK):
    cloth = material(body, .85, weave=240)
    steps, rows = 360, 90
    def panels(p, a, t):
        # Six panels, with a seam between them.
        seam = abs(((a / (math.pi / 3)) % 1) - .5) * 2
        return p * (1 - .016 * math.exp(-((1 - seam) / .035) ** 2) + .010 * (1 - seam ** 2) * math.sin(t * 2))
    crown = add('crown', dome(.50, .56, .56, steps, rows, panels, 2.3), grid(steps, rows), cloth)
    crown.location.z = .07
    button = add('button', dome(.045, .045, .03, 48, 12), grid(48, 12), cloth); button.location.z = .626
    band = lathe([(.485, .0), (.505, .0), (.507, .07), (.503, .10)], cloth, shape=lambda p, a: Vector((p.x, p.y * 1.115, p.z)))
    # The brim: bends down to the sides, and is a little thicker at its edge.
    verts, faces, n, m = [], [], 120, 40
    for layer in (0, 1):
        for j in range(m + 1):
            t = j / m
            for i in range(n + 1):
                a = math.radians(-76 + 152 * i / n)
                inner = Vector((.497 * math.sin(a), -.556 * math.cos(a)))
                reach = .52 * max(0, 1 - abs(2 * i / n - 1) ** 2.6) ** .5
                p = inner + Vector((math.sin(a) * .2, -1)).normalized() * reach * t
                bend = -.42 * p.x ** 2 - .03 * t * (1 + t)
                verts.append((p.x, p.y, .075 + bend - (0 if layer else .020)))
    row = n + 1
    for layer in (0, 1):
        base = layer * row * (m + 1)
        for j in range(m):
            for i in range(n):
                q = (base + j * row + i, base + j * row + i + 1, base + (j + 1) * row + i + 1, base + (j + 1) * row + i)
                faces.append(q if layer else q[::-1])
    top = row * (m + 1)
    faces += [(m * row + i, m * row + i + 1, top + m * row + i + 1, top + m * row + i) for i in range(n)]
    for i in (0, n): faces += [(j * row + i, (j + 1) * row + i, top + (j + 1) * row + i, top + j * row + i) for j in range(m)]
    brim = add('brim', verts, faces, cloth)
    bpy.context.view_layer.update()
    def on(x, y):
        hit, place, normal, _ = crown.ray_cast(Vector((x, -3, y + .235)), Vector((0, 1, 0)))
        return crown.matrix_world @ place, normal
    thread = material(printed, .7, weave=300)
    return group([crown, button, band, brim, *eyes(thread, on, .66, .018)], (0, 0, .13))

def beanie(body=CHALK, eye=INK):
    wool = material([c * .8 for c in body], .95, weave=130)
    steps, rows, ribs = 1152, 110, 64
    rib = lambda a: abs(math.sin(a * ribs / 2)) ** .7
    def knit(p, a, t):
        fade = math.cos(t) ** .5
        slouch = .018 * noise.noise(Vector((p.x * 2.4, p.y * 2.4, p.z * 2.4)))
        return Vector((p.x * (1 + .045 * rib(a) * fade + slouch), p.y * (1 + .045 * rib(a) * fade + slouch), p.z * (1 + slouch)))
    crown = add('crown', dome(.49, .50, .66, steps, rows, knit, 2.25), grid(steps, rows), wool)
    crown.location.z = .20
    half = [(.47 + .068 * abs(math.cos(a)) ** .5 * (1 if math.cos(a) > 0 else -.25), .165 + .165 * math.copysign(abs(math.sin(a)) ** .75, math.sin(a))) for a in (-math.pi / 2 + 2 * math.pi * i / 64 for i in range(65))]
    cuff = lathe(half, wool, steps, shape=lambda p, a: Vector((p.x * (1 + .038 * rib(a + .05)), p.y * (1 + .038 * rib(a + .05)), p.z + .008 * math.sin(a * 2 + 1))))
    def on(x, y):
        a = x / .54
        return Vector((.562 * math.sin(a), -.562 * math.cos(a), y * .9 + .19)), Vector((math.sin(a), -math.cos(a), 0))
    return group([crown, cuff, *eyes(material(eye, .8, weave=300), on, .8, .02, .05)])

def poster(paper=CHALK, printed=INK, frame=INK, w=1.3, h=1.72):
    """Stands upright, against a wall. The print is a very large logo that does not fit."""
    wood, t = material(frame, .5), .05
    rim = flat([box(w, h, .012), box(w - 2 * t, h - 2 * t, .004)], .07, wood, .004)
    art = add('art', [(x * (w / 2 - t / 2), y * (h / 2 - t / 2), .03) for x, y in ((-1, -1), (1, -1), (1, 1), (-1, 1))], [(0, 1, 2, 3)], material(paper, .85, printed), lambda p: ((p.x + .30) / 1.62, (p.y - .12) / 1.62), False)
    return group([rim, art])

# --- The studio ---

def scene(wall, size=(1200, 1200), look=(0, 0, .5), away=5.2, height=1.0, side=0, lens=92, light=1.3, sweep=2.6):
    camera = bpy.data.objects.new('camera', bpy.data.cameras.new('camera')); bpy.context.collection.objects.link(camera)
    camera.location = (side, -away, height); camera.data.lens = lens
    camera.rotation_euler = (Vector(look) - camera.location).to_track_quat('-Z', 'Y').to_euler()
    setting = bpy.context.scene
    setting.camera = camera
    setting.render.resolution_x, setting.render.resolution_y = size
    setting.render.resolution_percentage = 40 if DRAFT else 100
    # A floor that turns into a wall without a corner.
    r, reach = min(1.6, sweep * .2), 16
    line = [(-reach, 0), (sweep - r, 0), *[(sweep - r + r * math.sin(a), r - r * math.cos(a)) for a in (math.pi / 2 * i / 32 for i in range(1, 33))], (sweep, reach)]
    add('paper', [(x, y, z) for y, z in line for x in (-reach, reach)], [(i * 2, i * 2 + 1, i * 2 + 3, i * 2 + 2) for i in range(len(line) - 1)], material(wall, .95))
    def lamp(at, target, size, power, color=(1, 1, 1)):
        data = bpy.data.lights.new('lamp', 'AREA'); data.size, data.energy, data.color = size, power * light, color
        item = bpy.data.objects.new('lamp', data); bpy.context.collection.objects.link(item)
        item.location = at; item.rotation_euler = (Vector(target) - Vector(at)).to_track_quat('-Z', 'Y').to_euler()
    lamp((-3.2, -2.4, 4.4), (0, 0, .4), 2.2, 205, (1, .98, .955))
    lamp((3.8, -1.6, 2.2), (0, 0, .5), 2.6, 42, (.95, .97, 1))
    lamp((.6, 2.2, 3.6), (0, 0, .6), 1.6, 70)
    return camera

def start():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    setting = bpy.context.scene
    setting.render.engine = 'CYCLES'
    setting.cycles.samples, setting.cycles.use_denoising = (24 if DRAFT else 128), True
    setting.view_settings.view_transform = 'Standard'
    setting.render.image_settings.file_format, setting.render.image_settings.quality = 'WEBP', 84
    gpu = bpy.context.preferences.addons['cycles'].preferences
    try:
        gpu.compute_device_type = 'METAL' if sys.platform == 'darwin' else 'CUDA'; gpu.get_devices()
        for device in gpu.devices: device.use = True
        setting.cycles.device = 'GPU'
    except TypeError: pass
    world = bpy.data.worlds.new('world'); setting.world = world; world.use_nodes = True
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (1, .99, .97, 1)
    world.node_tree.nodes['Background'].inputs['Strength'].default_value = .28
    mask()

def place(item, at=(0, 0, 0), turn=(0, 0, 0), scale=1):
    item.location, item.rotation_euler, item.scale = at, [math.radians(t) for t in turn], (scale,) * 3
    return item

# --- The pictures ---

def figure_ink(): place(figure(), turn=(0, 0, -16)); scene(STONE, look=(0, 0, .47), height=1.5)
def figure_chalk(): place(figure(CHALK, INK), turn=(0, 0, 20)); scene(COAL, look=(0, 0, .47), height=1.5)
def mug_ink(): place(mug(), (-.13, 0, 0), (0, 0, -14)); scene(STONE, look=(0, 0, .43), height=1.9)
def mug_chalk(): place(mug(CHALK, INK), (-.13, 0, 0), (0, 0, -14)); scene(COAL, look=(0, 0, .43), height=1.9)
def notebook_cover(): place(notebook(), turn=(0, 0, -14)); scene(STONE, look=(0, -.02, 0), away=2.2, height=5.0, lens=86)
def notebook_stack():
    for i, (cover, band, printed, turn) in enumerate(((CHALK, INK, INK, 9), (STONE, CHALK, INK, -7), (INK, AMBER, CHALK, 15))): place(notebook(cover, band, printed), (0, 0, i * .168), (0, 0, turn))
    scene(STONE, look=(0, 0, .16), away=4.6, height=3.0)
def tote_front():
    place(tote(), (0, .55, .3), (0, 0, -4))
    peg = lathe([(0, 0), (.035, 0), (.04, .01), (.04, .5)], material(INK, .4)); place(peg, (0, .36, 2.03), (-90, 0, 0))
    scene(STONE, look=(0, .5, 1.17), away=7.4, height=1.3, sweep=.8, lens=104)
def cap_side(): place(cap(), turn=(0, 0, -34)); scene(STONE, look=(-.12, -.1, .31), height=2.1, lens=96)
def beanie_front(): place(beanie(), turn=(0, 0, 12)); scene(COAL, look=(0, 0, .42), height=1.1, lens=98)
def poster_wall(): place(poster(), (0, .66, .865), (84, 0, 0)); scene(STONE, look=(0, .7, .87), away=7.2, height=1.3, sweep=.8, lens=98)
def stickers_all():
    for item, at, turn, s in zip(stickers(), ((-.50, .50, 0), (.50, .56, 0), (-.50, -.30, 0), (.52, -.32, 0), (-.10, -.92, 0)), (-8, 10, 6, -12, -3), (.80, .82, .74, .72, .74)): place(item, at, (0, 0, turn), s)
    scene(COAL, look=(0, -.15, 0), away=1.6, height=6.4, lens=96)
def hero():
    place(figure(), (-.15, -.15, 0), (0, 0, -12), 1.5)
    place(mug(CHALK, INK), (1.45, -.5, 0), (0, 0, -22), .9)
    for i, (cover, band, printed, turn) in enumerate(((INK, AMBER, CHALK, 12), (CHALK, INK, INK, -5))): place(notebook(cover, band, printed), (-1.76, .1, i * .168), (0, 0, turn))
    place(beanie(), (-1.76, .05, .325), (0, 0, 22), .86)
    place(poster(CHALK), (2.45, 1.05, .855), (82, 0, -10))
    place(cap(), (.75, -1.15, 0), (0, 0, 32), .62)
    scene(STONE, (2000, 1000), (.2, 0, .74), away=8.0, height=2.1, lens=54, light=1.4, sweep=3.4)
def journal_1():
    for i in range(6): place(notebook(*((INK, AMBER, CHALK), (CHALK, INK, INK), (STONE, CHALK, INK))[i % 3]), (.04 * math.sin(i * 2), 0, i * .168), (0, 0, 8 * math.sin(i * 1.7)))
    scene(STONE, (1600, 900), (0, 0, .50), away=5.6, height=1.9, lens=76)
def journal_2():
    place(figure(), (-.66, 0, 0), (0, 0, 24)); place(figure(CHALK, INK), (.66, 0, 0), (0, 0, -24)); scene(STONE, (1600, 900), (0, 0, .5), away=5.6, height=1.1, lens=78)
def journal_3():
    for i in range(-3, 4):
        for j in range(-2, 3): place(figure(AMBER if (i, j) == (0, 0) else INK, INK if (i, j) == (0, 0) else CHALK), (i * 1.35 + (j % 2) * .67, j * 1.1, 0), (0, 0, -18 if (i, j) != (0, 0) else 14))
    scene(STONE, (1600, 900), (.1, 0, .3), away=6.4, height=4.0, lens=70)
def journal_4():
    place(mug(), (-.70, 0, 0), (0, 0, 18)); place(mug(CHALK, INK), (.52, .1, 0), (0, 0, -20)); scene(COAL, (1600, 900), (0, 0, .46), away=5.4, height=1.9, lens=74)
def robin(): place(figure(CHALK, INK), turn=(0, 0, -14)); scene(STONE, (800, 800), look=(0, 0, .5), away=4.4, height=1.0, lens=80)

pictures = [figure_ink, figure_chalk, mug_ink, mug_chalk, notebook_cover, notebook_stack, tote_front, cap_side, beanie_front, poster_wall, stickers_all, hero, journal_1, journal_2, journal_3, journal_4, robin]
for picture in pictures:
    name = picture.__name__.replace('_', '-')
    if only and name not in only: continue
    start(); picture()
    bpy.context.scene.render.filepath = os.path.join(os.environ.get('ART_OUT', OUT), f'{name}.webp')
    bpy.ops.render.render(write_still=True)
