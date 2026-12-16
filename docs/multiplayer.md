# Multiplayer protocol

[Participants](#participants) · [WebSocket messages](#sync-reference) · [Conflicts](#concurrent-edits) · [Version messages](#version-messages) · [History controls](#undo-preview-and-restore) · [Reconnection](#reconnecting)

[Start the editor](../README.md#quick-start) and open `http://localhost:8040` on the host. Share `http://<host-address>:8040` or the public site URL, not `localhost`. Everyone edits the same zine. For a shared network, configure [access and hosting](hosting.md#access) first.

## Participants

- Each connected tab gets its own ID, undo history and [bot slots](bots.md#controls). Names are labels, not accounts. Opening another tab or reconnecting creates a new connection.
- Open `/#panel` to change your name or cursor. Click a participant to go to their page, including in magazine preview. Share `/#p=<page-id>` to open a specific page.
- Cursors, selections and active text boxes are visible to other editors. A hidden tab or a minute without input marks you away. Presence is not part of a snapshot.
- The cover lock is on by default. For ordinary edits, another active participant must have their pointer on either cover. To keep a drag that starts or ends on the cover, both participants must be dragging there at release. Virtual bots don't count.

## Sync reference

**Transport:** `GET /ws?zine=<id>` with WebSocket upgrade on the same origin. Use `wss` over HTTPS. The [HTTP service](hosting.md#http-api) supplies zine IDs and enforces access. The editor picks the first non-archived entry from `GET /api/zines`, falling back to the first entry. Each socket belongs to one zine.

**Encoding:** one JSON object per message, discriminated by `t`. Maximum inbound WebSocket payload: 1 MiB. The following tables list fields **besides** `t`. A room includes the sender unless stated otherwise.

### Connection and identity

The server sends `hello` first. Use the returned document, not a separately fetched copy, as the initial state.

| Field | Meaning |
| --- | --- |
| `id`, `admin` | Connection ID and host privilege for this socket. Neither is derived from the display name. |
| `zine` | Full document. `zine.pages` is an ordered array; the first two entries are covers. `zine.epoch` identifies the restore generation, not a revision number. |
| `peers` | Other participants as an array of `{ id, ...presence }`, including virtual peers. |
| `plugins`, `build` | Plugin manifest version and server build. |
| `print`, `nextPrint`, `coverLocked` | Printer status, next print number and shared cover policy. |

### Client to server

| `t` | Fields | Result |
| --- | --- | --- |
| `op` | `{ op, seq, epoch }` | Submit one [operation](plugins.md#shared-document-changes). Use a new sequence number per submission. |
| `presence` | `{ p }` | Merge a presence patch into this participant and relay it to others. |
| `plugin` | `{ plugin, data, epoch }` | Dispatch to one [server plugin](plugins.md#plugin-messages). No automatic acknowledgement. |

For `op` and `plugin`, copy the current document's epoch exactly. If absent, omit it. The server silently ignores a mismatched epoch, rather than issuing a rejection. The browser's `zine.op` and `zine.send` handle this automatically.

### Server to client

| `t` | Fields | Recipient and effect |
| --- | --- | --- |
| `op` | `{ op, from, seq, name }` | Room. Apply the accepted operation. Match your own echo by connection ID **and** sequence. Server-originated metadata can be null. |
| `nack` | `{ seq, error, zine }` | Sender only. Operation rejected; reconcile against the supplied document. |
| `presence` | `{ id, p }` | Other participants. Merge the patch by connection ID; do not replace omitted fields. |
| `leave` | `{ id }` | Room. Remove this presence record. |
| `plugin` | `{ plugin, data }` | Sender or room. The editor emits `plugin:<name>` with `data`. |
| `reset` | `{ zine }` | Room. Replace the document and invalidate previous-generation state. |
| `plugins` | `{ version }` | Plugin manifest changed. The editor schedules a reload. |
| `cover` | `{ locked }` | Cover policy changed. |
| `printed` | `{ no, at, by, printed, pages, sheets, zines }` | Numbered job completed. `at` is Unix ms; `printed` distinguishes printer submission from PDF-only output. |

### Presence fields

`p` may contain `name` (truncated to 32 characters), `color`, `page`, `cursor`, `sel`, `editing`, `view`, `away`, `drag` and [registered plugin fields](plugins.md#server-api). `page` is a page ID; `sel` and `editing` are object IDs or null. Cursor coordinates are in page mm. Send an explicit null to clear a nullable field. The server drops a cleaned patch above 2000 serialized characters. Presence does not enter undo or version history.

## Concurrent edits

The browser applies your edit immediately. The server validates operations in arrival order and sends accepted changes to everyone, including the sender.

| Situation | Result |
| --- | --- |
| One person moves an object while another changes its color | Position and color are separate fields. Both changes can survive. |
| Two people change the same property | The last accepted value wins. Text is a property, not a character-by-character merge. |
| Someone is editing a text box | The editor uses presence to discourage simultaneous edits. This is not a server-side lock. |
| The server rejects an edit | The sender gets an error and the current server document. |
| You undo an edit | Your tab submits an inverse change that everyone sees. It can overwrite a later value. Missing or busy targets may be skipped. |

### Operation example

A text update in the editor console, with a text box selected:

```js
const el = zine.selection();
if (el?.type === 'text') zine.update(el.id, { props: { text: 'revised' } });
```

This submits an `el.update`, not a replacement page. The browser tracks pending keys so an earlier echo does not overwrite newer local input. A second client changing the same `props.text` still competes for the whole string. See the [browser sync loop](../src/editor/public/app.js), [room server](../src/editor/server/index.js) and [document store](../src/editor/server/store.js).

## Version messages

Requires the [versions plugin](../src/editor/plugins/versions/server.js). Send `zine.send('versions', data)` and listen on `plugin:versions`. The table shows **data**, not the outer WebSocket envelope. An entry is `{ n, at }`: version number and Unix milliseconds. Entries are oldest first. Numbers can have gaps after pruning.

| Request | Response |
| --- | --- |
| `{ action: 'list' }` | Private `{ entries, more, dirty }`. The server also broadcasts this shape when the index changes. `dirty` means live edits await capture. |
| `{ action: 'older', n }` | Private `{ older, more }`, up to 120 entries strictly before the supplied number. An unknown anchor returns the current list instead. |
| `{ action: 'preview', n }` | Private `{ n, snapshot }`. Match the number to the requested view. Does not change the live document. |
| `{ action: 'restore', n }` | Direct admin only. Success sends a room-wide `reset` and updates history. The caller supplies a number, never replacement JSON. |

The initial list can exceed 120 entries to include recent detail. The batch size is not a retention limit. Errors arrive as `{ error }`. Refresh the list if a version expired. Restoring an already-live snapshot is rejected. If three backup attempts cannot catch up with edits, restore stops rather than replacing unsaved work.

## Undo, preview and restore

| Control | Scope | Result |
| --- | --- | --- |
| Ctrl/Cmd+Z | This tab's edits | Undo the last group of changes. Up to 200 groups per tab. |
| Ctrl/Cmd+Shift+Z or Ctrl+Y | This tab's edits | Redo an undone change. |
| Ctrl/Cmd+Alt+Z | Private | Preview the previous shared version. |
| Right-hand wheel | Private | Click a number, scroll or swipe. Hover or focus the wheel and press ↓ for one older version, ↑ for one newer. |
| **live** or Esc | Private | Leave history without changing the zine. |
| **restore** and confirm | Everyone | Replace the shared zine. Only available to the [direct local administrator](hosting.md#access). |

History is read-only. The wheel changes the contents of the spread in front of you, keeping your zoom and position. You can scroll the document to inspect another page. If a page didn't exist yet, the preview says so. Other people can continue editing live.

While editing, the server takes a snapshot about once a second. It keeps all snapshots for two minutes, then one per active two-minute window. Older versions load on demand, so version numbers can skip. See [retention and backups](hosting.md#versions).

Before a restore, the server saves any live changes. It stops managed bots without cleanup, assigns a new document epoch and sends the replacement to every editor. Selection and personal undo/redo are cleared. To reverse a restore, restore the pre-restore snapshot while it is still retained.

## Reconnecting

Keep the tab open if you lose the connection. The editor retries automatically, starting at 0.5 seconds and backing off to 8 seconds.

- **Same epoch:** the browser loads the server document and resubmits operations queued while offline. The queue is in memory. Reloading or closing the tab can lose unsent work. Edits already sent but not acknowledged aren't guaranteed to be retried.
- **Different epoch:** a restore happened. Old edits and bot commands aren't replayed onto the new history. If the tab has queued or throttled edits, it tries to save its local zine as JSON under `refactor:recovery:<zine-id>` in `sessionStorage`. Copy it out before closing the tab. This is not an automatic merge or a backup of uploaded files.
