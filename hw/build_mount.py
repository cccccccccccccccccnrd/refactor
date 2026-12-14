"""Builds mount.FCStd, the refactor print box mount, in FreeCAD, and exports it for printing.

One printed part, glued flat to the side of the paper printer, that everything mounts on:

    plate          glued to the printer, back face flat
    display posts  four tall posts for a Waveshare 7inch HDMI LCD (H), its screen facing out
    board          the host, a Radxa ROCK 2F, on low standoffs on the plate, under the display
    button tower   hollow, beside the display, four 12 mm push buttons through its top, the print button first;
                   an opening beside each button to reach its nut and lead its wires out

The document is parametric: every size is a cell in the Params spreadsheet, and the features read them by
expression. Change a value in FreeCAD, recompute, export. This script only makes the first version:

    /Applications/FreeCAD.app/Contents/Resources/bin/freecadcmd build_mount.py

Coordinates: x right, y up (as it hangs on the printer: the board's USB-A ports point down), z out of the printer.
Millimetres. All screws are M2.5, into heat-set inserts.
"""

import os

import FreeCAD as App
import Part  # noqa: F401  (registers the Part features)
import Mesh

HERE = os.path.dirname(os.path.abspath(__file__)) if '__file__' in globals() else os.getcwd()
FONT = '/System/Library/Fonts/Supplemental/Arial Bold.ttf'

# name: (value, note). The order is the sheet's order.
PARAMS = [
    # the display: Waveshare 7inch HDMI LCD (H), from Waveshare's drawing
    ('DisplayW', 164.90, 'display outline with its mounting ears'),
    ('DisplayH', 124.27, ''),
    ('DisplayHoleX', 156.90, 'hole spacing, centred in the outline'),
    ('DisplayHoleY', 114.96, ''),
    ('DisplayLift', 34.0, "the display's back above the plate: room for the board and its wires"),
    ('DisplayT', 12.0, "the display's own thickness, roughly (the tower's height, the reference)"),
    ('PostR', 4.75, 'display post radius'),
    ('PostFootR', 8.0, 'the cone at the foot of each post'),
    ('PostFootH', 8.0, ''),
    # the board: Radxa ROCK 2F, from Radxa's 3D model
    ('BoardW', 56.0, ''),
    ('BoardH', 65.0, ''),
    ('BoardHoleX0', 3.48, 'its holes from its lower left corner (Ø3.5)'),
    ('BoardHoleX1', 52.48, ''),
    ('BoardHoleY0', 3.46, ''),
    ('BoardHoleY1', 61.46, ''),
    ('BoardStandoff', 6.0, 'room for the pins on its underside (2.25 mm)'),
    ('BoardStandoffR', 3.5, ''),
    ('BoardX', 18.0, "the board's corner, from the display's lower left corner"),
    ('BoardY', 9.0, 'its USB-A ports (3.75 mm overhang) just inside the display'),
    # the buttons: 12 mm stainless momentary push buttons (Amazon B0B8YWN42L): hole 12 mm, panel up to 10 mm,
    # 14 mm head, 10 mm thread + 18 mm body behind the panel
    ('ButtonHole', 12.3, ''),
    ('ButtonPrintY', 108.27, "the buttons' centres, from the display's lower edge: the print button"),
    ('Button2Y', 72.27, ''),
    ('Button3Y', 46.27, ''),
    ('Button4Y', 20.27, ''),
    ('WindowW', 20.0, "an opening in the tower's side beside each button: a hand turns the nut, the wires leave"),
    ('WindowLintel', 3.0, "wall kept above each opening, under the top (so the top prints as a bridge)"),
    # the part
    ('PlateT', 4.0, ''),
    ('Margin', 6.0, 'plate around the display and the tower'),
    ('CornerR', 6.0, "the plate's corners"),
    ('InsertD', 3.6, 'M2.5 heat-set inserts'),
    ('InsertDepth', 5.0, ''),
    ('TowerGap', 6.0, 'between the display and the button tower'),
    ('TowerW', 24.0, 'the nuts (~17 mm across corners) turn inside'),
    ('TowerWall', 2.0, ''),
    ('TowerTop', 3.0, "the buttons' panel (they take up to 10 mm)"),
    ('LabelDepth', 0.6, '"print", debossed'),
    ('LabelSize', 4.5, ''),
]
# derived, as formulas
DERIVED = [
    ('PlateW', '=Margin + DisplayW + TowerGap + TowerW + Margin', 'the plate'),
    ('PlateH', '=Margin + DisplayH + Margin', ''),
    ('TowerX', '=Margin + DisplayW + TowerGap', ''),
    ('TowerH', '=DisplayLift + DisplayT - 2', "the tower's top, a little below the display's front"),
    ('ButtonX', '=TowerX + TowerW / 2', ''),
]

doc = App.newDocument('mount')
sheet = doc.addObject('Spreadsheet::Sheet', 'Params')
sheet.set('A1', 'name'); sheet.set('B1', 'value'); sheet.set('C1', 'note')
for row, (name, value, note) in enumerate(PARAMS + DERIVED, start=2):
    sheet.set(f'A{row}', name)
    sheet.set(f'B{row}', str(value))
    sheet.set(f'C{row}', note)
    sheet.setAlias(f'B{row}', name)
doc.recompute()

P = 'Params.'


def expr(obj, prop, formula):
    """Bind a property to a formula over the sheet's names (written without the Params. prefix)."""
    import re
    names = [n for n, *_ in PARAMS + DERIVED]
    f = re.sub(r'\b(' + '|'.join(sorted(names, key=len, reverse=True)) + r')\b', lambda m: P + m.group(1), formula)
    obj.setExpression(prop, f)


def box(name, x, y, z, l, w, h):
    o = doc.addObject('Part::Box', name)
    for prop, f in (('Length', l), ('Width', w), ('Height', h), ('Placement.Base.x', x), ('Placement.Base.y', y),
                    ('Placement.Base.z', z)):
        expr(o, prop, f)
    return o


def cyl(name, x, y, z, r, h):
    o = doc.addObject('Part::Cylinder', name)
    for prop, f in (('Radius', r), ('Height', h), ('Placement.Base.x', x), ('Placement.Base.y', y), ('Placement.Base.z', z)):
        expr(o, prop, f)
    return o


def cone(name, x, y, z, r1, r2, h):
    o = doc.addObject('Part::Cone', name)
    for prop, f in (('Radius1', r1), ('Radius2', r2), ('Height', h), ('Placement.Base.x', x), ('Placement.Base.y', y),
                    ('Placement.Base.z', z)):
        expr(o, prop, f)
    return o


def fuse(name, objs):
    o = doc.addObject('Part::MultiFuse', name)
    o.Shapes = objs
    o.Refine = True
    for s in objs:
        s.Visibility = False
    return o


def group(name, objs):
    g = doc.addObject('App::DocumentObjectGroup', name)
    for o in objs:
        g.addObject(o)
    return g


solid, holes = [], []

# --- the plate: a rounded rectangle (two boxes and four corner cylinders)
plate = [
    box('PlateLong', 'CornerR', '0', '0', 'PlateW - 2 * CornerR', 'PlateH', 'PlateT'),
    box('PlateWide', '0', 'CornerR', '0', 'PlateW', 'PlateH - 2 * CornerR', 'PlateT'),
]
for i, (x, y) in enumerate((('CornerR', 'CornerR'), ('PlateW - CornerR', 'CornerR'),
                            ('CornerR', 'PlateH - CornerR'), ('PlateW - CornerR', 'PlateH - CornerR'))):
    plate.append(cyl(f'PlateCorner{i + 1}', x, y, '0', 'CornerR', 'PlateT'))
solid += plate

# --- the display's posts, with inserts on top
display_holes = []
for i, (sx, sy) in enumerate(((-1, -1), (1, -1), (-1, 1), (1, 1))):
    x = f'Margin + DisplayW / 2 {"+" if sx > 0 else "-"} DisplayHoleX / 2'
    y = f'Margin + DisplayH / 2 {"+" if sy > 0 else "-"} DisplayHoleY / 2'
    display_holes.append((x, y))
    solid.append(cone(f'PostFoot{i + 1}', x, y, 'PlateT', 'PostFootR', 'PostR', 'PostFootH'))
    solid.append(cyl(f'Post{i + 1}', x, y, 'PlateT', 'PostR', 'DisplayLift'))
    holes.append(cyl(f'PostInsert{i + 1}', x, y, 'PlateT + DisplayLift - InsertDepth', 'InsertD / 2', 'InsertDepth + 1'))

# --- the board's standoffs, with inserts
for i, (hx, hy) in enumerate((('BoardHoleX0', 'BoardHoleY0'), ('BoardHoleX1', 'BoardHoleY0'),
                              ('BoardHoleX0', 'BoardHoleY1'), ('BoardHoleX1', 'BoardHoleY1'))):
    x, y = f'Margin + BoardX + {hx}', f'Margin + BoardY + {hy}'
    solid.append(cyl(f'Standoff{i + 1}', x, y, 'PlateT', 'BoardStandoffR', 'BoardStandoff'))
    holes.append(cyl(f'StandoffInsert{i + 1}', x, y, 'PlateT + BoardStandoff - InsertDepth', 'InsertD / 2', 'InsertDepth + 1'))

# --- the button tower: hollow, buttons through the top, an opening beside each (nut, wires)
solid.append(box('Tower', 'TowerX', 'Margin', 'PlateT', 'TowerW', 'DisplayH', 'TowerH'))
holes.append(box('TowerInside', 'TowerX + TowerWall', 'Margin + TowerWall', 'PlateT',
                 'TowerW - 2 * TowerWall', 'DisplayH - 2 * TowerWall', 'TowerH - TowerTop'))
for name, y in (('Print', 'ButtonPrintY'), ('2', 'Button2Y'), ('3', 'Button3Y'), ('4', 'Button4Y')):
    holes.append(cyl(f'ButtonHole{name}', 'ButtonX', f'Margin + {y}', 'PlateT', 'ButtonHole / 2', 'TowerH + 1'))
    holes.append(box(f'Window{name}', 'TowerX - 1', f'Margin + {y} - WindowW / 2', 'PlateT + 3',
                     'TowerWall + 2', 'WindowW', 'TowerH - TowerTop - WindowLintel - 3'))

# --- "print", debossed under the print button
label = None
try:
    import Draft
    ss = Draft.make_shapestring(String='print', FontFile=FONT, Size=4.5, Tracking=0)
    ss.Label = 'PrintText'
    expr(ss, 'Size', 'LabelSize')
    doc.recompute()
    ext = doc.addObject('Part::Extrusion', 'PrintLabel')
    ext.Base = ss
    ext.DirMode = 'Custom'
    ext.Dir = App.Vector(0, 0, 1)
    ext.Solid = True
    expr(ext, 'LengthFwd', 'LabelDepth + 1')
    doc.recompute()
    # centre it under the print button (the text's own size, measured once)
    bb = ss.Shape.BoundBox
    expr(ss, 'Placement.Base.x', f'ButtonX - {bb.XLength / 2 + bb.XMin:.3f}')
    expr(ss, 'Placement.Base.y', f'Margin + ButtonPrintY - ButtonHole / 2 - 3.5 - {bb.YLength:.3f}')
    expr(ss, 'Placement.Base.z', 'PlateT + TowerH - LabelDepth')
    ss.Visibility = False
    holes.append(ext)
    label = ext
except Exception as e:  # no font, no label: the part is the same otherwise
    print('no label:', e)

doc.recompute()
body = fuse('Solid', solid)
cut_away = fuse('CutAway', holes)
mount = doc.addObject('Part::Cut', 'Mount')
mount.Base = body
mount.Tool = cut_away
mount.Refine = True
body.Visibility = cut_away.Visibility = False

# --- reference, not printed: the display, the board, the buttons where they go
ref = []
d = box('RefDisplay', 'Margin', 'Margin', 'PlateT + DisplayLift', 'DisplayW', 'DisplayH', 'DisplayT')
b = box('RefBoard', 'Margin + BoardX', 'Margin + BoardY', 'PlateT + BoardStandoff', 'BoardW', 'BoardH', '1.2')
hdr = box('RefBoardHeader', 'Margin + BoardX + 49.98', 'Margin + BoardY + 7.07', 'PlateT + BoardStandoff + 1.2', '5.08',
          '50.8', '8.5')
ref += [d, b, hdr]
for name, y in (('Print', 'ButtonPrintY'), ('2', 'Button2Y'), ('3', 'Button3Y'), ('4', 'Button4Y')):
    head = cyl(f'RefButtonHead{name}', 'ButtonX', f'Margin + {y}', 'PlateT + TowerH', '7', '2.5')
    bodyc = cyl(f'RefButtonBody{name}', 'ButtonX', f'Margin + {y}', 'PlateT + TowerH - 28', '6', '28')
    ref += [head, bodyc]
group('Reference (not printed)', ref)
group('Features', solid + holes + [body, cut_away])

doc.recompute()
bad = [o.Name for o in doc.Objects if 'Invalid' in o.State or 'Error' in o.State]
assert not bad, f'features failed: {bad}'

shape = mount.Shape
bb = shape.BoundBox
print(f'mount {bb.XLength:.1f} × {bb.YLength:.1f} × {bb.ZLength:.1f} mm, {shape.Volume / 1000:.1f} cm³, '
      f'valid={shape.isValid()}, solids={len(shape.Solids)}, label={"yes" if label else "no"}')

doc.saveAs(os.path.join(HERE, 'mount.FCStd'))
shape.exportStep(os.path.join(HERE, 'mount.step'))
Mesh.export([mount], os.path.join(HERE, 'mount.stl'))
Mesh.export([mount], os.path.join(HERE, 'mount.3mf'))
print('wrote mount.FCStd, mount.step, mount.stl, mount.3mf')
