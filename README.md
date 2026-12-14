# refactor

A multiplayer zine editor for 40c3, and the box that prints the zine.

Everyone edits the same zine live in a browser. The print box is a small computer glued to the side of the paper
printer: it serves the editor, and one press on its print button renders the zine as it is right then and prints it,
four A7 zines per A4 sheet set, ready to cut, fold and staple.

```
src/editor/   the editor: Node server and browser client, no build step (see src/editor/README.md)
src/host/     the print box's operating system: NixOS for a Radxa ROCK 2F, as a flake (see src/host/README.md)
hw/           the box itself: a 3D-printed case with the print button, glued to the printer (see hw/README.md)
```

## Quick start

```sh
cd src/editor
npm install
npm start            # → http://localhost:8040
```

## The print box

- **Host:** a [Radxa ROCK 2F](https://radxa.com/products/rock2/2f/) running NixOS, booted from a microSD card. It
  serves the editor publicly on ports 80 and 443 (HTTPS once it has a domain) through Caddy.
- **Buttons:** four 12 mm push buttons on the case's cover, wired to the board's GPIO header. The top one prints.
- **Printer:** any network printer with IPP Everywhere that prints A4 double-sided (the editor was made for an
  HP LaserJet Pro 3002dw).
- **Case:** printed on a Bambu Lab X2D in two parts, a base glued to the printer's side and a cover with the buttons.
