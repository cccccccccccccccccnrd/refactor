# Hosting the zine editor

Use Node.js 20 or newer. The [quick start](../README.md#quick-start) runs one server for the shared zine. Open [localhost:8040](http://localhost:8040) on the host or use the host's network address on another device. No printer is needed to edit or preview.

**Anyone who can reach the server can edit by default.** Set `REFACTOR_KEY` before starting on a shared network. Run the commands below from [`src/editor/`](../src/editor/) unless noted otherwise.

## Configuration (environment variables)

| var | default | |
|---|---|---|
| `PORT` | `8040` | |
| `HOST` | `0.0.0.0` | |
| `DATA_DIR` | `./data` | zines, versions, uploads, rendered PDFs |
| `REFACTOR_KEY` | – | if set, people must open `/?key=…` once (it is then kept in a cookie). **Use this on congress wifi.** (`ZINE_KEY` still works too.) |
| `PRINTER` | – | CUPS printer name. Printing is disabled until this (or `PRINT=1`) is set; without it you only get PDFs. |
| `PRINT` | – | `1` = print to the CUPS default printer |
| `PRINT_LAYOUT` | `booklet` | `booklet`: A4 double-sided, four zines per print (pages padded to a multiple of 4 with blanks at the end). `a6`: one page per sheet, at the page size |
| `LP_OPTIONS` | booklet: `-o media=A4 -o sides=two-sided-long-edge -o print-scaling=none`, a6: `-o media=A6` | extra `lp` arguments |
| `CHROME_PATH` | auto | chromium / chrome binary for rendering PDFs |

## Data

Every zine is one JSON file in `data/zines/<id>.json`. It is written atomically a moment after each change,
so back it up with `cp`. Uploaded images go to `data/uploads/`. The browser shrinks them to at most 2400 px first,
so phone photos don't fill the SD card. There is one zine: everyone who opens the editor works on the same one.
Cursor themes are kept in `data/cursors/<set>/` (PNGs plus `manifest.json` with author and license), the print
log in `data/prints.json`.

When the server opens an older A6 zine, it scales it to A7 and keeps the original as `<id>.json.a6.bak`.

## Versions

The `versions` plugin runs in the editor service. No separate daemon.

- Storage: `DATA_DIR/versions/<zine-id>/<number>-<timestamp>.json.gz`. Back up `uploads/` with them.
- Retention: latest 120 snapshots per zine, plus the last snapshot in every older ten-minute clock window indefinitely. Empty windows add nothing. The wheel loads older checkpoints on demand. Monitor free space: the archive has no size cap.
- PNGs: embedded PNGs move to `uploads/<sha256>.png` on first startup, including archived versions. Back up the entire data directory before upgrading. Keep referenced uploads, even after deleting images from the live zine.
- Autosave: every two seconds while editing, plus a final flush on graceful shutdown.
- Capture: three edits or 1.5 seconds of inactivity, at least five seconds apart during normal editing. Compression and snapshot I/O run asynchronously. Repeated updates to one object are grouped. Continuous edits checkpoint within 10 seconds. Only complete spreads are saved.
- Preview: all connected editors. Select a number on the right or press Ctrl+Alt+Z (⌘⌥Z). **Live** or **Esc** exits.
- Restore: open [localhost:8040](http://localhost:8040) directly on the host. Select a version, click **restore** and confirm. Proxied connections cannot restore.
- Restore saves the current zine first, stops bots without cleanup, clears personal undo/redo and replaces the shared document. To reverse it, restore the preceding snapshot. Unsent edits from the previous document are not replayed. If a tab has unsent work, it attempts to keep its pre-restore JSON in `sessionStorage` under `refactor:recovery:<zine-id>` until the tab closes.

## Printing

Only the host can start a print. Headless Chromium renders the shared pages to a PDF, then CUPS sends it to the printer if configured. The back cover includes the print time, number and software build. The print counter lives in `data/print-count.json`.

Each double-sided A4 sheet set makes four A7 booklets. The editor panel shows where to cut, fold and staple. The HP LaserJet Pro 3002dw leaves about 4.2 mm unprinted at the edges, so every page has a 5 mm white border. For another printer, adjust `--no-print` in [page.css](../src/editor/public/page.css).

## Setting up the print box

The print box uses a Radxa ROCK 2F running NixOS, a Waveshare 7-inch HDMI touch display and four 12 mm buttons. The top button prints. See the [host setup](../src/host/README.md) for Caddy, CUPS and the buttons, and the [mount guide](../hw/README.md) for the printed case.

On another Linux box:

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
device, see [host setup](../src/host/README.md)); elsewhere a one-key USB keyboard, a foot pedal, or an arcade button on a USB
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
