# Bot program API

[Run a program](#controls) · [Runtime](#runtime) · [choose](#choice) · [Behaviors](#behaviors) · [Actions](#actions) · [Custom routines](#custom-routines) · [Limits](#limits-and-ownership) · [Console](#browser-console) · [Simulator](#cli-simulator)

A program is the body of an async JavaScript function with one argument, `bot`. **Behaviors** coordinate several steps around a page, person or object. **Actions** do one job and usually choose their own target. Use `await` for both.

## Controls

In the [editor](../src/editor/), press **Tab → bot program**. Paste a program and press **+**. This example runs once:

```js
await bot.write('hello congress');
await bot.sleep(1200);
await bot.explore();
```

| Control | Effect |
| --- | --- |
| **bot program** | Toggle the inline editor. A moving silver border means at least one program is running. |
| **+** | Apply a valid change, then start another independent copy if a slot is available. |
| **−** | Stop the newest copy, including a finished one. |
| **clean up** | Per bot, off by default. Allow removal of its untouched work when it stops. [Ownership rules](#limits-and-ownership). |

Both copies display `<username> bot` and mirror your cursor. They share source, not variables, decisions, focus or ownership. A program that returns keeps its slot until stopped. Editing saves locally, including incomplete drafts. Closing the editor or pressing **+** restarts existing copies only for a changed, syntactically valid program.

## Runtime

| Member | Type | Meaning |
| --- | --- | --- |
| `bot.width`, `bot.height` | `number` | Page dimensions in mm. New A6 pages are 105 × 148. |
| `bot.pages` | `number` | Inside page count, excluding both covers. Can be zero. |
| `bot.method(...)` | `Promise<void>` | Resolves when the server finishes the requested work, including any fallback. No object ID, chosen name or success count is returned. |

The worker receives dimensions and page count at startup and after each completed call. These are snapshots, not a live document handle. Only **one call may be pending**. Do not use `Promise.all` or omit the last `await`.

The [sandboxed worker](../src/editor/plugins/bots/runner.html) runs the program without network access. The [server](../src/editor/plugins/bots/server.js) receives action names and arguments, never executable source. It validates each request. A failing action stops that copy; `await` is not a transaction and earlier edits remain unless cleanup applies.

| Limit | Value |
| --- | --- |
| Program | 1–8192 characters, not just whitespace |
| Worker decision | 2 seconds to issue the next call or finish; waiting on the server does not count |
| Server response | 5 seconds to start, 5 minutes per action |
| Managed bots | 2 per connected tab, 24 across the server |

## Choice

### `bot.choose(weights)` → `Promise<void>`

Choose and run **one** registered behavior or action. Repeat explicitly for a continuous program. The default writer program is:

```js
while (true) {
  await bot.choose({
    writeArticle: 3,
    designLayout: 2,
    explore: 2,
    socialize: 1,
    idle: 1,
  });
}
```

- `weights` maps canonical method names to relative weights. Only finite, positive numbers participate. Zero disables a key. Unknown names, strings and negative values are ignored. No valid entry stops the run with `Give at least one action a positive weight.`
- After `choose` picks a behavior, its weight is multiplied by ¼ on the next `choose`. Picking a low-level action clears this preference. Direct calls do not change it.
- Example: `writeArticle` starts at 3/9. If picked, its next chance is 0.75/6.75 (1/9). It can still repeat. A single positive key always wins.
- Weights choose **which routine starts**, not the individual steps. Setting `drag: 0` does not prevent `designLayout()` from dragging. `write`, `sleep`, `stamp`, `choose`, aliases and user-defined functions are not choice keys.

## Behaviors

| Call | Composition | What carries across steps |
| --- | --- | --- |
| [`bot.writeArticle()`](#writearticle) | `addSpread` **or** create/revisit text → pause → `retype` or `restyle` | Text box ID on the single-box path |
| [`bot.designLayout()`](#designlayout) | Create/revisit → `drag` → optional `duplicate` → `restyle` | Original ID until a copy takes focus |
| [`bot.explore()`](#explore) | `wander` → pause → page-scoped `look` | Last visited page |
| [`bot.socialize()`](#socialize) | `follow` → pause → page-scoped `look` | Peer during follow, then the last page |
| [`bot.idle()`](#idle) | Clear cursor → publish presence → wait | No new target |

All five take no arguments and return `Promise<void>`. The sequences below describe the [shared engine](../src/editor/plugins/bots/engine.js) at normal speed. Each managed request except `sleep` starts with a 150 ms delay. Each top-level behavior ends with another **300–1500 ms** pause. Internal steps do not each pay these delays. Movement and typing take additional time.

**How targets are chosen.** For recent work the engine prefers its focused object, then its most recently added eligible object on the current page, then the most recent elsewhere. It skips work being edited by others. Focus is an internal ID, not a public argument. The engine checks it again after pauses. If someone takes over the object, the bot skips the dependent edit rather than overwriting them.

**How pages are chosen.** For ordinary additions the engine first tries the current eligible inside page (80%), then an eligible page from its own spreads (60% if available), then any eligible page. Pages containing article elements are avoided unless no other inside page is available.

### writeArticle

`await bot.writeArticle()` — write a complete spread **or** work on one text box. The two paths are alternatives.

1. **Article path.** With fewer than two owned spreads and fewer than 38 total pages, the engine can call `addSpread()` and return. The chance is 30% for a writer, 10% otherwise. The engine also takes this branch if only covers exist; managed bots normally create an inside pair first.
2. **Text path.** Find recent eligible text. With space, call `addText()` if there is none, or 60% of the time if there is. Otherwise approach and select the earlier text. If neither is possible, run `explore()` instead.
3. Remember the selection, pause **1200–3200 ms**, then check ownership again. On the same target, call `retype` (60%) or `restyle` (40%). Clear the selection.

On the text path, `retype` adapts to the box: a short byline gets a new byline, a heading gets a new title, and body text can be extended or replaced. Typing publishes intermediate text, including occasional corrected mistakes.

For a complete article rather than the chance of one, use `await bot.addSpread()` directly. For exact wording use `await bot.write(text)`.

### designLayout

`await bot.designLayout()` — place, move and style a single object or its copy.

1. If every inside page contains article material, try to append a blank pair within the spread limit. Wait **500 ms** on success.
2. Find recent eligible work. With room, create if there is no target, the target is text, or a 65% draw succeeds. Creation chooses `addShape()` (70%) or `addImage()` (30%). Otherwise select the earlier object. With neither option, run `explore()`.
3. Remember the selection → wait **400–1200 ms** → `drag` the focused object if still eligible → wait **500–1400 ms**.
4. Check again. If there is room, `duplicate` with probability 60% for a designer or 35% otherwise. **The copy becomes the target** when created. `duplicate` itself has a 60% chance of dragging the copy after a 300 ms pause. This is why a single layout can show two drags.
5. `restyle` the remaining eligible target, then clear the selection.

`await bot.addShape(); await bot.drag();` is **not equivalent**. The second public call may pick any eligible owned object. Only the built-in routine passes a specific target between those steps.

### explore

`await bot.explore()` — `wander()` → wait **300–1500 ms** → inspect the page just visited. `wander` makes three cursor glides and favors the current inside page. The inspection selects a random object for **1200–3000 ms** and deselects it. On an empty page it waits **800–2000 ms** instead of searching elsewhere. Public `look()` is not page-scoped.

### socialize

`await bot.socialize()` — `follow()` → wait **300–1500 ms** → inspect the page where the bot ended up, as in `explore`.

`follow` chooses another active participant on an inside page. When humans are available, 75% of draws use only the human pool; the rest use all eligible peers. For **4–9 seconds** the bot follows page changes, glides near the cursor and sometimes selects the same object. It stops following if the peer leaves, goes away or visits a cover. With no candidate it wanders instead.

### idle

`await bot.idle()` — hide the cursor, then wait **1.5–4 seconds** (85%) or **6–14 seconds** (15%). This does not mark the participant away. Use `sleep(ms)` for a specified delay without changing cursor visibility.

## Actions

### Methods accepted by `choose`

All methods below take no arguments. A fallback is part of the call; completion does not guarantee a document change.

| Method | Effect | If the preferred target is unavailable |
| --- | --- | --- |
| `bot.wander()` | Glide three times on an inside page. | Idle if no inside page exists. |
| `bot.look()` | Inspect a random object across inside pages. | Wander. |
| `bot.follow()` | Follow an active peer. `followSomeone()` is a direct-call alias. | Wander. |
| `bot.addText()` | Type a generated headline or body text into a new box. | Look at capacity; wander without a work page. |
| `bot.addShape()` | Add and select a generated shape. | Same as `addText`. |
| `bot.addImage()` | Generate, add and select an image. | Same as `addText`. |
| `bot.retype()` | Revise owned text. | Add text. |
| `bot.restyle()` | Change type-specific appearance. | Add a shape. |
| `bot.drag()` | Move an owned object on its page. | Add a shape. |
| `bot.cross()` | Move an object across the fold to its partner page. | Fall back to `drag` without an eligible object. |
| `bot.duplicate()` | Copy and select an owned object. | Restyle if no source or no room. |
| `bot.layer()` | Change stacking order. | Look. |
| `bot.addSpread()` | Insert an article pair: headline, byline and body on the left; optional image or subheading and more body on the right. | At the article limit, writers and designers try `moveSpread`; lurkers look. |
| `bot.moveSpread()` | Move an owned, intact pair one position up or down. | Look if none owned; skip if there is no legal destination or the pair changed. |

### Direct calls only

| Signature | Parameters and effect |
| --- | --- |
| `bot.write(text)` | String, 1–500 characters. Like `addText`, but type the supplied text. Does not replace an existing selection. |
| `bot.sleep(ms)` | Finite number, 0–60000 ms. Wait at least 100 ms. |
| `bot.stamp(options)` | Glide to an inside-page coordinate. Optionally add a fixed-size shape or text box there. |

`stamp` options:

| Key | Type | Constraint |
| --- | --- | --- |
| `x`, `y` | number, required | Millimetres from top left. `0 ≤ x ≤ bot.width`, `0 ≤ y ≤ bot.height`. Bounds apply to the point, not the whole box. |
| `page` | integer | 1-based inside page, default `1`. Excludes both covers. |
| `shape` | string | `rect`, `ellipse`, `burst` or `line`. Black, 8 × 8 mm. |
| `text` | string | At most 80 characters. Box: 32 × 16 mm. |

Supply **at most one** of `shape` and `text`. Omit both to point without placing anything. With eight or more ordinary owned objects, `stamp` still moves the cursor but adds nothing.

## Custom routines

### Compose behaviors

Use direct calls for required steps and `choose` for alternatives. This example runs two rounds, then finishes. Each round completes one writing routine, one layout routine and **one** observation routine. It does not guarantee that the layout uses the article's page.

```js
async function round() {
  await bot.writeArticle();
  await bot.designLayout();
  await bot.choose({ explore: 2, socialize: 1 });
}

for (let i = 0; i < 2; i++) await round();
```

A helper like `round` runs in the worker. Call it with `await round()`, not `bot.round()` or `bot.choose({ round: 1 })`. Only the built-in names cross the connection.

### Place a caption

This helper places two marks on the same numbered page, pauses, then lets the bot choose what to do next. Copy the whole block into **bot program**.

```js
async function caption(page, text) {
  await bot.stamp({ page, x: 8, y: 12, shape: 'burst' });
  await bot.sleep(500);
  await bot.stamp({ page, x: 20, y: 12, text });
}

await caption(1, 'field notes');
await bot.choose({ explore: 2, socialize: 1 });
```

### Observe without placing objects

For a bot that observes without adding objects, call only observation methods. The managed server can still initialize the first inside pair on a covers-only zine.

```js
while (true) {
  await bot.choose({ explore: 3, socialize: 2, idle: 1 });
}
```

## Limits and ownership

- Managed bots never edit covers. On a covers-only zine, the server creates an inside pair before an ordinary action, except `idle`, `sleep` and `addSpread`. The last has its own insertion path.
- The engine tracks up to **10 ordinary owned objects** and **two owned spreads**. Article objects are kept separate from ordinary editing targets. Article insertion stops at 38 total pages; a blank pair can bring 38 to 40. These are bot limits, not the editor's document limit.
- There is no deletion method. A human edit releases the affected object. The bot checks object identity, page, modification timestamp and editing status before changing or cleaning it up.
- **clean up** applies on stop, restart or disconnect. It removes only eligible untouched work and intact empty owned pairs. A pair still used by another bot may be checked again later. A [shared restore](multiplayer.md#undo-preview-and-restore) stops managed bots without cleanup.

## Editor

`bot.` or Ctrl+Space opens completions. Click inside a `choose` or `stamp` object for keys. ↑/↓ selects; Enter or Tab accepts. Tab and Shift+Tab indent and outdent two spaces. Hover for help. Esc or clicking outside closes the editor. Warnings are advisory; invalid syntax prevents applying a draft.

| Status | Meaning |
| --- | --- |
| `idle` / `offline` | No managed copies / disconnected |
| `starting` / `running` | Waiting for startup / executing |
| `1 running` / `finished` | One of two still executing / no calls left |
| `saving…` / `not saved` | Local save pending / browser storage failed |
| `error` | Run failed; see the error message |

## Browser console

`zine.bots` is available on the editor window when the plugin is enabled. It is not the worker's `bot` object.

| Method | Effect |
| --- | --- |
| `zine.bots.start([source])` | Request one copy of the current or supplied program. Throws if disconnected, full, given invalid source length, or changing source while a copy exists. Server admission is asynchronous. |
| `zine.bots.stop()` | Stop both copies belonging to this tab. |

## CLI simulator

Run from `src/editor/` against a **test zine**. Contributions persist. Simulator clients connect over WebSockets rather than occupying managed browser slots. They use the same engine, not the program in your tab. Stop with Ctrl+C or `--minutes`. No cleanup mode.

```sh
npm run sim -- --bots 5 --minutes 10
```

| Option | Default and range |
| --- | --- |
| `--url` | `SIM_URL` or `http://localhost:8040` (honors `PORT`). Set `REFACTOR_KEY` for [protected servers](hosting.md#access). |
| `--bots` | 3; 1–24 |
| `--minutes` | 0, no time limit |
| `--speed` | 1; 0.25–8. Durations are divided by speed. |
| `--steady` | Off; participants rotate unless enabled. |
| `--verbose` | Off; enable to log actions. |

[Profile weights](../src/editor/plugins/bots/personalities.js) used by the [simulator](../src/editor/scripts/sim.mjs):

| Profile | writeArticle | designLayout | explore | socialize | idle |
| --- | ---: | ---: | ---: | ---: | ---: |
| writer | 3 | 2 | 2 | 1 | 1 |
| designer | 1 | 4 | 2 | 1 | 1 |
| lurker | 0.5 | 0.5 | 4 | 3 | 2 |

The engine randomly assigns an internal profile to each bot. In the browser **your program** sets the choice weights. An internal profile still affects branches inside a routine, such as the chance of duplicating a layout object. Copying writer weights does not force the writer profile.
