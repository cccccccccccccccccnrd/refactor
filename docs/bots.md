# Bots

## Local controls

Open [the panel](http://localhost:8040/#panel) directly on the machine running the editor. Anyone connected directly over loopback can use the controls below the people list. A username doesn't grant access. Remote and proxied connections can see bots but can't manage them or change the cover lock.

- **start bots** starts ten. **+** starts one or adds one. **−** removes one down to a single bot. **stop N bots** stops the group.
- **lock cover / unlock cover** switches the two-person cover rule. This setting persists independently of the bots.

The group keeps running after you close the tab, until stopped or the plugin or server reloads. One scripted bot can run alongside it, with a combined limit of 24 per zine.

The group uses four [personalities](../src/editor/plugins/bots/personalities.js): **writer** favours text, **designer** favours images and shapes, **editor** lays out articles without reordering spreads, and **lurker** mostly watches and follows people. Group and scripted bots share names: lilnet, twin, snuk, maci, guapi, emoxy, anti, gumo, e2, swamp, arr, then variants ending in 161, 17 or 1337.

## Run a script

In the local editor tab, open the browser's developer console and run:

```js
zine.bots.start(`
  await bot.followSomeone();
  await bot.look();
  await bot.write('hello congress');
  await bot.sleep(2000);
  await bot.drag();
`);
```

The script is a string containing the body of an async function (1–8192 characters). **Await one action at a time.** When the script finishes, its work stays visible. To cancel it or clear its work before starting another, run this in the same tab:

```js
zine.bots.stop();
```

Closing the tab or disconnecting also stops the scripted bot, not the group. Bot work is shared and printable. Stopping removes untouched work, but keeps objects people edited and spreads with other people's content. An abrupt server crash can leave items behind.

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
