# refactor — multiplayer A7 zine editor

Built for making a zine together at 40c3. One small computer runs the server and is
connected to a printer. Everyone on the network opens it in a browser (laptop or phone),
and edits the same pages live.

- **A7 pages** (74 × 105 mm). All positions are real millimetres, so the print is exactly what you see. Zines saved as A6 by an older version are scaled to A7 when the server starts (the A6 file is kept as `<id>.json.a6.bak`).
- **Spreads**: pages always come in pairs and are edited side by side. The first spread (pages 1 and 2) is the cover.
  Spreads are added, duplicated, reordered and deleted as a whole; the cover can't be deleted.
- **Text and images**: add from the toolbar, drag images in or paste them from the clipboard, double-click to edit.
  Move, resize (shift = keep ratio), rotate, snap to edges, margins and other elements (alt turns snapping off).
- **Multiplayer**: live cursors, everyone's selections, live typing, and a lock while someone edits a text box.
  Edits made while offline are sent once the connection is back.
- **Printing** happens only on the print box, with its hardware button: headless Chromium renders the zine to a PDF with the
  same code as the editor, then the PDF goes to CUPS (`lp`). Browsers can't print; everyone sees a note when it happens.
- **A 5 mm no-print border on every page**: the HP LaserJet Pro 3002dw can't print the outer ~4.2 mm of a sheet, and each of the four copies meets the sheet edge on different sides, so every page gets the same white border (shown as a veil in the editor). Change `--no-print` in `public/page.css` for another printer.
- **The cover takes two.** Nothing on the cover (pages 1 and 2) can be added, changed, moved or removed by one person alone. A drag onto, on or off the cover stays only when someone else is dragging on the cover at the same moment; otherwise it goes back. The server refuses cover changes from anyone not dragging when nobody else is on the cover.
- **Colophon on the back of the cover** (page 2): the print's unix time, its number (counted in `data/print-count.json`) and the software build (`package.json` version plus a hash of the code).
- **Four zines per print**: the pages are laid out on A4 as a stapled booklet, printed double-sided, flipped on the long edge: each spread four times per side, turned sideways in the quarters, cut across and down the middle.
  Cut the stack across the middle, fold each half, staple: one zine to keep, one to give away. The panel shows
  how, with the zine's real page numbers.
- **The panel** (the panel button in the toolbar, or `/#panel`): floats over the pages; click beside it or press Esc
  to close. What a print takes (with the cutting steps and the printer), who is here and what they're doing (click to
  jump there), live activity, and your own settings: name, cursors, snapping, nudge step, margins, other people's
  cursors and tags, animations, when the toolbar folds away.
- **Cursor themes**: in the panel, pick any set from the [rw-designer.com cursor library](https://www.rw-designer.com/cursor-library)
  (browse the newest or search). The print box downloads it once, converts its .cur/.ani files to PNG and serves
  them itself. Everyone sees your arrow on the pages, so everyone can have different cursors.
- **Undo** with ⌘Z / Ctrl+Z, redo with ⇧⌘Z / Ctrl+Y. Everyone undoes only their own changes, and an undo is sent
  like any other edit, so all screens stay the same.
- **Plugins**: a folder in `plugins/` with a `client.js` and/or `server.js`, hot-reloaded while people are working.
  Text, images, shapes and fonts are written as plugins too.

```
npm install
npm start            # → http://localhost:8040
```

Needs Node ≥ 20. Its only dependency is `ws`, and there is no build step.

## Configuration (environment variables)

| var | default | |
|---|---|---|
| `PORT` | `8040` | |
| `HOST` | `0.0.0.0` | |
| `DATA_DIR` | `./data` | zines (JSON), uploads, rendered PDFs |
| `REFACTOR_KEY` | – | if set, people must open `/?key=…` once (it is then kept in a cookie). **Use this on congress wifi.** (`ZINE_KEY` still works too.) |
| `HUB_CLIENT_ID` | – | sign in with the 40C3 Hub instead (see below). Replaces the key. |
| `HUB_CLIENT_SECRET` | – | only for a confidential Hub client; public clients use PKCE alone |
| `HUB_REDIRECT_URI` | from the request | the callback registered at the Hub, e.g. `http://refactor.local:8040/auth/callback` |
| `SIM_ADMIN` | `cnrd` | who gets the Start simulation button (a Hub username when Hub sign-in is on) |
| `PRINTER` | – | CUPS printer name. Printing is disabled until this (or `PRINT=1`) is set; without it you only get PDFs. |
| `PRINT` | – | `1` = print to the CUPS default printer |
| `PRINT_LAYOUT` | `booklet` | `booklet`: A4 double-sided, four zines per print (pages padded to a multiple of 4 with blanks at the end). `a6`: one page per sheet, at the page size |
| `LP_OPTIONS` | booklet: `-o media=A4 -o sides=two-sided-long-edge -o print-scaling=none`, a6: `-o media=A6` | extra `lp` arguments |
| `CHROME_PATH` | auto | chromium / chrome binary for rendering PDFs |

## Sign in with the 40C3 Hub

With `HUB_CLIENT_ID` set, everyone signs in with their [Hub](https://events.ccc.de/congress/2026/hub/) account
(OpenID Connect, authorization code with PKCE). Their editor name is their Hub username and the server enforces it,
so nobody can pose as someone else, and the admin check for the simulation means something. The print box itself
(requests from localhost, including its bots) needs no sign-in.

1. An assembly creates an OIDC client in the Hub backoffice: scopes `openid profile`, redirect URI
   `http://<how people open refactor>/auth/callback`, e.g. `http://lilnet:8040/auth/callback`.
2. Start the server with `HUB_CLIENT_ID=…` (and `HUB_CLIENT_SECRET=…` for a confidential client). On lilnet, put
   them in `/srv/refactor/refactor.env`; `deploy/lilnet.sh` passes that file to the container.

The server only asks the Hub who someone is (its userinfo endpoint), keeps its own session cookie for 14 days
(`data/sessions.json`) and doesn't store Hub tokens. Sign out from the panel.

## Setting up the print box

The print box is a Radxa ROCK 2F running NixOS: `src/host/` in this repository has its whole configuration (the
editor as a service behind Caddy on ports 80 and 443, CUPS, the buttons), and `hw/` the case that holds it on the
printer. On any other Linux box:

```sh
sudo apt install nodejs npm chromium cups
# add the printer in the CUPS web UI (http://localhost:631) or with lpadmin, then:
lpstat -p                                       # → name for PRINTER
git clone https://github.com/cccccccccccccccccnrd/refactor && cd refactor/src/editor && npm install
sudo cp deploy/refactor.service /etc/systemd/system/ && sudo systemctl enable --now refactor
```

Check `lpoptions -p <printer> -l` for your printer's paper names (`A6`, `a6`, `Custom.105x148mm`, …)
and put the right one in `LP_OPTIONS`. The default booklet layout needs a duplex printer that flips on the long edge;
print one test sheet and check that page 2 lands behind page 1.

Printed PDFs are kept in `data/prints/`. Jobs run one at a time.

### The print button

Printing is started on the box only: browsers on the network get a 403 from `/api/print`, which answers local
requests only (behind a reverse proxy, a request the proxy passed on doesn't count as local). The button is
anything Linux sees as an input device: on the print box, the case's buttons on the GPIO header (a `gpio-keys`
device, see `src/host/README.md`); elsewhere a one-key USB keyboard, a foot pedal, or an arcade button on a USB
encoder. Point the server at it:

| var | | |
|---|---|---|
| `BUTTON_DEVICE` | – | e.g. `/dev/input/by-id/usb-…-event-kbd` (stable across reboots) |
| `BUTTON_KEY` | any key | only this key code prints; start with `BUTTON_DEBUG=1` and press it to see its code |
| `PRINT_COPIES` | `1` | sheet sets per press (each set makes four zines in the booklet layout) |

One press prints the whole zine; presses within 3 s are ignored. The server user needs read access to the
device (the `input` group; `src/host` does this). Unplugging and replugging the button is fine. Without a button,
`npm run print` on the box does the same.

### Stand-in host: lilnet

Until the ROCK 2F runs, lilnet plays the print box: `deploy/lilnet.sh` ships the working copy, builds the `Dockerfile`
there and runs it (host network, port 8040, data in `/srv/refactor/data`). Open http://lilnet:8040 over Tailscale.
`deploy/lilnet.sh --data` also copies the local zine over. Print there with
`ssh lilnet curl -s -X POST localhost:8040/api/print`
(lilnet has no printer, so this renders the PDF only). A button on lilnet needs `--device /dev/input/…` on `docker run`.

## Simulation mode

To try the multiplayer UI without other people, let a few bots join:

```sh
npm run sim                                    # 3 bots on http://localhost:8040
npm run sim -- --bots 5 --minutes 10           # 5 bots, gone after 10 minutes
npm run sim -- --url http://lilnet:8040        # on another host (add --key if it has one)
npm run sim -- --clean                         # only remove leftovers of an earlier run
```

The admin (whoever is named `cnrd` in the editor, or `SIM_ADMIN`) also gets a **Start simulation** button in the
panel's activity list: the server runs 4 bots itself, and **Stop simulation** sends them home after they tidy up.
The name is the only check, so it keeps honest people out, not determined ones.

Every bot gets a personality (writer, designer, editor or lurker) that decides what it likes to do: type and
retype text (with typos), place shapes and dithered pictures, restyle, duplicate, layer, drag things across the
fold, add spreads and lay them out, move its spreads around, delete them, or follow people around. Most bots use
one of the cursor themes already on the server, so mixed cursors show up. Unless you pass
`--steady`, a bot now and then leaves and another arrives. `--speed 2` runs everything twice as fast and
`--verbose` prints what each bot does.

They can point at, select and follow anything and anyone, but they only change what bots made (elements marked
`by: "bot …"`, pages with ids starting `bot-`), and they remove it when they leave (Ctrl-C or `--minutes`). A bot
spread is only removed while nothing but bot elements is on it, so a spread a person has worked on stays. If a run
is killed hard, the next run, or `--clean`, removes the leftovers.

## Data

Every zine is one JSON file in `data/zines/<id>.json`. It is written atomically a moment after each change,
so back it up with `cp`. Uploaded images go to `data/uploads/`. The browser shrinks them to at most 2400 px first,
so phone photos don't fill the SD card. There is one zine: everyone who opens the editor works on the same one.
Cursor themes are kept in `data/cursors/<set>/` (PNGs plus `manifest.json` with author and license), the print
log in `data/prints.json`.

## Plugins

```
plugins/
  my-plugin/
    client.js     # runs in every browser and in the print renderer
    style.css     # optional, loaded with client.js
    server.js     # optional, runs in the Node server
    plugin.json   # optional: { "description": "…", "enabled": false }
```

Folders starting with `_` are ignored. `plugins/_example` is a template:
`cp -r plugins/_example plugins/stamp` and it appears in everyone's browser within a second
(editors reload automatically when nobody is in the middle of typing or dragging).

### client.js

```js
export default function (zine) {
  zine.registerElement('sticker', {
    label: 'Sticker', icon: '★',
    create: ({ at }) => ({ w: 30, h: 30, props: { emoji: '🦄' } }),     // defaults for new elements
    render(node, el, ctx) { node.textContent = el.props.emoji; node.style.fontSize = `${el.h * 0.8}mm`; },
    fields: [{ key: 'emoji', label: 'emoji', type: 'text' }],           // inspector: text textarea number range color select checkbox font
    // optional: edit(node, el, ctx) { …; ctx.commit({ …props }); ctx.done(); return cleanup }
    // optional: inspector(container, el, { update }) for custom UI, keepAspect: true, toolbar: false
    // optional: add(zine) to replace the toolbar button behaviour (e.g. open a file picker first)
  });

  zine.addTool({ label: 'Shuffle', run: () => { /* … */ } });
  zine.addDropHandler((dataTransfer, atMm) => false /* return true if handled */);
  zine.registerFont('Comic', "'Comic Neue', cursive");
  zine.on('op', (op, { local }) => {});            // also: select, page, peers, inspector, ready, plugin:<name>
}
```

`render` must only use `el` (its `props`, `w`, `h`) so that it looks the same on paper. It also runs in
print mode, where `zine.mode === 'print'` and the editor-only functions do nothing.

Editor helpers: `zine.state`, `zine.currentPage()`, `zine.selection()`, `zine.select(id)`, `zine.goToPage(id)`,
`zine.add(type, { x, y, w, h, at, props })`, `zine.update(id, patch, { throttle })`, `zine.remove(id)`,
`zine.op(rawOp)`, `zine.upload(file)` → `{ url, w, h }`, `zine.pickFiles()`, `zine.toast(msg)`, `zine.user`,
`zine.peers()`, `zine.send(pluginName, data)`, `zine.h(tag, attrs, ...children)`.
`window.zine` is the same object, so you can try things in the devtools console.

### server.js

```js
export default function (api) {
  api.on('op', (zineId, op, meta) => {});           // after every change
  api.on('message', (zineId, data, client) => {});  // from zine.send('<plugin>', data)
  api.on('beforePrint', (job) => job);              // job.copies, job.lpArgs, job.printer, job.pages
  api.on('afterPdf', (job) => job);                 // job.pdf = path; replace it, e.g. imposition for A4
  api.route('GET', '/stats', (req, res, url) => {}); // → /api/p/<plugin>/stats
  api.apply(zineId, op);                             // change a zine as the server
  api.broadcast(zineId, data);                       // → zine.on('plugin:<plugin>', fn) in browsers
  return () => {};                                   // cleanup on hot reload
}
```

### Ops (the document model)

```
zine.title  { title }
page.add    { id, after?, elements? }      page.remove { id }      page.move { id, index }
el.add      { page, el }                   el.remove   { page, id }
el.update   { page, id, patch: { x?, y?, w?, h?, rot?, z?, props?: { key: value | null } } }
el.transfer { page, to, id }
element = { id, type, x, y, w, h, rot, z, props }   // mm, degrees
```

The server applies ops in order and broadcasts them. Each client applies its own edits right away.
Updates are last-writer-wins for each field and each prop key, so two people changing different
properties of the same element never overwrite each other.

## Plugin ideas for the congress days

- **fold-up**: 8 pages as a one-sheet fold-and-cut zine (`afterPdf` hook + `pdf-lib`)
- **halftone / dither** images for laser or risograph look (render to canvas in `render`)
- **page furniture**: masthead, page numbers, "day N" folio
- **fahrplan**: pull talks from the 40c3 schedule JSON into text boxes
- **QR codes**, **sticker/emoji packs**, **approval step before printing**

## Credits

- Logo font: Web437 Sharp PC3K Alt-2x by VileR ([int10h.org](https://int10h.org/oldschool-pc-fonts/)), CC BY-SA 4.0
- Cursor themes picked in the panel come from the [rw-designer.com cursor library](https://www.rw-designer.com/cursor-library);
  each keeps its author and license, shown in the panel
- Cursors: [WinClassic Linux Silver](https://www.rw-designer.com/cursor-set/winclassic-linux-silver) by nibbler, CC BY-NC (see `public/cursors/LICENSE.txt`)
