# The print box: case and buttons

A two-part case that holds the host (a Radxa ROCK 2F) and four push buttons, glued flat onto one side of the paper
printer. The top button prints.

```
mount.py              the parametric model (build123d): change it here, then export again
base.step / .stl      the back plate (glued on), with walls, standoffs for the board and windows for its plugs
cover.step / .stl     the front: four button holes, vents, the "print" and "refactor" labels
refactor-mount.3mf    both parts on one plate, for Bambu Studio
```

Outside size: 98.8 × 82.6 × 36 mm (base 33 mm, cover 3 mm plus a 2 mm rim that sits inside the walls).

## Parts

| | | |
|---|---|---|
| 1 | Radxa ROCK 2F | the host |
| 4 | 12 mm momentary push buttons, normally open, with wires | e.g. Gebildet stainless flat head ([Amazon B0B8YWN42L](https://www.amazon.de/dp/B0B8YWN42L)) |
| 8 | M3 heat-set inserts, ~5 mm long, outer Ø 4.0–4.2 mm | 4 in the standoffs, 4 in the corner posts |
| 4 | M3 × 6 pan head screws | the board |
| 4 | M3 × 8 countersunk screws (ISO 10642 / DIN 7991) | the cover |
| 8 | female Dupont crimp housings (or jumper wires to cut) | onto the button wires, for the header |
| 1 | USB-C power supply, 5 V | the board's power, through the left wall |
| 1 | USB Wi-Fi stick (or USB Ethernet adapter) | the network (see `src/host/README.md`) |
| 1 | microSD card, 16 GB or more | NixOS |
| | glue or VHB tape | the base onto the printer |

## Printing (Bambu Lab X2D)

- **Material: PETG.** A laser printer warms its sides, and PLA can creep there. ASA works too.
- **Base:** back plate down, no supports. The plug windows bridge, which the X2D does cleanly.
- **Cover:** front face down (as it is in the 3MF), no supports. The labels are debossed into the face that lies on
  the plate, so they come out crisp.
- 0.2 mm layers, 4 walls, 20 % infill is plenty. Both parts fit on the plate together (with one nozzle, too).

## Assembly

1. Press the heat-set inserts into the four standoffs and the four corner posts (soldering iron, ~230 °C for PETG).
2. Flash the microSD card (`src/host/README.md`) and put it in the board.
3. Screw the board onto the standoffs, USB-A ports down and towards the lower wall, HDMI and USB-C towards the
   left wall.
4. Mount the buttons in the cover (nut on the inside) and crimp Dupont housings onto their wires. Wire them to the
   40-pin header (see the table in `src/host/README.md`):

   | button | GPIO pin | GND pin |
   |---|---|---|
   | print (top, labelled) | 40 | 39 |
   | 2 | 38 | 34 |
   | 3 | 36 | 30 |
   | 4 | 35 | 25 |

   The buttons are simple switches with no polarity, so it doesn't matter which wire goes where.
5. Close the cover with the four countersunk screws.
6. Clean the printer's side with isopropyl alcohol, then glue the base on, back plate flat against the printer and
   the USB-A ports pointing down. Leave the printer's own vents and paper path free.
7. Plug in the Wi-Fi stick (one USB-A port), power (USB-C on the left), and press print.

## What's been checked

The board's dimensions, holes and connectors are taken from Radxa's own 3D model of the board
(`2F_pcba_20240401.stp`). Placed in the base, the model doesn't touch the base or the cover anywhere. The microSD
slot isn't in that model: its slot in the upper wall comes from Radxa's component placement map, so check it
against the real board before printing. The button nut's clearance (19.6 mm) is an estimate, because the listing
gives no size for it. No case has been printed yet.

Export after changing `mount.py`:

```sh
uv venv && uv pip install build123d
.venv/bin/python mount.py
```
