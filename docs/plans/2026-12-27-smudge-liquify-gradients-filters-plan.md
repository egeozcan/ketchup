# Smudge, liquify, gradients and live filters: plan

Four things people miss who come from Procreate, Photoshop, Krita or Kleki: pushing paint about with a finger, bending what is drawn, gradients, and blur and its kind. With them the series of features ends, so the last package goes over the app as a whole. They are built one after the other; §1 says where everything lives, §2 to §5 what each is and how it is made, §6 what they share with storage, files and modes, §7 what is left out, §8 the packages, §9 what rests on what.

Numbers were measured with small Playwright scripts in headless Chromium, 4 cores, **no GPU**, so they are for comparing, not for promising. "MP" is a million pixels, "levels" are of 255. The live build is `6d90dad`.

## 1. Where everything lives

### 1.1 Two tools to a button

The rail is full: its eleven buttons take 531 px, which is all there is at 1280×800, and at 1024×768 it scrolls already. Three more would push Text and the eyedropper out of sight on most laptops. So the rail gets **one** button more, and two of its buttons stand for a *family* of two, as *Shapes* does for its nine:

| Button | Family | Keys |
|---|---|---|
| after the eraser | **Smudge**, **Liquify** | `Z`, `Shift+Z` |
| where Fill is | **Fill**, **Gradient** | `G` as now, `Shift+G` |

- The button shows the icon of the member used last (at first Smudge, and Fill as now), with a small triangle in its lower right corner, and names both: "Smudge (Z), Liquify (Shift+Z)". A press chooses that member.
- **The bar begins, after the project's and image's buttons, with the family's switch**: two buttons, icon and short name, the chosen one lit (`role="radiogroup"`; below 1180 px icons alone). Fill's bar gets it too: that is how people who only knew Fill find Gradient.
- `Z` and the two Shift pairs are free: with `N` for the mirrored view, `Z` was the last letter without a use, and `Shift+Z`/`Shift+G` have neither a view, image, mask nor symmetry command. Ctrl/Cmd+Shift+Z stays Redo and Ctrl/Cmd+Shift+G Ungroup, as these are asked first.
- In a window at most 840 px high, where the separators already draw together, all of the rail's buttons are 40 px instead of 44 and `.tools` has a gap of 2 px instead of 4. Tried in the app: twelve then take 517 px and fit without scrolling at 1280×800 and at 1024×768 (521 px there), where today's eleven don't.
- **Phone**: the bar at the bottom stays as it is. *Smudge* and *Liquify* stand in the pencil's group beside *Pencil* and *Eraser*, *Gradient* in Fill's, each with its settings in the same sheet below.

In code: `toolGroups` in `app-toolbar.ts` holds families (`ToolType[][]` inside a group), `familyOf(tool)` in `tool-icons.ts` is what rail, bar, shortcuts and tooltips ask, and `toolForShortcut(key, shift)` knows Shift. `TOOLS` gets `smudge`, `liquify`, `gradient`.

### 1.2 The rest

| What | Desktop and tablet | Phone |
|---|---|---|
| Smudge: size, strength | in the bar | the sheet |
| Smudge: softness, tip, finger painting, all layers, stabilizer | a *Smudge settings* panel behind the button that brushes have for theirs | the sheet, below |
| Liquify: what it does (6), size, strength | in the bar | the sheet, the six as tiles |
| Liquify and Gradient: **Done**, **Cancel**, and *Reset* for Liquify | at the lower edge of the canvas, where a crop's *Apply* and *Cancel* are (`.crop-actions`) | the same place |
| Gradient: kind (4), a strip that opens stops and presets, reverse, opacity | in the bar | the sheet; stops as a page of it, as the colour picker is |
| Filters | the layers panel's half-filled circle, whose menu has two headings now, **Adjustments** and **Filters** (its tooltip: "Add an adjustment or filter") | the same button in the layers sheet |
| A filter's settings, **Apply to layer** | the adjustment box | the adjustment sheet |

`[` and `]` change the size of Smudge and Liquify, `{` and `}` Smudge's softness; `toolSize(state)` in `utils/tool-settings-record.ts` says whose size is meant, for keys, the cursor's ring and the bar alike.

**Child Mode** has none of this: its tools and commands stay the six it has, the new keys do nothing, and entering it with one of the new tools ends what is open and takes the pencil. Filters in a drawing go on showing there.

## 2. Smudge

### 2.1 What it does

A tool, not a brush mode. It lays no colour of its own, needs none of a brush's ink, texture, scatter or colour settings, and works on pixels that change under it, which `wetness` doesn't: that picks *one colour* per dab from the layer *as it was before the stroke*, to mix paint while painting, and stays what it is. As a mode it would also have to be put on and taken off a brush each time, where Procreate, Photoshop and Kleki have a tool to hold in the other hand.

- **Drag** to pull paint along. What lies under the tip as the stroke begins goes with it and mixes with what it passes over; a press without a drag changes nothing (but with finger painting, which leaves a touch of colour).
- **Size** 2 to 500 px (40 to begin with): a range of its own, since brushes end at 150. **Strength** 1 to 100 % (50): how far paint is carried. At 100 % it never runs out. **Softness** 0 to 100 % (50).
- **Tip of the brush** (off): the shape of the chosen brush's tip, imported ones too, in place of the round one, unturned.
- **Finger painting** (off): the stroke starts with the stroke colour on the finger; only then the tool has a colour button. On a mask it is the mask's grey.
- **All layers** (off): picks up from the drawing as it is seen and lays it on the active layer, so that one can smudge on an empty layer above. With filters, blend modes or a layer's opacity above the active one what is laid can only be near.
- A pen's **pressure** scales the strength. Stabilizer (the brush's, one setting), guides, symmetry in all modes, and a turned view work as for a brush. Holding still makes no figure, and nothing sprays while the pen rests.
- **Alpha lock**: colours are pushed, coverage stays. **A selection**: paint is picked up from anywhere, but laid only inside, soft edges in proportion. **A mask** is smudged as a layer is, in greys. **On a group** "Choose a layer to paint on"; on a hidden layer nothing happens and the chip says "This layer is hidden", since one can't smudge what one doesn't see.
- One stroke is one undo step. A pinch, Escape, Undo, another tool and a lost release treat it exactly as a brush stroke.

### 2.2 How it is computed

New: `engine/work-tiles.ts` (`WorkTiles`: pixels while they are worked on) and `engine/smudge.ts` (`SmudgeSurface`).

**Pixels under way** are premultiplied, 16 bits a channel (`value × 257`), in tiles of 256² that are read from the layer (`getImageData`, 0.1 to 0.2 ms each) as a dab first touches them. A pixel nothing was laid on comes back as the byte it was: tried for all 65 280 pairs of value and alpha. In 8 bits a tip going to and fro 1500 times ended up to 6.8 levels off what floats give, in 16 bits 0.03.

**A dab** at whole pixels (its middle rounded, so nothing is resampled and nothing blurs by itself), for each pixel of the tip:

```
A ← A + (C − A)·(1 − k)      A: what the tip carries there, premultiplied floats; C: the pixel under it
C ← ⌊C + (A − C)·w + ½⌋      in 16 bits
```

- Dabs come every `δ = max(1, size/32)` px along the path. `k = 1 − (1 − strength·pressure)^1.5` for each: at softness 50 % paint then gets 0.4 of the tip's size far at a strength of 20 %, 1.6 at 50 %, 3 at 65 %, 8 at 80 % and 25 at 90 %. `w = 1 − (1 − m)^(8·δ/size)` of the tip's coverage `m`, from a table made once a stroke; `m` of 0 is skipped. Since the spacing goes with the size, a smear looks the same at any size: computed for 40, 80 and 400 px and brought to one scale they differ by at most 1.5 levels rms. Below 32 px, where a dab can't move by less than a pixel, a tip carries somewhat differently (at 16 px and 50 % by 10 levels rms). (Making `k` depend on the spacing as well, which seems right, was tried and is much worse, since a hard tip lays all it carries at each dab.)
- The first dab only fills `A`: with what is under the tip (beyond the page the outermost pixels go on), or finger painting's colour. Pixels beyond the page later give and take nothing.
- **Alpha lock**: `C.rgb ← C.rgb·(1 − w·A.a) + A.rgb·w·C.a`, alpha as it was.
- **Selection**: `w` is 0 where coverage is; what is soft goes through `limitPixels` as bytes are made.
- **All layers**: a second `WorkTiles` of the drawing as shown (read with `StackView.drawPart`, or from the flat layers) gets the same dabs, and `A` is taken from that.
- Everything is a mix of premultiplied values, so nothing darkens at see-through edges, and an even area stays as it is, to the byte.

Tried on a page of hard edges and thin lines at four softnesses and strengths: at `size/8` and `size/16` single stamps show as rings, from `size/25` on none do; `size/32` leaves some room.

**In the engine.** `StrokeOptions.surface?: DabSurface` (`{ spacing, begin(), dab(tip, matrix, x, y, copy, pressure), touched }`). With one, `StampStrokeEngine.begin()` takes no stroke buffer, `_dabSpacing` returns the surface's, and `_layDab` hands the dab over right after its bookkeeping (dirty tiles, bounds, each copy's deltas) instead of drawing it. So path, stabilizer, pen channels, guides, symmetry (`_layCopies`, coincident copies laid once; each copy has an `A` of its own and the tip's coverage under its matrix, made once a stroke), `touched()`, `trace` and `takePreviewRegions` are the brush's own code; a stroke without a surface takes the path it takes now. The descriptor is a plain round tip, or the brush's `tip` alone: no jitter, texture, scatter, fade, colour, wetness or airbrush.

### 2.3 Showing and committing

- The layer isn't touched until the release, so a save in the middle of a stroke stores what it does for a brush. What shows is `_workCopy`: the document-size copy that erasing uses today (`_tintPreviewCanvas`; 13 to 15 ms at 4096², once a stroke), into which only the stamped regions are put as bytes (`_takeStamped('merged')`). `_compositeFlat` draws it in the layer's place; in a stack's picture (where `_freeFlat` leaves it alone while it is needed) the `LivePart` is `{ key: 'stroke', fresh, replaces: true, draw }` with it; `_underWay` says the boxes to a turned view. On a mask the same with the surface.
- **Release**: for each touched tile `before` is the `ImageData` first read and `after` the bytes shown, cut to what differs (`changedPixelPatch`), put on the layer and pushed by `_pushPatches` as one `patch` with `parts`. No copy of the layer before the stroke and no comparison of whole pages: about 10 ms for a stroke of 300 px over 2000 px, whatever the document's size. Preview and commit are the same bytes.
- It is a `patch` with its `trace`, so the time-lapse has it grow along its path as any stroke.
- Without memory for the copy or a tile the stroke is dropped as a whole, with "There isn't enough memory for this".

| Tip | One dab | A drag at 3000 px/s |
|---|---|---|
| 150 px | 0.2 ms | 13 % of the time |
| 300 px | 0.8 ms | 26 % |
| 500 px | 2.1 ms | 40 % |

That is without the frame around it, which costs what a brush stroke's does. With a kaleidoscope's copies it is that much more each; then the stroke follows later, as brushes' do, and nothing is lost.

## 3. Liquify

### 3.1 What it does

A tool with a brush that bends what is on the layer, until **Done**. Not a mode of the transform: that has a box, handles and ✓/✗ of its own, works on a float, and would hide a tool people look for by name. Not a dialog: one sees the other layers, zooms, turns the view and undoes as ever.

| | While you press | On a touch screen |
|---|---|---|
| **Push** | pixels go along with the pointer | drag |
| **Twirl** right, left | what is under the brush turns, 90° a second at full strength | hold |
| **Pinch**, **Bloat** | it draws together, or swells | hold |
| **Restore** | it goes back to what it was, wherever it was bent since you began | rub |

- **Size** 20 to 1000 px (200), **Strength** 1 to 100 % (50), scaled by a pen's pressure. With Alt held at the press Twirl, Pinch and Bloat do the opposite.
- After the first press **Done** (Enter), **Cancel** (Escape) and **Reset** stand at the canvas's lower edge, with "Liquify: Done keeps it as one step". *Reset* takes all bending back but stays in it; it is itself undone by Undo. After *Cancel* the chip says "Liquify called off" and offers **Bring back** for 15 s or until the next press or step (`say` with an `offer`; the work is kept for as long and opened again as it was), since Escape is one key and much work may hang on it.
- **Undo and Redo take single presses back while it is open** (the last 40), and after *Done* all of it is one step.
- **Whatever else is done keeps the result**: another tool, layer or command, a selection, opening or saving a file, leaving the project. Only panning, zooming, turning, the hand tool, Space and the tool's own settings leave it open. A pinch in the middle of a press takes back that press alone.
- **What it takes** is what has the ring: the layer's pixels, or its mask. A linked mask isn't bent with the layer: pressing the mask's picture and liquifying that is two clear steps. A group: "Choose a layer to paint on"; hidden: "This layer is hidden". A press that finds nothing under the brush leaves no step, and the chip says "There is nothing here to bend".
- **A selection** limits where anything changes, softly at a soft edge, as every tool; what is selected isn't lifted. **Alpha lock** keeps the outline and bends the colours. **Symmetry** bends all sides, with twirls turning the other way in a mirror. Guides and the stabilizer have no part in it. A float is put down as the tool is chosen.
- At the page's edge the outermost pixels go on, so pushing inwards never tears a gap.

### 3.2 How it is computed

New: `engine/liquify.ts`, pure. A field `D` says for each point of the page where its pixel comes from: `p + D(p)`. It has a node every 4 px in tiles of 64² nodes (32 KB); a changed tile is a new array, so keeping a state for Undo is keeping a list of tiles; going back to one makes the pixels anew where tiles differ, 25 ms a MP. Displacements below 1/64 px count as 0.

One step of the brush at `c` with radius `R`, `g(r) = (1 − (r/R)²)²`, for the nodes within it:

```
D'(p) = q − p + D(q)         D(q) bilinear between nodes; all q from the field before the step
Push by v:      q = p − v·strength·g          Twirl:   q = c + Rot(∓θ·g)(p − c),  θ = 90°·strength·dt
Pinch, Bloat:   q = c + (p − c)·(1 ± 0.8·strength·dt·g)       Restore:  D' = D·(1 − min(1, 4·strength·dt)·g)
```

A push is cut into steps of at most `R/16`, with the brush where the step ends; `dt` is a frame's, at most 50 ms. The loop is a `requestAnimationFrame` one that ends where the airbrush's does. With symmetry the displacements `q − p` of all copies are **added up at each node** before the field is looked up, so both sides are each other's mirror image to a rounding of floats, also where they overlap. (One after the other, a hundred pushes across the middle left the sides 355 px apart, in turns still 45.) Where more than 4 copies' circles overlap, `v` and `dt` are cut by their number over 4: the field then never folds, with up to the 32 copies there can be (a cell keeps at least 0.64 of its area in a step; uncut, 32 copies fold it). At the very middle of so many that is up to 50 ms of field for a step, so there the bending follows behind the pointer, as a kaleidoscope's strokes do.

Pushing back isn't the opposite of pushing: over 0.6 of the radius there and back leaves 5 px of 60, as in other programs, more over longer ways. *Undo* and *Restore* are what gives back exactly what was.

**Pixels** are always made **once from the originals** (`WorkTiles.before`), however often they were pushed, so they don't blur from repetition. Each 4 px cell: with four zero nodes the bytes are copied; else the field is interpolated along the row, each source point clamped to the page and sampled bilinearly, weighted by alpha, rounded once. Where the field squeezes, thin lines would break up into dots (they did), so a cell whose sides stretch by more than 1.25 takes up to 4 samples a side and averages them. With that lines stay whole, for half a sample more to a pixel on a page bent all over. Under alpha lock the result's colour is laid over the original's by its alpha.

**On the CPU, and only there.** A frame makes only the box the brush has been in since the last one:

| Brush | field | pixels | WebGL2 (SwiftShader) |
|---|---|---|---|
| 300 px | 0.3 ms | 2.4 ms | |
| 500 px | 0.8 | 6 | |
| 1000 px | 3.3 | 24.5 | 25 to 28 ms to draw and lay on the layer, 21 to 24 to read back; 100 to upload a 4096² layer first |

A graphics card would draw in a millisecond, but the pixels have to come back to the layer's canvas, history and saves each time, the layer has to go there once, and there would be two implementations to hold together. 6 ms at a usual size needs neither. (A perspective warp is another case: it redoes the whole float in every frame.) So preview and commit are one function and one result, and there is no tolerance to state. On a tablet four times as slow 500 px still make about 30 frames a second and 1000 px about 9.

### 3.3 Open work

`DrawingCanvas.openStep` exists for sliders that are held: what a step will be, while the layers already show it. It is recorded before any other entry, Undo, Redo and `finishWork`, and a save stores it as if it were recorded (`getHistoryAsCommitted`). Liquify and the gradient use just that, for longer:

```ts
/** What a tool leaves open on a layer, to be gone on with: the layer has its result, and `openStep` is the step it will be. */
interface OpenWork { undo(): boolean; redo(): boolean; reset?(): void; cancel(): void; ended(): void; hint: string }
```

- While a press is under way the layer is as it was at the press; `_workCopy` shows it, and stays valid from press to press. **On release** the changed tiles are put on the layer, its revision is raised for them, and `holdStep` gets a new `patch` of all tiles that differ from the originals (`before` the very `ImageData` of `WorkTiles`, whole tiles; nothing left: null). `_settle` keeps the picture as it is.
- `recordOpenStep` pushes that entry and ends the work (`ended`): the **one** place where it ends, so whatever changes the drawing ends it without knowing of it. `undo()` and `redo()` ask `openWork` first. `cancel` puts `before` back and holds null.
- So at every moment outside a press layer, history as stored and what is seen agree: a reload, a crash, "Use here", an export, a PSD, a thumbnail and the navigator need nothing new, and after a reload the result is there as one step that Undo takes back. While a press is under way a save waits or isn't trusted, as for a stroke (`_pixelEditInProgress`).
- What has to learn of it: `_isModified` and `_hasUnsavedWork` count an `openStep`; a new event `open-step` marks the project dirty on release; Undo's button is enabled by it; `isSettled` is false already, so the time-lapse records the whole as one step after *Done*, and never what was taken back.
- `historyByteBudget` counts it as any `patch`: a 4096² layer bent all over takes 128 MB, as a fill of the page does. Encoding is what costs a save, so blobs of `before` tiles are kept in a `WeakMap` while the work is open and only written again, not encoded again.
- Without memory for a tile the press is dropped as a whole, the work stays as it was before it, and the chip says so.

## 4. Gradients

### 4.1 What it does

A tool beside Fill. **Drag** from where it begins to where it ends; it fills the selection, or the whole page.

- **Kinds**: *Linear*, *Radial* (from its middle outwards), *Reflected* (the same to both sides), *Angle* (once round). Beyond its ends the end colours go on.
- **It starts as the stroke colour to transparent**, laid over what is there. That makes a sky on a white page, shades a shape in a selection, and on a mask it fades a layer out in one drag, and from another side with a second once the first is kept.
- Two handles and the line between them stay on the canvas, with a dot for each stop. **Drag a handle, a dot or the line** to change it; Shift keeps to 15° steps; change colours, kind, opacity or a preset, and it is made anew from what was there before it. **A new drag beside them replaces it**, so trying again needs no undo. *Done* or Enter keeps it, *Cancel* or Escape takes it away, with *Bring back* as in §3.1; the hint says "Drag again to replace it, Done to keep it". Any other work keeps it (§3.3). Undo and Redo go through its changes while it is open; afterwards it is one step.
- **By keyboard**: Enter with nothing open lays one from top to bottom of the selection or page; the button row then begins with *Start* and *End*, seen only while they have the focus, on which the arrow keys move that handle by 1 px, with Shift by 10. (Tab goes on as everywhere.)
- **Stops**: the strip in the bar opens a panel with the strip large, 2 to 16 stops. Press on it to add one, drag to move, drag off or press Delete to remove; for the chosen one its *Position*, *Opacity* and *Colour*: **Stroke**, **Fill** (which follow the drawing's two colours as long as the gradient is open, and in a preset) or one of its own. That opens the app's own picker with palettes, *Recent* and *Pick from the drawing* (`ColourUse` gets `'stop'`), as a page of the panel with a way back. The bar keeps its colour button, since most gradients begin with *Stroke*, with both colours where a stop is *Fill*.
- **Presets**: Stroke to transparent, Stroke to fill, Black to white, Rainbow, Sunset, Sky; below them yours, by **Save**, with *Remove* in a menu as palettes have it. They are the person's, not the project's; the one in use, its kind and opacity are the project's, as brushes are.
- **On a mask** *Stroke* is the grey the mask is painted with and *Fill* its opposite, and any colour counts by its brightness. **Alpha lock** keeps coverage. **Hidden layers, clipping and groups** as for Fill, with its messages. Symmetry and guides don't apply, and their button isn't shown.

### 4.2 How it is computed

New: `engine/gradient.ts` (pure), `tools/gradient-tool.ts` (`GradientWork implements OpenWork`: handles, drags, keys; host interface like `GuidePoints`), `components/gradient-stops.ts` (the strip, also for §5's gradient map), `utils/gradients.ts` (presets, `normalizeGradient`).

```ts
interface GradientStop { at: number; colour: 'stroke' | 'fill' | string; alpha: number }   // 0–1, #rrggbb, 0–1
interface GradientSettings { kind: 'linear' | 'radial' | 'reflected' | 'angle'; stops: GradientStop[]; reverse: boolean; opacity: number }
```

- `t` of a pixel's middle: along the line, distance over length, |along the line|, or the angle from the line clockwise over 360°; clamped to 0 and 1. A drag shorter than 2 px is none.
- **Colours are mixed in sRGB as bytes are, premultiplied**: what Photoshop calls *Classic*, and what CSS and a PSD's gradient map do, so the same stops give the same gradient there and in §5. (Photoshop's newer *Perceptual* keeps blue to yellow from going grey; a stop in between does so here.) Premultiplied, a colour fades out in its own hue. The canvas's own gradients mix unpremultiplied (two stops of another colour and alpha go dark on the way, as was tried), don't dither, and have no reflected kind; they are twenty times as fast, which isn't needed.
- A table of 4097 entries, straight floats, interpolated between entries. Two stops closer than a pixel's worth of `t` are moved apart to that, or a hard edge at an angle would have steps; *Angle* gets its one jump smoothed over the pixel at the line.
- **Laid over what is there in floats, rounded once.** With `g`, `a` the gradient's colour and alpha times the opacity, `c`, `b` the pixel's: alpha `A = a + b·(1 − a)`, colour `(g·a + c·b·(1 − a))/A`; under alpha lock `b` and `g·a + c·(1 − a)`. Then `⌊v + n⌋` with interleaved gradient noise `n` in [0, 1) at the pixel's place on the page. A whole number stays itself, so end colours are exact, to the pixel at the handle. Where the table is level (beyond the ends, between equal stops) `n` is ½, so a flat colour gets no noise. For 16 levels over 4000 px the mean of a 32×64 patch is 0.43 levels off without the noise, which is the band one sees, and 0.003 with it.
- **In tiles of 512²**: read, lay, limit (`limitPixels`), put, and one part of the `patch` for each, cut to what differs; no tile where the selection has nothing. About 35 ms a MP: 0.1 s for 2048×1536, 0.6 s for all of 4096², which above 8 MP goes through `LongWork` ("Drawing the gradient…"), as other long work does.
- **While a handle, a stop, a slider or the colour wheel is held** (a control says so as `inOneStep` has it) the layer and `openStep` stay as they are, so a page that dies meanwhile loses that drag alone. What shows is the layer as it was before the gradient (`_workCopy`, made at the press by putting the parts' `before` back on a copy, 25 ms at 4096²; for a first drag the layer itself) with one image of at most 0.5 MP on it, for the part of the page in view, enlarged smoothly: 12 ms whatever the document, and exact but for the noise (1 level) and, at hard stops, a soft edge of up to 2 view pixels. In a flat drawing it is laid on the layer in the view's scratch canvas (`_drawLayerWithTransformInView`, made to take any `draw`), `source-atop` under alpha lock, limited by `drawLimited`; in a stack it is the `LivePart` of a shape (`_livePaint`). Lines on other layers stay sharp in the one case, and follow the stack's rules for drags in the other.
- The `hint`, handles and dots are on `#preview`; handles have the size for the last pointer, 44 px to touch, and `_grips` knows them, so that chip and badge keep clear.

## 5. Live filters

### 5.1 Which

They are adjustment layers of new kinds: placed, masked, clipped, faded, blended, duplicated, compared and undone like those, because they *are* those. The menu's second heading has the four that are filters; three more adjustments stand in the first, as Photoshop's do.

| Kind (stored name) | Settings, and what a new one has | Reaches |
|---|---|---|
| **Blur** (`blur`) | Radius 0.3 to 100 px (6): the standard deviation, as Photoshop's | 3 × radius |
| **Sharpen** (`sharpen`) | Amount 0 to 300 % (100), Radius 0.3 to 10 px (1.5) | 3 × radius |
| **Noise** (`noise`) | Amount 0 to 100 % (12), *In colour* (off) | 0 |
| **Pixelate** (`pixelate`) | Size 2 to 256 px (12) | its size less 1 |
| **Posterise** (`posterize`) | Levels 2 to 255 (4) | 0 |
| **Threshold** (`threshold`) | Level 1 to 255 (128), over the histogram | 0 |
| **Gradient map** (`gradient-map`) | the stops of §4.1 without *Stroke*, *Fill* and opacity, *Reverse*; black to white | 0 |

- A new one shows at once: one that did nothing would look broken, and *Compare* is a hold away. *Reset* goes back to that.
- **With something selected** a filter works there: the selection becomes its mask, as for adjustments.
- **Over everything below, or clipped** to one layer. A filter changes coverage too: a blurred shape gets soft edges. Clipped, it changes its *base's* coverage, or blurring one layer would show nothing at its edge. (Adjustments leave coverage alone, as ever.)
- **For good**: the box has **Apply to layer**, which is *Merge down* (Ctrl/Cmd+E) by a name people look for. So "blur this part of this layer for good" is: select, *Blur*, *Apply to layer*, three undo steps. Where it can't, as over a group, it says why, as the command does.
- **Beyond the page** the outermost pixels go on, so a blurred background keeps its edges.
- *Resize image* scales radii and sizes along (both sides are in the `crop` entry's layers already). A transform of a group doesn't.
- **A glow** is a Blur in *Screen* with a mask or less opacity; **a vignette** is an adjustment whose mask has a radial gradient. The README says so, and neither needs a kind.

### 5.2 A kind that reaches

`AdjustmentKind` keeps `reach` and `compile` and gains two things. `start`: what a new one and *Reset* have, apart from `neutral`, which is absent where a kind has no such setting (`isUnseenStep` goes by that, so an added Blur is a step that Child Mode's Undo doesn't skip). And in place of `compile` a kind may have `filter`:

```ts
/** Straight RGBA in place; `at` says which pixels of the page they are, for noise. */
type Run = (rgba: Uint8ClampedArray, at: { x: number; y: number; w: number; scale: number }) => void;
interface Filter {
  /** How many pixels around a pixel it depends on, at the scale it was asked for. */
  reach: number;
  /** The side of the cells its input is averaged to; below 4 it takes the input as it is. */
  cell: number;
  /** Without a mask, at full opacity in Normal, nothing of what is under it is needed beside `input`. */
  covers: boolean;
  run(below: Pixels, input: Pixels | Cells): Pixels;
}
filter?(settings: Settings, scale: number): Filter;
```

`scale` is that of the picture being made (`StackSource.scale`, 1 for the full one, `ReducedCopies`' own), so a reduced picture has a radius, a size and noise reduced in step. Where that comes to nothing (a radius under 0.3, a size under 1) the filter does nothing there.

**Blur** (`engine/blur.ts`). A Gaussian of radius σ on premultiplied floats: averaged by halves to `1/n`, until σ/n is below 3 but at most to 1/32; convolved along rows and columns with a kernel of `σ' = √((σ² − (n² − 1)/12 − n²/6)/n²)`, cut at `R = ⌈3σ'⌉` and made to sum to 1; enlarged bilinearly between the cells' middles; rounded once. The subtraction is what averaging and enlarging blur by themselves. `reach = n·(R + 2)`: 11 px for σ 2.9, 384 for σ 100.

| σ | ms a MP, bytes to bytes | off a true Gaussian: most, rms |
|---|---|---|
| 1 | 74 | 0 |
| 2.9 | 146 | 0 |
| 3 | 59 | 4.7, 0.6 |
| 8 | 46 | 2.6, 0.5 |
| 30 | 42 | 3.3, 1.0 |
| 100 | 39 | 0.6, 0.1 |

(On a page of hard squares, holes and one-pixel noise, which is the worst for it.) Three box blurs, the usual shortcut, take 122 ms at any radius and are up to 4 levels off too, and their running sums depend on where a row begins, so tiles would show. `ctx.filter = 'blur()'` isn't in Safari, reads beyond a tile's edge as nothing, and differs between browsers. WebGL would again be a second implementation, and every tile would go there and back. Cells lie on a grid of the page, and nothing is a running sum, so **a tile comes out to the byte as in the whole** (tried for all σ above), and the colour at a see-through edge stays what it is (0 levels off).

**Sharpen**: `c + amount·(c − blur(c))` per channel, colours unpremultiplied and the blur weighted by alpha; coverage as it was, so no halo of nothing. **Pixelate**: the premultiplied mean of each cell of a grid from the page's corner, those at the edge of what is there of them; in a reduced picture the same grid, its lines rounded. **Noise**: `c + 1.28·amount·n·scale`, `n = h₁ + h₂ − 1` from the two halves of a 32-bit integer hash of the pixel's place, one for all channels or one for each: the same in every picture and export, and as strong in a reduced one as the average of the full one. **Posterise**: `round(⌊v·L/256⌋·255/(L − 1))`. **Threshold** (white from the level on) and **gradient map** by brightness, 0.3 R + 0.59 G + 0.11 B, as the blend modes here have it.

**Laying it**: with `k` the opacity times the mask, premultiplied, `F` the filter's result over what was below `b`: `b + (F' − b)·k`, where `F'` is `F` in Normal, and in another mode has its alpha and the colour `(1 − b.a)·F.c + b.a·B(b.c, F.c)` (`blendFiltered` in `blend-math.ts`).

### 5.3 In the picture of a stack

`Tile._adjust` stays the only place that runs one. Where the neighbours come from depends on how far they are:

- **Near (cells below 4: Blur and Sharpen below σ 6, 22 px at most; small Pixelate).** Each tile is made on a rectangle larger by the sum of such reaches of the filters shown (0 without any), rounded out to multiples of 4 and cut to the page; everything runs on that, as now, and only the tile itself is drawn. What is wrong at the rim after one filter moves inwards by the next one's reach, never as far as the tile. Costs 9 to 18 % more pixels for one. `takeSurface` gets a third pooled side for it.
- **Far (cells of 4 and more).** Making 384 px around each tile anew would cost 6 times the stack for a tile of 512² and 16 times for the view's blocks of 256². Instead the filter's *input*, what it sees below it, is kept averaged: `engine/filter-cells.ts`, `FilterCells`: for each such filter a grid of 16-bit premultiplied means of `cell`² pixels, and which of them are stale. `take(filter, cells)` makes the stale ones by `Tile.inputOf(filter)` over just their part of the page: the items before it, from the nearest thing that isolates (its base if it is clipped, else the group it is in unless that passes through, else the page). The grid has one cell more on each side, made of the page's outermost pixels, which stands for everything beyond; cells that stick out of the page are filled up with these too (but Pixelate's are the mean of what is there). A filter below another is found by the same way, so each input is made once, however many there are. 8 MB for cells of 4 at 4096², under 2 from 8 on.
- `renderStack(…, { base, cells })` makes cells for the one call if it gets none. The full picture of `StackView` keeps its own, which `drawPart` uses too while they are up to date (or a wand's few pixels under a wide blur would cost 768 px each way); a reduced picture is small and makes them each time; a PSD's export keeps one set for the whole file.
- **What makes cells stale** is said where the picture learns of changes: `mark(id, rects)` in `StackView._lookOver` marks, for every filter that sees `id`, the cells under `rects` grown by the filters in between. A change of the filter's own radius within the same `n`, of its mask or opacity marks none, so such drags are quick; another order drops all.
- A filter that `covers` lets the list begin at it: nothing below is laid for the tile itself.

`grown(layers, id, rect)` grows by the reaches of the shown filters above `id` that see it: among the layers after it in its own group, clipped ones only in its own run, then after that group in the one around it, and so on; filters inside passed-through groups there count, those in isolated ones don't. `stackView`, `settle` and the recorder's blocks call it already. **`markChanged` in `time-lapse/blocks.ts` needs care**: it looks for the first differing pixel in each block and would miss a block that only a neighbour's change reaches. It is to look at the patch block by block as it is, and mark the blocks of each differing part *grown*.

`goesWhole` is false for a group with a filter in it: noise and cells lie on the page, not on the group.

### 5.4 What it costs

Making a stack takes 22 to 37 ms a MP with four layers of 4096², 50 to 88 with ten. A stroke of 120 px moves over about 180² a frame:

| Under a filter over ten layers | done anew | with kept cells |
|---|---|---|
| Blur 2 | 208²: 4 ms + 6 | the same, it is near |
| Blur 30 | 692² below: 38 ms + 19 | 200² below, 436² laid: 3 + 5 |
| Blur 100 | 1716² below: 230 ms + 120 | 224² below, 948² laid: 4 + 19 |

(plus layers above the filter in the larger rectangle, and those below where a mask or a mode needs them.) So the rule that a stroke never leaves the full picture holds but for one case: `update()`'s limit for a stroke is 3 frames instead of none **if a filter that reaches sees the layer**; beyond that the reduced picture is shown for that stroke, as for every other drag. `stackCost` counts a filter's loops by its kind (`work`, in units of an ordinary adjustment's) and the grown rectangles. A slider's drag shows the reduced picture where the full one takes too long, as now.

Without a filter none of it runs: the sum of reaches is 0, found once per `layers` array in `stackTree`, there are no cells, and tiles, surfaces and canvas calls are those of now (`tests/stack-renderer.test.ts` and `plain-stack.test.ts` as they are).

### 5.5 PSD

*Posterise* (`post`), *Threshold* (`thrs`) and *Gradient map* (`grdm`) are read and written as Photoshop's: a midpoint other than 50 % becomes a stop, a gradient of noise stays kept as it came. Those in drawings opened before (`psd:post` and so on) stay the kept blocks they are, since a drawing may not look different unasked. The four filters have no layers in Photoshop: they are left out, and the notes say of each "“Blur” is a filter, which a PSD can't keep as a layer. The file's own picture has it; *Apply to layer* first to keep it in the layers". `Planner._single` asks `psdLacks(type)` instead of assuming an unknown kind. A gradient fill layer in a PSD goes on being read as pixels.

## 6. Storage, files, modes

- **IndexedDB stays at 12.** From the live build's code: an adjustment of a kind it doesn't know is stored as it came, shown in its row as "Unknown adjustment", and says "It was made by a newer Ketchup. It is kept, but changes nothing here". So it neither loses nor hides it, which is what the gate would be for; and raising it costs everyone a closing of windows. A record with `activeTool: 'smudge'` opens there with the pencil, and settings it doesn't know are dropped: tools, not work.
- **New in a project's record**: `smudge`, `liquify`, `gradient` among the tools (`toolSettingsRecord`/`toolsFromRecord`, each through its `normalize…`), read by `files/normalize-state.ts` through the same functions. `tests/ketchup-file.test.ts` learns the names.
- **`.ketchup`**: a file with one of §5's seven kinds in a layer or a step gets the need `{ feature: 'filters', says: 'filters and newer adjustments', essential: false }`: the live build opens it and says what it lacks. A backup has the person's gradients in `gradients`, with a need of its own, as palettes have; restoring adds those that aren't there.
- **Presets of gradients** are in localStorage (`ketchup-gradients`, at most 100, all tabs told by `storage`), as they are small and few; embedded in memory. A failed write says "Couldn't save this gradient".
- **History** has no new type. Smudge, Liquify and Gradient are `patch` entries with `parts`, at most one a tile, each cut to what differs but Liquify's while it is open; filters are `stack` and `props` entries. So undo after a reload, trimming, files and the recorder's table hold as they are.
- **Embedded** editors have all of it, with nothing new to call: `exportImage` and `exportProject` end open work first as `finishWork` does, and `modified` is true from the first press on. The README's section says that hosts' older copies of the library show the new kinds as unknown.
- **Read-only, hand-over, storage closing**: `finishWork` first, as for a float; the overlay stops the rest.

## 7. Left out, and why

| | |
|---|---|
| Liquify: freezing, face tools, reconstructing by degrees, a mesh to see | a selection freezes, *Restore* reconstructs; the rest is for photographs |
| Liquify for groups, a linked mask or several layers at once | each layer would need its originals and field in memory; merge first, or do the mask by itself |
| Smudging with a brush's texture, scatter or colour change | they lay paint; the tip's shape is what gives a smudge its grain |
| A gradient fill layer | a new kind of layer is a gate for older builds, a paint target without pixels and a second set of handles, to save one drag: a gradient on a layer of its own, with *Lock transparency* and a mask, does nearly the same |
| Diamond gradients, noise gradients, mixing in other spaces, filling an area with a gradient by a tap | rare; the wand selects the area |
| Motion, radial and lens blur, chromatic aberration, bloom, vignette, distortion as kinds | bloom and vignette are recipes of what there is (§5.1); the others are for photographs or video, and each would need its own way through tiles |
| Filters on the graphics card, by `ctx.filter` or in workers | §5.2; a frame's work fits the page's own thread once inputs are kept |
| A dialog for filters "for good" | *Apply to layer* does it with what one sees, and can be undone or done later |
| Gradients in the host's API | no host has asked; palettes are there |

## 8. Work packages

On one branch, in this order, each leaving the app finished, tested and shippable. Each brings its part of README (brief) and CLAUDE.md, tries its UI at 1280×800, 1024×768, 390×844, 844×390 and 667×375, touch too, compares `docs/performance/profile.js` with the build before (adding a group of its own), and keeps `npx vitest run` and the build green.

### 1. Smudge

**Files**: `types.ts`, `tool-icons.ts`, `app-toolbar.ts` (families, 40 px), `tool-settings.ts` (switch, panel), `drawing-app.ts` (keys, sizes, Child Mode), `tool-settings-record.ts`, `normalize-state.ts`; new `engine/work-tiles.ts`, `engine/smudge.ts`; `stamp-stroke.ts` (`surface`), `drawing-canvas.ts` (`_workCopy`; every list of `pencil || eraser` that means "a stroke": press, move, release, cursor, cancel, guides, symmetry), `symmetry-overlay.ts`, `guide-following.ts`. Until package 3 Fill has no switch, and until package 2 Smudge's family has one member and none either.

**Tests**: the round trip for all pairs; an even area, opaque or see-through, stays to the byte; smears at 40, 80 and 400 px brought to one scale (2 levels rms); no colour beside a see-through edge that wasn't there; alpha lock keeps alpha to the byte; outside a selection nothing changes; symmetric copies mirror each other to a level; all layers onto an empty one; mask; preview = layer after release, to the byte, flat, in a stack, turned, at a quarter turn; undo, redo, reload; a refused canvas; a stroke without a surface makes the canvas calls it made; `time-lapse-trace`; old and odd records.

**In the browser**: 300 px over 4096² with ten layers against the eraser at 150 px: press, frame and release; the rail at 800 and 768 px; a pinch during a stroke.

### 2. Liquify

**Files**: new `engine/liquify.ts`, `tools/liquify-tool.ts` (`LiquifyWork`), `components/open-work.ts`; `drawing-canvas.ts` (`openWork` with `openStep`, undo and redo, the button row, the frame loop), `drawing-app.ts` (`open-step`, `_isModified`, `_hasUnsavedWork`, Enter and Escape in the order of a crop's, before a selection is ended), `tool-settings.ts`, `storage-serialization.ts` (kept blobs).

**Tests**: a push of 0.6 R and the same way back leave at most a tenth; pushing 200 times to and fro is as sharp as once; *Restore* ends in the original's very bytes; the field never folds in one step, for random strokes and with 32 copies; zero cells are the original's bytes; tiles against the whole; squeezed lines stay connected; the page's edge; selection, alpha lock, mask, mirror and kaleidoscope (0.01 px between the sides after 100 crossing strokes); single undo and redo inside, one step after; every way out (tool, layer, command, project, export, hand-over, `pagehide`) keeps it and leaves layer, history and storage in agreement; reload between presses; *Cancel* leaves no step and no dirt; `stack-session.test.ts` gets smudges and liquifies among its random steps; no memory at each allocation.

**In the browser**: 500 and 1000 px at 4096²: frames; a save with half the page bent; the phone with the buttons, the chip and the badge at once.

### 3. Gradients

**Files**: new `engine/gradient.ts`, `tools/gradient-tool.ts`, `components/gradient-stops.ts`, `utils/gradients.ts`; `color-picker.ts`, `colour-pick.ts` (`'stop'`), `tool-settings.ts` (bar, panel, phone's page), `drawing-canvas.ts` (preview, `_grips`), `files/backup.ts`, `files/ketchup-file.ts`, `open-file-dialog.ts` (the backup's tick box).

**Tests**: exact end colours for each kind, at the handles and beyond; no noise where it is level; the mean of patches with noise; hue of a colour that fades out; each `t` against a definition; hard stops at an angle; tiles against the whole; over see-through, half see-through and locked pixels; mask in greys; changing it ten times gives what the last alone gives, to the byte; preview against the commit (2 levels away from hard stops); long work above 8 MP; presets that are damaged or too many; keys; the stops' strip by keyboard and screen reader names; undo inside and after.

**In the browser**: a fade on a mask by touch, from choosing the tool, in three actions; a 4096² page: drag, release; the panel at 1024×768 and on the phone at 390×844 with the picker open.

### 4. Adjustments of single pixels, and noise

**Files**: `adjustments.ts` (`start`, `at`, the four kinds), `adjustment-editor.ts` (their fields, *Apply to layer*), `layers-panel.ts` (headings), `layer-row.ts` (icons), `unseen-step.ts`, `psd/adjustments.ts`, `psd/adjustment-blocks.ts`, `psd/notes.ts`, `psd/outgoing.ts`, `ketchup-file.ts` (`filters`); `stack-renderer.ts` and `stack-source.ts` (`at`, `scale`, `goesWhole` for Noise).

**Tests**: each against its formula over all values; noise by its bytes (a fixture, never to change), the same in tiles, exports and after a reload; settings of any sort through `normalize`; PSD there and back, with psd-tools' files compared as §3.12 of the project-files plan says; a file with each opened by a build of `6d90dad` (kept, said, nothing else changed); merging down; Child Mode's Undo.

**In the browser**: the box without scrolling at the three low sizes (only the page with a stop's picker may scroll); posterise over a 4096² stack while painting below it.

### 5. Filters that reach

**Files**: new `engine/blur.ts`, `engine/filter-cells.ts`; `adjustments.ts` (three kinds, `filter`, `work`), `stack-renderer.ts` (grown tiles, `inputOf`, `covers`, cost), `stack-source.ts` (`scale`, `goesWhole`), `layer-tree.ts` (`grown`, reaches), `stack-view.ts` (cells, the limit of a stroke), `blend-math.ts`, `time-lapse/blocks.ts`, `psd/write.ts`, `document-transform.ts` (radii).

**Tests**: `stack-renderer.test.ts`'s reference gets filters by definition, over random stacks with groups, clipping, masks, modes and several filters: 1 level, and 6 for a Blur against a true Gaussian; tiles of any cut the same to the byte; kept cells against new ones after random steps and live strokes (this is the test that matters: run it over thousands); `grown` against what really changed; the recorder misses no block; a reduced picture against the full one reduced (3 levels rms); page's edge and see-through edges; full rows of `time-lapse-entries`; wand, eyedropper, thumbnails, navigator, export and PSD picture agree with the screen; without filters, the very canvas calls of now.

**In the browser**: painting under Blur 2, 30 and 100 with four and ten layers at 4096²; a slider's drag; the full picture's time after it; memory in the task manager.

### 6. The app as a whole

Go through it as somebody who opens it for the first time, on each of the five sizes, with mouse, touch and keyboard: rail, bar, families, panels, the phone's *More*, layers, README. Then settle what is worth it of what is left over:

| To settle | How |
|---|---|
| The stamp tool's bar takes three rows at 1024 to 1280 px | one row: the stamp in use as a button with its picture, which opens a panel with the recent ones and *Choose image…*, then the size |
| No sign of work: beginning a group's transform, the Move tool's release, Fill and Delete of a selection, a group's transform ended by another command | through `_soon`, by the pixels they take |
| Eyedropper on *this layer* where that is see-through says nothing | "No colour there on this layer", and the same while a colour is picked for the picker, which then goes on waiting |
| Text typed ahead while a selection is worked out can't be seen | the chip shows its last 20 characters after "Working…" |
| The view's badge is covered by an adjustment's sheet on the phone | it stands above the sheet, by `--covered` |
| A drawing's own recording can lose frames unsaid while it is shortened over quota | delete the oldest record whole in that case and say so, as for others' |
| The viewer's sheet grows by a line on the phone | room for that line is there from the start |

**Not to be touched**: what the browser does with taps after a fling; sizes under 0.5 s once at an opening; a faint rest after subtracting a soft selection; a PSD's colour balance noted although it matches; what plan *Smaller gaps* §7 gives reasons for.

**README**: sections *Smudging*, *Liquify*, *Gradients* and *Filters* of three to six lines each, the glow and the vignette as recipes, and a list of contents at its top, as it is past two screens. **CLAUDE.md**: the four designs in the places they belong to, `WorkTiles`, `OpenWork` and `FilterCells` with their rules. A last full run of `docs/performance/profile.js` against `6d90dad` goes into `docs/performance/`.

**Tests**: a random session over all tools and commands with saves, reloads and undo at any point (`stack-session` with everything of packages 1 to 5), and one for two tabs.

## 9. What rests on what

| Claim | Rests on |
|---|---|
| Costs of dabs, fields, pixels, gradients, blurs, tiles, copies; WebGL's upload and reading back | measured here, on the CPU alone. With a graphics card WebGL draws faster, but upload and reading back remain |
| Spacing and strength of Smudge, the same at every size, 16 bits, no fringe | pictures at four spacings and strengths; smears along a row at ten sizes; all pairs of values; 1500 dabs against floats |
| Squeezed lines need more samples; 4 px between nodes | pictures of a bent grid, before and after. Brushes under 20 px would need closer nodes, hence the least size |
| Exact ends, noise only where it helps | computed, and a page of 4000 px |
| Blur by cells: accuracy, tiles to the byte, reduced pictures | tried for σ 1 to 100. In a reduced picture the worst is a page of one-pixel noise (rms 5.7 at σ 1); reduced pictures show only during drags and in thumbnails |
| Costs under a filter in §5.4 | put together from the measured parts; kept cells weren't built. If they fall short, the reduced picture for that stroke is there |
| What the live build does with the new kinds, tools and files | read in its code (`adjustments.ts`, `normalize-state.ts`, `tool-settings-record.ts`); package 4 opens files in it |
| No `ctx.filter` in Safari; how Photoshop and CSS mix | documentation |
| Mirrored bending: sides alike, no folds, what pushing back leaves | computed on the field, for up to 32 copies |
| Widths and heights of the bar and the rail | the rail tried in the app with a twelfth button; the bar for the new tools added up (Liquify's is the widest, about 985 px at 1024), to be measured as it is built. If it doesn't fit, its six ways become a menu |
| Rates of twirl, pinch and restore; default sizes; what a new drag does with an open gradient | judgement |
