# Plugin API

[Lifecycle](#loading-and-disabling-plugins) · [Elements](#printable-elements) · [Editor](#editor-api) · [Events](#browser-events) · [Server](#server-api) · [Messages](#plugin-messages) · [Operations](#shared-document-changes) · [Example project](#try-the-stamp-plugin)

Each directory under [src/editor/plugins](../src/editor/plugins/) is a trusted JavaScript plugin. The editor owns the document, undo, [multiplayer sync](multiplayer.md#sync-reference) and printing. No frontend build is required.

| Bundled plugin | Responsibility |
| --- | --- |
| [text](../src/editor/plugins/text/), [shape](../src/editor/plugins/shape/), [image](../src/editor/plugins/image/) | Printable element types and editing controls |
| [fonts](../src/editor/plugins/fonts/), [comic-code](../src/editor/plugins/comic-code/) | Local fonts and styles |
| [cursors](../src/editor/plugins/cursors/) | Cursor themes, picker, presence fields and overlays |
| [bots](bots.md) | Program editor, sandboxed workers and server-managed participants |
| [versions](hosting.md#versions) | Snapshot storage, private browsing and host-only restore |

## Loading and disabling plugins

```text
src/editor/plugins/stamp/
  client.js     browser module, also loaded for printing
  server.js     Node.js module
  style.css     optional styles for editor and print
  plugin.json   optional metadata and enabled flag
```

Use only the files you need. A browser-only plugin needs no server module. The folder name is the plugin's ID for messages and routes. The element type passed to `registerElement()` is a separate ID stored in the zine.

The server scans folders alphabetically, skipping names that start with `.` or `_`. To disable a plugin, set `"enabled": false` in its `plugin.json`. For example, you can disable bots without disabling cursors. Disabling `versions` stops new snapshots and hides history without disabling live autosave. Re-enabling it compares the live document with the newest saved version. If you disable an element plugin, its objects stay in the document but display a **missing plugin** placeholder, including when printed. Re-enable it before printing.

**Install only trusted code.** Server modules run inside Node.js, and browser modules run in every editor. Where filesystem watching is supported, saving a plugin file reloads **all** plugins. Editors refresh after typing or dragging ends. This stops running bots. Otherwise restart the service. Changes to the core server require a restart. Check [`/api/plugins`](http://localhost:8040/api/plugins) for the loaded modules and server errors, and the browser console for client errors.

### Entry points

| File | Contract |
| --- | --- |
| `plugin.json` | Optional. `description` appears in the manifest; `enabled: false` excludes the plugin on both sides. |
| `client.js` | Default export `setup(zine)`. The browser awaits setup in both editor and print documents. Register renderers before checking for editor mode. |
| `style.css` | Linked in both modes. Scope rules to the plugin's own elements. |
| `server.js` | Default export `setup(api)`. The host awaits its result. Return a function to dispose resources; disposal may be async. |

The browser loads styles before importing client entry points. Don't assume the live document exists at setup. Subscribe to `ready` for the first load and `reset` for replacements. Server reload disposes old modules before setup. Versioned entry URLs do not automatically invalidate their relative imports.

## Printable elements

### `zine.registerElement(type, definition)`

`type` is the persistent string identifier. The registry stores one definition per type. Use a unique name. The editor owns the outer box, placement, selection and synchronization.

| Definition member | Contract |
| --- | --- |
| `label`, `icon`, `toolbar` | Label defaults to the type. Optional icon; set `toolbar: false` to omit the add button. |
| `create({ at })` | Return defaults for `w`, `h`, `rot` and `props`. Optional `at` is a centre point in mm. Generate IDs for plugin data, timestamps and random values here, not during rendering. |
| `render(node, el, ctx)` | Draw into the supplied DOM node. It may be reused. Read `el.props`, dimensions and `ctx.mode`. Render deterministically; do not write to the document. |
| `fields` | Inspector descriptors with `key`, `label` and `type`. Types: `text`, `textarea`, `number`, `range`, `color`, `select`, `checkbox`, `font`. |
| `inspector(container, el, { api, update })` | Install custom controls. Pass a full element patch such as `update({ props: { symbol: '✦' } })`. |
| `edit(node, el, ctx)` | Double-click editing. Unlike the inspector, `ctx.commit({ symbol: '✦' })` takes **only property keys**. Call `ctx.done()` to finish. May return a cleanup function. [Text example](../src/editor/plugins/text/client.js). |
| `keepAspect` | Preserve proportions on resize; Shift toggles. |
| `add(zine)` | Override the toolbar insertion flow, e.g. [choose an image](../src/editor/plugins/image/client.js). |

Put this in `plugins/sticker/client.js` under `src/editor/`. The editor supplies the toolbar button, selection handles, inspector, undo and multiplayer updates.

```js
export default function (zine) {
  zine.registerElement('sticker', {
    label: 'Sticker',
    icon: '★',
    create: () => ({ w: 30, h: 30, props: { symbol: '★' } }),
    render(node, el) {
      node.textContent = el.props.symbol;
      node.style.fontSize = `${el.h * 0.8}mm`;
    },
    fields: [{ key: 'symbol', label: 'symbol', type: 'text' }],
  });
}
```

### Shared browser members

| Member | Contract |
| --- | --- |
| `zine.mode` | `'editor'` or `'print'`. A private preview in the editor uses `ctx.mode === 'print'` for its renderer. |
| `zine.PAGE` | `{ name, w, h, margin }` in mm. Use `PAGE.margin` (6 on A6, 5 on A7), not the legacy `zine.MARGIN` constant (6). |
| `zine.h(selector, attrs, ...children)` | Create a DOM node. See the [browser registry](../src/editor/public/core.js) for supported attributes. |
| `zine.registerFont(name, css)` | Register a display name and CSS font family once per name. |
| `zine.fonts()`, `zine.fontCss(name)` | Copy the font list; resolve a name to CSS, falling back to the name or `sans-serif`. |
| `zine.on(event, fn)` | Register a listener. Returns an unsubscribe function. |

## Editor API

These members belong to the editor window's `zine`, not a [bot worker](bots.md#runtime). Treat state and element references as read-only. Keep IDs rather than references across asynchronous work.

| Member | Contract |
| --- | --- |
| `state`, `user`, `admin` | Current document, copy of local participant data and connected admin flag. Check privileges again on the server. |
| `currentPage()`, `visiblePageId()` | Selected page object versus ID nearest the viewport centre. These can differ. |
| `selection()`, `select(id)`, `goToPage(id)` | Read the selected element or `null`, select an element, or navigate to a page. |
| `peers()` | Array of remote presence records with connection IDs. |
| `add(type, overrides = {})` | Insert on the current page. Returns the local element or `null` if blocked. Overrides include `at`, `x`, `y`, `w`, `h`, `rot`, `props`. Explicit coordinates override centring. Unknown type throws. |
| `update(id, patch, { throttle } = {})` | Merge geometry and per-key properties. Use throttling for continuous input; a final unthrottled update merges queued changes. |
| `remove(id)`, `op(operation)` | Remove an element or submit a [document operation](#shared-document-changes). Local application is not server acknowledgement. |
| `renderPreview(node, doc, index)` | Render one read-only page at a zero-based document index, including cover indices. Does not replace live state. |
| `addTool({ label, title, icon, run })` | Add a toolbar button. Click calls `run(zine)`. |
| `addDropHandler(fn)` | Handlers receive `(dataTransfer, at)` in registration order. Return or resolve truthy to consume the input. |
| `eventToMm(event, node?)` | Convert pointer coordinates relative to a page node, defaulting to the current page. |
| `pickFiles({ accept, multiple } = {})` | Resolve to an array of selected files. Defaults: `*/*`, single selection. |
| `upload(file)` | Resolve to `{ url, w, h }`, dimensions in pixels. Throws on decode or upload failure. [HTTP upload](hosting.md#http-api). |
| `settings`, `registerSetting(field)`, `saveSetting(key, value)` | Read, register and update local settings. Use `def` for a setting's initial value. |
| `openPanel()`, `closePanel()`, `panelOpen()` | Open, close or query the participant panel. |
| `refreshOverlay()`, `toast(message)` | Request an overlay redraw or show a local message. |
| `send(plugin, data)` | Send a [plugin message](#plugin-messages). Returns false if the socket is not open; true does not imply a reply. |

## Browser events

Arguments below are passed to the listener, not to `on` itself.

| Event | Listener arguments and timing |
| --- | --- |
| `connect`, `ready`, `reset` | `(zine)` on each hello, first document load, or shared document replacement respectively. Discard old pending work on reset. |
| `disconnect`, `panelClose` | No arguments. Socket closed or panel dismissed. |
| `op` | `(op, { local })` when applying an edit. |
| `select`, `page`, `peers` | `(elementOrNull)`, `(page)`, `(peerArray)` respectively. |
| `inspector` | `(container, elementOrNull)` while building the inspector. |
| `panel` | `(main, strip, pin)` on mount. `pin(peerId, control?)` pins a participant and optional control above the strip until departure. |
| `person` | `(badgeSlot, presence, refresh)` when building a participant row. |
| `presence` | `(patch)` before sending. Register additional fields with the server. |
| `settingsRows`, `settings` | `(rows, settings)` while building controls; `(settings)` after a change. |
| `shortcut` | `(keyboardEvent)` outside text entry and dialogs. Call `preventDefault()` when handled. |
| `overlay` | `(layer, page, peers)` for a page. Here `peers` is a map, not the array from `peers()`. |
| `magOverlay` | `(layer, project, peers)` in 3D. `project(pageId, x, y)` maps mm to screen coordinates or returns `null`. |
| `plugin:<name>` | `(data)` for private replies and broadcasts. |

For an editor-only feature, check `zine.mode` before accessing the UI. Don't put this guard before a printable element registration. This example adds a personal setting and a **G** shortcut to show a centre line without editing the shared pages.

```js
export default function (zine) {
  if (zine.mode !== 'editor') return;
  zine.registerSetting({ key: 'centreLine', label: 'Show centre line', type: 'toggle', def: false, kbd: 'g' });
  zine.on('shortcut', (event) => {
    if (event.key !== 'g') return;
    event.preventDefault();
    zine.saveSetting('centreLine', !zine.settings.centreLine);
  });
  zine.on('overlay', (layer) => {
    if (!zine.settings.centreLine) return;
    layer.append(zine.h('div', {
      style: { position: 'absolute', inset: '0 50% 0 auto', borderLeft: '1px dashed blue', pointerEvents: 'none' },
    }));
  });
}
```

## Server API

| Member | Contract |
| --- | --- |
| `api.name`, `api.dir`, `api.dataDir` | Folder ID, plugin directory, shared data root. |
| `api.log(...args)` | Log with a plugin prefix. |
| `api.zines.list()`, `api.zines.get(id)` | Summary array, newest-created first; live document or `undefined`. Do not mutate it directly. |
| `api.zines.externalize(doc)` | Replace embedded PNGs with stored references in the supplied document. Used by [version migration](../src/editor/plugins/versions/server.js). |
| `api.apply(zineId, op)` | Submit a server-originated operation, broadcast it and return the accepted operation. Can throw. |
| `api.restore(zineId, snapshot)` | Replace shared state and issue a new epoch. The caller must enforce admin access, use a trusted snapshot and back up changes first. Prefer the [versions protocol](multiplayer.md#version-messages). |
| `api.peers(zineId)` | Map of peer IDs to public presence records. Treat as read-only. |
| `api.createPeer(zineId, presence)` | Return a virtual participant with `id`, `update(patch)`, `leave()`. Release it on disconnect and disposal. Does not satisfy the cover lock. |
| `api.presenceField(key, clean)` | Register a sanitizer `clean(rawValue)` for a custom presence field. Return a small JSON value. |
| `api.broadcast(zineId, data)` | Send this plugin's payload to the room, including the sender. |
| `api.route(method, path, handler)` | A string like `/stats` mounts at `/api/p/<name>/stats`. A regular expression matches the absolute pathname. Handler: `(req, res, url)`. |
| `api.send(res, status, body)`, `api.serveFile(res, base, rel, options)` | Write a response or serve a file. File options: `cache` and download `name`. |

### Server hooks and cleanup

Register with `api.on(name, fn)`. The host awaits handlers in order within a hook invocation and logs failures. An `op` handler observes an accepted change; it cannot veto it.

| Hook | Arguments | Purpose |
| --- | --- | --- |
| `connect`, `disconnect` | `(zineId, client)` | Allocate or release connection-owned resources by `client.id`. |
| `presence` | `(zineId, client)` | Name or registered field changed, not every pointer movement. |
| `message` | `(zineId, data, client)` | Handle a named message. Only this hook supplies `client.reply(data)`. |
| `op` | `(zineId, op, meta)` | Browser metadata includes `from`, `seq`, `name`; plugin writes have `meta.plugin`. Avoid responding recursively to your own writes. |
| `reset` | `(zineId)` | Release state tied to the previous document. |
| `beforePrint` | `(job)` | Before PDF rendering, adjust e.g. `copies`, `printer` or `lpArgs`. |
| `afterPdf` | `(job)` | After rendering and before optional submission to CUPS. Can replace `job.pdf`. |

For print hooks **mutate the supplied job**. A returned replacement reaches later handlers in that hook, but the [queue](../src/editor/server/print.js) keeps the original object. Return a disposer from server setup, not from an event callback, to stop timers and remove peers on reload or shutdown.

## Plugin messages

Use plugin messages for information that shouldn't become a document edit. For a plugin named `ping`, these two files add a toolbar button that asks the server for a private reply.

**`plugins/ping/client.js`**

```js
export default function (zine) {
  if (zine.mode !== 'editor') return;
  zine.on('plugin:ping', (data) => zine.toast(data.message));
  zine.addTool({ label: 'Ping', run: () => zine.send('ping', { action: 'ping' }) });
}
```

**`plugins/ping/server.js`**

```js
export default function (api) {
  api.on('message', (zineId, data, client) => {
    if (data?.action === 'ping') client.reply({ message: 'pong' });
  });
}
```

`client.reply(data)` reaches only the sender. `api.broadcast(zineId, data)` reaches everyone on that zine through the same `plugin:ping` event. Validate messages on the server. For privileged actions, check `client.admin` on every request. Hiding a button with `zine.admin` isn't an access check.

## Shared document changes

Prefer `zine.add(type, options)`, `zine.update(id, patch)` and `zine.remove(id)` to mutating `zine.state`. The editor applies local changes immediately. The server orders and broadcasts them. Updates merge per field and per property key; the last write to the same key wins.

For lower-level changes, use `zine.op(op)` in the editor or `api.apply(zineId, op)` on the server. Set `op.t` to the operation name. For example, `{ t: 'el.update', page, id, patch: { props: { symbol: '✦' } } }` changes just one sticker property.

| Operation | Other fields |
| --- | --- |
| `zine.title` | `title`, up to 120 characters. Startup resets the shared title to `refactor`. |
| `zine.format` | `format` from `FORMATS`. New documents use A6. An explicit format change rescales existing artwork. |
| `page.add` | `id`, optional `after` and `elements` |
| `page.remove` / `page.move` | `id`, plus `index` for a move |
| `el.add` | `page`, `el` with `id`, `type`, `x`, `y`, `w`, `h`, `rot` (degrees), `z` and `props` |
| `el.update` | `page`, `id`, `patch` with the changed fields; a `null` property value removes that key |
| `el.remove` / `el.transfer` | `page`, `id`, plus destination `to` for a transfer |

Page operations address **one page**, not a spread. Keep the two covers first and edit inside spreads in pairs. Limits: 100 pages, 300 elements per page, 65,536 characters of serialized JSON per element's `props`. Use `zine.upload(file)` for image files rather than large data URLs.

For implementation details, see the [browser registry](../src/editor/public/core.js), [editor helpers](../src/editor/public/app.js), [server loader](../src/editor/server/plugins.js) and [document store](../src/editor/server/store.js).

## Try the stamp plugin

Run from the root of a fresh checkout. Don't copy the plugin into a directory watched by a live server: that triggers a reload. The example uses a temporary data directory.

```sh
cd src/editor
npm ci
cp -R plugins/_example plugins/stamp
DATA_DIR="$(mktemp -d)" HOST=127.0.0.1 PORT=8041 npm start
```

Open [the test editor](http://127.0.0.1:8041) in two browser windows. Add an inside spread, select a page and click **Stamp**. Change the label in the inspector. Both windows should show the same stamp, including the time it was placed.

- [client.js](../src/editor/plugins/_example/client.js) records the timestamp **once**, in `create()`. `render()` reads that saved value. Generating it in `render()` would give different results when another editor joined or printed the page.
- [server.js](../src/editor/plugins/_example/server.js) counts document changes. Click **Stats** to read that counter from `/api/p/stamp/stats`. The counter resets on reload; saved stamps don't.
