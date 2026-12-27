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
- **The bar begins, after the project's and image's buttons, with the family's switch**: two buttons, icon and short name, the chosen one lit (`role="radiogroup"`; up to 1210 px icons alone). Fill's bar gets it too: that is how people who only knew Fill find Gradient.
- `Z` and the two Shift pairs are free: with `N` for the mirrored view, `Z` was the last letter without a use, and `Shift+Z`/`Shift+G` have neither a view, image, mask nor symmetry command. Ctrl/Cmd+Shift+Z stays Redo and Ctrl/Cmd+Shift+G Ungroup, as these are asked first.
- In a window at most 840 px high, where the separators already draw together, `.tools` has a gap of 2 px instead of 4, and where the main pointer is a fine one the rail's buttons are 40 px instead of 44. Tried in the app: twelve then take 517 px and fit without scrolling at 1280×800 and at 1024×768 (521 px there), where today's eleven don't. For a finger they stay at 44 px, since a small target costs more there than a swipe: on a tablet lying down the rail scrolls by one button, with its fade and arrow, as today's does already.
- **Phone**: the bar at the bottom stays as it is. *Smudge* and *Liquify* stand in the pencil's group beside *Pencil* and *Eraser*, *Gradient* in Fill's, each with its settings in the same sheet below.

In code: `TOOL_GROUPS` in `tool-icons.ts` holds families (`ToolType[][]` inside a group), `familyOf(tool)` beside it is what rail, bar and tooltips ask, and `toolForShortcut(key, shift)` knows Shift. `TOOLS` gets `smudge`, `liquify`, `gradient`.

### 1.2 The rest

| What | Desktop and tablet | Phone |
|---|---|---|
| Smudge: size, strength | in the bar | the sheet |
| Smudge: softness, tip, finger painting, all layers, stabilizer | a *Smudge settings* panel behind the button that brushes have for theirs | the sheet, below |
| Liquify: what it does (6), size, strength | in the bar (it stays on one row with the longest name, 4096 × 4096 and symmetry on: up to 1460 px a long project name is cut short, and up to 1060 px *Guides* is its icon alone) | the sheet, the six as tiles |
| Liquify and Gradient: **Done**, **Cancel**, and *Reset* for Liquify | at the lower edge of the canvas, where a crop's *Apply* and *Cancel* are (`.crop-actions`) | the same place |
| Gradient: kind (4), a strip that opens stops and presets, reverse, opacity | in the bar | the sheet; stops as a page of it, as the colour picker is |
| Filters | the layers panel's half-filled circle, whose menu has two headings now, **Adjustments** and **Filters** (its tooltip: "Add an adjustment or filter") | the same button in the layers sheet |
| A filter's settings, *This layer* or *All below*, **Apply to layer** | the adjustment box | the adjustment sheet |

`[` and `]` change the size of Smudge and Liquify. `{` and `}` change Smudge's softness, `}` making it harder as it does a brush, so that the *Softness* shown goes down; `toolSize(state)` in `utils/tool-settings-record.ts` says whose size is meant, for keys, the cursor's ring and the bar alike.

**Child Mode** has none of this: its tools and commands stay the six it has, the new keys do nothing, and entering it with one of the new tools ends what is open and takes the pencil. Filters in a drawing go on showing there; a layer that one with a reach sees is no place for that mode's paint, which would come out blurred or not at all, so `paintPlace` passes over it and a layer is added on top, as over a mask.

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
- **Alt** picks a colour, as with the pencil, while *Finger painting* is on; otherwise there is none to pick and it does nothing.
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
- **All layers**: a second `WorkTiles` of the drawing as shown (read with `StackView.drawPart`, or from the flat layers) gets the same dabs, and `A` is taken from that. Not on a mask, whose greys are no part of what is seen: the option is left alone there, and says so.
- Everything is a mix of premultiplied values, so nothing darkens at see-through edges, and an even area stays as it is, to the byte.

Tried on a page of hard edges and thin lines at four softnesses and strengths: at `size/8` and `size/16` single stamps show as rings, from `size/25` on none do; `size/32` leaves some room. **But the steps have to be uneven.** An edge that a tip carries is laid by each dab and taken up again by the next ones, all of it on lines as far apart as the dabs come: smearing hard stripes across with 300 px, that showed as bands of up to 10 levels, 2 rms. With each step between 0.75 and 1.25 times the mean, by multiples of the golden ratio, they are a third to a half of that at no cost, and hard to find. Below 64 px whole pixels make steps uneven anyway, and there more of it only adds noise. A hard tip leaves faint rings at its trailing edge at any spacing one could pay for.

**The copies of a symmetry take and lay at once.** At each step the `A` of every copy first takes from the pixels as they were before the step; then all are laid. Where only one tip is, as above; where several are, `C ← C + (Ā − C)·ŵ`, with `Ā` the mean of what they carry there, weighted by their `w`, and `ŵ` the greatest `w` (sums in tiles of floats, kept for the stroke). One after the other, as a brush lays its copies, the second picks up what the first has just laid: near the axis the sides were up to 18 levels apart. This way they are the same, without a seam, and a stroke along the axis is what it would be without symmetry (with `1 − Π(1 − w)` for `ŵ` it was up to 57 levels stronger). So copies that coincide are all laid here. In a mirror or a quarter turn a copy's middle is the first one's rounded middle, mirrored about the axis rounded to half a pixel, so pixels fall on pixels; at another angle it is rounded by itself, and the sides are alike as far as pixels allow. A copy off the page carries on what it has.

**In the engine.** `StrokeOptions.surface?: DabSurface` (`{ spacingAfter(dab), reach, begin(transforms), middles(x, y), lay(middles, pressure, isFirst) }`; `lay` is a generator that yields after so many pixels). With one, `StampStrokeEngine.begin()` takes no stroke buffer and the path asks the surface how far it is to the next dab, by how many there were alone; a stamp's copies get the bookkeeping of `_layDab` (dirty tiles, bounds, each copy's deltas) by where `middles` says they come to lie, and are handed over together instead of being drawn. Tips that lie over each other take and lay a row of a tile at a time, all of them first taking, then all laying, so the sums are a row long and not tiles that are kept for the stroke. So path, stabilizer, pen channels, guides, the transforms of a symmetry, `touched()`, `trace` and `takePreviewRegions` are the brush's own code; a stroke without a surface takes the path it takes now. Each copy has the tip's coverage under its matrix, made once a stroke, and an `A` of its own (4 MB at 500 px). The descriptor is a plain round tip, or the brush's `tip` alone, at the angle that tip has by itself ("unturned": it follows neither path nor pen): no jitter, texture, scatter, fade, colour, wetness or airbrush. Pressure counts, so none at all is a lift, as with a brush whose opacity it sets, and the next contact begins with what lies there.

### 2.3 Showing and committing

- The layer isn't touched until the release, so a save in the middle of a stroke stores what it does for a brush. What shows is `_workCopy`: the document-size copy that erasing uses today (`_tintPreviewCanvas`; 13 to 15 ms at 4096², once a stroke), into which only the stamped regions are put as bytes (`_takeStamped('merged')`). `_compositeFlat` draws it in the layer's place; in a stack's picture (where `_freeFlat` leaves it alone while it is needed) the `LivePart` is `{ key: 'stroke', fresh, replaces: true, draw }` with it; `_underWay` says the boxes to a turned view. On a mask the same with the surface.
- **A frame lays dabs for 10 ms at most.** With a surface the engine doesn't lay stamps as the pointer brings them: they wait in line, each with the time of its sample for the `trace`, and every frame takes from it (`layWaiting`) before it draws. It can stop within a step too, since a step with copies over each other changes the pixels only once all have been summed; only finished steps are shown. What is left follows in the next frames. So a stroke that is too much for the machine trails behind the pointer, and the page goes on answering.
- **At the release** what still waits is laid at once if it is little; else it goes on for 30 ms a frame under the sign "Drawing…", and is seen to. Until it is done the stroke counts as under way: an autosave stores what it does during one, and a press on the canvas is held and played back afterwards at the times it was made (`_heldPress`, as while a selection is worked out, but in a line of its own, `_pressesAfter`), so the page never stands still for it and the next stroke isn't lost. Only what has to find it whole, a command, another tool, leaving the project, has the rest done first: `LongWork` gets `goOn(label, { go, end })` beside `soon`, which `runWaiting` brings to its end (and `runSoon`, for presses, looks and an autosave, leaves alone), as a page does that goes into the background. As it goes for good (`pagehide`, where there may not be the seconds) `drop()` commits the steps that are laid and gives up the rest, never the whole stroke; the same goes for one whose pointer is still down (`cutStroke`). Undo and Escape call the stroke off instead, with the presses that wait for it; so does Undo in the middle of one that has more than 30 ms to go, which it would only lay to take back.
- **Commit**: for each touched tile `before` is the `ImageData` first read and `after` the bytes shown, cut to what differs (`changedPixelPatch`), put on the layer and pushed by `_pushPatches` as one `patch` with `parts`. No copy of the layer before the stroke and no comparison of whole pages: about 0.7 ms a tile, so 20 ms for a stroke of 300 px over 2000 px, whatever the document's size. Preview and commit are the same bytes.
- It is a `patch` with its `trace`, so the time-lapse has it grow along its path as any stroke.
- Without memory for the copy or a tile the stroke is dropped as a whole, with "There isn't enough memory for this".

| Tip | One dab | Share of the time that a drag of 3000 px/s takes: alone | 8 copies, apart to over each other | 32 copies | What 10 ms a frame can lay, in px/s: alone; 8; 32 |
|---|---|---|---|---|---|
| 150 px | 0.2 ms | 13 % | 110 to 170 % | 420 to 520 % | 13 800; 1000 to 1600; 350 to 430 |
| 300 px | 0.8 ms | 26 % | 210 to 320 % | 960 to 1080 % | 6900; 560 to 840; 170 to 190 |
| 500 px | 2.2 ms | 44 % | 350 to 510 % | 1760 % | 4100; 350 to 510; 100 |

(So reckoned from single dabs; as built, with bytes made of the pixels, eight copies over a page of 4096² take twice that and 32 up to twice.) The frame around it costs what a brush stroke's does, and one that goes on after its release is drawn anew only every 100 ms, which leaves it nine tenths of the time instead of six. On a tablet four times as slow the last column is a quarter: 1700 px/s with 300 px and 1000 with 500, about as fast as one rubs. Only with a kaleidoscope's copies of a large tip does the smear trail visibly; the worst, 32 copies of 300 px drawn 1000 px far, is 7 s of work here and 28 there, most of which is left at the release, and is seen to grow; one can go on meanwhile, or call it off. (32 copies of 500 px are too much for such a tablet, at 25 px/s; it goes on answering all the same.)

## 3. Liquify

### 3.1 What it does

A tool with a brush that bends what is on the layer, until **Done**. Not a mode of the transform: that has a box, handles and ✓/✗ of its own, works on a float, and would hide a tool people look for by name. Not a dialog: one sees the other layers, zooms, turns the view and undoes as ever.

| | While you press | On a touch screen |
|---|---|---|
| **Push** | pixels go along with the pointer | drag |
| **Twirl** right, left | what is under the brush turns, 90° a second at full strength | hold |
| **Pinch**, **Bloat** | it draws together, or swells | hold |
| **Restore** | it goes back to what it was, wherever it was bent since you began | rub |

- **Size** 20 to 1000 px (200), **Strength** 1 to 100 % (50), scaled by a pen's pressure. With Alt held at the press Twirl, Pinch and Bloat do the opposite; it picks no colour, as there is none.
- After the first press **Done** (Enter), **Cancel** (Escape) and **Reset** stand at the canvas's lower edge, with "Liquify: Done keeps it as one step". *Reset* takes all bending back but stays in it; it is itself undone by Undo. After *Cancel* the chip says "Liquify called off" and offers **Bring back** for 15 s or until the next press or step (`say` with an `offer`; the work is kept for as long and opened again as it was), since Escape is one key and much work may hang on it.
- **Undo and Redo go through single presses while it is open**, and after *Done* all of it is one step. The last 40 are kept, or fewer if they take more than 64 MB; the Undo after the oldest of them takes all that came before it back at once, and Redo gives it back likewise. With nothing left to take back, Undo ends the empty work and goes on to the drawing's own last step. Redo is disabled while the work is open and has nothing of its own to redo, as with a float: it would have to record the work first, which ends the drawing's redo steps. After *Cancel* those are all still there.
- **Whatever else is done keeps the result**: another tool, layer or command, a selection, opening a file, leaving the project. What leaves it open is panning, zooming, turning, the hand tool, Space, the tool's own settings, an export or a copy to a file, which have it as it is, and **looking elsewhere**: whoever comes back to the tab or app, from a reference photo, say, goes on where they were, single presses, *Restore* and *Cancel* and all (§3.3). A pinch in the middle of a press takes back that press alone, and so do Undo and Escape.
- **What it takes** is what has the ring: the layer's pixels, or its mask. A linked mask isn't bent with the layer: pressing the mask's picture and liquifying that is two clear steps. A group: "Choose a layer to paint on"; hidden: "This layer is hidden". A press that finds nothing under the brush leaves no step, and the chip says "There is nothing here to bend".
- **A selection** limits where anything changes, softly at a soft edge, as every tool; what is selected isn't lifted. **Alpha lock** keeps the outline and bends the colours. **Symmetry** bends all sides, with twirls turning the other way in a mirror. Guides and the stabilizer have no part in it. A float is put down as the tool is chosen.
- At the page's edge the outermost pixels go on, so pushing inwards never tears a gap.

### 3.2 How it is computed

New: `engine/liquify.ts`, pure. A field `D` says for each point of the page where its pixel comes from: `p + D(p)`. It has a node every 4 px in tiles of 64² nodes (32 KB); a changed tile is a new array, so keeping a state for Undo is keeping a list of tiles; going back to one makes the pixels anew where tiles differ, 25 ms a MP (above 8 MP through `LongWork`). Displacements below 1/64 px count as 0 where pixels are made, and are none in what a press leaves; within a press they add up, or a slow push would never begin.

One step of the brush at `c` with radius `R`, `g(r) = (1 − (r/R)²)²`, for the nodes within it:

```
D'(p) = q − p + D(q)         D(q) bilinear between nodes; all q from the field before the step
Push by v:      q = p − v·strength·g          Twirl:   q = c + Rot(∓θ·g)(p − c),  θ = 90°·strength·dt
Pinch, Bloat:   q = c + (p − c)·(1 ± 0.8·strength·dt·g)       Restore:  D' = D·(1 − min(1, 4·strength·dt)·g)
```

A push is cut into steps of at most `R/16`, with the brush where the step ends; `dt` is a frame's, at most 50 ms. What goes by time and moves meanwhile shares that out among places `R/2` apart on its way, or a quick *Restore* would leave gaps. There is no loop of its own: while a press goes by time each frame asks for the next (the composite's scheduler), and time stands still while another window has the keyboard, as an airbrush does. With symmetry the displacements `q − p` of all copies are **added up at each node** before the field is looked up, so both sides are each other's mirror image to a rounding of floats, also where they overlap. (One after the other, a hundred pushes across the middle left the sides 355 px apart, in turns still 45.) Where more than 4 copies' circles overlap, `v` and `dt` are cut by their number over 4: the field then never folds, with up to the 32 copies there can be (a cell keeps at least 0.64 of its area in a step; uncut, 32 copies fold it). At the very middle of so many that is up to 50 ms of field for a step. So a frame takes 10 ms of it at most, and can stop between two copies: what is left of a push waits for the next frame, or the release, as Smudge's dabs do (§2.3), while the ways that go by time take one step a frame.

Pushing back isn't the opposite of pushing: over 0.6 of the radius there and back leaves 5 px of 60, as in other programs, more over longer ways. *Undo* and *Restore* are what gives back exactly what was.

**Pixels** are always made **once from the originals** (tiles of 256² that `LiquifyWork` reads as they are first needed: `WorkTiles` keeps sums in 16 bits for paint that is laid over paint, which this has no use for), however often they were pushed, so they don't blur from repetition. Each 4 px cell: with four zero nodes the bytes are copied; else the field is interpolated along the row, each source point clamped to the page and sampled bilinearly, weighted by alpha, rounded once. Where the field squeezes, thin lines would break up into dots (they did), so a cell whose sides stretch by more than 1.25 takes up to 4 samples a side and averages them. With that lines stay whole, for half a sample more to a pixel on a page bent all over. Under alpha lock the result's colour is laid over the original's by its alpha.

**On the CPU, and only there.** A frame makes only the box the brush has been in since the last one:

| Brush | field | pixels | WebGL2 (SwiftShader) |
|---|---|---|---|
| 300 px | 0.3 ms | 2.4 ms | |
| 500 px | 0.8 | 6 | |
| 1000 px | 3.3 | 24.5 | 25 to 28 ms to draw and lay on the layer, 21 to 24 to read back; 100 to upload a 4096² layer first |

A graphics card would draw in a millisecond, but the pixels have to come back to the layer's canvas, history and saves each time, the layer has to go there once, and there would be two implementations to hold together. 6 ms at a usual size needs neither. (A perspective warp is another case: it redoes the whole float in every frame.) So preview and commit are one function and one result, and there is no tolerance to state. On a tablet four times as slow 500 px still make about 30 frames a second and 1000 px about 9.

As built, per frame, a brush that turns on its place takes that. One that pushes on quickly (1500 px over the page in 40 frames, at 40 %) takes more, as what it squeezes needs more samples: 300 px 4 to 7 ms, 500 px 9 to 18, 1000 px 27 to 57, the more the busier the picture, and noise half as much again. With ten layers of 4096² that is 60, 30 and 15 frames a second, a twirl of 1000 px 30, and a push of 500 px in eight copies 9 (`docs/performance/profile.js`, group `liquify`).

### 3.3 Open work

`DrawingCanvas.openStep` exists for sliders that are held: what a step will be, while the layers already show it. It is recorded before any other entry, Undo, Redo and `finishWork`, and a save stores it as if it were recorded (`getHistoryAsCommitted`). Liquify and the gradient use just that, for longer:

```ts
/** What a tool leaves open on a layer, to be gone on with: the layer has its result, and `openStep` is the step it will be. */
interface OpenWork {
  tool: ToolType; hint: string;
  canUndo: boolean; canRedo: boolean; pixels(way: 'undo' | 'redo'): number;
  undo(): OpenChange; redo(): OpenChange; reset?(): OpenChange | null; cancel(): OpenChange; resume(): OpenChange;
}
/** What is to become of the result: what goes on the layer, all that is then other than before the work, and what the work does once it is there. */
interface OpenChange { parts: OpenPart[]; patches: Patch[]; done(): void }
```

The work never touches a layer. It works a change out, which may fail for want of memory with nothing done yet, and is told when it is there; so one tool can't leave layer, step and its own state apart from each other, and the next has no more to do than to say what changes. `OpenSteps` keeps the states that Undo goes through.

- While a press is under way the layer is as it was at the press; `_workCopy` shows it, and stays valid from press to press.
- **`_changeOpen(work, make)` is the one way its result changes**: on a release, by its own Undo and Redo, *Reset*, *Cancel* and *Bring back*. It puts the tiles on the layer, raises its revision for them, makes `openStep` a `patch` of all tiles that differ from the originals (`before` the very `ImageData` that the work read, whole tiles; nothing left: null), calls `_settle` and fires `open-step`, at which the app marks the project as changed and saves it in its turn. So what is called off leaves storage as it came: after a *Cancel* that follows an autosave comes another save, which stores the layer as it was and deletes the held step's record.
- `recordOpenStep` pushes the held entry and ends the work: the **one** place where it ends for good, so whatever changes the drawing ends it without knowing of it. `undo()` and `redo()` ask `openWork` first; for their buttons `canUndo` counts its presses and the drawing's steps, `canRedo` while it is open its own alone.
- **Looking elsewhere doesn't end it.** `finishWork` gets `keepOpen` for those that only store or look: the page being hidden, `pagehide`, `beforeunload`, a host's exports and its *Save*. (The export dialog and *Save a copy to a file* only call `finishStroke`, as they leave a float.) Either ends a press as a release would and leaves the rest, which is safe because layer, held step and storage agree at every moment outside a press: a reload, a crash, an export, a PSD, a thumbnail and the navigator need nothing new, and after a reload the result is there as one step. (A slider's held step is recorded there as now.) Every other `finishWork` records it, also those that keep a crop: a hand-over, a reload for an update, the editor leaving its page. `hasInteractionInProgress` counts open work, so an update waits for it, and `setHistory` drops it with the document. While a press is under way a save isn't trusted, as for a stroke (`_pixelEditInProgress`).
- **What is new to storage goes by the entry, not by whether work is open.** The top of history that `_storedHistoryTop`, `modified`, `exportImage` and `markSaved` compare is the held entry, if there is one: the very object that *Done* pushes. So `_hasUnsavedWork` is true only until the save after the last press, and nobody is asked on leaving about what is stored. *Done* on what a save has already taken changes nothing for storage (`committedAsPreviewed`, as for a float) and raises no revision, since the pixels counted at the release. After *Cancel*, `modified` is what it was before the first press, or true if a host has saved in between.
- `isSettled` is false while a step is held already, so the time-lapse records the whole as one step after *Done*, and never what was taken back.
- `historyByteBudget` counts it as any `patch`: a 4096² layer bent all over takes 128 MB, as a fill of the page does. **A save encodes only what the presses since the last one changed**: parts of the entry whose tiles no press touched keep their `ImageData`, before and after, and `serializeImages` is told what those are stored as (a `WeakMap`, filled as a save succeeds), whose blobs it names again; `finishWrite` doesn't count a blob as left over that the new record names. Only images of the very steps that this save takes out of storage count as known, or two records would name one blob, which goes with the first of them. With half a page of 4096² bent a save takes 0.9 s, the one after another press 50 ms, and the one after *Done* encodes nothing. Masks' blocks are kept so today (`serializeLayerMask`). The layer itself is stored by its changed rectangles, as after a stroke.
- Without memory for a tile the press is dropped as a whole, the work stays as it was before it, and the chip says so.

## 4. Gradients

### 4.1 What it does

A tool beside Fill. **Drag** from where it begins to where it ends; it fills the selection, or the whole page.

- **Kinds**: *Linear*, *Radial* (from its middle outwards), *Reflected* (the same to both sides), *Angle* (once round). Beyond its ends the end colours go on.
- **It starts as the stroke colour to transparent**, laid over what is there. That makes a sky on a white page, shades a shape in a selection, and on a mask it fades a layer out in one drag, and from another side with a second once the first is kept.
- Two handles and the line between them stay on the canvas, with a dot for each stop. **Drag a handle, a dot or the line** to change it; Shift keeps to 15° steps, of the line's direction or, moving the line, of the way it goes; change colours, kind, opacity or a preset, and it is made anew from what was there before it. **A new drag beside them replaces it**, so trying again needs no undo. *Done* or Enter keeps it, *Cancel* or Escape takes it away, with *Bring back* as in §3.1; the hint says "Drag again to replace it, Done to keep it". Any other work keeps it (§3.3). Undo and Redo go through all its changes while it is open (a few hundred bytes each) and end as Liquify's do (§3.1); afterwards it is one step. *Reverse* in the bar turns the stops round; the strip, the dots and the names show them as they come out along the line, and a preset is kept without it.
- The row of buttons goes above a handle that it would cover: a drag down to the end of a portrait page ends just there, and nobody could take hold of it again.
- **By keyboard**: Enter with nothing open lays one from top to bottom of the selection or page. One that is held down (`e.repeat`) does nothing, nor does one within a second of the Enter that kept the last, or pressing it twice would lay another over the whole page. While one is open the button row begins with *Start* and *End*, seen only while they have the focus, on which the arrow keys move that handle by 1 px, with Shift by 10. (Tab goes on as everywhere.)
- **Stops**: the strip in the bar opens a panel with the strip large, 2 to 16 stops. Press on it to add one, drag to move, drag off or press Delete to remove; for the chosen one its *Position*, *Opacity* and *Colour*: **Stroke**, **Fill** (which follow the drawing's two colours as long as the gradient is open, and in a preset) or one of its own. That opens the app's own picker with palettes, *Recent* and *Pick from the drawing* (`ColourUse` gets `'stop'`), as a page of the panel with a way back. The bar keeps its colour button, since most gradients begin with *Stroke*, with both colours where a stop is *Fill*.
- **Presets**: Stroke to transparent, Stroke to fill, Black to white, Rainbow, Sunset, Sky; below them yours, by **Save**, with *Remove* in a menu, which asks nothing, as *Put back* stands there afterwards. One that is there already isn't kept twice. They are the person's, not the project's; the one in use, its kind and opacity are the project's, as brushes are.
- **On a mask** *Stroke* is the grey the mask is painted with and *Fill* its opposite, and any colour counts by its brightness. **Alpha lock** keeps coverage. **Hidden layers, clipping and groups** as for Fill, with its messages. Symmetry and guides don't apply, and their button isn't shown. Alt picks no colour, as with Fill.

### 4.2 How it is computed

New: `engine/gradient.ts` (pure), `tools/gradient-tool.ts` (`GradientWork implements OpenWork`: its pixels and its steps), `components/gradient-handles.ts` (handles, dots and line, and the drags of them), `components/gradient-preview.ts` (the picture while something is held), `components/gradient-stops.ts` (the strip, also for §5's gradient map), `components/gradient-panel.ts` (all about it: the chosen stop, presets), `utils/gradients.ts` (stops, presets, `normalizeGradient`, `GradientShelf`).

```ts
interface GradientStop { at: number; colour: 'stroke' | 'fill' | string; alpha: number }   // 0–1, #rrggbb, 0–1
interface GradientSettings { kind: 'linear' | 'radial' | 'reflected' | 'angle'; stops: GradientStop[]; reverse: boolean; opacity: number }
```

- `t` of a pixel's middle: along the line, distance over length, |along the line|, or the angle from the line clockwise over 360°; clamped to 0 and 1. A drag shorter than 2 px is none.
- **Colours are mixed in sRGB as bytes are, premultiplied**: what Photoshop calls *Classic*, and what CSS and a PSD's gradient map do, so the same stops give the same gradient there and in §5. (Photoshop's newer *Perceptual* keeps blue to yellow from going grey; a stop in between does so here.) Premultiplied, a colour fades out in its own hue. The canvas's own gradients mix unpremultiplied (two stops of another colour and alpha go dark on the way, as was tried), don't dither, and have no reflected kind; they are twenty times as fast, which isn't needed.
- A table of 4097 entries, straight floats, interpolated between entries. Two stops closer than a pixel's worth of `t` are moved apart to that, or a hard edge at an angle would have steps; *Angle* gets its one jump smoothed over the pixel at the line.
- **Laid over what is there in floats, rounded once, as the canvas stores it: premultiplied.** With `g`, `a` the gradient's colour and alpha, the latter times opacity and the selection's coverage, `c`, `b` the pixel's: alpha `A = a + b·(1 − a)`, colour `P = g·a + c·b·(1 − a)`; under alpha lock `A = b` and `P = b·(g·a + c·(1 − a))`. Then `⌊A + n⌋` and `⌊P + n⌋` with interleaved gradient noise `n` in [0, 1) at the pixel's place on the page, the same for all four, so colour never exceeds alpha; and what `putImageData` gets is `round(P·255/A)`, which the canvas turns back into just that `P` (tried on one for all 32 895 pairs). Without noise 16 levels over 4000 px show as bands, 0.43 levels off. Noise on the straight bytes would be rounded away or doubled by the canvas where a pixel is see-through: patches of 32×64 were up to 0.47 levels off on an empty layer, no better than none, against 0.008 so, on an empty, half-covered, locked or white layer. A soft selection is part of `a` and not a `limitPixels` afterwards, which would round a second time (0.72 levels against 0.006). A whole number stays itself, so end colours are exact, to the pixel at the handle, and where the table is level (beyond the ends, between equal stops) `n` is ½, so a flat colour gets no noise.
- **In tiles of 512²**: read, lay, put, and one part of the `patch` for each, whole, as Liquify's are (§3.3), cut to the box of the selection; none where the selection has nothing or nothing comes out different, and a tile that a change leaves as it was stays the same image, by which a save knows it. As built 27 to 40 ms a MP, 50 to 62 for *Angle*: 0.1 s for 2048×1536, 0.5 s for all of 4096² (1.3 for *Angle*, `docs/performance/profile.js`, group `gradient`), which above 8 MP goes through `LongWork` ("Drawing the gradient…"), as other long work does.
- **While a handle, a stop, a slider or the colour wheel is held** (a control says so as `inOneStep` has it) the layer and `openStep` stay as they are, so a page that dies meanwhile loses that drag alone. What shows is the layer as it was before the gradient (`_workCopy`, made at the press by putting the parts' `before` back on a copy, 25 ms at 4096²; for a first drag the layer itself) with one image of at most 0.5 MP on it, for the part of the page in view, enlarged smoothly: 10 ms whatever the document, twice that for *Angle*, which therefore has 30 frames a second without a GPU and the others 60, and exact but for the noise (1 level) and, at hard stops, a soft edge of up to 2 view pixels. In a flat drawing it is laid on the layer in the view's scratch canvas (`_drawMergedInView`, which was the float's and takes any `draw` now), `source-atop` under alpha lock, limited by `drawLimited`; in a stack it is the `LivePart` of a shape (`_livePaint`). Lines on other layers stay sharp in the one case, and follow the stack's rules for drags in the other.
- A stop that is added has the colour and opacity that the gradient had there, so that it changes nothing yet; one that is moved past others keeps its own.
- The `hint`, handles and dots are on `#preview`; handles have the size for the last pointer, 44 px to touch, and `_grips` knows them, so that chip and badge keep clear.

## 5. Live filters

### 5.1 Which

They are adjustment layers of new kinds: placed, masked, clipped, faded, blended, duplicated, compared and undone like those, because they *are* those. The menu's second heading has the four that are filters, which besides can be for a single layer (below); three more adjustments stand in the first, as Photoshop's do.

| Kind (stored name) | Settings, and what a new one has | Reaches |
|---|---|---|
| **Blur** (`blur`) | Radius 0.3 to 100 px (6): the standard deviation, as Photoshop's; *Keep the outline* | 3 × radius |
| **Sharpen** (`sharpen`) | Amount 0 to 300 % (100), Radius 0.3 to 5 px (1.5) | 3 × radius |
| **Noise** (`noise`) | Amount 0 to 100 % (12), *In colour* (off) | 0 |
| **Pixelate** (`pixelate`) | Size 2 to 256 px (12); *Keep the outline* | its size less 1 |
| **Posterise** (`posterize`) | Levels 2 to 255 (4) | 0 |
| **Threshold** (`threshold`) | Level 1 to 255 (128), over the histogram | 0 |
| **Gradient map** (`gradient-map`) | the stops of §4.1 without *Stroke*, *Fill* and opacity, *Reverse*; black to white | 0 |

- A new one shows at once: one that did nothing would look broken, and *Compare* is a hold away. *Reset* goes back to that.
- **With something selected** a filter works there: the selection becomes its mask, as for adjustments.
- **A new filter is for the active layer, or group, alone.** "Blur" on a figure that blurred the background too is what nobody expects, and Photoshop and Procreate ask for a layer first as well. With a filter active it is for the same, above that one; with an adjustment active, for the layer that is clipped to, or for all below if it isn't. *Posterise*, *Threshold* and *Gradient map* come as adjustments always did, over everything.
- **One rule says so: a clipped filter is for the one layer or group directly below it, be that clipped itself or not**, with the filters in between. (A clipped adjustment works on the base with all that lies on it up to there, as ever.) It takes that layer's own picture, its pixels as its mask lets them through, and what it makes of it goes on with the layer's mode, opacity and clipping as without it. So shading that is clipped to a figure can be blurred by itself: that adds one row and changes no other, and every control of both rows does what it says. To blur a figure *with* what is clipped to it, group them and blur the group.
- **It stands with its layer, whatever is done next.** In `StackDraft` a clipped filter isn't among the siblings but in `filters` of the one it is for. So a command, an arrow or a drag that is for layers does what it would if there were no filters, and they go along: clipping and releasing, moving, duplicating, grouping. Deleting the layer, merging it into another or *Ungroup* for a group takes them away in the same step, hidden ones too; one Undo brings all back, and a screen reader hears "Shading deleted, and Blur with it". After *Ungroup*, where what was filtered stays in view and looks otherwise, the chip says so too: "Group 1 ungrouped, and Blur on it deleted". Whatever is new, pasted, copied out of the layer or stepped past it comes above its filters, never in between. *Group*, with a filter active as it is just after adding one, takes its layer.
- **Its mask goes along when its layer is moved or transformed**, if it is linked, as the layer's own mask does, or a blurred eye would be sharp and the cheek beside it blurred: `goingWith` gives the masks of a layer's own filters too, and a lifted layer has a `MaskCompanion` for each (`_maskAlong` becomes a list, its step a `several` where there is more than the layer's own). A mask that is the same all over, as a new filter's is, costs nothing. What only selected pixels do stays as it is with the layer's own.
- **Moved by itself, a filter goes from layer to layer**: dropped, it is for the nearest layer below the gap (between the filters of that one, if that is where the gap is), and the list draws its line where it will stand; where there is none, it can't be dropped. ▲ and ▼ take it past its layer's other filters and then on to the next layer or group in the list. One that is for all below moves as adjustments do, and dropped among clipped layers it is for the one it lies on, as everything there is clipped.
- In the list it has the clip mark, with "Works on “Shading”" as its tooltip and in the text for screen readers (`renderLayerRow`'s `sr-only` span, in place of "clipped to"), and on a layer that is clipped itself stands 10 px further in, which two groups deep leaves its name 104 of the sidebar's 256 px (measured with today's Curves).
- **The filters' box says for what it is and lets it be changed**: a pair of buttons under the settings, **This layer** and **All below**, and a line that says what that is now: "Works on “Figure”", with "not on what is clipped to it" where something is, "Works on everything below", in a group made on its own "Works on everything below in “Group”". It is the clipping, in one step, and *Clip to layer below* and *Release* in the layer's menu do the same: *All below* takes the filter above its layer and all that is clipped with that, and nothing else makes one loose. **It is a switch**: *This layer* puts the filter back where *All below* took it from, as long as the layers stand as that left them (the app keeps that `stack` entry and compares the order; what sliders did meanwhile stays). Otherwise it is then for the nearest layer below it, or can't be used: "There is no layer below it here".
- **A filter changes coverage too**: a blurred shape gets soft edges. For one layer it changes that layer's own, or blurring it would show nothing at its edge. (Adjustments leave coverage alone, as ever.) A group that passes through becomes a picture of its own by it, as by anything that is clipped to it.
- ***Keep the outline*** leaves coverage as it is and blurs or pixelates the colours alone, weighted by coverage, so nothing of the see-through around a shape gets into it. **It is on in a new one if the layer it is for has its transparent pixels locked**, else off: so locking a figure and blurring it does what it does in Procreate and Photoshop. The lock itself has no part in the picture, live or later. Here it only says where paint goes, and people turn it on and off as they paint, at which a drawing mustn't change.
- **For good**: beside the pair stands **Apply to layer**, a *Merge down* **that never changes what one sees**. It can be used where the filter is for a layer with pixels and is the lowest on it that shows, or is for all below and only one layer with pixels, and nothing else, shows there. Otherwise it is `aria-disabled` and says what to do: "It works on several layers. Choose “This layer” first, or merge them", "Apply “Sharpen” below it first", "“Group” is a group, which can be merged first", or, where it would change the coverage of a locked layer, "The transparent pixels of “Figure” are locked. Turn on “Keep the outline”, or unlock them first". So "blur this part of this layer for good" is: select, *Blur*, *Apply to layer*, and three undo steps.
- **Merging** (Ctrl/Cmd+E): on a layer with anything clipped to it, be it one filter, it is *Merge clipped layers*, and works that in; a filter for all below goes onto the one layer below, as adjustments do; of a layer above a blurred one it says "“Blur” lies in between. Apply it first"; a merged group keeps the filters on it. These and *Apply* work with the layer's bare pixels and leave its mask and opacity on the result. Where a filter that goes in reaches or changes coverage, what it saw of the layer goes into the pixels first: a mask that is on, which would cut off the edge that was just blurred if it stayed one, and under a filter for all below the layer's opacity. Among marked layers a filter can be merged only with its layer. (Other merges work all that in as they are. On a locked layer they go on replacing coverage, as merging one layer onto another does now.)
- **Beyond the page** it goes on mirrored (§5.2), so a blurred background keeps its edges.
- **Paint that a filter leaves nothing of** is named on the chip, as with masks: "“Blur” makes what you painted here too faint to see" (a line of 3 px under a Blur of 100 is 3 levels, a dot of 20 px one). For `whatHidesPaint` each Blur and Pixelate that sees the layer in Normal at full opacity is one more thing to get through, the first, where its mask is full. As with the others it goes square by square (128²) and **ends at the first with anything to see**: what was painted there and within the reach around it, white on black with the layer's coverage, is averaged until the radius is 4 to 8 px, goes through the filter's own `run`, and counts from `SEEN` on. (Beyond what was painted the layer's coverage matters only with *Keep the outline*, for which it is read.) So paint that shows costs one square, 1 to 8 ms at any size, a filled page of 4096² too; the 24 squares of a line of 3 px over 3000 under a Blur of 100, of which nothing shows, 34 ms. Within 0.5 levels of the whole for lines and dots under σ 12 to 100.
- *Resize image* scales radii and sizes along (both sides are in the `crop` entry's layers already), as far as their range goes. Where one would leave it the dialog says so before, under the size: "“Blur” can't grow along: its radius ends at 100 px". A transform of a group scales none.
- **A glow** is a Blur in *Screen*, with a mask or less opacity, on line art on an empty layer too; **a vignette** is an adjustment whose mask has a radial gradient. The README says so, and neither needs a kind.

### 5.2 A kind that reaches

`AdjustmentKind` keeps `reach` and `compile` and gains three things. `isFilter`, for the menu's second heading, the pair and the rules of §5.1 (Noise is one too). `start`: what a new one and *Reset* have, apart from `neutral`, which is absent where a kind has no such setting (`isUnseenStep` goes by that, so an added Blur is a step that Child Mode's Undo doesn't skip). And in place of `compile` a kind may have `filter`:

```ts
/** Straight RGBA in place; `at` says which pixels of the page they are, for noise. */
type Run = (rgba: Uint8ClampedArray, at: { x: number; y: number; w: number; scale: number }) => void;
interface Filter {
  /** How many pixels around a pixel it depends on, at the scale it was asked for. */
  reach: number;
  /** The side of the cells its input is averaged to; below 4 it takes the input as it is. */
  cell: number;
  /** Where its mask lets everything through in a tile (`uniformWithin`; each new one has a mask), at full opacity in Normal, nothing of what is under it is needed beside `input`: not if it leaves coverage as it is. */
  covers: boolean;
  /** It has edges of its own (Blur and Pixelate, unless they keep the outline); without, it leaves coverage as it is. */
  edges: boolean;
  /** How many pixels of an ordinary adjustment one that it lays takes. */
  work: number;
  run(below: Pixels, input: Pixels | Cells): Pixels;
}
filter?(settings: Settings, scale: number): Filter;
```

`scale` is that of the picture being made (`StackSource.scale`, 1 for the full one, `ReducedCopies`' own), so a reduced picture has a radius, a size and noise reduced in step. Where that comes to nothing (a radius under 0.3, a size under 1) the filter does nothing there.

**Blur** (`engine/blur.ts`). A Gaussian of radius σ on premultiplied floats: averaged by halves to `1/n`, until σ/n is below 3 but at most to 1/32; convolved along rows and columns with a kernel of `σ' = √((σ² − (n² − 1)/12 − n²/6)/n²)`, cut at `R = ⌈3σ'⌉` and made to sum to 1; enlarged bilinearly between the cells' middles; rounded once. The subtraction is what averaging and enlarging blur by themselves; with n = 1, where there is neither, `σ' = σ`. `reach = n·(R + 2)`: 11 px for σ 2.9, 384 for σ 100.

**Beyond its edges the page goes on mirrored**, as often as it takes, for Blur and Sharpen alike. A row of values, be they pixels, a reduced picture's or cells, stands for a strip exactly as long as the page's side, of which the last value has the mean of what is left of it. What a kernel finds at a place of the grid is the mean of the strip and its mirror image there: beyond the page for whole pixels the pixel's twin, else a mix of two; and **at the last place, where the page ends within it, that value for the part on the page and the mirrored strip for the rest**, for cells and a reduced picture's last pixel alike. (Taking the kept value for all of that place was up to 74 levels off with a frame of 2 px on 1025×1537, where a pixel is left of the last cell; mixed it is 5.) (`Pixels` and `Cells` know the page's sides in their own units, which needn't be whole.) Mirroring and averaging can change places, so this is the same edge in every picture, and a mirrored page is still one after a filter, so several above each other agree too. If the outermost pixel went on instead, that one row would have half the weight of a wide blur, and a reduced picture would take another row for it: up to 150 levels apart where a thin frame runs along the edge.

| σ | ms a MP, bytes to bytes | off a true Gaussian: most, rms |
|---|---|---|
| 1 | 74 | 0 |
| 2.9 | 146 | 0 |
| 3 | 59 | 4.7, 0.6 |
| 8 | 46 | 2.6, 0.5 |
| 30 | 42 | 3.3, 1.0 |
| 100 | 39 | 0.6, 0.1 |

(On a page of hard squares, holes and one-pixel noise, which is the worst for it.) The error comes from the cells. A Blur can have it, since it leaves no edges to see it at; Sharpen can't, as it multiplies it. Three box blurs, the usual shortcut, take 122 ms at any radius and are up to 4 levels off too, and their running sums depend on where a row begins, so tiles would show. `ctx.filter = 'blur()'` isn't in Safari, reads beyond a tile's edge as nothing, and differs between browsers. WebGL would again be a second implementation, and every tile would go there and back. Cells lie on a grid of the page, and nothing is a running sum, so **a tile comes out to the byte as in the whole** (tried for all σ above), and the colour at a see-through edge stays what it is (0 levels off).

**With *Keep the outline*** the colour is `blur(c·a)/blur(a)` and `a` stays, to the byte; a pixel around which less than a quarter of a level of coverage is left, a lone dot under a wide blur, keeps its own colour. Tried on a figure, a line of 1.5 px and a soft brush edge: no fringe, and by cells at most 3.8 levels off floats, 0.5 at σ 100. Pixelate divides its cells' means likewise.

**Sharpen**: `c + amount·(c − blur(c))` per channel, colours unpremultiplied and the blur weighted by alpha; coverage as it was, so no halo of nothing. It always convolves the pixels themselves, never cells, whose error it would make up to 15 levels at 300 %. That takes 88 ms a MP at a radius of 1.5, 123 at 3 and 181 at 5, where the range ends: wider ones raise the contrast of whole areas, which is for photographs. **Pixelate**: the premultiplied mean of each cell of a grid from the page's corner, those at the edge of what is there of them; in a reduced picture the same grid, its lines rounded. **Noise**: `c + 1.28·amount·n·scale`, `n = h₁ + h₂ − 1` from the two halves of a 32-bit integer hash of the pixel's place, one for all channels or one for each: the same in every picture and export, and as strong in a reduced one as the average of the full one. **Posterise**: `round(⌊v·L/256⌋·255/(L − 1))`. **Threshold** (white from the level on) and **gradient map** by brightness, 0.3 R + 0.59 G + 0.11 B, as the blend modes here have it.

**Laying it**, all premultiplied, with `k` the opacity times the mask, `b` what was below and `F` the filter's result:

- In Normal `b + (F − b)·k`: one becomes the other, coverage too.
- In another mode a kind with `edges` lies over what was there, as a layer in that mode does: `f = k·F.a`, alpha `b.a + f − b.a·f`, colour `(1 − f)·b + f·((1 − b.a)·F.c + b.a·B(b.c, F.c))` (`blendOver` in `blend-math.ts`). It takes no coverage away, so a glow lies around thin lines instead of eating them (with alpha mixed as in Normal a line of 3 px lost up to 94 % of its own), it is what the canvas gives for a layer of the same pixels (within 2 levels), and over an opaque drawing it is the same either way.
- In another mode a kind without `edges` goes through `blendKeepingAlpha`, as adjustments do: laid over like that, half-covered edges would grow thicker.

### 5.3 In the picture of a stack

`Tile._adjust` stays the only place that runs one. A clipped layer with filters is made with them on a surface of its own before it is laid on its base, as every base is (`_made` calls itself). Where the neighbours come from depends on how far they are:

- **Near (Blur below σ 6, 22 px at most; Sharpen, 15; Pixelate below 4).** Each tile is made on a rectangle larger by **the largest sum of such reaches along any one way outwards** (a layer's own filters, those for all below in its group, those on the group, and so on; the walk that `grown` makes; 0 without any), rounded out to multiples of 4 and cut to the page; everything runs on that, as now, and only the tile itself is drawn. What is wrong at the rim after one filter moves inwards by the next one's reach, never as far as the tile. (Filters side by side, each on a layer of its own as they are to begin with, don't add up: eight layers with a Blur of 5 take the margin of one, where the plain sum took 3 to 8 times as long for a dab.) Costs 9 to 18 % more pixels for one. `takeSurface` gets a third pooled side for it, 769, which holds a tile of 512² with 128 px around it, enough for five of the widest near ones. There is no limit to how many may stand above each other, so beyond that it makes a surface as large as is asked for, which `giveSurface` frees instead of keeping: ten Blurs of σ 5.9 are right, in tiles of 952², and slow.
- **Far (cells of 4 and more).** Making 384 px around each tile anew would cost 6 times the stack for a tile of 512² and 16 times for the view's blocks of 256². Instead the filter's *input*, what it sees below it, is kept averaged: `engine/filter-cells.ts`, `FilterCells`: for each such filter a grid of 16-bit premultiplied means of `cell`² pixels, and which of them are stale. `take(filter, cells)` makes the stale ones by `Tile.inputOf(filter)` over just their part of the page: for one layer that layer by itself with the filters before it; else the items before it, from the nearest thing that isolates (the group it is in unless that passes through, else the page). Kept is only what lies on the page, of a cell that sticks out the mean of that; the rest is mixed in as it is looked up (§5.2). A filter below another is found by the same way, so each input is made once, however many there are. Cells are made in patches of whole ones that cover at most 256² of the page: 3.4 ms each with ten layers, where 1024² in one go take 65. 8 MB for cells of 4 at 4096², under 2 from 8 on.
- `renderStack(…, { base, cells })` makes cells for the one call if it gets none. With a `base`, as a reduced picture is made while a layer above it is dragged, `inputOf` begins with that picture where the filter sees it, and the picture is first brought up to date in the rectangle grown by the reaches above it, not only in the rectangle itself. The full picture of `StackView` keeps its own, which `drawPart` uses too while they are up to date (or a wand's few pixels under a wide blur would cost 768 px each way); a reduced picture is small and makes them for each `make`, for all its rectangles together; a PSD's export keeps one set for the whole file.
- **What makes cells stale** is said where the picture learns of changes: `StackView._mark(id, rects)` marks the pictures and, for every filter that sees `id`, the cells under `rects` grown by the filters in between. `_lookOver` calls it, and so does `settle` for its `redo`, which today marks the full picture by itself: a stroke's end would leave cells of what it was before. A change of the filter's own radius within the same `n`, of its mask or opacity marks none, so such drags are quick; another order drops all.
- A filter that `covers` lets the list begin at it: nothing below is laid for the tile itself.
- **The edge of a reduced picture.** Its last column and row can stand for less than a whole pixel (1170 px at 1/8 are 146¼), and `ReducedCopies` then gets them faint or empty from `drawImage`, which a wide filter would carry inwards: white paper under Blur 100 ended at an alpha of 123 and came in over 300 px. They are to have the mean of what the page has there: that strip, narrower than one such pixel, is read and averaged by itself, as `reducedPixels` does with small parts already, after what is live on the layer has been drawn on it at the document's own size (`livePixels` at 1), as for strokes. (A copy of the last whole pixel was up to 255 levels off on a page with a frame of 2 px, the strip drawn stretched to a whole pixel 111.) Tried at 1170×2532, 1240×1754, 1001×700 and 2048×1536 in copies of 1/2 to 1/16, with lines, painted areas, a frame of 2 px and half-covered pixels at all four edges: the outermost pixels under a blur are then at most 4.1 levels off the full picture reduced where its radius is 1.5 px or more in the copy; below that they are up to 20 off (2 rms), as all of such a picture is. (Without a filter it does away with a faint edge during drags.)

`grown(layers, id, rect)` grows by the reaches of the shown filters that see `id`: those on it, those for all below that come after it in its group (also inside passed-through groups there), then the same for the group it is in, and so on outwards. (So a blurred figure costs nothing while the shading clipped to it is painted.) `stackView`, `settle` and the recorder's blocks call it already. A region that a filter has grown is kept as such up to 1024²: `KeptPicture.mark` turns one above 512² into whole blocks of 256², and Blur 100's 948² would become some 1200². Regions that nothing grew keep the limit they have. **`markChanged` in `time-lapse/blocks.ts` needs care**: it looks for the first differing pixel in each block and would miss a block that only a neighbour's change reaches. It is to look at the patch block by block as it is, and mark the blocks of each differing part *grown*.

`goesWhole` is false for a group with a filter in it: noise and cells lie on the page, not on the group.

### 5.4 What it costs

Making a stack takes 22 to 37 ms a MP with four layers of 4096², 50 to 88 with ten. A stroke of 120 px moves over about 180² a frame:

| Under a filter over ten layers | done anew | with kept cells | clipped to one of ten: the rest of the stack besides |
|---|---|---|---|
| Blur 2 | 208²: 4 ms + 6 | the same, it is near | in it |
| Sharpen 5 | 240²: 5 ms + 10 | the same | in it |
| Blur 30 | 692² below: 38 ms + 19 | 200² below, 436² laid: 3 + 5 | 436²: 21 ms (8 with four layers) |
| Blur 100 | 1716² below: 230 ms + 120 | 224² below, 948² laid: 4 + 19 | 948²: 73 ms (30 with four layers) |

The last column is the usual case, as a new filter is clipped: where it shows, all that lies under and over its base is laid anew. (Over everything that goes only for layers above it, and for those below where a mask, a mode or the outline needs them.) So the rule that a stroke never leaves the full picture holds but for one case: `update()`'s limit for a stroke is `SINGLE_CHANGE_FRAMES`, 4, instead of none **if a filter that reaches sees the layer**; beyond that the reduced picture is shown for that stroke, as for every other drag. All of the table stays below it here, the worst at a tenth of a second a frame without a graphics card, for ten full layers under the widest blur: slow, but a drawing that goes soft at each stroke would be worse. A slider's drag shows the reduced picture where the full one takes too long, as now.

**`stackCost` has to know the cells**, or it would count Blur 100's 1716² of input for each frame, over 5 frames' worth, and every such stroke would go soft. For near filters it counts the grown rectangle. For a far one it counts `work` times the rectangle, nothing below it if it `covers`, and of its input **only the cells that are stale and that the rectangle needs**: what stands below it over just those, and their averaging. A `CellPlan`, made for each question (`_share`, `_cost`, a slice's `fits`), notes which it has counted, as several rectangles need the same ones; where no cells are kept, all count. So Blur 100 over ten layers counts some 1.4 frames, and clipped to one of them 3.2, of the 4 a stroke may take. `inLoops` is told `work` times the pixels too, so that `_pace` goes on being that of an ordinary pixel. **Slices** make cells before what needs them, as they do the layers' copies: before each block `FilterCells.lacking(items, block)` names the next stale patch that it needs, the lowest filter's first, and that has to fit into the slice by itself. All of 4096² under ten layers is 256 patches, 0.9 s.

**The sign for long work** has to know it as well: `long.layers` of *Apply to layer*, each merge and *Flatten* adds 0.4 × `work` pages for every shown filter that goes in, as the sign goes by some 12 ms a MP and an ordinary adjustment takes 5. So applying Sharpen 5 on a page of 7 MP, 1.3 s, counts as 108 MP instead of 7, and gets it.

Without a filter none of it runs: the largest sum of reaches is 0, found once per `layers` array in `stackTree`, there are no cells, and tiles, surfaces and canvas calls are those of now, but for the edge of reduced copies (`tests/stack-renderer.test.ts` and `plain-stack.test.ts` as they are).

### 5.5 PSD

*Posterise* (`post`), *Threshold* (`thrs`) and *Gradient map* (`grdm`) are read and written as Photoshop's: a midpoint other than 50 % becomes a stop, a gradient of noise stays kept as it came. A gradient map of a newer Photoshop (version 3 of the block) names how its colours mix: *Classic* (`Gcls`) as here, while *Perceptual* and *Linear* (`Perc`, `Lnr `) are read with the same stops and the note that they are only near. Its smoothness, 100 % in all of psd-tools' files, follows a curve that isn't published: it is read as straight, and a sentence of the kind `perhaps` says so where the file's own picture differs. Ours are written as version 1 with a smoothness of 0. **What is clipped to a clipped layer is a second level now, which every walk in `psd/outgoing.ts` has to follow** (`list`, `_loose`, `hiddenIn`, `isLoose` go one level deep): a clipped layer with a filter goes out with the note of its filter, and a clipped group with one becomes one layer with that worked in, as its layers one by one would look otherwise. Those in drawings opened before (`psd:post` and so on) stay the kept blocks they are, since a drawing may not look different unasked. The four filters have no layers in Photoshop: they are left out, and the notes say of each "“Blur” is a filter, which a PSD can't keep as a layer. The file's own picture has it; *Apply to layer* first to keep it in the layers". (In a clipped group, which becomes one layer there as ever, its look stays.) `Planner._single` asks `psdLacks(type)` instead of assuming an unknown kind. A gradient fill layer in a PSD goes on being read as pixels.

## 6. Storage, files, modes

- **IndexedDB stays at 12.** From the live build's code: an adjustment of a kind it doesn't know is stored as it came, shown in its row as "Unknown adjustment", and says "It was made by a newer Ketchup. It is kept, but changes nothing here". So it neither loses nor hides it, which is what the gate would be for; and raising it costs everyone a closing of windows. Whether a filter is for one layer is stored as `clipped`, which that build knows too; as it moves and deletes layers by its own rules, `repairStack` puts a clipped filter that has strayed directly onto the nearest layer below it. A record with `activeTool: 'smudge'` opens there with the pencil, and settings it doesn't know are dropped: tools, not work.
- **New in a project's record**: `smudge`, `liquify`, `gradient` among the tools (`toolSettingsRecord`/`toolsFromRecord`, each through its `normalize…`), read by `files/normalize-state.ts` through the same functions. `tests/ketchup-file.test.ts` learns the names.
- **`.ketchup`**: a file gets the need `{ feature: 'more-adjustments', says: 'noise and newer adjustments', essential: false }` for a layer or step with one of package 4's kinds, and `{ feature: 'filters', says: 'filters', … }` for one of package 5's: two, so that a build that has only the first says of a Blur that it lacks it. The live build opens both and says what it lacks. A backup has the person's gradients in `gradients`, with a need of its own, as palettes have; restoring adds those that aren't there.
- **A layer that a load has to leave out**, as its image is gone (`deserializeLayers`), takes the filters that were for it along, and the notice names them; else its Blur would be for the next layer below and the next save would make that lasting. (A damaged layer in a file stays, empty, and so do they.)
- **Presets of gradients** are in localStorage (`ketchup-gradients`, at most 100, all tabs told by `storage`), as they are small and few; embedded in memory. A failed write says "Couldn't save this gradient".
- **History** has no new type. Smudge, Liquify and Gradient are `patch` entries with `parts`, at most one a tile, each cut to what differs, but Liquify's, which are whole tiles; filters are `stack` and `props` entries. So undo after a reload, trimming, files and the recorder's table hold as they are.
- **Embedded** editors have all of it, with nothing new to call: `exportImage` and `exportProject` give open work as it is, and leave it open; `modified` is true from the first press on, and what `markSaved` says holds after *Done* (§3.3). The README's section says that hosts' older copies of the library show the new kinds as unknown.
- **Read-only, hand-over, storage closing**: `finishWork` records open work first, as it puts a float down; the overlay stops the rest.

## 7. Left out, and why

| | |
|---|---|
| Blurring a mask, to feather it | *Select from mask*, *Soften*, *Delete mask*, *Add mask* does it, and Smudge by hand; a filter is of the picture |
| Pixelate's grid staying with the drawing | it begins at the page's corner, so a crop, canvas added at the left or top, or a flip groups the pixels anew, and noise gets another grain; *Apply to layer* first keeps them |
| A guard against an older build that is open besides | one of before this feature that deletes a filter's layer leaves the filter loose, for all below. It takes the same drawing edited in two versions, and is one press to undo or to delete; the site updates itself within the hour |
| Liquify: freezing, face tools, reconstructing by degrees, a mesh to see | a selection freezes, *Restore* reconstructs; the rest is for photographs |
| Liquify for groups, a linked mask or several layers at once | each layer would need its originals and field in memory; merge first, or do the mask by itself |
| Smudging with a brush's texture, scatter or colour change | they lay paint; the tip's shape is what gives a smudge its grain |
| Going on with single presses after a reload | the field would have to be stored with each save; the result is there, as one step |
| Sharpen beyond 5 px | contrast of whole areas, for photographs; wide kernels are slow and cells too coarse for it (§5.2) |
| A gradient fill layer | a new kind of layer is a gate for older builds, a paint target without pixels and a second set of handles, to save one drag: a gradient on a layer of its own, with its transparent pixels locked and a mask, does nearly the same |
| Diamond gradients, noise gradients, mixing in other spaces, filling an area with a gradient by a tap | rare; the wand selects the area |
| Motion, radial and lens blur, chromatic aberration, bloom, vignette, distortion as kinds | bloom and vignette are recipes of what there is (§5.1); the others are for photographs or video, and each would need its own way through tiles |
| Filters on the graphics card, by `ctx.filter` or in workers | §5.2; a frame's work fits the page's own thread once inputs are kept |
| A dialog for filters "for good" | *Apply to layer* does it with what one sees, and can be undone or done later |
| Gradients in the host's API | no host has asked; palettes are there |

## 8. Work packages

On one branch, in this order, each leaving the app finished, tested and shippable. Each brings its part of README (brief) and CLAUDE.md, tries its UI at 1280×800, 1024×768, 390×844, 844×390 and 667×375, touch too, compares `docs/performance/profile.js` with the build before (adding a group of its own), and keeps `npx vitest run` and the build green.

### 1. Smudge

**Files**: `types.ts`, `tool-icons.ts`, `app-toolbar.ts` (families, sizes), `tool-settings.ts` (switch, panel), `drawing-app.ts` (keys, sizes, Child Mode), `tool-settings-record.ts`, `normalize-state.ts`; new `engine/work-tiles.ts`, `engine/smudge.ts`; `stamp-stroke.ts` (`surface`, stamps in line), `before-long-work.ts` (`goOn`), `drawing-canvas.ts` (`_workCopy`, 10 ms a frame; every list of `pencil || eraser` that means "a stroke": press, move, release, cursor, cancel, guides, symmetry), `symmetry-overlay.ts`, `guide-following.ts`. Until package 3 Fill has no switch, and until package 2 Smudge's family has one member and none either.

**Tests**: the round trip for all pairs; an even area, opaque or see-through, stays to the byte; smears at 40, 80 and 400 px brought to one scale (2 levels rms); no colour beside a see-through edge that wasn't there; alpha lock keeps alpha to the byte; outside a selection nothing changes; copies in every mode mirror each other to a level, also a hard tip across the axis, and a stroke along the axis is the one without symmetry; a stroke laid over many frames, or finished by a command or another tool while the sign is up, is to the byte the one laid at once, Undo then leaves nothing of it, `pagehide` then keeps what is laid, as one step in layer and storage, and a press meanwhile makes its own stroke afterwards; Alt with and without finger painting; all layers onto an empty one; mask; preview = layer after release, to the byte, flat, in a stack, turned, at a quarter turn; undo, redo, reload; a refused canvas; a stroke without a surface makes the canvas calls it made; `time-lapse-trace`; old and odd records.

**In the browser**: 300 px over 4096² with ten layers against the eraser at 150 px: press, frame and release; the same with 8 and 32 copies and with the CPU four times slower (CDP): no frame spends over 50 ms on dabs; the rail at 800 and 768 px, with a mouse and by touch; a pinch during a stroke.

### 2. Liquify

**Files**: new `engine/liquify.ts`, `tools/liquify-tool.ts` (`LiquifyWork`), `components/open-work.ts`; `drawing-canvas.ts` (`openWork` with `openStep`, `_changeOpen`, `finishWork({ keepOpen })`, undo and redo, the button row, the frame loop), `drawing-app.ts` (`open-step`, the held entry as history's top, left-over blobs, who passes `keepOpen`, Enter and Escape in the order of a crop's, before a selection is ended), `tool-settings.ts`, `storage-serialization.ts` (kept blobs).

**Tests**: a push of 0.6 R and the same way back leave at most a tenth; pushing 200 times to and fro is as sharp as once; *Restore* ends in the original's very bytes; the field never folds in one step, for random strokes and with 32 copies; zero cells are the original's bytes; tiles against the whole; squeezed lines stay connected; the page's edge; selection, alpha lock, mask, mirror and kaleidoscope (0.01 px between the sides after 100 crossing strokes); single undo and redo inside, one step after; the 41st Undo and the one with nothing left, and what Redo does after each; every way out (tool, layer, command, project, hand-over, storage closing) records it and leaves layer, history and storage in agreement; hiding and showing the page, and a host's export, leave it open with its presses; press, save, *Cancel* (or its last Undo), save, reload: the drawing as before the first press and no step; press, save, leave: no question and one step after; press, save, *Done*, reload: the step is there, and no save after *Done* encoded anything; `modified` by each of these ways, with `markSaved` in between; a second save after a press at one end of a page bent all over encodes the tiles of that press alone; reload between presses; the drawing's redo steps after *Cancel*; `stack-session.test.ts` gets smudges and liquifies among its random steps; no memory at each allocation.

**In the browser**: 500 and 1000 px at 4096²: frames; a save with half the page bent; the phone with the buttons, the chip and the badge at once.

### 3. Gradients

**Files**: new `engine/gradient.ts`, `tools/gradient-tool.ts`, `components/gradient-handles.ts`, `gradient-preview.ts`, `gradient-stops.ts`, `gradient-panel.ts`, `utils/gradients.ts`; `color-picker.ts`, `colour-pick.ts` (`'stop'`), `tool-settings.ts` (bar, panel, phone's page), `drawing-canvas.ts` (preview, `_grips`), `files/backup.ts`, `files/ketchup-file.ts`, `open-file-dialog.ts` (the backup's tick box).

**Tests**: exact end colours for each kind, at the handles and beyond; no noise where it is level; the mean of patches with noise, on empty, half-covered, locked and white layers and under a soft selection (0.02 levels, read back from a canvas); hue of a colour that fades out; each `t` against a definition; hard stops at an angle; tiles against the whole; over see-through, half see-through and locked pixels, by definition; mask in greys; changing it ten times gives what the last alone gives, to the byte; preview against the commit (2 levels away from hard stops); long work above 8 MP; presets that are damaged or too many; keys, Enter held down and pressed twice among them; the stops' strip by keyboard and screen reader names; undo inside and after, and §3.3's ways out for a gradient.

**In the browser**: a fade on a mask by touch, from choosing the tool, in three actions; a 4096² page: drag, release; the panel at 1024×768 and on the phone at 390×844 with the picker open.

### 4. Adjustments of single pixels, and noise

**Files**: `adjustments.ts` (`start`, `at`, the four kinds), `stack-draft.ts` (`filters` and `of` of a `Draft`; `drop`, `clip`, `release`), `layer-tree.ts` (what a clipped filter is `clipped` to, and all that walks that list one level deep: `descendants`, `layersBelow`, `isAtEnd`; `placeAt`, `stepPlace`, `movesWith`, `newPlace`, `repairStack`), `layer-ops.ts` (the filter as it is added, the pair, *Apply to layer*, merges; `stackChange` finds the filters that went by comparing ids; active after one that went is its layer), `layer-drag.ts` (the line where `placeAt` puts things), `storage-serialization.ts` (filters of a layer left out), `layer-commands.ts`, `drawing-app.ts` (*All below*'s step), `adjustment-editor.ts` (their fields; for Noise, the first filter, the pair and *Apply to layer*), `layers-panel.ts` (headings), `layer-row.ts` (icons, mark), `unseen-step.ts`, `psd/adjustments.ts`, `psd/adjustment-blocks.ts`, `psd/notes.ts`, `psd/outgoing.ts` (its walks), `move-layers.ts`, `drawing-canvas.ts` and `transform/companions.ts` (filters' masks along), `ketchup-file.ts` (`more-adjustments`); `stack-renderer.ts` and `stack-source.ts` (`_made` and `stackCost` for what is on a clipped layer; `at`, `scale`, `goesWhole` for Noise).

**Tests**: each against its formula over all values; noise by its bytes (a fixture, never to change), the same in tiles, exports and after a reload; settings of any sort through `normalize`; PSD there and back, with psd-tools' files compared as §3.12 of the project-files plan says; over random stacks every filter that shows is in a PSD's layers or named in its notes, on clipped layers and groups too; a file with each opened by a build of `6d90dad` (kept, said, nothing else changed); where a new Noise goes for an active layer, clipped layer, group, filter, adjustment; over random stacks with modes, opacities, masks, eyes, clipping and groups: with filters that do nothing the picture without them, to the byte, and with ones that work the picture of the same layers with that worked into their pixels, also after each control of a filtered layer is changed (1 level); a layer with masked filters moved, turned and given up, by the Move tool, a transform and in a group, with one Undo; *All below* and *This layer* there and back, from a clipped layer and with a slider moved or a layer added in between; every command, drag, arrow, new, pasted and copied layer and merge as §5.1 says; `stack-session.test.ts` with filters among its random steps, and renaming, hiding, modes and opacities: after each every filter is for the layer it was for, or gone with it, unless it was itself chosen, and the other layers stand as they would without filters; a record without its image that had a filter; a stack that `6d90dad` has rearranged; *Apply to layer* over random stacks: refused, or the picture the same before and after (1 level); Child Mode's Undo.

**In the browser**: the box without scrolling at the three low sizes (only the page with a stop's picker may scroll); a filter dragged from layer to layer, and another layer into the gap below it, by mouse and by touch; names in the list, two groups deep on a clipped layer; posterise over a 4096² stack while painting below it.

### 5. Filters that reach

**Files**: new `engine/blur.ts`, `engine/filter-cells.ts` (`FilterCells`, `CellPlan`); `adjustments.ts` (three kinds, `filter`), `adjustment-editor.ts` (their fields, *Keep the outline*), `stack-renderer.ts` (grown tiles, the third side of `takeSurface`, `inputOf`, `covers`, cost), `layer-ops.ts` (masks worked in, *Keep the outline* on a locked layer), `stack-source.ts` (`scale`, `goesWhole`, the edge of copies), `layer-tree.ts` (`grown`, reaches, `paintPlace`), `unseen-paint.ts`, `layer-commands.ts` (the sign), `stack-view.ts` (`_mark`, cells and slices, large regions, the limit of a stroke), `ketchup-file.ts` (`filters`), `blend-math.ts` (`blendOver`), `time-lapse/blocks.ts`, `psd/write.ts`, `document-transform.ts` and `resize-image-dialog.ts` (radii).

**Tests**: `stack-renderer.test.ts`'s reference gets filters by definition, on the mirrored page, over random stacks with groups, clipping, masks, modes and several filters: 1 level, and 6 for a Blur against a true Gaussian; ten near filters above each other, ten side by side (whose margin is that of one), and near ones above and below a far one; a glow over line art on an empty layer takes coverage from no pixel, in each mode; *Apply to layer* as in package 4 and every other merge with a filter in it, with masks and opacities, *Merge clipped layers* on a masked base above all; a Blur on a clipped layer leaves its base's coverage to the byte; *Keep the outline* leaves coverage to the byte, live and applied, for both kinds and in each mode, is on by itself only for a locked layer, and turning the lock changes no pixel of the picture; tiles of any cut the same to the byte; kept cells against new ones after random steps, live strokes and their ends, and a reduced picture with a base against one without (these are the tests that matter: run them over thousands); `grown` against what really changed; the recorder misses no block; a reduced picture against the full one reduced (3 levels rms), also of pages of 1025×1537, 1170×2532 and 2480×3508 with things drawn across all four edges, a frame of 2 px and half-covered outermost pixels, where the four edges are looked at by themselves (5 levels, from a radius of 1.5 px in the copy on), with a stroke and a float under way too; Child Mode's paint under each kind goes on a layer on top, and its eraser finds nothing; the chip for a dot and a line under Blur 30 and 100, and none where they show, after one square; which merges get the sign; what `stackCost` says with cells kept, partly stale and without, against the pixels that `renderStack` then goes through; a slice never makes the cells of a whole block at once; see-through edges; full rows of `time-lapse-entries`; wand, eyedropper, thumbnails, navigator, export and PSD picture agree with the screen; without filters, the very canvas calls of now, but for the edge of reduced copies.

**In the browser**: painting under Blur 2, 30 and 100 with four and ten layers at 4096², the filter over everything and clipped to the layer painted on: all of these have to stay on the full picture; a slider's drag; the full picture's time after it, in which no frame waits over 50 ms; memory in the task manager.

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

**README**: sections *Smudging*, *Liquify*, *Gradients* and *Filters* of three to six lines each, the glow and the vignette as recipes, and a list of contents at its top, as it is past two screens. **CLAUDE.md**: the four designs in the places they belong to, `WorkTiles`, `OpenWork` and `FilterCells` with their rules, and that whatever costs time in a filter has to be in `stackCost`. A last full run of `docs/performance/profile.js` against `6d90dad` goes into `docs/performance/`.

**Tests**: a random session over all tools and commands with saves, reloads and undo at any point (`stack-session` with everything of packages 1 to 5), and one for two tabs.

## 9. What rests on what

| Claim | Rests on |
|---|---|
| Costs of dabs (also of 2, 8 and 32 copies, apart and over each other), fields, pixels, gradients, blurs, sharpening, tiles; WebGL's upload and reading back | measured here, on the CPU alone. With a graphics card WebGL draws faster, but upload and reading back remain |
| Spacing and strength of Smudge, the same at every size, 16 bits, no fringe | pictures at four spacings and strengths; smears along a row at ten sizes; all pairs of values; 1500 dabs against floats |
| Squeezed lines need more samples; 4 px between nodes | pictures of a bent grid, before and after. Brushes under 20 px would need closer nodes, hence the least size |
| Copies that take and lay at once | twelve strokes near and across an axis, beside the same laid one after the other: 0.00 levels between the sides against up to 17.8; pictures of both |
| Exact ends, noise only where it helps, on premultiplied values | computed, and read back from a canvas over 4000 px for six kinds of layer |
| A glow that takes nothing away | pictures of both ways on thin lines, and the canvas's own *Screen* |
| Blur by cells: accuracy, tiles to the byte, the mirrored edge, reduced pictures | tried for σ 1 to 100, the edge on four kinds of page in four sizes. In a reduced picture the worst is a page of one-pixel noise (rms 5.7 at σ 1); reduced pictures show only during drags and in thumbnails |
| Costs under a filter in §5.4 | put together from the measured parts, the making of cells in patches among them; kept cells weren't built. If they fall short, the reduced picture for that stroke is there |
| *Keep the outline* | pictures and numbers against floats |
| Filters stay with their layer, and every control does what it says (§5.1) | written into copies of `StackDraft`, `layer-tree.ts`, `layer-ops.ts` and the renderer (some 150 lines, one of them in the renderer), with 5.2 million random steps in 300 000 stacks, renaming, hiding, modes, opacities and copies among them: no filter came loose or to another layer, the other layers and groups stood as they do without filters, every step undone and done again to the place. And 1500 random stacks drawn by the app's renderer: idle filters changed no byte, and 9120 changes of mode, opacity and visibility on filtered layers did what they do on the same layers with the filter worked in |
| Paint too faint to see, square by square | timed over 4096² for strokes, thin lines and a filled page at σ 1 to 100 |
| What the live build does with the new kinds, tools and files | read in its code (`adjustments.ts`, `normalize-state.ts`, `tool-settings-record.ts`); package 4 opens files in it |
| No `ctx.filter` in Safari; how Photoshop and CSS mix; the versions of a PSD's gradient map | documentation; psd-tools' four files with one, of which none has pixels to compare |
| Mirrored bending: sides alike, no folds, what pushing back leaves | computed on the field, for up to 32 copies |
| Widths and heights of the bar and the rail | the rail tried in the app with a twelfth button; the bar for the new tools added up (Liquify's is the widest, about 985 px at 1024), to be measured as it is built. If it doesn't fit, its six ways become a menu. The filters' box has at most two settings and a tick above its last row, less than Curves takes |
| Rates of twirl, pinch and restore; default sizes; what a new drag does with an open gradient; filters clipped to begin with | judgement, and what Photoshop and Procreate do |
