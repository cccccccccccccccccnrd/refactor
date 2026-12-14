# The print box: the mount

One printed part, glued flat onto one side of the paper printer, that everything mounts on: the host (a Radxa
ROCK 2F) on the plate, a 7" display on four posts above it, and a tower with four push buttons beside the display.
The top button prints.

```
mount.FCStd       the model, in FreeCAD (1.1): edit it here
build_mount.py    the script that made the first version of mount.FCStd (freecadcmd build_mount.py)
mount.step        for other CAD programs
mount.stl/.3mf    for the slicer (Bambu Studio, OrcaSlicer)
```

Size: 206.9 × 136.3 × 48 mm, one piece, ~150 cm³.

## Editing

The model is parametric. Every size is a named cell in the `Params` spreadsheet (display, board, buttons, posts,
tower, plate), and each feature reads its cells by expression. Change a value, recompute (Ctrl+R), then export the
`Mount` object as STEP, STL or 3MF. The `Reference (not printed)` group shows the display, the board and the
buttons where they go; switch it off before exporting.

The "print" label uses Arial Bold from macOS. On a machine without that font, FreeCAD keeps the label as it is but
can't change its text.

## Parts

| | | |
|---|---|---|
| 1 | Radxa ROCK 2F | the host, on the plate |
| 1 | Waveshare 7inch HDMI LCD (H), 1024 × 600, USB touch | on the four posts, screen out |
| 4 | 12 mm momentary push buttons with wires (Amazon B0B8YWN42L) | through the tower's top, nuts inside |
| 8 | M2.5 heat-set inserts, ~5 mm long, outer Ø 3.5 mm | 4 in the display posts, 4 in the board's standoffs |
| 8 | M2.5 × 6 screws | display and board |
| 8 | female Dupont crimp housings (or jumper wires to cut) | onto the button wires, for the header |
| 1 | short HDMI cable (or flat HDMI with angled ends) | board to display, both ports on the left |
| 1 | micro-USB to USB-A cable | the display's touch (and power) to the board |
| 1 | USB-C power supply, 5 V, 3 A or more | the board; the display draws from it too |
| 1 | USB Wi-Fi stick | the network (see `src/host/README.md`) |
| 1 | microSD card, 16 GB or more | NixOS |
| | glue or VHB tape | the plate onto the printer |

## Printing (Bambu Lab X2D)

- **Material: PETG.** A laser printer warms its sides, and PLA can creep there. ASA works too.
- **Orientation:** plate down, as exported. No supports: the posts and the tower stand straight up, and the
  tower's top bridges 20 mm, which the X2D does cleanly. The openings in its side bridge 20 mm.
- 0.2 mm layers, 4 walls, 20 % infill. The plate fits the 256 mm build plate with room to spare.

## Assembly

1. Press the heat-set inserts into the four tall posts and the four low standoffs (soldering iron, ~230 °C for
   PETG).
2. Flash the microSD card (`src/host/README.md`) and put it in the board.
3. Screw the board onto the low standoffs: USB-A ports down, HDMI and USB-C on the left, the GPIO header on the
   right, towards the tower.
4. Put the buttons through the tower's top from outside. Reach in through the opening beside each one, hold the
   nut and turn the button down onto it. The print button goes in the top hole, above the label. Lead the wires
   out through the same openings and crimp Dupont housings onto them:

   | button | GPIO pin | GND pin |
   |---|---|---|
   | print (top, labelled) | 40 | 39 |
   | 2 | 38 | 34 |
   | 3 | 36 | 30 |
   | 4 | 35 | 25 |

   The buttons are simple switches with no polarity, so it doesn't matter which wire goes where. The pins are
   pulled up inside the board, so no resistors are needed.
5. Connect the display's HDMI to the board's HDMI, and its "Touch" micro-USB to one of the board's USB-A ports.
   Then screw the display onto the tall posts, screen out.
6. Clean the printer's side with isopropyl alcohol, then glue the plate on, its back flat against the printer and
   the USB-A ports pointing down. Leave the printer's own vents and paper path free.
7. Plug the Wi-Fi stick into the other USB-A port, power into USB-C, and press print.

## What's been checked

The board's dimensions, holes and connectors come from Radxa's own 3D model of the board
(`2F_pcba_20240401.stp`). Placed on its standoffs, that model doesn't touch the mount anywhere, and its highest
point (the GPIO header) is 19 mm below the display's back, which leaves room for the button wires' plugs. The
display's size and holes come from Waveshare's drawing. Its thickness (12 mm) is a rough figure: it only sets how
high the tower's top sits. The button sizes come from the listing. Nothing has been printed yet.
