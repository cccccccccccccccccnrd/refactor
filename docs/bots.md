# Bots

## Run your own bots

Open the panel and look below the people list. Your bots stay just above the controls, separate from the scrolling list of other people and their bots. Both use the same name, e.g. `cnrd bot`, without numbers. They follow changes to your name and cursor theme immediately.

1. Click **bot program** to edit the JavaScript your bots run, right above the controls. It autosaves in this browser. Click outside the editor, click the button again or press **Esc** to return to the people list.
2. Press **+** once or twice. Both bots run independent copies of the same program. **−** stops the most recently added bot. The number between the buttons counts only your bots. The status beside **bot program** shows whether they're starting, running or finished. The button has a silver border while at least one program is running.

The **+** and **−** controls leave the editor open. Edits autosave while you type, but running bots keep using their current code. Pressing **+** or closing the editor applies complete changes and restarts your bots only if the program changed. If you leave an empty or unfinished draft, reopen **bot program** to continue where you left off. Each connected editor tab can run two bots, up to 24 across the server.

Bots' work is shared and printable. Closing the tab or disconnecting stops your bots. By default their work stays. Check **clean up** next to a bot to remove its untouched objects and empty spreads when it stops, disconnects or restarts. Human edits are kept.

Bots in a running program cannot delete objects or spreads. At capacity, they skip new additions instead of replacing existing objects.

## Write a program

Hover over a bot method or property for its signature and description. Type `await bot.` to see suggestions, or click inside `choose({})` and `stamp({})` for available properties. Hover over underlined code to see warnings about unknown actions, options or invalid weight literals. Warnings don't block saving or execution. Use the arrow keys to select one and **Enter** or **Tab** to insert it. **Ctrl+Space** reopens suggestions after `bot.`. **Tab** indents the current line or selection by two spaces. **Shift+Tab** unindents it.

Paste this into **bot program** for a short example:

```js
await bot.followSomeone();
await bot.look();
await bot.write('hello congress');
await bot.sleep(2000);
await bot.drag();
```

The program is the body of an async function (1–8192 characters). **Await one action at a time.** Use a loop to keep it going.

From the browser console, `zine.bots.start()` starts one copy of the current program. You can also pass a program string when no bots are running, e.g. `zine.bots.start("await bot.look()")`. Call `zine.bots.start()` again to run a second copy, or `zine.bots.stop()` to stop both.

## Actions

- Move and observe: `wander()`, `look()`, `followSomeone()` (alias `follow()`), `idle()`, `sleep(ms)` (up to 60 seconds).
- Create: `write(text)` (1–500 characters), `addText()` (generated text), `addShape()`, `addImage()` (generated PNG).
- Work on the bot's own objects: `retype()`, `drag()`, `cross()` (drag across the fold), `restyle()`, `duplicate()`, `layer()`. The simulator chooses a suitable target or a fallback action.
- Spreads: `addSpread()` lays out a two-page article; `moveSpread()` only operates on the bot's own spreads. With only a cover, the bot can add a working spread. It never writes on the cover.
- Choose by relative likelihood: `await bot.choose({ wander: 1, addShape: 3, follow: 2 })`. Zero skips an action. Use the action names in the personality weights, e.g. `follow` rather than its alias `followSomeone`.
- For precise positions use `await bot.stamp({ x: 8, y: 12, page: 1, shape: 'burst' })`. Choose `rect`, `ellipse`, `burst` or `line`. Omit the shape to point, or use `text` (up to 80 characters). `bot.width` and `bot.height` are in mm; `bot.pages` counts inside pages numbered from 1.

Programs run only on request, in a browser worker inside a sandboxed frame with network access blocked. The server receives only allowed action requests, never the program or user-supplied document operations. The two-second watchdog times program decisions, not the actions. Only run code you trust: a worker can still use local resources.

## Command-line simulator

Run these commands from [`src/editor/`](../src/editor/) with the server running. The simulator shares the plugin's behavior and personalities, but connects over WebSockets like a regular editor. **Use a test zine:** the simulator leaves its contributions in place.

```sh
npm run sim                                    # 3 bots on http://localhost:8040
npm run sim -- --bots 5 --minutes 10           # 5 bots, gone after 10 minutes
npm run sim -- --url http://lilnet:8040        # on another host (add --key if it has one)
```

Bots come and go unless you pass `--steady`. Use `--speed 2` to run twice as fast and `--verbose` to log actions. Ctrl-C or `--minutes` stops the run.
