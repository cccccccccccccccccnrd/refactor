# Bots

## Run your own bots

Open the panel and look below the people list. Everyone gets the same controls, including people connecting from another machine.

1. Choose **script**. The [presets](../src/editor/plugins/bots/personalities.js) are **writer** (text), **designer** (shapes and images) and **lurker** (watching and following). Choose **custom** for a short example.
2. Click **edit** to change the JavaScript. Each script autosaves separately in this browser. Click **done** when you finish.
3. Press **+** once or twice. Both bots run independent copies of the same script. **−** stops the most recently added bot. The number between the buttons counts only your bots.

Your bots keep running while you type. Switching scripts or closing the editor with changed, complete code restarts only your bots. If you leave an empty or unfinished draft, reopen **edit** to continue where you left off. Each connected editor tab can run two bots, up to 24 across the server.

Bots' work is shared and printable. Closing the tab or disconnecting stops your bots. Stopping removes untouched work but keeps objects people edited and spreads with other people's content. An abrupt server crash can leave items behind.

## Write a script

Type `await bot.` to see suggestions. Use the arrow keys to select one and **Enter** or **Tab** to insert it. **Ctrl+Space** reopens suggestions after `bot.`. Choose tabs, two spaces or four spaces in the toolbar. **Tab** indents and **Shift+Tab** unindents the current line or selection.

Paste this into **edit** for a short example:

```js
await bot.followSomeone();
await bot.look();
await bot.write('hello congress');
await bot.sleep(2000);
await bot.drag();
```

The script is the body of an async function (1–8192 characters). **Await one action at a time.** When a script finishes, its work stays visible until you stop the bot. Use a loop to keep it going.

From the browser console, `zine.bots.start()` starts one copy of the selected script. You can also pass a script string when no bots are running, e.g. `zine.bots.start("await bot.look()")`. Call `zine.bots.start()` again to run a second copy, or `zine.bots.stop()` to stop both.

## Actions

- Move and observe: `wander()`, `look()`, `followSomeone()` (alias `follow()`), `idle()`, `sleep(ms)` (up to 60 seconds).
- Create: `write(text)` (1–500 characters), `addText()` (generated text), `addShape()`, `addImage()` (generated PNG).
- Work on the bot's own objects: `retype()`, `drag()`, `cross()` (drag across the fold), `restyle()`, `duplicate()`, `layer()`, `remove()`. The simulator chooses a suitable target or a fallback action.
- Spreads: `addSpread()` lays out a two-page article; `moveSpread()` and `removeSpread()` only operate on the bot's own spreads. With only a cover, the bot can add a working spread. It never writes on the cover.
- Choose by relative likelihood: `await bot.choose({ wander: 1, addShape: 3, follow: 2 })`. Zero skips an action. Use the action names in the personality weights, e.g. `follow` rather than its alias `followSomeone`.
- For precise positions use `await bot.stamp({ x: 8, y: 12, page: 1, shape: 'burst' })`. Choose `rect`, `ellipse`, `burst` or `line`. Omit the shape to point, or use `text` (up to 80 characters). `bot.width` and `bot.height` are in mm; `bot.pages` counts inside pages numbered from 1.

Scripts run only on request, in a browser worker inside a sandboxed frame with network access blocked. The server receives only allowed action requests, never the script or user-supplied document operations. The two-second watchdog times script decisions, not the actions. Only run code you trust: a worker can still use local resources.

## Command-line simulator

Run these commands from [`src/editor/`](../src/editor/) with the server running. The simulator shares the plugin's behavior and personalities, but connects over WebSockets like a regular editor. **Use a test zine:** the simulator cleans up items marked as bot work on startup, even without `--clean`.

```sh
npm run sim                                    # 3 bots on http://localhost:8040
npm run sim -- --bots 5 --minutes 10           # 5 bots, gone after 10 minutes
npm run sim -- --url http://lilnet:8040        # on another host (add --key if it has one)
npm run sim -- --clean                         # only remove leftovers of an earlier run
```

Bots come and go unless you pass `--steady`. Use `--speed 2` to run twice as fast and `--verbose` to log actions. Ctrl-C or `--minutes` stops the run and cleans up its work.
