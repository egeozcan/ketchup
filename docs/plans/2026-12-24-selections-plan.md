# Real selections: plan

Today a drag with the select tool lifts a rectangle of pixels at once. This plan makes the selection a state of its own: an 8-bit coverage mask of the document that is drawn in several ways, combined, refined, undone and stored, that limits every tool, and whose true outline is what copy, cut, move and transform work on. The mask and the one module that limits a pixel change by it are what layer masks, gradients and filters will use next.

Numbers below were measured with small Playwright scripts in headless Chromium **without a GPU**, on a 4096×4096 document ("lasso" = a wavy 1500-point outline round about 40% of it; "noise" = every pixel random, the worst mask there is). Read them as relative costs.

## 1. What people can do

### 1.1 Selecting

One tool, **Select** (`V`), with five shapes. The shape, its options and how it combines are in the tool's settings.

| Shape | Mouse or pen | Touch |
|---|---|---|
| Rectangle | drag; Shift *after* the press makes a square | drag |
| Ellipse | drag; Shift after the press makes a circle | drag |
| Lasso (`F`) | draw freely; letting go closes it | same |
| Polygon | a point where the pointer lifts; Shift snaps the side to 45° | the same: tap, or slide to where it should be |
| Wand (`W`) | click | tap |

- **Click or drag?** One rule for every press here and in §1.2, measured on the screen whatever the zoom: a press is a click until it has moved more than 3 CSS px with a mouse, 10 with a finger or pen (as for a click that ends a float today). From then on it is a drag from where it began, even if it comes back. (In document pixels, as today, a tap drifting by 1 px on a 4096² page fitted to 1280 × 800 would select 6 × 6 pixels nobody sees, and nothing could be painted outside them.) A drag that ends with nothing (a box that rounds to nothing, a lasso with fewer than 3 points or that covers no pixel, anything wholly beside the document) counts as a click too.
- **Rectangle and ellipse** show `320 × 200` beside the pointer while dragging. The box of either rounds to whole pixels, so a rectangle's edge is always hard. A rectangle ends at the page's edge and so do its numbers; an ellipse goes on beyond it, or its curve would change. Where it rounds to nothing in one direction only, at 100% or closer, it takes the row or column of pixels the drag ran in (the one its middle lies in), so a line one pixel wide can be selected; further out nobody can aim at one, and it is a click. A drag may start or end outside the document; only what is on it counts.
- **Lasso** fills by the nonzero rule, so an overlapping end leaves no hole.
- **Polygon** closes on: a press within 8 CSS px (touch: 22) of the first point, a double click, Enter, or **Done** on the canvas chip. Backspace, Undo (key or button) and the chip's **Undo point** take the last point back; Escape or **Cancel** drops it all. Panning, zooming and pinching work in between. Fewer than 3 points select nothing: *Done* is disabled then, Enter waits, and choosing something else drops it. Choosing another tool, shape, layer or command closes it if it has 3 points, but Deselect always drops it. An unfinished polygon isn't stored.
- **Wand** selects pixels whose four channels are each within **Tolerance** (0 to 255, default 32) of the one pressed: only those connected to it (**Connected**, on) or anywhere, on the active layer or on what is visible (**All layers**, off). It works on a hidden active layer only with All layers; otherwise the chip says "This layer is hidden". A click on the workspace beside the document deselects. A press that slides on where nothing lifts still picks with a mouse or pen, and picks nothing with a finger, as the fill does.
- **Smooth edge** (on) antialiases ellipse, lasso and polygon. For the wand it adds partly selected pixels just *outside* the area and never takes from inside, so deleting a wand selection leaves no outline behind and filling it runs under antialiased line art. Off: only 0 and 255, for pixel art.

**Combining.** Four buttons: *New*, *Add*, *Subtract*, *Intersect*. A modifier held **at the press** overrides them for that selection: Shift adds, Alt subtracts, Shift+Alt intersects (when nothing is selected, they don't, and Shift constrains at once; on a handle that shows they are the handle's, §1.2). The cursor is a crosshair with +, − or ∩. With nothing selected every mode starts a new one. A click with the rectangle, ellipse or lasso in *Add*, *Subtract* or *Intersect*, or with Shift or Alt held, changes nothing, so a stray tap, drifting or not, can't cost a selection built from several pieces. The mode lasts for the session and isn't stored. If nothing is left, the selection ends and the chip says "Nothing is selected any more".

Coverage combines as `max(a, b)`, `min(a, 255−b)`, `min(a, b)`: adding the same area twice changes nothing, soft edges included, and invert agrees with all three.

### 1.2 With the select tool: moving stays as quick

| Today | Now | Steps |
|---|---|---|
| drag a box, drag inside to move | same | same |
| drag a box, drag a handle to resize or rotate | same: the box, its 8 handles and the rotation handle show round the selection, and dragging one lifts and starts | same |
| click outside to finish | same: puts the pixels down *and* deselects, one undo step | same |
| Delete, Ctrl/Cmd+C, X, D, T, Enter, Escape | same pixels; Delete and Copy leave the area selected | same |
| Ctrl/Cmd+A, then drag | same; the box is the document, not the content | same |

What a press does (shape rectangle, ellipse or lasso, mode New, a selection present, no float):

1. on a handle, then dragged: lift and resize or rotate from where the press was, also with Shift (evenly) or Alt (about the middle, which floats learn with this) already held, as on a float (Ctrl/Cmd on a corner or side: perspective or skew, as now; a Mac opens the browser's menu on Ctrl+press, so with the select tool `_onContextMenu` holds it back while something is selected, as it does for a float);
2. inside the outline, then dragged: lift and move. Inside means the coverage the ants run along (§2) or more, so it holds for a selection too soft to reach 50% anywhere. With Ctrl/Cmd held: only the outline moves, not the pixels;
3. on a handle or inside, a click: nothing;
4. outside: a drag draws a new selection replacing this one (one step), a click deselects;
5. within 400 ms and 6 px of the end of a press on a float's ✓ or ✗: nothing, as for the stamp today, or the second click of a double click would deselect, pick or start a polygon.

With the polygon or wand, 1 and 2 hold too, and a click, wherever it is (on a handle too), starts a polygon or picks. Once a polygon has begun, every press adds to it. With another mode, or Shift or Alt held at a press beside the handles, nothing lifts: it draws.

**Handles** show only where they work: select tool, mode New, no polygon or Move outline under way. (They stay with Shift or Alt held: scaling evenly is what people hold Shift for before they press a handle, and anywhere else is left for adding.) **The drag that lifts does what was on screen when it was pressed**: a handle that showed starts that handle, any other lift is a move; the ✓/✗ that come with the lifted pixels take only later presses. Handles are sized for the last pointer on the canvas, at first for a finger where that is the device's main pointer. As on a float today, a first touch that would find something else under it among the finger's larger ones only brings those up (a tap of the polygon or wand still counts).

**On a hidden layer** whatever would change the selected pixels does nothing but say "This layer is hidden": lifting (drag, handle, arrow keys, Transform, Duplicate), Delete, Cut, the Fill command and Clear. Selecting works, and so does Copy, which changes nothing.

**Where the layer has no pixels in the area** the same things do nothing but say "The selected area of this layer is empty", and so does Copy. (Not Fill, which is there to change that, unless the layer's alpha is locked.) A float with nothing in it would be a box that moves, looks like the outline going along, and leaves an empty step in history; Ctrl/Cmd+drag and Move outline are there to move the outline.

**Lifted pixels** are the float of today (handles, ✓/✗, typed values, perspective), cut out by the true outline with its softness. Then:

- ants, handles of the selection and the chip are hidden; the float has its box;
- ✓, Enter, or choosing another layer or tool (but Select, Hand and Move, which keep it) puts it down and **the selection goes along**, moved, scaled and warped as the pixels were; a click outside puts it down and deselects (a stamp's leaves the selection, which was never the stamp's); ✗ or Escape puts pixels and selection back;
- all of that is one history step: undo brings back pixels and outline together;
- a float that is where it was lifted from, soft edges or not, leaves the layer exactly as it was (§3.4).

**Arrow keys** nudge selected pixels by 1 px, with Shift by 10 (select and move tools; lifts first).

**Move outline** (a command, for touch and keyboard, where there is no Ctrl-drag) arms the outline: until **Done** on the chip or Enter, drags anywhere and arrow keys move only it, panning and pinching work, and nothing is clipped at the page's edge before the end. It is one step. Escape, Undo or **Cancel** puts it back; another tool or command means Done, and so does choosing the select tool, a shape or a mode again, which would otherwise seem to do nothing. A click moves nothing, with the wand and polygon either.

**Move tool** (`M`) with a selection: a drag *anywhere*, on the outline or beside it too, lifts and moves the selected pixels, and the float stays live, so a second drag doesn't pick up what is now under it. This tool only moves: neither the selection nor a float shows handles with it, the float keeps its box and ✓/✗ (its handles are back with the select tool), a drag from anywhere but those two moves it, and a click does nothing: also on a float it moves only once the press is past the threshold of §1.1, so a tap that drifts nudges nothing. The cursor is `move` everywhere but on ✓ and ✗. Shift keeps to an axis. Without a selection or float it moves the layer as today.

**Ctrl/Cmd+T**: with a selection lifts it; without one, or with everything selected, the layer's content as today, and once that has been changed no selection is left.

### 1.3 Commands

In the **Selection** panel (§2). They finish work in progress first (typed text, a float, a polygon) and are ignored mid-gesture, as Ctrl+A is today.

| Command | Keys | Does |
|---|---|---|
| Select all | Ctrl/Cmd+A | the whole document (switches to the select tool, as today) |
| Layer's pixels | Ctrl/Cmd+Shift+A | the active layer's pixels, their alpha as coverage (not the layer's opacity setting); switches to the select tool like *Select all*. Also "Select Pixels" in the layers panel's two menus, and Ctrl+click (Cmd on a Mac, whose Ctrl+click opens the layer's menu) on a layer's thumbnail (with Shift, Alt: add, subtract, both: intersect), which doesn't change the active layer |
| Deselect / Reselect | Shift+D; Escape deselects | Deselect is the one command that leaves an open text box or placed stamp as it is, so what the selection cut off shows at once. Reselect brings back the document's last selection since it was opened, if its size hasn't changed |
| Invert | Shift+I | with nothing selected: selects all |
| Move outline | | §1.2 |
| Grow, Shrink, Soften | | by the **Amount**, 1 to 200 px, default 8 |
| Transform | Ctrl/Cmd+T | |
| Copy, Cut, Duplicate, Paste | Ctrl/Cmd+C, X, D, V | §1.4 |
| Fill | Alt+Backspace, Alt+Delete | the selected area with the current colour (alpha lock kept). Lifted pixels and a stamp are put down first; under pasted ones, which end the selection, it does nothing |
| Delete | Delete, Backspace | the selected pixels of the active layer; the selection stays. With *any* tool while something is selected |

`Ctrl/Cmd+D` stays Duplicate; people of this app know it. Free keys used: `W`, `F`, Shift+`D`, Shift+`I`, Alt+Backspace/Delete. Ctrl/Cmd+Shift+A lifted the whole canvas until now; Ctrl/Cmd+A followed by a drag does that.

**Grow and Shrink** move the outline out or in and keep its softness. **Soften** blurs the edge; softness reaches about *Amount* px to each side. The outline hardly shows softness, so from one of these three until the next press on the canvas, another command (but Invert, which shows the same edge from the other side, and Undo), a tool change or the closing of the desktop's panel, what isn't selected is **shaded in proportion** to how little it is selected. On a phone, whose sheet covers much of the canvas, it stays as the sheet is closed by a tap beside it. Grow has nothing to do, and is disabled, with everything selected.

**At the page's edge** Shrink and Soften take a selection that reaches it as going on beyond: a sky selected up to the edge gets a soft lower border and stays full along the top and sides, with no pale fringe round the page. The checkbox **Also at the page's edge** (off, remembered) treats that edge like the rest of the outline. With everything selected it is the only outline there is, so the box then shows ticked and can't be changed: select all, shrink 40, invert, fill makes a frame; select all, soften 100, invert, fill a vignette.

**Long commands** (a big Soften or Grow takes a second or two on a huge page) never freeze it. Meanwhile the pointer is `progress` and the chip says "Working… **Cancel**" (a finger has neither pointer nor Escape); panning, zooming and changing layer, colour or tool work as ever; Undo or Escape calls the command off. A press or command that needs the result waits for it and then happens in full, on the layer and with the tool, colour and settings it was made with, whatever is chosen by then: a stroke begun too early appears as soon as the outline is ready. If its layer has been deleted meanwhile, it is dropped.

Escape does one thing per press: closes a menu or panel; calls off a running command; cancels a float, crop, polygon, moved outline or drag; finishes text; then deselects, whatever the tool.

### 1.4 Copy, cut, paste, duplicate

- **Copy** takes the selected pixels, cropped to the selection's bounds, to the internal and system clipboard, and changes nothing. Of a pixel partly selected it takes that much, up to all there is of it: `min(alpha, coverage)`, as lifting, Cut and Delete do. (First built as `alpha × coverage`: of what *Layer's pixels* selects, a pixel half there would then be taken by a quarter, and a ghost of the drawing stayed where it had been.) Transparent pixels only: nothing is copied, and the chip says so (§1.2). Without a selection or float it does nothing, as today; with a float it copies that and puts it down, as today.
- **Cut** is copy and delete, and ends the selection, in one step, of a float too.
- **Delete** of lifted pixels leaves the outline where they were.
- **Paste** makes a float where it was copied from, as today, not limited by the selection. The selection ends with it, in the same step (an image from outside: with the step that adds its layer). Cancelling or deleting the float brings the selection back.
- **Duplicate** makes a float of the selected pixels in place, leaving the originals and the clipboard as they are; the selection goes along.
- **Define brush** (in the Selection panel; for lifted pixels beside the transform's fields, as today) takes the selected pixels without lifting them.

### 1.5 The selection limits every tool

| Tool | With a selection |
|---|---|
| Brush, eraser, airbrush, wet brush, every blend mode, on locked layers, with symmetry | paints only inside, in proportion to coverage. The preview is what commits. Symmetric copies are limited where they land. A wet brush still picks up colour from outside |
| Fill | starts at the pixel under the pointer (until now the nearest corner of one), spreads only through selected pixels and stops at the outline; soft edges get part of the colour. With symmetry, what isn't selected counts as beyond the document when counterparts are compared |
| Shapes, text, stamp | cut off at the outline, in the preview too, where what will be cut off still shows at a quarter of its strength while it is drawn, typed or placed. The selection stays put while a stamp is moved |
| Clear layer | clears only the selected pixels; its label becomes "Clear selected pixels" |
| Eyedropper, hand, crop, image menu, merge, flatten, export, layer operations | not limited. Export never shows a selection |

Alpha lock is honoured where it is today: not by shapes, text, stamps, lifting and Delete.

**Working where nothing is selected** is the surprise to expect, since a selection now outlives the drag that made it. A stroke, fill or shape that ends without having touched a selected pixel makes no history step, and the chip lights up for 5 s: "Only the selected area can be painted. **Deselect**". A text box or placed stamp with no selected pixel under it says so at once and for as long as that is so: "This text is outside the selection. **Deselect** · **Discard text**" (stamp: "This stamp …", Deselect only; on a phone the buttons take a second line where there is more than one, and the app's notices move below that). A message that lasts 5 s takes its place meanwhile, with Deselect alone, and ends early once something is recorded. Deselect leaves it open, now whole.

Typed words are never lost this way unasked. A text box of which nothing would land can't be finished: a click outside it, a command, Undo, a save, an export or hiding the page leave it open, and Escape deselects instead, so the next Escape finishes it whole. Another tool puts it away, and choosing Text brings it back as it was. As long as it waits, the chip says so under every other tool, with or without a selection: "Your text isn't in the drawing yet. **Edit text** · **Deselect** (while something is selected) · **Discard text**", the first of which chooses Text. While it is open or put away, leaving the page asks first, as for unsaved work, and so does opening another project: "The text you typed isn't in the drawing yet. Discard it?" Turning, flipping, cropping or scaling the whole image takes its place along, as far as the page still has it. It ends by *Discard text*, by emptying it, by a yes to that, or when another tab or a host's next document takes the project's place (one that fails to open gives it back); only an editor that goes without being asked (a hidden page the browser drops, an element its page removes) loses it without a word. A box with only spaces or line breaks counts as empty: it closes as an empty one does today, and says nothing.

**Fill gets Tolerance** (0 to 255, default 32) in place of the size slider, which does nothing for it.

### 1.6 Everything else

- **Undo** covers every selection change. Steps that only change the selection have a limit of their own, 50, and never push out a step of the drawing (§3.6).
- **Whole-image operations and crop** carry the selection along; undo and redo restore each side exactly. If nothing of it is left after a crop, it ends.
- **Layers** may be changed, added, deleted, merged, hidden: the selection belongs to the document and stays.
- **Reload, project switch**: stored with the project, comes back.
- **Child Mode**: no ants, no handles, no chip, no limits, tolerance 32; no select tool either (`V`, `W` and `F` do nothing), but for a float (Ctrl/Cmd+T, a paste), after which the pencil is back; text put away waits unseen; Undo and Redo pass over selection-only steps, and Redo takes along those that follow, so it leaves everything as Undo found it. On leaving it the selection is there again. Whole-drawing Clear ignores it.
- **Read-only tab**: ants stand still, no chip.
- **Embedded**: the same; selection changes alone never make `modified` true, `exportImage` commits work in progress and ignores the selection; text that can't land isn't in it and keeps `modified` true. No new public API.

## 2. Where it is

**Desktop bar, select tool, no float** (one row from 1024px; it has 870px beside the image button there):

`image menu | ▭ ◯ lasso polygon wand | ■ ■+ ■− ■∩ | options | Selection ▾ | hint`

- Shapes and modes are 34px icon buttons like the shape picker (`role="group"`, `aria-pressed`, titles "Lasso (F)", "Add to selection (Shift)").
- Options: *Smooth edge* for all but the rectangle; for the wand also Tolerance (72px slider, value), *Connected*, *All layers*. The three are labelled checkboxes from 1200px, icon toggles with titles below. Built, the whole bar ends for the wand, the widest, at 896px of 1024, and at 1143 of 1200 with the words, *Selection ▾* included.
- From 1200px, with nothing selected, a hint takes the free room: "Drag to select, then drag inside to move" (but for *New*, only "Drag to select"), for the polygon "Click to set its corners, Enter to finish", and for the wand, whose options leave room for one only from 1500px, "Click a colour to select its area". It is the last thing on the bar, or *Selection ▾* and its open panel would jump sideways with each command that selects or deselects.
- **Selection ▾** is a `settings-panel` dialog like Symmetry's: "Selected: 320 × 200" or "Nothing selected"; buttons *All, Layer's pixels, Invert, Move outline, Deselect* (or *Reselect*); **Edge**: the Amount slider with number field, *Also at the page's edge*, *Grow, Shrink, Soften*; **Selected pixels**: *Transform, Copy, Cut, Duplicate, Paste, Fill, Delete, Define brush* (the last was in the bar, which has no room for it beside the rest). Icons with labels, keys in titles. What needs a selection is greyed without one, by `aria-disabled` rather than `disabled`, so that the keyboard stays on a button that has just made itself useless (Cut, or Grow for as long as it runs). *Transform, Move outline, Duplicate* and *Paste*, which go on on the canvas, close the panel and hand it the keyboard.
- A live float shows today's transform fields.

**Phone**: the group's sheet has shapes and modes as rows of 44px tiles, the options as checkboxes and slider, then the panel's sections inline; it scrolls as it does for the brush. The same four commands close the sheet; the others leave it open. (It takes 600 of 844px with everything in it, so of a page fitted to the screen little shows above it: the size it says, the message on the chip and the shading once it is closed tell what a command did.) The Select button and rail icon show the current shape.

**The chip**, on the canvas (bottom left on desktop, top centre on phones, 30px and 40px high, above `#preview`; from there it goes on down, on desktop up, to where it covers no handle or button of the selection, a stamp or the symmetry centre, but never while a pointer is down; on the phone the app's notices, which also sit at the top, are below it), shows whenever something is selected or text is put away (§1.5) and no lifted or pasted float, crop or "Move centre" is active (a stamp, which it limits, doesn't hide it), whatever the tool: a small dashed square, "Selection", and **Deselect ✕** (title "Deselect (Esc)"). It explains limited painting when the outline is out of view, and is the way out without a keyboard. While a pointer is down on the canvas it is faded and takes no press. During a polygon it holds **Done, Undo point, Cancel**; during Move outline "Drag to move the outline", **Done, Cancel**; while a long command runs "Working…", **Cancel**. Its messages are `role="status"`; a visually hidden status says "Selected 320 by 200 pixels" and "Nothing selected" on changes.

**Ants**: one CSS pixel wide, black and white dashes of 4, moving 1px every 125 ms, along the 50% line (or half the mask's peak if a softened mask never reaches 50%: `Mask.level`, by which presses are judged too), on the inner side, following pixel steps when zoomed in, and along the document's edge. Standing still with `prefers-reduced-motion`.

## 3. Design

### 3.1 The mask: `src/engine/mask.ts`

```ts
export const MASK_TILE = 256;
/** 0 or 255 for a uniform tile, else 256×256 bytes row by row. Never written once in a mask. */
export type MaskTile = 0 | 255 | Uint8Array;

export class Mask {
  readonly width: number; readonly height: number;      // the document's
  readonly tiles: readonly MaskTile[];                  // `rows` rows of `cols` = ceil(width / 256)
  readonly bounds: PixelRect | null;                    // of coverage > 0, exact; null = empty
  readonly solid: boolean;                              // everything in `bounds` is 255 (a pixel rectangle)
  readonly everything: boolean;                         // solid and the whole document
  readonly level: number;                               // coverage that counts as inside: 128, or half the peak, rounded up, if no pixel has that
  static rect(width, height, rect): Mask;               // cut off at the document's edges; like tiles share an array
  static tiles(width, height, tiles): Mask;             // normalises uniform tiles
  at(x, y): number;                                     // 0 outside
  read(x, y, w, h): Uint8Array;                         // a region, 0 outside
  touches(rect): boolean;                               // any coverage in it
  get bytes(): number;                                  // of its tile arrays, one that stands in several places once
}
```

8 bits, like canvas alpha: more precision could not reach a layer. Immutable, so a mask is a value: history keeps references, a stroke holds the one it began with, and operations share the tiles they don't change. Bytes of an edge tile beyond the document mean nothing; everyone clips (uniformity is judged by the part inside). An empty `Mask` is valid (a layer mask hiding all); "no selection" is `null`, and the controller turns an empty result into it.

Why tiles rather than one cropped array: select all, invert, and adding a small shape to a big selection cost what changed (subtracting a 600px lasso from the big one: 1 ms); a lasso holds 68 arrays (4.4 MB), not 16 MB; and painting on a layer mask will replace the tiles touched. What is found out about an array is kept by it in a `WeakMap`, with the size of the part on the document it holds for (an array may stand in several places, and in masks of several sizes): its peak, the box of its coverage and whether that box is all 255. `bounds`, `solid`, `everything` and `level` are put together from these, and a new mask reads only its new tiles: a 600px shape added to the lasso softened by 32 takes 0.1 ms, to noise 2.5, where reading all the data tiles again took 8 and 23.

**`src/engine/mask-ops.ts`** (pure; `mapNeighbourhood` and what is built on it, `fromAlpha` and `matching` are generators, driven in slices like the fill, or by `runToEnd` where known to be short):

- `combine(a, b, 'add' | 'subtract' | 'intersect')`: `a` itself if nothing changes, so a command that did nothing is seen by `===`; masks of different sizes are a `RangeError`. `invert`, `translate(mask, dx, dy)` (whole pixels, exact, clipped; 25 to 40 ms).
- `rasterise(width, height, points, smooth)`: a closed line through `points`, in plain arithmetic without a canvas or `Path2D`. Every side adds to the pixels it runs through the exact share of each that lies to its right, and a running sum along the row gives coverage times how often the line goes round, so min(1, |sum|) is the nonzero rule; tiles no side crosses are 0 or 255 at once. 30 to 45 ms for the lasso (68 data tiles). Without `smooth`, a pixel is in from half covered. `ellipsePoints(box)` gives an ellipse's corners, within a hundredth of a pixel of it. (First built as planned here, with `fill` on one 256² scratch canvas for each tile the outline crosses: that differed from a whole-document `fill` by up to 135 levels, since Chrome moves the ends of sides to quarter pixels and cutting a side at a tile gives it other ends. Even the whole-document `fill` is up to 42 levels off the true coverage, where this is within 4 of an 8× supersampled one, about that one's own error. Only a pixel in which the line crosses itself is a guess.)
- `mapNeighbourhood(mask, kernel, outside)`, where a `Kernel` is `{ reach, run(src, w, h) }`: for each block of output (1 tile a side for a reach up to 64 px, 2 up to 160, 4 beyond) reads it with `reach` px round it; a uniform block is copied as such, another goes to the kernel. Beyond the document it reads the nearest edge pixel's coverage (`'edge'`: the selection goes on) or 0 (`'empty'`: *Also at the page's edge*, or everything selected). This is how a blur filter limited to a region can work later.
  - `soften`: three box blurs each way in 16 bits, sigma = Amount / 2. The boxes' ends weigh a fraction (Gwosdek's extended box), or small amounts would all come out as one of a few widths. Within 3 levels of a true Gaussian along a straight edge, 5 where edges meet. 8 px: 0.2 s in all, 70 of 256 tiles; 100 px: 0.8 s; 200 px: 1.1 s. Tried on a band across the top of the page, softened by 100: with `'edge'` only its lower border softens and the page's edges keep 255, with `'empty'` they fall to 128.
  - `grow`: running maximum (van Herk), which works on soft coverage, along lines one after the other: across, down, both diagonals and the four directions between those (2 px by 1). Together they are a polygon of 16 sides that holds all of the circle and reaches at most 1 px or 4% beyond it (`roundShape` finds the lengths; amounts too small for some of the lines do without). 8 px: 0.17 s; 200 px: 1.1 s. `shrink` is the same with the minimum. (First built as planned, across, down and along the diagonals only: with lengths corrected to reach `r` that is an octagon, whose corners show on a grown circle or lasso at larger amounts. Growing comes out the same with either `outside`: the edge pixel nearest to a point in the shape is in it too, so Grow has no option.)
  - `smoothOutward` for the wand: a pixel outside gets the share [1 2 1; 2 0 2; 1 2 1]/16 of its selected neighbours; selected ones stay 255.
  - A 4×4-tile block takes 100 to 200 ms in one go, so kernels yield between passes and within the long ones; the longest slice measured is 15 ms, and none may exceed about 30.
- `transformMask(mask, change: DocumentTransform)`: turn, flip, offset and pixelated scale by moving bytes; smooth scale by drawing the coverage as alpha the way layers are scaled.
- `fromAlpha(source)`, `matching(source, colour, tolerance)`: tile by tile from a `PixelSource` (below), 110 and 135 ms for a whole layer, 3 ms the worst tile. `fromImageAt(width, height, image, x, y)`: the alpha of an image already in memory, at its place in the document, in one go (a warped float's coverage).

### 3.2 The one place where a mask limits a change: `src/engine/mask-limit.ts`

```ts
/** A mask ready to limit drawing. Owns an alpha canvas of its bounds, made when first needed. */
export class MaskLimit {
  constructor(mask: Mask);
  readonly mask: Mask;
  readonly bounds: PixelRect;   // without size when the mask is empty
  prepare(): void;              // makes the canvas ahead of time
  /** Multiplies what is on `ctx` (whose transform maps document pixels) by the mask: inside `region`, or all of it. */
  apply(ctx: Ctx2D, region?: PixelRect): void;
  /** Takes what the mask covers off a preview on `ctx`: the part that will stay, which is drawn over it. (Pixels are taken off a layer by `removePixels`.) */
  erase(ctx: Ctx2D): void;
  update(mask: Mask): void;     // another mask: rewrites only tiles that differ if the frame is the same
  release(): void;
}
/**
 * Lays what `draw` paints within `region` onto `target` with `op` (source-over by default). With a limit it is
 * painted on a scratch canvas of `region` (as far as it is on the document), limited and laid; without one, straight on `target` with `op` set round
 * the call, so another `op` than source-over is for a single fill. `draw` never sets the operation itself.
 */
export function drawLimited(target, region, limit: MaskLimit | null, draw: (ctx) => void, op?: GlobalCompositeOperation): void;
/** Whether `limit` lets any of that paint through: for a change that left the layer as it was, to tell a miss from paint of the colour that was there. */
export function lands(region, limit: MaskLimit, draw: (ctx) => void): boolean;
/** For results made in memory: after := before + (after − before) × coverage. Yields after each tile it had to copy or mix. */
export function* limitPixels(before: ImageData, after: ImageData, x: number, y: number, mask: Mask): Generator<void, void>;
/** What `mask` takes of a layer's pixels, in its bounds; and the layer without them. */
export function takenPixels(layer: Ctx2D, mask: Mask): ImageData;
export function removePixels(layer: Ctx2D, mask: Mask): void;
```

Three rules, and nothing else in the app may do it another way:

1. **What is painted is multiplied by coverage before it is laid down.** For every operation used here (source-over, source-atop, destination-out, destination-over, the canvas blend modes and `blendKeepingAlpha`) the result is linear in the source's alpha, so laying `source × m` *is* the mix `before × (1−m) + after × m`. Measured on random pixels with the 15 brush modes, eraser, *behind* and *clear* among them, at opacity 1 and 0.6: nothing changes where m = 0, nothing differs from an unlimited stroke where m = 255, at most 2 to 4 levels of 255 (premultiplied) from the ideal mix between, and alpha on a locked layer changes by exactly 0. The one exception is colour burn, colour dodge and hue, whose formulas divide by nearly nothing for some colours at the very end of a channel, so that rounding to 8 bits shows: up to 60 levels off between on random colours, under 4 with an ordinary soft stroke.
2. **What is computed from the layer** (the fill's patch; filters later) goes through `limitPixels`: premultiplied mix, `before` byte for byte at 0, `after` at 255, and the same alpha where both have the same. It goes tile by tile (one of 255 is skipped, one of 0 gets its rows copied from `before`) and is driven in the caller's slices. A whole 4096 × 4096 page takes 70 ms under the lasso softened by 64 px and 230 to 300 ms if every pixel is partly selected, no tile over 4 ms.
3. **What is taken off a layer** (lifting, Copy, Cut, Delete, Clear) is `min(alpha, coverage)` of each pixel, and the rest stays: coverage says how much of the pixel is selected, not what part of what is there. So what is selected by its own alpha goes whole, and so does a part with a soft edge that is moved a second time. It is worked out in memory, a tile at a time, but for tiles of 255, which are cleared.

`apply` is `destination-in` under a clip to `region` (without the clip it would clear the rest), `erase` is `destination-out`. A `solid` mask is a `fillRect` and needs no canvas; with `everything`, `apply` returns at once, and with an empty mask it clears. The alpha canvas covers the mask's bounds rounded out to tiles; uniform tiles are `fillRect`, others `putImageData`: 30 ms for the lasso, so it is made in idle time (`prepare`) once a selection changes while a limited tool is active or such a tool is chosen, else at the press. The canvas belongs to the `MaskLimit`, never to the `Mask`, or 50 history steps would each keep one. A layer mask will own a `MaskLimit` and apply it to its layer when compositing; a gradient is a `drawLimited`.

**No double application**: a lifted float has already been multiplied, so it carries no limit. Only a stamp does.

### 3.3 The tools

`DrawingCanvas._limit` is the current `MaskLimit`, or null without a selection, with everything selected, or in Child Mode. Null takes today's code path unchanged, so without a selection results are byte-identical and cost nothing.

- **Strokes.** `StrokeOptions.limit` is fixed at `begin()`. In `StrokeBufferPool.commit`, after tinting (also for the eraser and colour mode, which aren't tinted), `limit.apply(ctx, bounds)`, then `paintStroke` as now. In `_composite`, a limited stroke always goes through `_strokeTintCanvas` (`_tintStrokeRegion` copies; tints if there is a colour; applies the limit), then the direct draw or `paintStroke`. It redoes only `takePreviewDelta()` or the symmetry regions, not the stroke's whole box: 0.4 ms for 200 × 200 px (0.3 without the mask), where redoing a 3000 × 2800 box took 100 ms (43 without). The first frame of a stroke does it all. Both ends run the same steps in the same order, so preview equals commit; where a see-through stroke is laid straight on the display, up to 1 level of rounding stays, as without a selection. The commit limits the stroke's box once. The history region is the stroke's box within the mask's bounds; if they don't meet, nothing is laid and nothing recorded. The chip's message goes by what landed: only after a stroke that changed no pixel, `StampStrokeEngine.landed()` reads the limited stroke back (`mask.touches` of its regions would take a stroke that only came near a selected pixel for one that touched it).
- **Fill.** `fill.ts` splits into `planArea(source, x, y, { tolerance, barrier })` (today's growing search and flood, giving the area) and the painting of it. `barrier` gives the mask's coverage over the region read, and 0 is a wall. Two things in today's code need care: the shortcut for a region of one colour, which never floods, is taken only if the barrier has no 0 in that region, or a tap in one of two selected islands on an empty layer fills both; and `visited` marks the area 1 and walls 2, with the flood stopping at anything but 0 while `contains`, `compact`, the count and the bounds take only 1 as area. `planFill` keeps its early returns for a fill that would change nothing (a wand needs the area all the same), paints, then runs `yield* limitPixels(…)` over the patch, so the end of a fill comes in slices like the rest. `planSymmetricFill` passes both on; a copy that lands on coverage 0 finds nothing there, and `covered()` skips samples where coverage is 0, as both do off the document. Tried with a changed copy of both files: of two islands only the tapped one fills; a disc fills with the selected half of its mirror twin; one without a twin leaves the other side alone. A 4096 × 4096 page takes 665 ms without a barrier (today: 661) and 626 ms with one.
- **`PixelSource`** is `{ width, height, read(x, y, w, h): ImageData }`: a layer's context, or for "All layers" the visible layers composited into a scratch canvas of just that region on transparent (so white and empty differ). `readRegion` takes one.
- **Shapes and text**: `drawLimited` with their known regions (`symmetricShapeRegion`, and for the preview, which goes on beyond the page, `symmetricShapeBoxes`; `textBounds`). A drawing of alpha `a` has to look like `a (m + 0.25 (1 − m))` in the preview: what the commit lays plus a quarter (`CUT_OFF_ALPHA`) of what it will cut off. So it is drawn once, whole, on `_limitedViewCanvas`, a scratch canvas with the view's bitmap and transform; that is laid on the emptied `#preview` at 25%, followed by `limit.erase`; then the scratch gets `limit.apply` and is laid over with `lighter`. Guides and the text's frame, highlight and caret come last and stay whole. (Drawing it a second time underneath with `destination-over` is no shortcut: it thickens every antialiased edge, by up to 16 levels, and turns fill and outline round.) Tried with text, a thin line and a filled, outlined ellipse at 100% and 40%: no difference from the commit where coverage is 255, at most 2 levels from the formula elsewhere. Only the drawing's box in the view is worked on (both canvases are clipped to it): 4 ms for a quarter of a 1019 × 738 view and 10 for all of it, 14 and 46 at 2360 × 1440 (without a selection, today's path: 0.4 and 1.4).
- **Text that can't land**: text without a character that isn't white space is none, in `_commitText()` and `hasPendingText()` alike. `_commitText()` draws other text limited; if that changes no pixel and `lands` finds nothing let through, it returns false and leaves the box open (on Escape the canvas then deselects: `escapeText`). `finishWork` and `undo` go on past such a box; `finishWork({ final: true })`, where the project goes to another tab or build (lost lock, deleted project, closing storage), closes it whatever; a hand-over does only once it has let go of the project, which it may yet keep. When the tool changes, a float starts or the editor leaves the page's DOM, `_textAway` keeps text, position and caret until Text is active in the page again; `_moveText` takes them along with a `crop` entry, its undo and its redo. `setHistory` drops both. While typing, the message goes by `mask.touches` of the box of each line that isn't blank (a stamp's: of the float's bounds), worked out when the text, its place or the selection changes; a commit that finds nothing landing lights it in any case.
- **What such text holds up**: the open box is what typed text is today, so Redo waits and `_hasUnsavedWork()` is true. Put-away text does neither: Redo can't touch it, and as unsaved work it would keep an editor out of the page from ever letting go of its project. Either one (`hasUnplacedText()`) makes `_onBeforeUnload` ask even with nothing `_dirty`, makes `_beginSwitch` ask (in the words of §1.5 if nothing else is unsaved; deleting the open project closes the text first), counts in `modified`, and holds back an update's reload (through `hasInteractionInProgress`).
- **Stamp**: `_drawFloatInView` replaces the direct calls of `renderTransformed` in `_composite` and `_drawLayerWithTransformInView`, and `_layFloat` those of `commit` in `commitTransform` and `previewFloatCommit`. In the document a limited float is a `drawLimited` over its bounds (in `_layerWithTransform` too). In the view it goes through `_limitedViewCanvas` (`_drawLimitedInView`, which shapes and text use too), never `_transformViewCanvas`, which `_drawLayerWithTransformInView` is drawing on at that moment. A stamp, a text box and a shape under way exclude one another, so they share that canvas; it is released (0 × 0) when the one it was made for ends, in `setHistory` and on disconnect. The part cut off is drawn on `#preview`, under the handles (`TransformManager` gets an `underlay` callback), as the float at 25% of its layer's opacity and then `limit.erase`; not on a hidden layer. `_floatCommitKey` and `getFloatKey` include the revision of the selection (`_floatStateKey`), or deselecting under a resting stamp would find the old commit cached and its layer "unchanged" in the next save.
- **Clear, Delete**: `removePixels`. **Fill command**: `drawLimited` with a `fillRect` of the colour, source-over, or source-atop on a locked layer.

### 3.4 The float

- `_liftSelection()`: the float's image is what `takenPixels` gives, as for Copy (`_takeSelected`); if there is nothing in it, that is said and nothing more happens; else `_captureBeforeDraw()`, the layer gets the hole by `removePixels`, and `_startFloat` makes the `TransformManager` as today, with the mask's bounds as its rectangle. 95 ms for 2800 × 2700 pixels, and its commit 100 to 130.
- **The view may change under that drag**: below about 950px the fields of the float give the bar a second row, 43px high, as the drag that lifted it goes on. So with a pointer down `_resizeToFit` keeps the document where it is on the screen, not in the middle of the view; the difference is made up with the next resize, when the row goes again.
- **The drag that lifts is not judged by the float**, whose `onPointerDown` tests ✓/✗ and then its handles, though none of them need have been on screen. (Tried by touch, a 110px selection on a phone: a press 20px inside its right edge or 10px below it resized it, one 50px above turned it, and one where ✓ came to lie in a whole page's selection did nothing.) The controller settles what a press means as it lands, also if it then waits for a job, from the handles it had drawn: one of them, else a move. Once the press has moved far enough the controller lifts, calls `grab(kind, docPoint, modifiers)` with it and passes on the moves since. `grab`, split off from `onPointerDown`, starts a move, a turn or a handle's resize, skew or perspective and tests nothing (tried: from all four places the pixels then move, whole). If that press becomes a pinch's first finger, the float it lifted is cancelled, so nothing is left behind.
- **Unmoved**: with a soft edge, hole plus float is not the original (an opaque pixel comes back with alpha `1 − m(1−m)`: measured, 191 for 255). So while `!hasChanged()` a lifted float is shown, sampled, exported and committed as `_beforeDrawCanvas` itself, and pushes no entry.
- **The selection follows**: `TransformManager.commitCoverage(image, region)` draws another image of the float's size through the very matrix or warp of `commit` and returns what is in `region` of the document; given the mask as alpha, and the float's bounds, that is the new one (`fromImageAt`). Compared after turning, scaling and warping, it differs from the alpha of the pixels by at most 1 level, in one or two pixels. A whole-pixel move uses `translate`, exact. `previewFloatCommit()` returns it too, cached with the entry, so a save under a live float stores pixels, history and selection as the commit will leave them.
- **A commit reads back only what can have changed**: the box round the lifted rectangle and the float's bounds (`_floatRegion`), in `commitTransform` and `previewFloatCommit` alike, which both make their entry with `_floatCommitEntry` (today both read the whole layer, twice).
- While a float is live `_selection` stays what it was before; `_floatSelection` says what becomes of it at commit: `'follow'` (lifted, duplicated), `'end'` (pasted), `'stay'` (stamp, or no selection). `commitTransform({ deselect })`, for the click outside, puts null there instead; if a save has the commit cached, it takes its pixels into a new entry whose `selection.after` is null and doesn't report `committedAsPreviewed`, since what is stored differs.
- `TransformManager.showHandles`, false while the move tool is active: handles aren't drawn, and `hitKind` answers `inside` everywhere but on ✓/✗, so there is no `outside-pending` and no click that commits; a press there is `move-pending` until it is past the threshold. ✓/✗ stay where they are with handles, so they don't jump with the tool. `keepsFloat` includes `move`.

### 3.5 Who holds it, and drawing the outline

`src/components/selection-controller.ts` (built like `SymmetryOverlay`, with a host interface; `drawing-canvas.ts` only wires events to it): the press, with what it means and where it began (it is a drag once it passes `clickSlop(pointerType)`, which sits beside the handle configurations in `transform-types.ts` and reads their `outsideDragThreshold`), the gesture (rectangle, ellipse, lasso, polygon points, the outline's offset while only it moves, which `translate` applies once at the end), hit tests, combining, the running job, the chip's message. The canvas owns the selection, the last one and the `MaskLimit`, since undo must change pixels and selection in one go; `drawing-app` mirrors `{ bounds, everything } | null` into the context (`ctx.selection`) on a `selection-change` event (once per finished change, never during a drag), as it does `transformActive`, and offers `ctx.selectionCommand(command)` and `ctx.setSelectOptions(partial)`. `selectionCommandForKey` lives in `src/components/selection-commands.ts`, beside `SELECTION_COMMANDS` (id, label, keys, whether it needs a selection and goes on on the canvas) for the buttons and titles of the panel, which also reads `ctx.selectionBusy` and `ctx.canReselect`. `DrawingState.selectOptions` = `{ shape, smooth, tolerance, connected, allLayers, amount, atPageEdge }`, stored in the tool settings and read through `normalizeSelectOptions` (`src/tools/selection-options.ts`); `selectMode` isn't stored; `fillTolerance` is.

**Not in use, it costs nothing**: no `#ants` element, no timer, no canvas, `_limit` null, nothing in the save.

**Jobs** (wand, layer's pixels, edge commands) run in 6 ms slices like `_fill`, but following each other as messages, since a browser holds a timer that follows on another for 4 ms, and in a slot of the controller's own: `finishPendingFill`, which the first line of `_onPointerDown`, `undo` and a dozen others call, stays about fills, or a press to pan would freeze the page for the rest of a Grow (over a second at 200 px). Nothing runs a job to its end in one go while someone is at the page:

- *Called off*, with whatever waits for it, by Undo and Escape, which then do nothing else (Undo is enabled and Redo disabled meanwhile), and by `setHistory`.
- *Waited for* by what needs the result. Commands that read or change the selection or the selected pixels, Clear, the image menu's commands and a crop's Apply go through `whenSettled(run)`, which runs them at once if there is no job, else in order when it ends. What works on the active layer says so (`onLayer`, in `SELECTION_COMMANDS` for the commands) and is then run by `_asAsked`: with the layer, tool, colour and settings of when it was asked for, work being finished on the way there and back as if one had gone to that layer oneself. It must not reach the layer chosen since; without this, Delete emptied that one, and a held drag that lifted pixels put them down on it and left the hole in its own for good. An image command waits as a whole (`_imageCommand` is what is run), so a size dialog opens once the job is done and `_transformDocument` still answers it at once. No job can start while it is open: it is modal, keeps its keys, and what was waiting behind it is dropped as it opens, since it would have kept that from the canvas. A press with a tool that selects, paints, moves or opens a text box is held as `_dismissingPress` holds one (down, moves, and here also the release) and played back when the job ends, in line with the commands; a second finger or `pointercancel` drops it. It is played back as it was made: each event in the view it was made in, at its time (an airbrush builds up for as long as it was held), with the layer, tool, colour and settings of the press (`_asAsked` again), or a stroke would land elsewhere after a pan or have the next tool's colour. If its pointer is still down, the rest follows as it comes. After a change of the document's size it is dropped.
- *Left running* by everything else: pan, zoom, pinch, hand, eyedropper, drawing a crop, layer commands, a change of tool or setting, exports (no selection in them) and saves, which store the selection as it is and are followed by another when the job ends. Leaving the project in an orderly way (`_beginSwitch`, `_handOver`, `_reloadForUpdate`, and a host's `openImage` or `newDocument`; the app is inert by then) awaits `selectionSettled()` before its flush. Where the work is dropped anyway (a stolen lock, storage closing, the element taken out) or nothing may show of it (Child Mode begins), the job is called off. A page going away doesn't: seconds of work before its last write would risk the drawing for an outline. In a hidden tab, where nobody waits for the page, a slice runs to the end.
- One that reads pixels (wand, layer's pixels) notes the layers array and the revisions of the layers it reads at each slice and starts over if they have changed, so no caller has to know of it. Its last part goes over the new mask for `outline` (`prepareOutline`): done in one go when the mask was selected, that was most of a task of 72 to 102 ms for a large area of a 4096² page. Now none of the wand's or a layer's pixels is over 50 ms there, but for one of 51 in one of two runs on pure noise, *Connected* off.

Past 150 ms, or at once if something waits, it is `busy`: the pointer is `progress`, the chip, the panel and the spoken status say "Working…", and the panel's Edge buttons are greyed.

`clearSelection()` means "finish work in progress" and is renamed **`finishWork()`** (mechanical: about 35 calls in `src`, 56 in `tests`). It never touches the selection. Where it keeps a crop being set up (`keepCrop`: page hidden or left, export), it keeps an unfinished polygon and a moved outline too. A gesture, an unfinished polygon or moved outline and a running job count in `hasInteractionInProgress` as today's drag does, so an update's reload waits for them; a gesture, a polygon and a moved outline are dropped when the tab goes read-only.

**`src/engine/mask-outline.ts`, `src/components/selection-ants.ts`.** Vector outlines were rejected: stroking the noise mask's edges takes 31 ms *per tile*. Instead:

- `outline(mask, view)` classifies each CSS pixel of the view as in (`mask.level` or more), out or both, and marks those that are in and have an out neighbour, or are both. Zoomed out it reads a per-tile pyramid (bits "has in", "has out"; a `WeakMap` by tile, so shared tiles keep theirs, each with the level it was made for), so a thin line never vanishes between samples. It returns the marked ones as a list. Runs of a uniform tile are filled in one go, and four pixels at a time are skipped where nothing meets. Making the pyramid takes about 12 ms for 4096² pixels of coverage, whatever is in them; a job that makes a mask does it beforehand, a tile at a time (`prepareOutline`).
- `SelectionAnts` follows the list along the outline and gives each pixel its place in the dashes by that. (Planned as an 8px pattern of diagonal stripes laid over the outline by `source-in`. Two things spoke against it: along a diagonal that runs with the stripes the whole edge is one colour at a time, so on white paper stretches of a lasso or ellipse weren't there for half of every second; and it cost 4.5 ms a tick at 1019 × 738 and 17 to 21 at 2360 × 1440 in software, whatever the outline.) The pixels are coloured in an `ImageData` of the view, of which only the squares of 128 pixels with outline in them are put on the visible `#ants` canvas (between `#main` and `#preview`, one bitmap pixel per CSS pixel, `image-rendering: pixelated`, in the DOM only while something is selected). View 1139 × 844: reading off, following and painting take 3 to 4 ms for a rectangle or ellipse and 9 for a mask of dots with 23,000 pixels of outline, a tick 0.1 to 0.5 ms. `#main` isn't redrawn.
- **Only the tick rasterises**, at most every 125 ms, and while the view moves so that it takes at most a tenth of the time. Pan and zoom frames between ticks move the canvas with a CSS transform, so they do no work for ants. Ticks stop without a selection, in a hidden tab, while the canvas is inert or detached, and during a stroke; with reduced motion one runs only when the mask or view has changed.
- The shading after an edge command goes into the same `ImageData` as it is drawn (`shade` in `src/engine/mask-shade.ts`): each pixel of the view that shows the document and isn't outline gets a slate of up to 60%, by the coverage at its middle. So it needs no canvas of the mask. With it, drawing the outline of a softened lasso takes 17 ms instead of 9 at 1019 × 744 and 42 instead of 25 at 2339 × 1444; the ticks between cost the same.

The selection's handles are drawn on `#preview` by the functions of `transform-handles.ts`, which also hit-test them and give their cursors, from the corners of `bounds`, together with the symmetry guides (`_clearPreview` redraws both, `_overlayKey` covers both). Which of the two `HANDLE_CONFIG`s they have is the controller's `touchHandles`: it starts from `(pointer: coarse)`, and each press sets it once its own meaning is settled in the layout that was drawn. Every float starts in that layout, and a live one changes as it does today.

### 3.6 History and storage

```ts
interface SelectionChange { before: Mask | null; after: Mask | null }
type HistoryEntry = (…today's… | { type: 'selection'; selection: SelectionChange }) & { selection?: SelectionChange };
```

Any entry may carry one: `patch` (moves, cut, paste), `add-layer` (image pasted from outside), `crop`. Undo and redo apply `before` or `after` after the entry's own part, for every type in one place. An entry without one leaves the selection as it is, but for a `crop` (one stored by version 9, or whose part a host's backend dropped or that didn't load): a selection of another size than that side of the entry gives the document then ends, there and nowhere else, since only a `crop` changes the size. The size is the entry's (`beforeWidth` …), as the context has the new one only after the app's next update.

- **A selection step touches no layer.** `_bumpLayerRevisions` gets a case for `selection` that changes nothing, and its `default:`, which raises the epoch of every layer, becomes `case 'crop'` with a `never` check, so the next new entry type can't fall into it unseen. Pushing, undoing or redoing one composites nothing: only ants and handles are redrawn. With six layers at 4096 × 4096 a step through `default` and a composite takes 118 ms (a composite alone 18) and makes the next save read every layer back; without them, under 0.5 ms. The other switches: `_getEntryLayerId` (null), `_applyUndo`/`_applyRedo` (nothing of its own), `checkHistoryRecord` (its `default` rejects unknown types), `serializeHistoryEntry`/`deserializeHistoryEntry`.
- **Two limits, applied by `_historyWith` at every push** (`historyThatFits` in `history-size.ts`, which the loader calls too), so that selection steps never cost a step of the drawing:
  1. `selection` entries: at most 50, and their masks at most a quarter of `historyByteBudget()` (128 MB at its default), each distinct `Mask` counted once, since one step's `after` is the next one's `before`. Over it, the oldest `selection` entry goes, *wherever it sits*, but never the newest of them.
  2. All others: at most 50 and `historyByteBudget()`, as today, `historyEntryBytes` adding `mask.bytes` of both sides where an entry carries a selection. Over it, the oldest entry of the stack goes, whatever its type, but never the newest that isn't a `selection`.

  60 selection steps after 50 drawing steps thus leave 50 of each. Undo stays right across a gap: every entry holds the whole selection before and after it, and no pixel entry depends on it, so pixels are always exact, and between the steps on either side of the gap the outline is that of one of them. Storage copes as it is: `_planHistorySave` deletes single records from the middle by index, as it does after `cancelExternalFloat`. `_historyTrimmed` counts only entries that change the drawing.
- `modified` and `_markDocument` look at the topmost entry that isn't of type `selection`. The `history-change` event says `selectionOnly`; the app then marks `'setting'`, so it is saved but leaving doesn't ask.
- In Child Mode undo and redo step on through `selection` entries to one of another type, and `canUndo` and `canRedo` ask for one. Redo goes on through the `selection` entries right after it: without that, Undo and then Redo, with nothing to see but the drawing, would leave another selection than there was.

```ts
/** One of `rect` (all of it is selected, nothing else: no blob needed) and `blobRef`. */
interface SerializedMask { id: string; width: number; height: number; bytes: number; rect?: PixelRect; blobRef?: BlobRef }
```

`src/utils/mask-codec.ts` turns a mask into this form and back: `encodeMask(mask)` gives an `EncodedMask`, the same with `blob?: Blob` for the reference, and `decodeMask(stored)` the mask. The blob is a header of 32-bit numbers (`KTCM`, version, tile size, width, height, number of data tiles, whether the rest is deflated), a table with a number for each tile (0 empty, 1 full, 2 + n the n-th data tile, so tiles that share an array still do after a reload and `bytes` stays the same) and the data tiles, deflated as layers are, raw where the browser can't. The tile size is in the file (16 to 4096 are read), so it may change later, and layer masks can be stored the same way. What makes no sense is a `PixelDecodeError`; a blob that can't be read fails with the browser's own error. Only data tiles, because history may hold 50 of them: the lasso is 67 KB, 40 ms to encode and 10 to decode, softened by 32 px 411 KB, 65 and 20 ms (its whole box row by row: 107 to 140 and 42 to 45 ms); random bytes all over 16 MB, 460 and 90 ms.

`id` names a mask, given when it is first encoded and kept with the encoded blob in a `WeakMap` by `Mask`, by `decodeMask` too: each is encoded once, also across a reload. A load decodes each `id` once and gives every record with it the same object (a map for the time of the load, package 2), so sharing survives a reload. `bytes` is `mask.bytes`, so `_loadProject` applies the same two limits to stored entries as `_historyWith` does to live ones, before decoding and with the same function: from the index down, then up. The first `selection` entry that doesn't fit its limit is left out with the rest of its kind while the walk goes on; another that doesn't fit ends that direction, as today. The first of each kind stays whatever its size, on the redo side too. What fitted before a reload fits after it. Entries left out go through `_trackLoadedProject`'s `dropped`; the loaded index is counted from the entries kept.

- `ProjectStateRecord.selection?: SerializedMask` (as the commit would leave it when a float is live), reused while the `Mask` is the same object and the stored state still has it. Optional: absent in older projects and with hosts' backends that drop it, which means none. Unreadable, or of another document size: none; loading never fails for it.
- History records hold `selection?: { before, after }` in the same form, each side with a blob of its own even where neighbours share the mask, so deleting an entry's blobs stays simple. No drawing step depends on a mask, so a malformed or missing one (a host's backend may drop fields it doesn't know) costs only itself: a `selection` entry is left out, another entry loads without its selection part. A read error that may pass still fails the load, as for pixels.
- `setHistory(entries, index, selection = null)` sets the current selection with the document and forgets the last one (Reselect), a job and a polygon, so nothing of one project reaches another of the same size. `_loadProject` passes the stored one; `_replaceDocumentBlocked` puts the selection into `keep` and passes it when a failed `openImage`/`newDocument` goes back, and has text that found no place yet put back too (`unplacedText`, `restoreText`).
- `collectBlobRefsFromEntry` learns both, and a new `stateBlobRefs(state)` (layers and selection) replaces the three places that walk `layers`: `ProjectService` delete and gc, and the save's cleanup.
- **IndexedDB version 10**, a format gate without schema change: a version 9 build would drop `selection` entries and everything older. No migration.

`crop` entries from `_transformDocument` and `commitCrop` get `selection: { before, after: transformSelection(…) }` (`transformMask`, or null where nothing is left), with nothing selected too: that says so, where a missing part means an older entry.

### 3.7 Measured on the finished code

The production build, six layers of 4096 × 4096, the wavy lasso of 1480 px radius (54 data tiles), headless Chromium without a GPU: medians of five, by the `selection` group of `docs/performance/profile.js`. By themselves, in one go, most operations came out as given above or quicker (Soften by 8, 100 and 200 in 135, 550 and 840 ms, Grow by 200 in 1050, the lasso in 22); a little slower were `fromAlpha` (125) and `matching` (157), and moving a mask of noise, every tile of it data, by whole pixels takes 93 ms, not 40.

| | ms |
|---|---|
| letting go of the lasso (mask, outline and step) | 33 |
| a 600 px lasso more or less | 6 |
| Grow by 8 / by 200 | 228 / 1380 |
| Shrink by 8 / by 200 | 222 / 1630 |
| Soften by 8 / 100 / 200 | 231 / 790 / 960 |
| wand, connected / anywhere / all layers | 445 / 370 / 635 |
| the layer's pixels | 170 |
| Undo or Redo of a step that only selects | 0.2 |
| reading the outline off / shaded / a tick | 2.4 / 4.5 / 0.2 |
| lifting its 3170 × 3140 pixels, first frame included / putting them down | 250 / 140 |
| Delete / Fill | 180 / 230 |
| a frame of a pan, with and without a selection | 0.4 |
| a frame of a 120 px stroke with a selection / without | 2.9 / 5.6 |
| the end of that stroke with / without | 93 / 81 |
| the fill tool, on the 40% selected / the whole page without a selection | 570 / 1060 |

- **On the page a job takes about a third longer than by itself.** Its slices first followed each other by timers and it took up to twice its own time (Grow by 200: 2090 ms), since a browser holds a timer that follows on another for 4 ms; as messages, frames of a pan going on meanwhile come as regularly (median 17 ms, the longest 33). In 13 runs with such a pan two tasks were over 50 ms, of 52 and 78.
- **Without a selection** strokes, dots and fills were measured against the build before this branch, with the groups `strokes`, `fills` and `draw`. All were the same but one: a flood of a page that isn't of one colour took about 890 ms before and 1220 since package 4, whose fill finds the area first and then goes over it twice more. `paintArea` now looks for the box of what changes from the ends of each row, and looks a colour up only where it differs from its neighbour's. In ten rounds by turns the two builds then took the same time (work of 460 to 590 ms now, 480 to 630 before the branch; run in one go, 540 to 600 mostly in both, with outliers to 950 in both).

## 4. Left out, and why

- **Quick mask (painting the selection)**: layer masks, next, bring painting on a mask; the same code can then serve it.
- **Magnetic lasso, colour range with several samples, subject detection**: large features of their own. Wand, *Add* and *Connected* off cover most uses.
- **Fixed ratio or size, drawing from the centre, scaling or turning only the outline, saved named selections, copying all layers merged**: rarely missed, each easy to add on this base.
- **Selection as a mirrored shape under symmetry**: the brush mirrors; a mirrored selection would surprise.
- **Limiting whole-image commands**: Photoshop's "Flip" flips the image; flipping selected pixels is Transform's flip.
- **Alpha lock for shapes, text and stamps**: an existing gap, not made worse.
- **A host API**: no host needs one yet.

## 5. Work packages

Every package: British English in texts, tests that fail without the change, `check.sh` green, `CLAUDE.md` (and `README.md` where people see something) updated for what it adds, checked at 1280 × 800 and 390 × 844 touch.

### 1. Mask foundation
*Files*: new `src/engine/mask.ts`, `mask-ops.ts`, `mask-limit.ts`, `src/utils/mask-codec.ts`; `canvas-helpers.ts` exports its stream helpers.
Everything in §3.1 and §3.2, and the codec. Nothing visible.
*Tests* (pure, so they run in jsdom; canvas drawing is behind small functions): combine truth table with 0, 128, 255 and idempotence; tile sharing (`===`) after a small add; edge tiles of 300 × 300; invert twice; `bounds`, `solid` and `level` (a peak of 255, 128, 100 and 1) against a direct count, also after a small add, which doesn't read the shared tiles again; translate there and back within the document; the shape a pixel grows to against a circle, grow and shrink against a brute-force maximum over that shape on small masks, reach across tiles, and that softness survives; soften against a direct Gaussian (3 levels along a straight edge, 5 where edges meet) and the same result whatever the block size; `rasterise` against the share of each pixel counted by hand; soften and shrink of a selection along the page's edge with both `outside` values; `limitPixels` at 0, 255, between and with equal alphas, and a yield for each tile copied or mixed; `transformMask` four turns; codec round trip, another tile size in the header, a rectangle without blob, truncated and wrong headers.
*Browser*: a script that repeats §3.2's exactness table for every brush mode, and the rasters of lasso, ellipse and slivers against an 8× supersampled `fill` (within about 4 levels, its own error).

### 2. The selection in history and storage
*Files*: `types.ts`, `drawing-canvas.ts` (`selection`, `setSelection(mask)` pushing an entry, `setHistory`, undo/redo, `_bumpLayerRevisions`, `_historyWith`), `drawing-app.ts` (save, load, `modified`, `_transformDocument`, crop, Child Mode undo, mirror into context), `drawing-context.ts`, `storage/types.ts`, `storage-serialization.ts`, `history-size.ts`, `project-service.ts`, `indexeddb-backend.ts` (v10); rename to `finishWork`.
§3.6. Still nothing visible: `setSelection` is called by tests only.
*Tests*: undo/redo of selection-only and combined entries; a selection step, its undo and its redo change no `getLayerRevision` and fire no `composited`, and the save after them reads no layer and writes no layer blob; 50 drawing and then 60 selection steps leave 50 of each, 60 drawing steps after 50 selection steps leave 50 drawing steps, masks over their budget drop only `selection` entries, and undo and redo across the gap give exact pixels; the loader keeps exactly the entries the canvas held, with shared masks one object again; `modified` stays false through selection steps, their undo and their trimming; reload restores selection and both directions of history; blobs of dropped entries are deleted and the state's kept, gc and project delete included; a project stored at version 9 loads; malformed masks in state and in history leave the drawing's undo whole; opening a document forgets the last selection, and a failed `openImage` without autosave brings the current one back; turn, flip, resize, scale, crop and their undo; undo and redo of a `crop` entry without a selection part, with a selection on either side, leave none of the wrong size and the steps beyond it restore theirs; Child Mode undo passes over; a `MemoryBackend` and a backend dropping the field.
*Browser*: reload with a selection set from the console; a project made by the build before this branch opens with its history.

### 3. Select, lift, transform, move
*Files*: new `selection-controller.ts`, `selection-ants.ts`, `selection-commands.ts`, `engine/mask-outline.ts`; `drawing-canvas.ts`, `drawing-app.ts` (keys), `transform-manager.ts`, `tools/select.ts`, `tool-settings.ts` (hint text), `app-toolbar.ts` if a label changes.
The rectangle in *New* mode, §1.2 but for Move outline, §1.4, ants, chip, all, deselect/reselect, invert, delete, arrow keys, move tool, `defineBrushFromSelection` and copy without a float. The limits come with package 4, so the chip has no message about painting yet; Ctrl/Cmd+Shift+A selects all until package 5 gives it the layer's pixels.
*Tests*: existing float tests (`float-lifecycle-regressions`, `delete-pasted-selection-no-undo`, `clear-selection-stale-drawing-flag` and others) rewritten to the new steps, not dropped; press, drag and click rules of §1.1 and §1.2 one by one, for mouse, pen and touch, at 100% and with a 4096² page fitted to the view: a finger or pen drifting 8 px, a mouse drifting 2, deselects outside and lifts nothing inside or on a handle, a mouse moving 5 px drags, also if it comes back; at 1000% a 15px drag within one column of pixels selects it one wide, while a dead level one at 30%, or one brought back to its start, is a click; dragging inside the ants of a mask that peaks at 40% moves it; by touch, a first move-tool drag on a 100 CSS px selection from 20px inside its right edge, its corner, 10px below and 50px above it moves it, size and angle unchanged, a second from the float's edge too, and a click beside leaves it live; a select-tool drag from the top right of a selection filling the view, where ✓ will lie, moves it, one on a drawn handle resizes it; a first touch where the finger's handles would put another only enlarges them; a second finger during the lifting drag leaves no float and no step; the browser's menu stays away with the select tool while something is selected; on a hidden layer lifting, Delete, Cut, Duplicate and arrow keys change nothing and say so; pinch during each gesture; click outside is one entry that undoes pixels and outline, after a save under the float too (whose stored entry the next save replaces); unmoved float leaves history and pixels alone; save under a live float stores the moved selection, and committing it then doesn't prompt; paste and its cancel; move tool twice doesn't smear; Escape order; keys mid-gesture; `outline` on small masks, zoomed out thin lines, document edge; ticks stop when they should.
*Browser*: select, drag, click outside, counted against today's steps; the touch tests above with real touches at 390 × 844; soft mask (set from the console) lifted and put back is identical; perspective warp with its outline; pan and zoom at 4096² with six layers no slower with ants than without (±10%).

### 4. Every tool stays inside
*Files*: `stamp-stroke.ts`, `stroke-buffer-pool.ts`, `drawing-canvas.ts` (`_composite`, `_tintStrokeRegion`, `_drawFloat`, shapes, text, fill, clear), `fill.ts`, `symmetric-fill.ts`, `tool-settings.ts` (Tolerance), `app-toolbar.ts` (Clear's label).
§1.5 and §3.3, the chip's messages, text that can't land, Deselect with an open text box or stamp, the Fill command.
*Tests*: `apply` is called for eraser, colour mode, locked layers and symmetry with the right regions, and never without a selection; of two selected islands on an empty layer only the tapped one fills; a barrier across a region of many colours, a soft one; a 4096² fill under a soft mask ends in slices; mirrored fill where the counterpart is half selected, and where there is none and that side is partly selected; `planArea` gives the areas `planFill` gave; text outside the selection survives a click outside, Undo, a hidden page, an export and a change of tool and back, and lands whole after Deselect or two presses of Escape; put away, the chip says so under any tool, after Deselect too, and *Edit text* and *Discard text* do as they say; a box of spaces closes and never lights the message; with nothing else unsaved, open and put-away text make `beforeunload` and a project switch ask and an update's reload wait, put-away text leaves Redo free and an editor taken out of the page lets go of its lock, and `modified` stays true after `markSaved`; the message comes and goes as text and stamp move on and off the selection; deselecting under a resting stamp changes what is saved and committed; a limited stamp on a layer in Multiply; no history entry for a stroke outside; a selection covering everything takes the plain path; Child Mode ignores it.
*Browser*: with a soft selection, the canvas just before and just after release is identical at 100% for: plain, soft, wet, airbrush, textured, scattered brushes; multiply, behind, clear; eraser; locked layer; four-way symmetry; layer at 50% and in Multiply. For shapes, text and stamp, drawn on white, with small text and a red ellipse outlined in blue among them, it is identical where coverage is 255, a quarter of the drawing where it is 0, and between the two no channel is lighter than the commit or darker than `a (m + 0.25 (1 − m))`, all within 3 levels. Without a selection, golden strokes and fills are byte-identical to the branch's start. Stroke frames at 4096² with a selection within 1 ms of those without.

### 5. Shapes, combining and the wand
*Files*: `selection-controller.ts`, new `selection-jobs.ts` (the job slot and its line), `selection-cursors.ts`, `tools/wand.ts`, `tools/selection-options.ts`, `tool-settings.ts`, new `selection-panel.ts` (render functions shared by desktop and phone, like `symmetry-panel.ts`), `tool-icons.ts`, `app-toolbar.ts`, `layers-panel.ts`, `drawing-app.ts`, `drawing-canvas.ts` (held presses, what waits), `engine/mask-outline.ts`.
Ellipse, lasso, polygon, wand with options and the job slot of §3.5, the four modes and modifiers, cursors, `W` and `F`, layer's pixels (command, menus, thumbnail), the desktop bar and the phone's rows, stored options.
*Tests*: modifier at the press or after it, on a handle and beside it; each mode with nothing selected; a click in another mode or with a modifier changes nothing, nor does a tap drifting 8 px on a 4096² page fitted to the view, with rectangle, ellipse and lasso; a pen tap that drifts inside the selection picks with the wand and starts a polygon, and lifts nothing; polygon's ways to close, undo, cancel, switch; pinch in a polygon keeps its points; an ellipse one pixel wide; wand on both sources, hidden layer, tolerance ends, one colour with tolerance 0, a layer changed while it runs; smooth edge never lowers a selected pixel; options normalised on load.
*Browser*: bar on one row at 1024, 1100, 1200, 1280 for each shape; every shape by touch at 390 × 844; wand on a 4096² page answers in slices (no task over 50 ms).

### 6. The Selection panel and edges
*Files*: `selection-panel.ts`, `selection-commands.ts`, `selection-controller.ts`, `selection-ants.ts`, new `engine/mask-shade.ts`, `tools/selection-options.ts`, `tool-settings.ts`, `drawing-canvas.ts`, `drawing-app.ts`, `drawing-context.ts`, `docs/performance/profile.js` (a `selection` group), `README.md`, `CLAUDE.md`.
Panel and phone sections with all commands; Move outline; Grow, Shrink, Soften with Amount, *Also at the page's edge* and shading; disabled and running states; spoken status; the README section "Selections"; measurements of §3 repeated on the finished code.
*Tests*: each command from the panel equals its key; an edge command is one step; while one runs, Undo and Escape call it off and touch no older step, a pan, a pinch, a tool change and a save leave it running, a stroke and a tap (released before it ends, too) land once under the new outline, a second finger drops them, Delete and Rotate wait, *Resize image* opens its dialog when it ends and applies at once, a project switch stores the result, a page going away stores the selection as it was; Move outline by drag and arrow keys is one step, Escape puts it back, out past the edge and back loses nothing; the page's edge option on, off and with everything selected; shading's end; focus returns to the editor; Escape closes only the panel; the panel's keys don't reach the app from fields.
*Browser*: keyboard only: select all, shrink, invert, fill; phone: select, move the outline, soften, delete, deselect without a keyboard; on a 4096² page Grow 200 and at once a pan: no task over 50 ms; a sky selected past the page's edge, softened and filled: no fringe along the page; Child Mode on and off with a selection; embedded page: `modified` after selecting only; second tab read-only shows still ants, and "Use here" brings the selection.
