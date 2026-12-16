# Multiplayer

[Start the editor](../README.md#quick-start) and open `http://localhost:8040` on the host. Share `http://<host-address>:8040` or the public site URL, not `localhost`. Everyone edits the same zine. For a shared network, configure [access and hosting](hosting.md#access) first.

## Participants

- Each connected tab gets its own ID, undo history and [bot slots](bots.md#controls). Names are labels, not accounts. Opening another tab or reconnecting creates a new connection.
- Open `/#panel` to change your name or cursor. Click a participant to go to their page, including in magazine preview. Share `/#p=<page-id>` to open a specific page.
- Cursors, selections and active text boxes are visible to other editors. A hidden tab or a minute without input marks you away. Presence is not part of a snapshot.
- The cover lock is on by default. For ordinary edits, another active participant must have their pointer on either cover. To keep a drag that starts or ends on the cover, both participants must be dragging there at release. Virtual bots don't count.

## Concurrent edits

The browser applies your edit immediately. The server validates operations in arrival order and sends accepted changes to everyone, including the sender.

| Situation | Result |
| --- | --- |
| One person moves an object while another changes its color | Position and color are separate fields. Both changes can survive. |
| Two people change the same property | The last accepted value wins. Text is a property, not a character-by-character merge. |
| Someone is editing a text box | The editor uses presence to discourage simultaneous edits. This is not a server-side lock. |
| The server rejects an edit | The sender gets an error and the current server document. |
| You undo an edit | Your tab submits an inverse change that everyone sees. It can overwrite a later value. Missing or busy targets may be skipped. |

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

## Sync reference

The editor selects the first non-archived zine from `GET /api/zines`, falling back to the first entry. It connects to `/ws?zine=<id>` on the same origin using `ws` or `wss`. Messages are JSON. The server accepts WebSocket messages up to 1 MiB.

| Message | Purpose |
| --- | --- |
| `hello` | Server → tab: connection ID, admin flag, full zine, peers, plugin version, print status and cover lock. |
| `op` | Tab → server: operation, sequence and current epoch. Server → room: accepted operation, sender and sequence. [Operation fields](plugins.md#shared-document-changes). |
| `nack` | Server → sender: rejected sequence, error and current zine. |
| `presence`, `leave` | Presence patches go to other participants. `leave` removes a peer. |
| `plugin` | Named plugin payload. A server handler can reply privately or broadcast to the room. |
| `reset` | Server → room: replacement zine with a new epoch. Stale `op` and `plugin` messages are ignored. |

The browser tracks pending updates by object and property key so an older echo doesn't overwrite newer local input. See the [browser sync loop](../src/editor/public/app.js), [room server](../src/editor/server/index.js) and [document store](../src/editor/server/store.js).
