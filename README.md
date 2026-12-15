# refactor — multiplayer zine editor

Make an A7 zine together in your browser. Everyone works on the same pages at once:
write text, drop in images, move things across the fold and watch other people edit.
Flip through the shared booklet in 3D before printing.

## Quick start

With Node.js 20 or newer:

```sh
cd src/editor
npm install
npm start
```

Open [localhost:8040](http://localhost:8040) and enter a name. To edit together, give
people on the same network the server's address, for example `http://192.168.1.20:8040`.
Try it solo by opening a second browser window.

**Anyone who can reach the server can edit by default.** Set `REFACTOR_KEY` before
starting it on a shared network. See [hosting](docs/hosting.md) for access and backups.

## Guides

- [Editing together](src/editor/README.md) — spreads, the cover, shortcuts and live cursors
- [Plugins](docs/plugins.md) — add an element or extend the editor
- [Bots](docs/bots.md) — simulate other editors or script a bot

Built for 40c3. The optional [print box](src/host/README.md) and [printer mount](hw/README.md)
turn one button press into four copies of the zine.
