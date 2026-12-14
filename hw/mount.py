"""refactor print box: a two-part box, glued flat to one side of the paper printer, that holds the host
(a Radxa ROCK 2F) and four 12 mm push buttons, one of them the print button.

    base    the back plate (glued to the printer) with walls, four standoffs for the board and four screw posts
    cover   the front: the buttons, vents, the "print" label; held by four M3 countersunk screws

Built with build123d (https://github.com/gumyr/build123d). Every number is in millimetres.

    uv venv && uv pip install build123d
    .venv/bin/python mount.py              # writes base.step/.stl, cover.step/.stl and refactor-mount.3mf

Coordinates: x right, y up (as the box hangs on the printer: the USB-A ports point down), z out of the printer.
The board is laid in as in Radxa's own 3D model (2F_pcba_20240401.stp): x along its 56 mm side, y along 65 mm.
"""

from pathlib import Path

from build123d import (
    Align, Axis, Box, BuildPart, BuildSketch, Cylinder, Locations, Mesher, Mode, Plane, RectangleRounded, Text,
    export_step, export_stl, extrude,
)

OUT = Path(__file__).parent

# --- the board: Radxa ROCK 2F (from its STEP model)
BOARD = (56.0, 65.0)  # x, y
BOARD_T = 1.2
BOARD_HOLES = [(3.48, 3.46), (52.48, 3.46), (3.48, 61.46), (52.48, 61.46)]  # Ø3.5, the Raspberry Pi pattern
USB_A_OVERHANG = 3.75  # the two USB-A ports stick out below the board's lower edge
# ports, in board coordinates: (from, to) along the edge, and their shell's height above the board's underside
USB_A = [(13.2, 29.0), (32.0, 47.8)]  # x, on the lower edge
USB_A_Z = (1.2, 8.25)
HDMI = (25.47, 40.47)  # y, on the left edge
HDMI_Z = (-1.1, 7.18)
USB_C = (49.32, 58.26)  # y, on the left edge: the power input
USB_C_Z = (1.2, 4.36)
UNDERSIDE = 2.25  # the USB-A pins below the board
SD = (22.0, 35.0)  # x: the microSD slot, on the underside at the upper edge (see base)

# --- the buttons: Gebildet 12 mm stainless momentary push buttons (Amazon B0B8YWN42L), M12 thread, nut inside
BUTTON_HOLE = 12.3
BUTTON_NUT = 19.6  # across corners: the nut must turn freely
BUTTON_DEPTH = 24.0  # what a button takes behind the panel, with its wires

# --- the box
WALL = 2.4
FLOOR = 3.0  # the back plate: the side that is glued on
DEPTH = 30.0  # inside, from the back plate to the cover
COVER = 3.0
CORNER_R = 5.0
STANDOFF = 6.0  # under the board: room for the pins on its underside
STANDOFF_D = 7.0
INSERT_D, INSERT_DEPTH = 4.0, 5.5  # M3 heat-set inserts (standoffs and screw posts)
POST_R = 4.0
POST_IN = 1.6  # a screw post's centre, in from the inner corner (mostly inside the wall)
PORT_PAD = 2.0  # around a port's shell, so the plug's overmould fits through the wall

# inside: the board 6 mm from the left wall (plugs reach in through windows), the USB-A faces 3 mm from the lower
# wall, then a gap for the header's wires and a column of buttons on the right
BOARD_X = 6.0
BOARD_Y = 3.0 + USB_A_OVERHANG
GAP = 8.0
COLUMN = 22.0
INNER = (BOARD_X + BOARD[0] + GAP + COLUMN + 2.0, BOARD_Y + BOARD[1] + 6.0)
OUTER = (INNER[0] + 2 * WALL, INNER[1] + 2 * WALL)
assert DEPTH >= BUTTON_DEPTH + 4, 'the buttons need the room behind the cover'

# the buttons: the print button on top, apart from the other three
BUTTON_X = BOARD_X + BOARD[0] + GAP + COLUMN / 2
BUTTONS = {'print': 66.0, 'b2': 45.0, 'b3': 28.5, 'b4': 12.0}  # y, inside

BOARD_Z = FLOOR + STANDOFF  # the board's underside


def inside(x, y):
    """A point inside the box (from the inner lower-left corner) in box coordinates (from the outer corner)."""
    return (WALL + x, WALL + y)


def on_board(x, y):
    return inside(BOARD_X + x, BOARD_Y + y)


POSTS = [inside(x, y) for x in (POST_IN, INNER[0] - POST_IN) for y in (POST_IN, INNER[1] - POST_IN)]


def base():
    with BuildPart() as p:
        # the shell: a rounded box, hollowed out above the back plate
        with BuildSketch():
            RectangleRounded(OUTER[0], OUTER[1], CORNER_R, align=(Align.MIN, Align.MIN))
        extrude(amount=FLOOR + DEPTH)
        with BuildSketch(Plane.XY.offset(FLOOR)):
            with Locations((WALL, WALL)):
                RectangleRounded(INNER[0], INNER[1], CORNER_R - WALL, align=(Align.MIN, Align.MIN))
        extrude(amount=DEPTH, mode=Mode.SUBTRACT)

        # the cover's screw posts, in the corners (merged into the walls), with inserts from the top
        with Locations(*[(x, y, FLOOR) for x, y in POSTS]):
            Cylinder(POST_R, DEPTH, align=(Align.CENTER, Align.CENTER, Align.MIN))
        with Locations(*[(x, y, FLOOR + DEPTH) for x, y in POSTS]):
            Cylinder(INSERT_D / 2, INSERT_DEPTH, align=(Align.CENTER, Align.CENTER, Align.MAX), mode=Mode.SUBTRACT)

        # the board's standoffs, with inserts
        holes = [on_board(x, y) for x, y in BOARD_HOLES]
        with Locations(*[(x, y, FLOOR) for x, y in holes]):
            Cylinder(STANDOFF_D / 2, STANDOFF, align=(Align.CENTER, Align.CENTER, Align.MIN))
        with Locations(*[(x, y, BOARD_Z) for x, y in holes]):
            Cylinder(INSERT_D / 2, INSERT_DEPTH, align=(Align.CENTER, Align.CENTER, Align.MAX), mode=Mode.SUBTRACT)

        # windows for the plugs. The lower wall: both USB-A ports in one window
        def window_x(x0, x1, z0, z1):  # in the lower wall (y = 0)
            with Locations((x0, -1, z0)):
                Box(x1 - x0, WALL + 2, z1 - z0, align=(Align.MIN, Align.MIN, Align.MIN), mode=Mode.SUBTRACT)

        def window_y(y0, y1, z0, z1):  # in the left wall (x = 0)
            with Locations((-1, y0, z0)):
                Box(WALL + 2, y1 - y0, z1 - z0, align=(Align.MIN, Align.MIN, Align.MIN), mode=Mode.SUBTRACT)

        x0 = on_board(USB_A[0][0], 0)[0] - PORT_PAD
        x1 = on_board(USB_A[-1][1], 0)[0] + PORT_PAD
        window_x(x0, x1, BOARD_Z + USB_A_Z[0] - PORT_PAD - 1, BOARD_Z + USB_A_Z[1] + PORT_PAD + 1)
        # the left wall: HDMI and USB-C (power)
        for (y0, y1), (z0, z1), pad in ((HDMI, HDMI_Z, 4.0), (USB_C, USB_C_Z, 2.0)):
            a, b = on_board(0, y0)[1] - pad, on_board(0, y1)[1] + pad
            zc = BOARD_Z + (z0 + z1) / 2
            h = (z1 - z0) + 2 * pad + (2 if pad > 2 else 3)
            window_y(a, b, max(FLOOR + 1, zc - h / 2), zc + h / 2)
        # the microSD card, under the board at its upper edge. Not in Radxa's 3D model: placed from the component
        # placement map (bottom side), so check it against the board. A slot to reach the card with tweezers.
        sx0, sx1 = on_board(SD[0], 0)[0], on_board(SD[1], 0)[0]
        with Locations((sx0, OUTER[1] - WALL - 1, BOARD_Z - 3.0)):
            Box(sx1 - sx0, WALL + 2, 3.5, align=(Align.MIN, Align.MIN, Align.MIN), mode=Mode.SUBTRACT)
    return p.part


def cover():
    """Modelled where it sits on the base (its front at z = COVER, the rim below z = 0); then turned over for
    printing, front face down on the plate (see printable)."""
    with BuildPart() as p:
        with BuildSketch():
            RectangleRounded(OUTER[0], OUTER[1], CORNER_R, align=(Align.MIN, Align.MIN))
        extrude(amount=COVER)
        # a rim that sits just inside the walls, so the cover centres itself
        clear = 0.25
        with BuildSketch(Plane.XY):
            with Locations((WALL + clear, WALL + clear)):
                RectangleRounded(INNER[0] - 2 * clear, INNER[1] - 2 * clear, CORNER_R - WALL - clear,
                                 align=(Align.MIN, Align.MIN))
            with Locations((WALL + clear + 1.6, WALL + clear + 1.6)):
                RectangleRounded(INNER[0] - 2 * clear - 3.2, INNER[1] - 2 * clear - 3.2,
                                 max(0.5, CORNER_R - WALL - clear - 1.6), align=(Align.MIN, Align.MIN), mode=Mode.SUBTRACT)
        extrude(amount=-2.0)
        # the rim gives way to the screw posts
        with Locations(*[(x, y, 0) for x, y in POSTS]):
            Cylinder(POST_R + 0.4, 2.0, align=(Align.CENTER, Align.CENTER, Align.MAX), mode=Mode.SUBTRACT)
        # the buttons
        with Locations(*[inside(BUTTON_X, y) for y in BUTTONS.values()]):
            Cylinder(BUTTON_HOLE / 2, COVER, align=(Align.CENTER, Align.CENTER, Align.MIN), mode=Mode.SUBTRACT)
        # countersunk M3 screws into the posts' inserts, the heads flush with the front
        with Locations(*[(x, y, 0) for x, y in POSTS]):
            Cylinder(1.7, COVER, align=(Align.CENTER, Align.CENTER, Align.MIN), mode=Mode.SUBTRACT)
        with Locations(*[(x, y, COVER) for x, y in POSTS]):
            Cylinder(3.3, 1.7, align=(Align.CENTER, Align.CENTER, Align.MAX), mode=Mode.SUBTRACT)
        # vents over the board (the SoC is in its middle), slots along y
        vx0, _ = on_board(13, 0)
        for i in range(7):
            with Locations((vx0 + i * 5.0, on_board(0, 34)[1], 0)):
                Box(2.0, 34.0, COVER, align=(Align.CENTER, Align.CENTER, Align.MIN), mode=Mode.SUBTRACT)
        # labels, debossed 0.6 mm into the front: "print" under the print button, "refactor" below the vents
        px, py = inside(BUTTON_X, BUTTONS['print'])
        with BuildSketch(Plane.XY.offset(COVER)):
            with Locations((px, py - 11.0)):
                Text('print', font_size=4.5, align=(Align.CENTER, Align.CENTER))
            with Locations((on_board(BOARD[0] / 2, 0)[0], on_board(0, 10)[1])):
                Text('refactor', font_size=7.0, align=(Align.CENTER, Align.CENTER))
        extrude(amount=-0.6, mode=Mode.SUBTRACT)
    return p.part


def printable(part):
    """The cover turned over, front face down, back at the origin."""
    turned = part.rotate(Axis.Y, 180)
    bb = turned.bounding_box()
    return turned.translate((-bb.min.X, -bb.min.Y, -bb.min.Z))


if __name__ == '__main__':
    b, c = base(), printable(cover())
    export_step(b, str(OUT / 'base.step'))
    export_step(c, str(OUT / 'cover.step'))
    export_stl(b, str(OUT / 'base.stl'))
    export_stl(c, str(OUT / 'cover.stl'))
    # both on one plate for Bambu Studio, side by side
    m = Mesher()
    m.add_shape(b, part_number='base')
    m.add_shape(c.translate((OUTER[0] + 10, 0, 0)), part_number='cover')
    m.write(str(OUT / 'refactor-mount.3mf'))
    bb = b.bounding_box()
    print(f'base  {bb.size.X:.1f} × {bb.size.Y:.1f} × {bb.size.Z:.1f} mm, {b.volume / 1000:.1f} cm³')
    bb = c.bounding_box()
    print(f'cover {bb.size.X:.1f} × {bb.size.Y:.1f} × {bb.size.Z:.1f} mm, {c.volume / 1000:.1f} cm³')
