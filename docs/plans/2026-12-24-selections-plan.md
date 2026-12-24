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
| Polygon | a point where the pointer lifts; Shift snaps the side to 45° | tap |
| Wand (`W`) | click | tap |

- **Rectangle and ellipse** show `320 × 200` beside the pointer while dragging. A rectangle's edges round to whole pixels, so its edge is always hard. A drag may start or end outside the document; only what is on it counts. A drag under 2 document pixels in either direction is a click.
- **Lasso** fills by the nonzero rule, so an overlapping end leaves no hole.
- **Polygon** closes on: a press within 8 CSS px (touch: 22) of the first point, a double click, Enter, or **Done** on the canvas chip. Backspace, Undo (key or button) and the chip's **Undo point** take the last point back; Escape or **Cancel** drops it all. Panning, zooming and pinching work in between. Fewer than 3 points select nothing. Choosing another tool, shape, layer or command closes it if it has 3 points, else drops it. An unfinished polygon isn't stored.
- **Wand** selects pixels whose four channels are each within **Tolerance** (0 to 255, default 32) of the clicked one: only those connected to it (**Connected**, on) or anywhere, on the active layer or on what is visible (**All layers**, off). It works on a hidden active layer only with All layers; otherwise the chip says "This layer is hidden". A click on the workspace beside the document deselects.
- **Smooth edge** (on) antialiases ellipse, lasso and polygon. For the wand it adds partly selected pixels just *outside* the area and never takes from inside, so deleting a wand selection leaves no outline behind and filling it runs under antialiased line art. Off: only 0 and 255, for pixel art.

**Combining.** Four buttons: *New*, *Add*, *Subtract*, *Intersect*. A modifier held **at the press** overrides them for that selection: Shift adds, Alt subtracts, Shift+Alt intersects (when nothing is selected, they don't, and Shift constrains at once). The cursor is a crosshair with +, − or ∩. With nothing selected every mode starts a new one. The mode lasts for the session and isn't stored. If nothing is left, the selection ends and the chip says "Nothing is selected any more".

Coverage combines as `max(a, b)`, `min(a, 255−b)`, `min(a, b)`: adding the same area twice changes nothing, soft edges included, and invert agrees with all three.

### 1.2 With the select tool: moving stays as quick

| Today | Now | Steps |
|---|---|---|
| drag a box, drag inside to move | same | same |
| drag a box, drag a handle to resize or rotate | same: the box, its 8 handles and the rotation handle show round the selection, and pressing one lifts and starts | same |
| click outside to finish | same: puts the pixels down *and* deselects, one undo step | same |
| Delete, Ctrl/Cmd+C, X, D, T, Enter, Escape | same pixels; Delete and Copy leave the area selected | same |
| Ctrl/Cmd+A, then drag | same; the box is the document, not the content | same |

What a press does (shape rectangle, ellipse or lasso, mode New, a selection present, no float):

1. on a handle: lift and resize or rotate (Ctrl/Cmd on a corner or side: perspective or skew, as now);
2. inside the outline (coverage at least 50%), then dragged 3 CSS px (touch: 8): lift and move. With Ctrl/Cmd held: only the outline moves, not the pixels;
3. inside, released without a drag: nothing;
4. outside: a drag draws a new selection replacing this one (one step), a click deselects.

With the polygon or wand, 1 and 2 hold too, and a click, wherever it is, starts a polygon or picks. With another mode, or Shift/Alt at the press, handles are hidden and ignored and nothing lifts: it draws. Lifting on a hidden layer does nothing but say "This layer is hidden".

**Lifted pixels** are the float of today (handles, ✓/✗, typed values, perspective), cut out by the true outline with its softness. Then:

- ants, handles of the selection and the chip are hidden; the float has its box;
- ✓, Enter, or choosing another tool or layer puts it down and **the selection goes along**, moved, scaled and warped as the pixels were; a click outside puts it down and deselects; ✗ or Escape puts pixels and selection back;
- all of that is one history step: undo brings back pixels and outline together;
- a float that is where it was lifted from, soft edges or not, leaves the layer exactly as it was (§3.4).

**Arrow keys** nudge selected pixels by 1 px, with Shift by 10 (select and move tools; lifts first).

**Move tool** (`M`) with a selection: a drag *anywhere* lifts and moves the selected pixels, and the float stays live, so a second drag doesn't pick up what is now under it. Shift keeps to an axis. Choosing the move tool keeps any float (as select and hand do) and drags it from anywhere outside its handles and buttons. Without a selection or float it moves the layer as today.

**Ctrl/Cmd+T**: with a selection lifts it; without one, or with everything selected, the layer's content as today, and then no selection is left.

### 1.3 Commands

In the **Selection** panel (§2). They finish work in progress first (typed text, a float, a polygon) and are ignored mid-gesture, as Ctrl+A is today.

| Command | Keys | Does |
|---|---|---|
| Select all | Ctrl/Cmd+A | the whole document (switches to the select tool, as today) |
| Layer's pixels | Ctrl/Cmd+Shift+A | the active layer's pixels, their alpha as coverage (not the layer's opacity setting). Also "Select pixels" in the layers panel's two menus, and Ctrl/Cmd+click on a layer's thumbnail (with Shift, Alt: add, subtract, both: intersect), which doesn't change the active layer |
| Deselect / Reselect | Shift+D; Escape deselects | Reselect brings back the last selection of this session if the document's size hasn't changed |
| Invert | Shift+I | with nothing selected: selects all |
| Grow, Shrink, Soften | | by the **Amount**, 1 to 200 px, default 8 |
| Transform | Ctrl/Cmd+T | |
| Copy, Cut, Duplicate, Paste | Ctrl/Cmd+C, X, D, V | §1.4 |
| Fill | Alt+Backspace, Alt+Delete | the selected area with the current colour (alpha lock kept) |
| Delete | Delete, Backspace | the selected pixels of the active layer; the selection stays. With *any* tool while something is selected |

`Ctrl/Cmd+D` stays Duplicate; people of this app know it. Free keys used: `W`, `F`, Shift+`D`, Shift+`I`, Alt+Backspace/Delete. Ctrl/Cmd+Shift+A lifted the whole canvas until now; Ctrl/Cmd+A followed by a drag does that.

**Grow and Shrink** move the outline out or in and keep its softness. **Soften** blurs the edge; softness reaches about *Amount* px to each side. For all three the document's edge counts as an edge, because the ants run along it: select all, shrink 40, invert, fill makes a frame; select all, soften 100, invert, fill a vignette. The outline hardly shows softness, so from one of these three until the next press on the canvas, tool change or closing of the panel, what isn't selected is **shaded in proportion** to how little it is selected.

Escape does one thing per press: closes a menu or panel; cancels a float, crop, polygon or drag; finishes text; then deselects, whatever the tool.

### 1.4 Copy, cut, paste, duplicate

- **Copy** takes `layer × coverage` cropped to the selection's bounds, to the internal and system clipboard, and changes nothing. Transparent pixels only: nothing is copied and the chip says "The selected area of this layer is empty". Without a selection or float it does nothing, as today.
- **Cut** is copy and delete, and ends the selection, in one step.
- **Paste** makes a float where it was copied from, as today, not limited by the selection. The selection ends with it, in the same step (an image from outside: with the step that adds its layer). Cancelling the float brings the selection back.
- **Duplicate** makes a float of the selected pixels in place, leaving the originals; the selection goes along.
- **Define brush** takes the selected pixels without lifting them.

### 1.5 The selection limits every tool

| Tool | With a selection |
|---|---|
| Brush, eraser, airbrush, wet brush, every blend mode, on locked layers, with symmetry | paints only inside, in proportion to coverage. The preview is what commits. Symmetric copies are limited where they land. A wet brush still picks up colour from outside |
| Fill | spreads only through selected pixels and stops at the outline; soft edges get part of the colour. With symmetry, what isn't selected counts as beyond the document when counterparts are compared |
| Shapes, text | cut off at the outline, in the preview too |
| Stamp | the placed float shows and commits only inside; the selection stays put while the stamp is moved |
| Clear layer | clears only the selected pixels; its label becomes "Clear selected pixels" |
| Eyedropper, hand, crop, image menu, merge, flatten, export, layer operations | not limited. Export never shows a selection |

Alpha lock is honoured where it is today: not by shapes, text, stamps, lifting and Delete.

**Painting where nothing is selected** is the surprise to expect from people used to today's tool. If a stroke, fill, shape, text or stamp ends without having touched a selected pixel, the chip lights up for 5 s: "Only the selected area can be painted. **Deselect**". No history step is made.

**Fill gets Tolerance** (0 to 255, default 32) in place of the size slider, which does nothing for it.

### 1.6 Everything else

- **Undo** covers every selection change. Steps that only change the selection don't use up the 50 steps kept for the drawing (§3.6).
- **Whole-image operations and crop** carry the selection along; undo and redo restore each side exactly. If nothing of it is left after a crop, it ends.
- **Layers** may be changed, added, deleted, merged, hidden: the selection belongs to the document and stays.
- **Reload, project switch**: stored with the project, comes back.
- **Child Mode**: no ants, no chip, no limits, tolerance 32; Undo and Redo pass over selection-only steps. On leaving it the selection is there again. Whole-drawing Clear ignores it.
- **Read-only tab**: ants stand still, no chip.
- **Embedded**: the same; selection changes alone never make `modified` true, `exportImage` commits work in progress and ignores the selection. No new public API.

## 2. Where it is

**Desktop bar, select tool, no float** (one row from 1024px; it has 870px beside the image button there):

`image menu | ▭ ◯ lasso polygon wand | ■ ■+ ■− ■∩ | options | Selection ▾`

- Shapes and modes are 34px icon buttons like the shape picker (`role="group"`, `aria-pressed`, titles "Lasso (F)", "Add to selection (Shift)").
- Options: *Smooth edge* for all but the rectangle; for the wand also Tolerance (72px slider, value), *Connected*, *All layers*. The three are labelled checkboxes from 1200px, icon toggles with titles below. Estimated width at 1024 for the wand, the widest: 930px, of which 157 are the image button.
- From 1200px, with nothing selected, a hint takes the free room: "Drag to select, then drag inside to move".
- **Selection ▾** is a `settings-panel` dialog like Symmetry's: "Selected: 320 × 200" or "Nothing selected"; buttons *All, Layer's pixels, Invert, Deselect* (or *Reselect*); **Edge**: the Amount slider with number field, *Grow, Shrink, Soften*; *Transform, Copy, Cut, Duplicate, Paste, Fill, Delete*. Icons with labels, keys in titles, disabled when they need a selection.
- A live float shows today's transform fields.

**Phone**: the group's sheet has shapes and modes as rows of 44px tiles, the options as checkboxes and slider, then the panel's sections inline; it scrolls as it does for the brush. *Transform* closes the sheet; the others leave it open, with the canvas visible above. The Select button and rail icon show the current shape.

**The chip**, on the canvas (bottom left on desktop, top centre on phones, 30px and 40px high, above `#preview`; on the phone the app's notices, which also sit at the top, move below it), shows whenever something is selected and no float, crop or "Move centre" is active, whatever the tool: a small dashed square, "Selection", and **Deselect ✕** (title "Deselect (Esc)"). It says out loud why painting is limited when the outline is out of view, and is the way out without a keyboard. While a pointer is down on the canvas it is faded and takes no press. During a polygon it holds **Done, Undo point, Cancel**. Its messages are `role="status"`; a visually hidden status says "Selected 320 by 200 pixels" and "Nothing selected" on changes.

**Ants**: one CSS pixel wide, black and white dashes of 4, moving 1px every 125 ms, along the 50% line (or half the mask's peak if a softened mask never reaches 50%), on the inner side, following pixel steps when zoomed in, and along the document's edge. Standing still with `prefers-reduced-motion`.

## 3. Design

### 3.1 The mask: `src/engine/mask.ts`

```ts
export const MASK_TILE = 256;
/** 0 or 255 for a uniform tile, else 256×256 bytes row by row. Never written once in a mask. */
export type MaskTile = 0 | 255 | Uint8Array;

export class Mask {
  readonly width: number; readonly height: number;      // the document's
  readonly tiles: readonly MaskTile[];                  // rows of ceil(width / 256)
  readonly bounds: PixelRect | null;                    // of coverage > 0, exact; null = empty
  readonly solid: boolean;                              // everything in `bounds` is 255 (a pixel rectangle)
  readonly everything: boolean;                         // solid and the whole document
  static rect(width, height, rect): Mask;
  static tiles(width, height, tiles): Mask;             // normalises uniform tiles
  at(x, y): number;                                     // 0 outside
  read(x, y, w, h): Uint8Array;                         // a region, 0 outside
  touches(rect): boolean;                               // any coverage in it
  get bytes(): number;                                  // of its tile arrays
}
```

8 bits, like canvas alpha: more precision could not reach a layer. Immutable, so a mask is a value: history keeps references, a stroke holds the one it began with, and operations share the tiles they don't change. Bytes of an edge tile beyond the document mean nothing; everyone clips (uniformity is judged by the part inside). An empty `Mask` is valid (a layer mask hiding all); "no selection" is `null`, and the controller turns an empty result into it.

Why tiles rather than one cropped array: select all, invert, and adding a small shape to a big selection cost what changed (subtracting a 600px lasso from the big one: 1 ms); a lasso holds 68 arrays (4.4 MB), not 16 MB; and painting on a layer mask will replace the tiles touched.

**`src/engine/mask-ops.ts`** (pure; those over many tiles are generators yielding between tiles, driven in slices like the fill):

- `combine(a, b, 'add' | 'subtract' | 'intersect')`, `invert`, `translate(mask, dx, dy)` (whole pixels, exact, clipped; 17 ms).
- `rasterise(width, height, path, points, smooth)`: walks the outline through the tile grid, draws only the tiles it crosses with `fill` on one 256² scratch canvas and reads them; the others are 0 or 255 by one `isPointInPath` at their middle. 25 ms for the lasso (82 tiles), and no document-size canvas. Without `smooth`, coverage below 128 is 0, else 255. (`isPointInPath` applies the context's transform to the path: reset it first; this went wrong in the prototype.) An ellipse gives points by its angle.
- `mapNeighbourhood(mask, reach, kernel)`: for each block of output (1 tile a side for a reach up to 64 px, 2 up to 160, 4 beyond) reads it with `reach` px round it; a uniform block is copied as such, another goes to the kernel. This is how a blur filter limited to a region can work later.
  - `soften`: three box blurs each way in 16 bits, sigma = Amount / 2. 8 px: 0.3 s in all, 70 of 256 tiles; 100 px: 0.8 s; 200 px: 1.1 s.
  - `grow`: running maximum (van Herk) across, down and along both diagonals, which is an octagon of that radius and works on soft coverage, `side = max(1, round(0.414 r))`, diagonals `r − side`. 8 px: 0.27 s; 200 px: 2.4 s. `shrink` is the same with the minimum, 0 outside the document.
  - `smoothOutward` for the wand: a pixel outside gets the share [1 2 1; 2 0 2; 1 2 1]/16 of its selected neighbours; selected ones stay 255.
  - A 4×4-tile block takes 120 to 220 ms in one go, so kernels yield between passes and within the long ones; no slice may exceed about 30 ms.
- `transformMask(mask, change: DocumentTransform)`: turn, flip, offset and pixelated scale by moving bytes; smooth scale by drawing the coverage as alpha the way layers are scaled.
- `fromAlpha(source)`, `matching(source, colour, tolerance)`: tile by tile from a `PixelSource` (below), 173 ms for a whole layer, 3 ms the worst tile.

### 3.2 The one place where a mask limits a change: `src/engine/mask-limit.ts`

```ts
/** A mask ready to limit drawing. Owns an alpha canvas of its bounds, made when first needed. */
export class MaskLimit {
  constructor(mask: Mask);
  readonly mask: Mask;
  readonly bounds: PixelRect;
  /** Multiplies what is on `ctx` (whose transform maps document pixels) by the mask: inside `region`, or all of it. */
  apply(ctx: Ctx2D, region?: PixelRect): void;
  update(mask: Mask): void;     // another mask: rewrites only tiles that differ if the frame is the same
  release(): void;
}
/** Runs `draw` straight on `target`, or with a limit on a scratch canvas of `region`, limited, then laid with `op`. */
export function drawLimited(target, region, limit: MaskLimit | null, draw: (ctx) => void, op?: GlobalCompositeOperation): void;
/** For results made in memory: after := before + (after − before) × coverage. */
export function limitPixels(before: ImageData, after: ImageData, x: number, y: number, mask: Mask): void;
```

Two rules, and nothing else in the app may do it another way:

1. **What is painted is multiplied by coverage before it is laid down.** For every operation used here (source-over, source-atop, destination-out, destination-over, the canvas blend modes and `blendKeepingAlpha`) the result is linear in the source's alpha, so laying `source × m` *is* the mix `before × (1−m) + after × m`. Measured on random pixels with 8 operations: nothing changes where m = 0, nothing differs from an unlimited stroke where m = 255, at most 2 to 3 levels of 255 (premultiplied) from the ideal mix between, and alpha on a locked layer changes by exactly 0.
2. **What is computed from the layer** (the fill's patch; filters later) goes through `limitPixels`: premultiplied mix, `before` byte for byte at 0, `after` at 255, and the same alpha where both have the same.

`apply` is `destination-in` under a clip to `region` (without the clip it would clear the rest). A `solid` mask is a `fillRect` and needs no canvas; `everything` returns at once. The alpha canvas covers the mask's bounds rounded out to tiles; uniform tiles are `fillRect`, others `putImageData`: 35 ms for the lasso, so it is made in idle time once a selection changes while a limited tool is active or such a tool is chosen, else at the press. The canvas belongs to the `MaskLimit`, never to the `Mask`, or 50 history steps would each keep one. A layer mask will own a `MaskLimit` and apply it to its layer when compositing; a gradient is a `drawLimited`.

**No double application**: a lifted float has already been multiplied, so it carries no limit. Only a stamp does.

### 3.3 The tools

`DrawingCanvas._limit()` returns the current `MaskLimit`, or null without a selection, with everything selected, or in Child Mode. Null takes today's code path unchanged, so without a selection results are byte-identical and cost nothing.

- **Strokes.** `StrokeOptions.limit` is fixed at `begin()`. In `StrokeBufferPool.commit`, after tinting (also for the eraser and colour mode, which aren't tinted), `limit.apply(ctx, bounds)`, then `paintStroke` as now. In `_composite`, a limited stroke always goes through `_strokeTintCanvas` (`_tintStrokeRegion` copies; tints if there is a colour; applies the limit), then the direct draw or `paintStroke`. It redoes only `takePreviewDelta()` or the symmetry regions, not the stroke's whole box: 0.4 ms for 200 × 200 px (0.3 without the mask), where redoing a 3000 × 2800 box took 100 ms (43 without). The first frame of a stroke does it all. Both ends run the same steps in the same order, so preview equals commit. The commit limits the stroke's box once. The history region is the stroke's box within the mask's bounds; if they don't meet, nothing is laid and nothing recorded.
- **Fill.** `fill.ts` splits into `planArea(source, x, y, { tolerance, barrier })` (today's growing search and flood, giving the area) and the painting of it. `barrier` is the mask's coverage over the region read: 0 is a wall (pre-marked as visited). `planFill` paints, then `limitPixels`. `planSymmetricFill` passes both on, and `covered()` skips samples where coverage is 0, as it does those off the document. Fill time without a selection may not rise by more than 5%.
- **`PixelSource`** is `{ width, height, read(x, y, w, h): ImageData }`: a layer's context, or for "All layers" the visible layers composited into a scratch canvas of just that region on transparent (so white and empty differ). `readRegion` takes one.
- **Shapes and text**: `drawLimited` with their known regions (`symmetricShapeRegion`; the text's bounds). Their previews: after drawing on `#preview` under the view's transform, `limit.apply(ctx)` without a region, then guides and the text's frame and caret, which stay whole.
- **Stamp**: `_drawFloat(ctx, 'view' | 'document')` replaces the direct calls of `renderTransformed` and `commit` in `_composite`, `_drawLayerWithTransformInView`, `_layerWithTransform`, `commitTransform` and `previewFloatCommit`. For a limited float it draws on a scratch canvas (the view's, or the float's bounds in the document), applies, and lays that.
- **Clear, Delete**: `destination-out` with the mask itself: `drawLimited(…, fillRect, 'destination-out')` with an opaque fill. **Fill command**: the same with the colour and source-over, or source-atop on a locked layer.

### 3.4 The float

- `liftSelection()`: `_captureBeforeDraw()`; the float's image is the layer's region with `apply`; the layer gets the hole by `destination-out`; `TransformManager` as today with the mask's bounds as its rectangle. `solid` masks take today's `getImageData`/`clearRect`. The press that lifted is handed to `onPointerDown` so that the same drag goes on.
- **Unmoved**: with a soft edge, hole plus float is not the original (an opaque pixel comes back with alpha `1 − m(1−m)`: measured, 191 for 255). So while `!hasChanged()` a lifted float is shown, sampled, exported and committed as `_beforeDrawCanvas` itself, and pushes no entry.
- **The selection follows**: `TransformManager.commitCoverage(ctx, image)` draws another image of the float's size through the very matrix or warp of `commit`; given the mask as alpha it yields the new one, read back within the float's bounds. A whole-pixel move uses `translate`, exact. `previewFloatCommit()` returns it too, cached with the entry, so a save under a live float stores pixels, history and selection as the commit will leave them.
- While a float is live `_selection` stays what it was before; `_floatSelection` says what becomes of it at commit: `'follow'` (lifted, duplicated), `'end'` (pasted), `'stay'` (stamp, or no selection). `commitTransform({ deselect })` for the click outside.
- `TransformManager.onPointerDown` takes `moveAnywhere` (the move tool): what would be `outside-pending` is `moving`. `keepsFloat` includes `move`.

### 3.5 Who holds it, and drawing the outline

`src/components/selection-controller.ts` (built like `SymmetryOverlay`, with a host interface; `drawing-canvas.ts` only wires events to it): the current and last selection, the gesture (rectangle, ellipse, lasso, polygon points), hit tests, combining, the running job, the `MaskLimit`, the chip's message. The canvas owns the selection, since undo must change pixels and selection in one go; `drawing-app` mirrors `{ bounds, everything } | null` into the context (`ctx.selection`) on a `selection-change` event, as it does `transformActive`, and offers `ctx.selectionCommand(command)` and `ctx.setSelectOptions(partial)`. `SELECTION_COMMANDS` (id, label, keys, needs a selection) and `selectionCommandForKey` live in `src/components/selection-commands.ts`, used by panel, titles and keys. `DrawingState.selectOptions` = `{ shape, smooth, tolerance, connected, allLayers, amount }`, stored in the tool settings and read through `normalizeSelectOptions`; `selectMode` isn't stored; `fillTolerance` is.

**Not in use, it costs nothing**: no `#ants` element, no timer, no canvas, `_limit()` null, nothing in the save.

Jobs (wand, layer's pixels, edge commands) run like `_fill` in 6 ms slices and share its slot (`_job`), so whatever calls `finishPendingFill` finishes them too; `fillPending` stays about fills. Past 150 ms the pointer is `progress` and the panel's Edge buttons are disabled.

`clearSelection()` means "finish work in progress" and is renamed **`finishWork()`** (mechanical: about 35 calls in `src`, 56 in `tests`). It never touches the selection. A gesture or an unfinished polygon counts in `isGestureActive`/`hasInteractionInProgress` as today's drag does, so an update's reload waits for it; going read-only or replacing the document drops it.

**`src/engine/mask-outline.ts`, `src/components/selection-ants.ts`.** Vector outlines were rejected: stroking the noise mask's edges takes 31 ms *per tile*. Instead:

- `outline(mask, view, out)` classifies each CSS pixel of the view as in, out or both, and marks those that are in and have an out neighbour, or are both. Zoomed out it reads a per-tile pyramid (bits "has in", "has out"; a `WeakMap` by tile, so shared tiles keep theirs), so a thin line never vanishes between samples. Tiles that are uniform like their neighbours are skipped. View 1019 × 738: 6 to 8 ms for the lasso, 5 to 13 ms for noise; 2360 × 1440: 17 to 30 and 27 to 45 (upper bounds: the prototype skipped nothing).
- The result goes to an off-screen canvas; the visible `#ants` canvas (between `#main` and `#preview`, one bitmap pixel per CSS pixel, `image-rendering: pixelated`, in the DOM only while something is selected) gets it with an 8px stripe pattern laid over it by `source-in`, shifted by a pixel per tick. A tick costs the same whatever the outline: about 4.5 ms at 1019 × 738, 17 to 21 at 2360 × 1440 in software, limited to the box that holds edges. `#main` isn't redrawn.
- **Only the tick rasterises**, at most every 125 ms. Pan and zoom frames between ticks move the canvas with a CSS transform, so they do no work for ants. Ticks stop without a selection, in a hidden tab, while the canvas is inert or detached, and during a stroke; with reduced motion one runs only when the mask or view has changed.
- The shading after an edge command is drawn into the same canvas at rasterising: a translucent fill, minus the mask under the view's transform.

The selection's handles are drawn on `#preview` by `drawHandles`, together with the symmetry guides (`_clearPreview` redraws both, `_guidesKey` covers both).

### 3.6 History and storage

```ts
interface SelectionChange { before: Mask | null; after: Mask | null }
type HistoryEntry = (…today's… | { type: 'selection'; selection: SelectionChange }) & { selection?: SelectionChange };
```

Any entry may carry one: `patch` (moves, cut, paste), `add-layer` (image pasted from outside), `crop`. Undo and redo apply `before` or `after` after the entry's own part, for every type in one place.

- `_historyWith`: at most 50 entries that change the drawing and 100 in all, within the byte budget. `historyEntryBytes` adds `mask.bytes` of both sides. `_historyTrimmed` counts only entries that change the drawing.
- `modified` and `_markDocument` look at the topmost entry that isn't of type `selection`. The `history-change` event says `selectionOnly`; the app then marks `'setting'`, so it is saved but leaving doesn't ask.
- In Child Mode undo and redo step on through `selection` entries to one of another type, and `canUndo` asks for one.

```ts
interface SerializedMask { width: number; height: number; x: number; y: number; w: number; h: number; blobRef?: BlobRef }
```

No `blobRef`: everything in the box is selected (rectangles need no blob). Otherwise `src/utils/mask-codec.ts`: a 16-byte header (`KTCM`, version, w, h) and the box's bytes row by row, deflated as layers are, raw where the browser can't. The lasso: 66 KB; softened by 32 px: 418 KB; noise: 2.6 MB. Rows, not tiles, so the tile size isn't part of the format, and layer masks can be stored the same way.

- `ProjectStateRecord.selection?: SerializedMask` (as the commit would leave it when a float is live), reused while the `Mask` is the same object. Optional: absent in older projects and with hosts' backends that drop it, which means none. Unreadable, or of another document size: none; loading never fails for it.
- History records hold `selection?: { before, after }` in the same form, each side with a blob of its own even where neighbours share the mask, so deleting an entry's blobs stays simple. A malformed or missing one is treated like bad pixel data: the entry and what is older are dropped.
- `collectBlobRefsFromEntry` learns both, and a new `stateBlobRefs(state)` (layers and selection) replaces the three places that walk `layers`: `ProjectService` delete and gc, and the save's cleanup.
- **IndexedDB version 10**, a format gate without schema change: a version 9 build would drop `selection` entries and everything older. No migration.

`crop` entries from `_transformDocument` and `_onCropCommit` get `selection: { before, after: transformMask(…) }`.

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
*Tests* (pure, so they run in jsdom; canvas drawing is behind small functions): combine truth table with 0, 128, 255 and idempotence; tile sharing (`===`) after a small add; edge tiles of 300 × 300; invert twice; translate there and back within the document; grow and shrink against a brute-force maximum over the same octagon on small masks, reach across tiles, and that softness survives; soften against a direct Gaussian within 3 levels and the same result whatever the block size; `limitPixels` at 0, 255, between and with equal alphas; `transformMask` four turns; codec round trip, solid without blob, truncated and wrong headers.
*Browser*: a script that repeats §3.2's exactness table for every brush mode, and the lasso's raster against a whole-document `fill` (equal).

### 2. The selection in history and storage
*Files*: `types.ts`, `drawing-canvas.ts` (`selection`, `setSelection(mask)` pushing an entry, undo/redo, `_historyWith`), `drawing-app.ts` (save, load, `modified`, `_transformDocument`, crop, Child Mode undo, mirror into context), `drawing-context.ts`, `storage/types.ts`, `storage-serialization.ts`, `history-size.ts`, `project-service.ts`, `indexeddb-backend.ts` (v10); rename to `finishWork`.
§3.6. Still nothing visible: `setSelection` is called by tests only.
*Tests*: undo/redo of selection-only and combined entries; 60 selection steps leave 50 drawing steps; `modified` stays false through selection steps, their undo and their trimming; reload restores selection and both directions of history; blobs of dropped entries are deleted and the state's kept, gc and project delete included; a project stored at version 9 loads; malformed masks in state and in history; turn, flip, resize, scale, crop and their undo; Child Mode undo passes over; a `MemoryBackend` and a backend dropping the field.
*Browser*: reload with a selection set from the console; a project made by the build before this branch opens with its history.

### 3. Select, lift, transform, move
*Files*: new `selection-controller.ts`, `selection-ants.ts`, `selection-commands.ts`, `engine/mask-outline.ts`; `drawing-canvas.ts`, `drawing-app.ts` (keys), `transform-manager.ts`, `tools/select.ts`, `tool-settings.ts` (hint text), `app-toolbar.ts` if a label changes.
The rectangle in *New* mode, §1.2 in full, §1.4, ants, chip, all, deselect/reselect, invert, delete, arrow keys, move tool, `defineBrushFromSelection` and copy without a float. The limits come with package 4, so the chip has no message about painting yet; Ctrl/Cmd+Shift+A selects all until package 5 gives it the layer's pixels.
*Tests*: existing float tests (`float-lifecycle-regressions`, `delete-pasted-selection-no-undo`, `clear-selection-stale-drawing-flag` and others) rewritten to the new steps, not dropped; press, drag and click rules of §1.2 one by one, touch included; pinch during each gesture; click outside is one entry that undoes pixels and outline; unmoved float leaves history and pixels alone; save under a live float stores the moved selection, and committing it then doesn't prompt; paste and its cancel; move tool twice doesn't smear; Escape order; keys mid-gesture; `outline` on small masks, zoomed out thin lines, document edge; ticks stop when they should.
*Browser*: select, drag, click outside, counted against today's steps; soft mask (set from the console) lifted and put back is identical; perspective warp with its outline; pan and zoom at 4096² with six layers no slower with ants than without (±10%).

### 4. Every tool stays inside
*Files*: `stamp-stroke.ts`, `stroke-buffer-pool.ts`, `drawing-canvas.ts` (`_composite`, `_tintStrokeRegion`, `_drawFloat`, shapes, text, fill, clear), `fill.ts`, `symmetric-fill.ts`, `tool-settings.ts` (Tolerance), `app-toolbar.ts` (Clear's label).
§1.5 and §3.3, the chip's message, the Fill command.
*Tests*: `apply` is called for eraser, colour mode, locked layers and symmetry with the right regions, and never without a selection; fill stops at a barrier, soft barrier, mirrored fill with half the counterpart selected; `planArea` gives the areas `planFill` gave; no history entry for a stroke outside; a selection covering everything takes the plain path; Child Mode ignores it.
*Browser*: with a soft selection, the canvas just before and just after release is identical at 100% for: plain, soft, wet, airbrush, textured, scattered brushes; multiply, behind, clear; eraser; locked layer; four-way symmetry; layer at 50% and in Multiply; shapes, text, stamp. Without a selection, golden strokes and fills are byte-identical to the branch's start. Stroke frames at 4096² with a selection within 1 ms of those without.

### 5. Shapes, combining and the wand
*Files*: `selection-controller.ts`, `tool-settings.ts`, new `selection-panel.ts` (render functions shared by desktop and phone, like `symmetry-panel.ts`), `tool-icons.ts`, `app-toolbar.ts`, `layers-panel.ts`, `drawing-app.ts`.
Ellipse, lasso, polygon, wand with options, the four modes and modifiers, cursors, `W` and `F`, layer's pixels (command, menus, thumbnail), the desktop bar and the phone's rows, stored options.
*Tests*: modifier at the press or after it; each mode with nothing selected; polygon's ways to close, undo, cancel, switch; pinch in a polygon keeps its points; wand on both sources, hidden layer, tolerance ends, smooth edge never lowers a selected pixel; options normalised on load.
*Browser*: bar on one row at 1024, 1100, 1200, 1280 for each shape; every shape by touch at 390 × 844; wand on a 4096² page answers in slices (no task over 50 ms).

### 6. The Selection panel and edges
*Files*: `selection-panel.ts`, `selection-controller.ts`, `selection-ants.ts`, `tool-settings.ts`, `docs/performance/profile.js` (a `selection` group), `README.md`, `CLAUDE.md`.
Panel and phone sections with all commands; Grow, Shrink, Soften with Amount and shading; disabled and running states; spoken status; the README section "Selections"; measurements of §3 repeated on the finished code.
*Tests*: each command from the panel equals its key; an edge command is one step, finished by undo, save and tool change alike when still running; shading's end; focus returns to the editor; Escape closes only the panel; the panel's keys don't reach the app from fields.
*Browser*: keyboard only: select all, shrink, invert, fill; phone: select, soften, delete, deselect without a keyboard; Child Mode on and off with a selection; embedded page: `modified` after selecting only; second tab read-only shows still ants, and "Use here" brings the selection.
