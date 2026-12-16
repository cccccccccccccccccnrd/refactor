# Server and HTTP API

[Access](#access) · [Routes](#http-api) · [Environment](#configuration) · [Storage](#data) · [Retention](#versions) · [Printing](#printing) · [Hardware](#setting-up-the-print-box)

Use Node.js 20 or newer. The [quick start](../README.md#quick-start) starts one Node.js service for the editor, WebSockets, plugins and print queue. No frontend build, database or printer is required to edit. Run commands from [`src/editor/`](../src/editor/) unless noted.

## Access

By default, the server listens on all interfaces and **anyone who can reach it can edit**. For a local-only session:

```sh
HOST=127.0.0.1 npm start
```

- **Shared sessions:** set `REFACTOR_KEY` before starting. Remote participants open `/?key=<shared-key>` once. The server sets an HTTP-only cookie for 30 days. Treat the link as private and use HTTPS outside a trusted network. The key grants editor access, not admin rights.
- **Host administration:** open [localhost:8040](http://localhost:8040) directly on the host. A direct loopback connection with a local host name and matching browser origin can restore shared versions and change the cover lock. A display name grants no privileges.
- **Reverse proxy:** forward HTTP and WebSocket upgrades, preserve forwarding headers and bind the editor to loopback. Forwarded requests are not local. See the [NixOS host](../src/host/README.md) for Caddy, CUPS and the ROCK 2F.
- **Check the service:** [`/api/status`](http://localhost:8040/api/status) reports the build, page format, print status and plugin count. [`/api/plugins`](http://localhost:8040/api/plugins) lists loaded plugins and server errors.

## HTTP API

Paths are relative to the editor origin. Except for files and the upload body, request and response objects are JSON. All routes require editor access. **Local** means a direct loopback connection without forwarding headers. **Admin** additionally requires a local host name and a matching Origin when supplied. These are different checks.

### Read endpoints

| Method and path | Success response |
| --- | --- |
| `GET /api/status` | `{ page, print, plugins, build, nextPrint }`. Here `plugins` is a count. |
| `GET /api/plugins` | `{ version, plugins }`. Entries: `{ name, description, client, css, error }`. Missing assets use null; `error` reports server setup failures. |
| `GET /api/zines` | Array of `{ id, title, created, pages, archived }` sorted newest-created first. `pages` is a count including covers. |
| `GET /api/zines/<id>` | Full current document with a `pages` array. Unknown ID: 404. Subscribe to the [WebSocket](multiplayer.md#sync-reference) for subsequent edits. |
| `GET /api/panel` | `{ activity, prints, printer, copies, maxPages, coverLocked }`. Activity is for the default zine; prints contains up to 50 recent jobs. |
| `GET /api/pdf/<id>.pdf` | 302 to a timestamped PDF preview. Follow the redirect. Does not reserve a print number. Unknown zine: 404 at destination; rendering failure: 503. |
| `GET /uploads/<file>`, `GET /prints/<file>` | Stored image or generated PDF bytes. |

`print` in status and `printer` in panel data have shape `{ chrome, printing, layout, printer, pending }`. `chrome` and `printing` are booleans. A null printer name may mean the default queue; inspect `printing` for enablement.

### Write endpoints

| Method and path | Request | Success response |
| --- | --- | --- |
| `POST /api/upload` | Raw image bytes, not multipart. Set `Content-Type` to `image/jpeg`, `image/png`, `image/gif` or `image/webp`. Maximum 20 MiB. | 201 `{ url }`. This stores a file; it does not place an element. |
| `POST /api/cover` | **Admin**. `{ locked: boolean }`. | 200 `{ locked }`. Persists the setting and broadcasts `cover`. |
| `POST /api/print` | **Local**. Optional `{ print: false }` for PDF only. Targets the first non-archived zine, falling back to the first. | 200 `{ pdf, printed, lp }` after the job. `pdf` is a URL path, `lp` is command output or null. Even PDF-only submissions reserve a number. |

Use [plugin routes](plugins.md#server-api) for plugin-specific HTTP handlers. Document edits and [version requests](multiplayer.md#version-messages) use the WebSocket, not HTTP writes.

| Status | Meaning |
| --- | --- |
| 400 | Invalid request, e.g. non-boolean `locked`. |
| 401 | Shared access required. The access prompt is HTML, not a JSON error. |
| 403 | Local or admin requirement not met. |
| 404 | Unknown document, file or plugin route. |
| 413 / 415 | Upload too large / unsupported media type. |
| 503 | Preview rendering failed. Check Chromium availability. |

Read-only checks on the host:

```sh
curl -fsS http://localhost:8040/api/status
curl -fsS http://localhost:8040/api/zines
```

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `HOST`, `PORT` | `0.0.0.0`, `8040` | Listen address and port |
| `DATA_DIR` | `src/editor/data/` | Writable storage. An explicit relative path resolves from the working directory. |
| `REFACTOR_KEY` | unset | Shared access key for remote clients. `ZINE_KEY` is a legacy fallback. |
| `CHROME_PATH` | auto | Chromium or Chrome executable for PDF rendering |
| `PRINTER` | unset | CUPS queue name. Setting it enables physical printing. |
| `PRINT` | unset | `1` enables the default CUPS printer if no queue is named. |
| `PRINT_COPIES` | `1` | Sheet sets per print job, clamped to 1–20 |
| `PRINT_LAYOUT` | `booklet` | Duplex A4 imposition. Legacy value `a6` selects one page per sheet, **A6** for new zines. |
| `LP_OPTIONS` | layout-dependent | Replaces the default `lp` options. Booklet: `-o media=A4 -o sides=two-sided-long-edge -o print-scaling=none`. Single-page: `-o media=A6` for an A6 zine. |

## Data

Paths are relative to `DATA_DIR`. For a consistent backup, stop the service gracefully, copy the **whole directory** to a new location, then restart. Restore a backup with the service stopped. A version restore only replaces the document, not the rest of this directory.

| Path | Contents |
| --- | --- |
| `zines/<id>.json` | Live zine. Atomic replacement every two seconds while editing, plus a graceful shutdown flush. |
| `versions/<id>/<number>-<timestamp>.json.gz` | Compressed document snapshots; timestamp in Unix milliseconds |
| `uploads/` | Uploaded images and shared PNGs referenced by live and historical pages |
| `cursors/<set>/` | Installed cursor images and `manifest.json` with attribution |
| `settings.json` | Server cover lock, enabled by default |
| `prints/`, `prints/preview/` | Print jobs and cached PDF previews |
| `prints.json`, `print-count.json` | Last 500 print log entries and persistent print counter |

The browser limits non-GIF images to 2400 px on the longest side. The upload endpoint accepts JPEG, PNG, GIF and WebP up to 20 MiB. Embedded PNGs are stored by SHA-256 and reused. Don't delete uploads just because they disappeared from the current zine.

Back up before upgrading. Startup preserves the format of existing A6 and A7 documents. With no live document, the server creates an A6 zine with two blank covers and a new history. The versions plugin migrates legacy embedded PNGs in place without renumbering snapshots.

## Versions

The `versions` plugin runs inside the editor service. Live autosave is independent of the plugin.

| Period | What is retained |
| --- | --- |
| Last two minutes | Every snapshot. About 120 during continuous editing, not a count cap. |
| Older history | The last snapshot in each two-minute clock window, indefinitely. Empty windows add nothing. |

- The first edit starts a one-second timer. Further edits share that snapshot. Only complete spreads are captured. Idle time adds no copies. Restore and graceful shutdown can save sooner.
- Compression and snapshot file I/O are asynchronous. The server indexes snapshot numbers and timestamps in memory. Browsers request older batches as needed.
- Monitor disk space. Continuous editing can retain up to 720 older checkpoints per day. At 23 KB each, that's about 16.6 MB per day before filesystem overhead, uploads and PDFs. Temporary snapshots also contribute to storage writes.
- [Browse, restore or recover unsent work](multiplayer.md#undo-preview-and-restore). History is not an independent backup.

## Printing

**File** in the panel opens the imposed PDF without starting a print job. Chromium renders PDFs on the server. Jobs run one at a time. Only the host can submit `POST /api/print` from the local machine:

```sh
npm run print
```

This creates a numbered job. With neither `PRINTER` nor `PRINT=1` set, it only renders a PDF. **File** previews the next print number without incrementing the counter.

- One duplex A4 sheet set produces two A6 booklets. Cut the stack horizontally through the middle, then fold and bind each half. Blank pages are inserted before the back cover to reach a multiple of four. A 38-page zine uses 10 duplex sheets per set.
- Print at actual size, long-edge duplex. Check one sheet before a full run. See the panel for cutting, folding and stapling. The 5 mm white border is set by `--no-print` in [page.css](../src/editor/public/page.css).
- The back cover includes the print number, time and build. The host tracks this separately from version numbers.

## Setting up the print box

For the ROCK 2F, use the [host setup](../src/host/README.md) and [mount guide](../hw/README.md). On another Linux host, install Node.js, npm, Chromium and CUPS. Configure a queue, then check it with `lpstat -p` and `lpoptions -p <printer> -l`.

The [sample systemd unit](../src/editor/deploy/refactor.service) has machine-specific paths, port, user, queue and an old A6 media override. Adjust those before enabling it. Remove the `LP_OPTIONS` override for default A4 booklet printing.

### The print button

| Variable | Meaning |
| --- | --- |
| `BUTTON_DEVICE` | Linux input event device, preferably a stable `/dev/input/by-id/` or `/dev/input/by-path/` path |
| `BUTTON_KEY` | Numeric key code. If unset, any key on the device triggers a print. |
| `BUTTON_DEBUG` | `1` logs key codes. Disable physical printing while testing. |

The service needs read access to the device. Presses within three seconds are ignored. The input reader retries after disconnects.

### Stand-in host: lilnet

[`deploy/lilnet.sh`](../src/editor/deploy/lilnet.sh) syncs the working copy and rebuilds the Docker service on lilnet. The service uses host networking and `/srv/refactor/data`. The optional `--data` flag copies local `zines/` and `uploads/` over remote files, **not** version history. Back up the destination first.
