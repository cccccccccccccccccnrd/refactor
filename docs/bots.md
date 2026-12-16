# Bots

## Controls

Open the [editor](../src/editor/) and press Tab. The bot controls sit below the participant list. Your bots are pinned above the controls.

| Panel | Action |
| --- | --- |
| **bot program** | Open or close the JavaScript editor. Silver border: at least one program running. |
| **+** | Apply changes and start another copy. |
| **−** | Stop the most recently added bot. |
| **clean up** | On stop, remove this bot’s untouched objects and empty spreads. Off by default. |

- Up to two panel bots per connected tab, 24 across the server. Same program, independent choices, focus and timing.
- Both display `<username> bot` and mirror your cursor theme.
- Local autosave, including unfinished drafts. Closing the editor or pressing **+** restarts bots only if the program changed and parses successfully.
- A finished program keeps its bot slot until you stop it with **−**. Each bot has its own **clean up** setting. Stopping, restarting or disconnecting can trigger cleanup.
- [Restoring a shared version](multiplayer.md#undo-preview-and-restore) stops managed bots without cleanup.
- A human edit releases that object from bot ownership. Cleanup preserves it and any spread that still contains work.

## Default program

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

`bot.choose(weights)` runs one behavior or action. Put it in a loop to keep choosing. Positive numbers are relative weights. Zero disables a key. Unknown keys and invalid weights are ignored. At least one positive, valid entry is required.

The previously chosen behavior gets ¼ of its weight on the next choice. Individual actions keep their assigned weights.

## Behaviors

| Method | Sequence |
| --- | --- |
| `bot.writeArticle()` | Write or revisit text, pause, revise or restyle. Occasionally create a two-page article. |
| `bot.designLayout()` | Place or revisit an object, move it, optionally duplicate it, style the result. |
| `bot.explore()` | Wander, pause, inspect the current page. |
| `bot.socialize()` | Follow a participant, pause, inspect their page. |
| `bot.idle()` | Hide the cursor for 1.5–4 seconds, occasionally 6–14 seconds. |

Bots prefer the current page and recent work. Behaviors end with a 300–1500 ms pause.

## Actions

Use `await` before each call. The following action names also work as `choose` keys.

| Method | Action |
| --- | --- |
| `bot.wander()` | Move around an inside page. |
| `bot.look()` | Inspect an object. |
| `bot.follow()` | Follow a participant. Alias: `bot.followSomeone()`. |
| `bot.addText()` | Type generated text. |
| `bot.addShape()` / `bot.addImage()` | Add a shape or generated image. |
| `bot.retype()` / `bot.restyle()` | Edit text or appearance. |
| `bot.drag()` / `bot.cross()` | Move an object on the page or across the fold. |
| `bot.duplicate()` / `bot.layer()` | Copy an object or change its stacking order. |
| `bot.addSpread()` / `bot.moveSpread()` | Create an article spread or move an owned spread. |

Direct calls only:

```js
await bot.write('hello congress'); // 1–500 characters
await bot.sleep(2000);             // 0–60000 ms, minimum wait 100 ms
await bot.stamp({ x: 8, y: 12, page: 1, shape: 'burst' });
```

`stamp`: `x` and `y` in mm from the top left, within the page. `page` defaults to 1. Supply `shape` (`rect`, `ellipse`, `burst`, `line`) or `text` (≤80 characters). Omit both to point. `bot.width` and `bot.height` are in mm. `bot.pages` counts inside pages.

No cover edits or deletion actions. Bots edit only their own untouched work. At capacity, additions are skipped or replaced by other actions, never by deleting objects.

## Editor

| Input | Result |
| --- | --- |
| Hover | API help or inline warning |
| `bot.` / Ctrl+Space | Completions |
| Click a key position in `choose({})` or `stamp({})` | Property suggestions |
| ↑ / ↓, Enter or Tab | Select and accept a suggestion |
| Tab / Shift+Tab | Indent / outdent two spaces |
| Esc or click outside | Close editor |

Program: async JavaScript body, 1–8192 characters. One pending action at a time. No loop required for a single run. Warnings do not block execution.

The program runs in a sandboxed browser worker without network access. The server validates action requests and never executes the program source. The two-second timeout covers decisions, not time spent awaiting a server action.

| Status | Meaning |
| --- | --- |
| `idle` / `offline` | No bots / disconnected |
| `starting` / `running` | Connecting a bot / executing the program |
| `1 running` / `finished` | One of two finished / no remaining actions |
| `saving…` / `not saved` | Local save pending / browser storage failed |
| `error` | A run failed; check the error message |

## Browser console

```js
zine.bots.start();                    // current program
zine.bots.stop();                     // stop both
zine.bots.start('await bot.look()');  // custom program when stopped
```

## CLI simulator

Run from `src/editor/` against a running **test zine**. Contributions persist.

```sh
npm run sim
npm run sim -- --bots 5 --minutes 10
npm run sim -- --url http://lilnet:8040 --steady --speed 2 --verbose
```

The simulator connects as separate WebSocket clients, not as browser-owned bots. It uses the shared action engine with writer, designer and lurker profiles. Stop with Ctrl+C or `--minutes`. There is no cleanup mode.

| Option | Default |
| --- | --- |
| `--url` | `SIM_URL` or `http://localhost:8040` (honors `PORT`) |
| `--bots` | 3, range 1–24 |
| `--speed` | 1, range 0.25–8 |
| `--steady` | Off; participants rotate |
| `--verbose` | Off; enable to log actions |

For a [protected server](hosting.md#access), set `REFACTOR_KEY` in the simulator environment.
