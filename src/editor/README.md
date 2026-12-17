# Editor reference

[Bot program API](../../docs/bots.md) · [Plugin API](../../docs/plugins.md) · [WebSocket protocol](../../docs/multiplayer.md#sync-reference) · [HTTP API](../../docs/hosting.md#http-api)

[Start the server](../../README.md#quick-start) with Node.js 20+ and open [localhost:8040](http://localhost:8040). Enter a name. Everyone on the same server works on one zine. [Multiplayer](../../docs/multiplayer.md) covers sharing, concurrent edits, offline work and recovery.

## Layout

- A6: 105 × 148 mm, with 6 mm margin guides and a 5 mm white print border. The first pair is the front and back cover. The [cover lock](../../docs/multiplayer.md#participants) is on by default.
- Use **+ spread** to add two inside pages. Duplicate, reorder or remove inside spreads as pairs. Limit: 100 pages including covers, 300 objects per page.
- Select a page, then add text, images or shapes from the toolbar. Paste or drop images directly. Double-click text to edit it.
- Pinch on a trackpad, Ctrl+scroll over the editor or use **− / +** to step through 30%, 50%, 75%, 100%, 125%, 150%, 200%, 300%, 400% and 600%. 100% is calibrated **1:1**. Pinch and Ctrl+scroll zoom around the pointer.
- Scroll horizontally to pan the editor, even when the spread fits. The version wheel hides while the object inspector is open.
- Drag an object across the fold to move it to the other page. Hold Alt to bypass snapping or Shift to toggle proportional resizing.
- Open the panel with Tab. Change your name, cursor, snapping or nudge distance, calibrate **1:1**, or click a participant to visit their page. **bot program** opens the [bot editor](../../docs/bots.md).

## Preview and history

| View | Controls |
| --- | --- |
| Magazine | **M** opens the visible spread in 3D and dismisses the inspector. **M** or Esc restores the original editor scroll position. [Navigation](#magazine-controls). |
| Version history | Hover the right-hand wheel and press ↓ for older or ↑ for newer. Scroll, swipe or click a version. The current spread stays in place. **live** or Esc exits. Only the host can [restore for everyone](../../docs/multiplayer.md#undo-preview-and-restore). |
| Print sheets | **File** in the panel opens the [imposed PDF](../../docs/hosting.md#printing) without printing. |

## Magazine controls

| Input | Result |
| --- | --- |
| Click left / right half or swipe the paper right / left | Previous / next spread. Turning past either cover flips the closed booklet over. |
| Scroll horizontally or vertically over the booklet or numbers | Start a turn. Sustained scrolling advances multiple spreads. Ctrl+wheel is left to the browser. |
| Drag the bottom numbers / click a number | Scrub through spreads / jump to that spread. The strip glides back to centre. |
| ← or Page Up / →, Page Down or Space | Previous / next spread. |
| Home / End | Front / back cover. |
| Right-drag or Shift+drag / double-click | Orbit the camera / reset the camera. |
| Select someone in the participant panel | Close the panel and navigate to their page. |

The bottom wheel navigates **spreads**. The right-hand wheel in the editor navigates [shared versions](../../docs/multiplayer.md#undo-preview-and-restore) without turning pages.

## Editor shortcuts

Outside text fields and dialogs. Use Cmd instead of Ctrl on macOS.

| Shortcut | Action |
| --- | --- |
| Ctrl+Z / Ctrl+Shift+Z | Undo / redo your own edits |
| Ctrl+Alt+Z | Preview the previous shared version |
| Tab / M | Toggle the panel / magazine |
| S / W | Toggle snapping / margin guides on all pages |
| Page Up / Page Down | Previous / next editor page |
| Arrows / Shift+arrows | Nudge by the configured distance / five times that distance |
| Enter / Esc | Edit the selected object / finish editing or deselect |
| Ctrl+D / Delete | Duplicate / remove the selected object |
| [ / ] | Move backward / forward in the stack |

## Credits

- Logo font: Web437 Sharp PC3K Alt-2x by VileR ([int10h.org](https://int10h.org/oldschool-pc-fonts/)), CC BY-SA 4.0
- WebPlus retro fonts: [Oldschool PC Font Pack](https://int10h.org/oldschool-pc-fonts/) by VileR, [CC BY-SA 4.0](plugins/fonts/LICENSE-oldschool.txt)
- Cursor themes picked in the panel come from the [rw-designer.com cursor library](https://www.rw-designer.com/cursor-library);
  each keeps its author and license, shown in the panel
- Cursors: [WinClassic Linux Silver](https://www.rw-designer.com/cursor-set/winclassic-linux-silver) by nibbler, CC BY-NC (see `plugins/cursors/files/LICENSE.txt`)
