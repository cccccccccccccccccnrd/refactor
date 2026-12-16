# Plugins

Each directory under [src/editor/plugins](../src/editor/plugins/) is a trusted JavaScript plugin. The editor owns the document, undo, [multiplayer sync](multiplayer.md#sync-reference) and printing. No frontend build is required.

| Bundled plugin | Responsibility |
| --- | --- |
| [text](../src/editor/plugins/text/), [shape](../src/editor/plugins/shape/), [image](../src/editor/plugins/image/) | Printable element types and editing controls |
| [fonts](../src/editor/plugins/fonts/), [comic-code](../src/editor/plugins/comic-code/) | Local fonts and styles |
| [cursors](../src/editor/plugins/cursors/) | Cursor themes, picker, presence fields and overlays |
| [bots](bots.md) | Program editor, sandboxed workers and server-managed participants |
| [versions](hosting.md#versions) | Snapshot storage, private browsing and host-only restore |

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

## Add a printable element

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

Sizes and positions are in millimetres. `create({ at })` supplies initial values. `render(node, el, ctx)` can run repeatedly on the same node, so update its contents rather than appending another copy. Use `el.props`, `el.w` and `el.h` to keep browser and print output consistent.

- `fields` supports `text`, `textarea`, `number`, `range`, `color`, `select`, `checkbox` and `font`. For custom controls, use `inspector(container, el, { update })`.
- `edit(node, el, ctx)` handles double-click editing. Call `ctx.commit(propsPatch)` to save changes and `ctx.done()` to finish. Return a cleanup function if needed. See [text](../src/editor/plugins/text/client.js).
- Set `keepAspect: true` to preserve proportions or `toolbar: false` to hide the add button. Use `add(zine)` for a custom insertion flow, such as [picking an image](../src/editor/plugins/image/client.js).

## Extend the editor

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

Register listeners during setup, before the document arrives. `zine.on(event, fn)` returns an unsubscribe function.

| Event | When to use it |
| --- | --- |
| `connect`, `ready`, `disconnect` | `connect` fires on every server hello, `ready` only on the first document load, `disconnect` when the socket closes. |
| `reset` | A shared restore replaced the document. Discard cached page references, pending requests and run state. |
| `op`, `select`, `page`, `peers`, `inspector` | React to edits, selection, navigation, participants or inspector changes. `op` receives `(op, { local })`. |
| `panel`, `panelClose` | `panel(main, strip, pin)` mounts once. Use `pin(peerId, control)` to keep a participant above the control strip until they leave. The optional control node appears beside their row. Use `zine.openPanel()`, `closePanel()` and `panelOpen()` to control it. |
| `settingsRows`, `settings`, `shortcut` | Add custom rows to `(rows, settings)`, react to settings changes or handle a key outside text entry and dialogs. |
| `presence`, `person` | Add fields to outgoing presence or badges to the people list with `person(slot, presence, refresh)`. Register each extra field on the server with `api.presenceField(key, sanitize)`. |
| `overlay`, `magOverlay` | Draw on an editor page with `(layer, page, peers)` or the 3D preview with `(layer, project, peers)`. `project(pageId, x, y)` gives screen coordinates or `null`. Call `zine.refreshOverlay()` after assets load. |

For private previews, `zine.visiblePageId()` identifies the page nearest the viewport centre. `zine.renderPreview(node, doc, index)` renders a read-only page at a zero-based document index. See the [version wheel](../src/editor/plugins/versions/client.js).

`window.zine` exposes the same API in the editor console. Inspect `zine.state`, `zine.currentPage()`, `zine.selection()`, `zine.user` and `zine.peers()`. Other helpers include `zine.select(id)`, `zine.goToPage(id)`, `zine.addTool()`, `zine.addDropHandler()`, `zine.registerFont()`, `zine.pickFiles()`, `zine.upload(file)` and `zine.toast(message)`.

## Send messages between browser and server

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

### Server hooks and cleanup

- `api.on('op', (zineId, op, meta) => …)` runs after an edit. Read documents with `api.zines.list()` and `api.zines.get(id)`.
- `api.restore(zineId, snapshot)` replaces the shared document. Require `client.admin` and use a server-owned snapshot. Listen for `reset` on the server and in the editor to release document-specific state. See [versions](../src/editor/plugins/versions/server.js).
- `connect` and `disconnect` receive `(zineId, client)`. `client.id` identifies one connection. `api.peers(zineId)` returns a map of public presence records; treat it as read-only.
- `api.on('presence', (zineId, client) => …)` runs when a participant changes their name or a registered presence field. For example, bots mirror their owner's cursor theme without handling every pointer movement.
- `api.createPeer(zineId, presence)` returns a virtual participant with `id`, `update(patch)` and `leave()`. Virtual peers don't count toward the cover lock. Release connection-owned resources on disconnect. Return a cleanup function from the server module to stop timers and remove remaining peers. The host awaits asynchronous cleanup before reloading or shutting down. See [bots](bots.md).
- `api.route('GET', '/stats', handler)` mounts at `/api/p/<folder>/stats`. Handlers receive `(req, res, url)`. Anchored regular expressions match absolute paths. Helpers include `api.dataDir`, `api.send(res, status, body)` and `api.serveFile(res, base, rel, options)`.
- `beforePrint` can change the print job, including `copies`, `printer` and `lpArgs`. `afterPdf` can replace `job.pdf`. Mutate the supplied job so the print queue sees the changes. A returned job is passed to subsequent hooks.

## Shared document changes

Prefer `zine.add(type, options)`, `zine.update(id, patch)` and `zine.remove(id)` to mutating `zine.state`. The editor applies local changes immediately. The server orders and broadcasts them. Updates merge per field and per property key; the last write to the same key wins.

For lower-level changes, use `zine.op(op)` in the editor or `api.apply(zineId, op)` on the server. Set `op.t` to the operation name. For example, `{ t: 'el.update', page, id, patch: { props: { symbol: '✦' } } }` changes just one sticker property.

| Operation | Other fields |
| --- | --- |
| `zine.title` | `title`, up to 120 characters. Startup resets the shared title to `refactor`. |
| `zine.format` | `format` from `FORMATS`. Current documents use A7; older A6 documents migrate at startup. |
| `page.add` | `id`, optional `after` and `elements` |
| `page.remove` / `page.move` | `id`, plus `index` for a move |
| `el.add` | `page`, `el` with `id`, `type`, `x`, `y`, `w`, `h`, `rot` (degrees), `z` and `props` |
| `el.update` | `page`, `id`, `patch` with the changed fields; a `null` property value removes that key |
| `el.remove` / `el.transfer` | `page`, `id`, plus destination `to` for a transfer |

Page operations address **one page**, not a spread. Keep the two covers first and edit inside spreads in pairs. Limits: 100 pages, 300 elements per page, 65,536 characters of serialized JSON per element's `props`. Use `zine.upload(file)` for image files rather than large data URLs.

For implementation details, see the [browser registry](../src/editor/public/core.js), [editor helpers](../src/editor/public/app.js), [server loader](../src/editor/server/plugins.js) and [document store](../src/editor/server/store.js).
