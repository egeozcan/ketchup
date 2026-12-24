# Layer masks, clipping, groups and adjustment layers: plan

Today a drawing is a flat list of pixel layers, and nine places in the code each draw that list in their own way (the display, its cached base, its flattened copies, sampling, export, merging, the navigator, the symmetry preview, the wand). This plan gives layers a structure (groups, clipping, masks, layers that adjust what is below them) and **one** renderer that says what such a stack looks like, for the screen, every live preview, sampling, thumbnails, merging and export. A drawing whose visible layers are all plain keeps today's code path, its stored records and its speed.

Numbers were measured with small Playwright scripts in headless Chromium **without a GPU** on 4096×4096 documents (`mixed` = ten layers with paper, a soft mask over the whole page, a base with two layers clipped to it (one Multiply), an isolated group of three at 80%, a pass-through group with a Screen layer, and a masked tone curve on top; `plain` = ten normal layers). Read them as relative costs. An accelerated canvas can be had here emulated: Playwright's `chromium` channel, headed under `xvfb-run -a`, without its default `--disable-gpu`, `--disable-software-rasterizer` and `--disable-gpu-compositing`, with `--use-gl=angle --use-angle=swiftshader --ignore-gpu-blocklist --enable-gpu-rasterization --enable-unsafe-swiftshader` (chrome://gpu then says "Canvas: Hardware accelerated"). What a GPU changes, that drawing is queued and rounds differently, was tried on that; package 1 checks both.

## 1. What people can do

### 1.1 Groups

- **Group** (`Ctrl/Cmd+G`, the folder button in the layers panel, the menus) puts the marked layers (§2.1; without marks the active one) in a new group in the place of the topmost of them, open and active. "Group 1", "Group 2"… **Ungroup** (`Ctrl/Cmd+Shift+G`) puts its layers where it was. Its opacity, blend mode and mask go with it, as in Photoshop, so the picture may change. The layers of a clipped group are then all clipped to the base it was clipped to; layers that were clipped to the group are released, as when a base is deleted (§1.2).
- A group has a name, visibility, opacity, a blend mode, and may have a mask and be clipped. It can hold groups, up to ten deep (Photoshop's limit); where that would be passed, a drop isn't offered and Group is disabled.
- **Blend mode of a group**: *Pass through* (the default) or any layer mode. Pass through means its layers act on everything below as if they weren't in a group, so **grouping neighbouring layers doesn't change the picture** (but for clipped layers with a blend mode grouped without their base: that group takes their place in the run, clipped and so isolated). With *Normal* or another mode the group is isolated: its layers, their blend modes and adjustments see only each other, and the result is laid as one layer. That is how an adjustment is kept to a few layers. Opacity and mask work in both (§3.2). A group that is clipped, or that has layers clipped to it, is isolated even if it says Pass through; it then reads "Pass through (as Normal)".
- Hiding a group hides what is in it; the rows inside go dim and keep their own eyes. Closing a group only folds the list. That is a setting of the project: stored, no undo step.
- An empty group is fine and shows nothing.

### 1.2 Clipping

- **Clip to layer below** (`Ctrl/Cmd+Alt+G`, the ↴ button beside the active layer's blend mode, the menus) shows a layer only where the layer below has pixels, at most as strongly as they are. Several in a row clip to the same one, the *base*: the nearest layer below them in the same group that isn't clipped. A base may be a pixel layer or a group. Any layer, group or adjustment can be clipped.
- The base's mask, visibility, opacity and blend mode count for all clipped to it, as in Photoshop ("Blend clipped layers as group", its default). Hiding the base hides them.
- With nothing below, or an adjustment there, the button is disabled ("There is no layer below to clip to").
- **Clipping stays with its base.** Moving, grouping or duplicating a base takes along what is clipped to it. A layer put between a base and its clipped layers becomes clipped. A clipped layer moved away from its base is clipped no more. Deleting a base releases its clipped layers, or they would clip to whatever comes next. Releasing a layer releases those above it in the run as well, which would otherwise be clipped to *it*; clipping a base takes its run along to the new base (both as in Photoshop). No command leaves a layer marked as clipped that has nothing to clip to, so no later one can bring that back to life. All of it is part of the same undo step.

### 1.3 Masks

Every kind of layer can have one: a pixel layer, a group (hides parts of the whole group) and an adjustment (where it works, and how much).

**Making one.** The mask button (panel), `Shift+M`, or the menus:

| | nothing selected | something selected |
|---|---|---|
| Add mask | shows everything (white) | shows only what is selected, soft edges included |
| with Alt, or "Add mask that hides" | hides everything (black) | hides what is selected |

A mask made from a selection ends the selection in the same undo step, as in Photoshop; otherwise the first stroke on the mask would be limited to it unasked. The other way round, *Select from mask* (menu; Ctrl/Cmd+click on the mask's picture, with Shift adding, with Alt subtracting) selects what the mask shows.

**Which of the two is being edited.** A layer with a mask has two pictures in its row, both buttons; the one being edited has a bright ring. Making a mask starts editing it. Pressing the other, `Shift+M` (with a mask it switches between the two), or *Edit layer* on the canvas chip switches. Choosing another layer always starts with its pixels.

A group's two are its folder and its mask. It has no pixels, so **paint goes to its mask with either, and the ring says what Move and Transform take**: on the folder, where it is after choosing the group and after making its mask, the whole group; on the mask's picture, once that is pressed, the mask alone. An adjustment has only its mask. While paint goes to a mask:

- the canvas chip says **Mask of "Layer 2"** with an **Edit layer** button, whatever the tool (with a selection: "Mask · Selection", both buttons). For a group it says **Group 1: paint goes on its mask**, or, where the mask has the ring, **Mask of "Group 1"** with a **Whole group** button, so the two can be told apart on a phone too, where the list is closed; for an adjustment there is no button. A mask that is turned off, on which paint would change nothing one can see, reads **Mask of "Layer 2" is off** with a **Turn on** button first. A screen reader hears "Editing the mask of Layer 2";
- the colour controls are replaced by **Hide**, **Show** and a slider "Shows 0–100%": the mask's paint is a grey of its own, black at first after "shows everything", white after "hides everything" or from a selection. The drawing's colours come back untouched with the layer;
- **the eraser paints the opposite** of what is chosen (Hide: it brings back; Show: it hides), so `B` and `E` go back and forth as `X` does in Photoshop. (`X` is the text tool here.)

**Everything works on a mask as on a layer**, in grey: brushes with tip, texture, pressure, wetness and airbrush, symmetry, shapes, fill, text, stamps (by their brightness), the Fill and Delete commands (Delete hides), moving, transforming, copying and pasting inside a selection, the selection's limit. What is lifted out of a selection or cleared is left hidden. A colour picked, with the eyedropper or with Alt, sets the mask's grey and never the drawing's colour: from the active layer the mask's own grey there, from all layers (the default) how bright the picture is there; the loupe's swatch shows the grey it will be. Only the wand never looks at a mask: it selects by the picture. Alpha lock doesn't matter to a mask.

**The rest of its commands** are a row of buttons under the active layer (§2.1): *Turn off / on*; *Show mask alone* (the canvas shows the mask in black and white, can be painted on, and stays until pressed again or anything else is edited); *Invert*; *Move with layer* (on; §1.5); *Select from mask*; *Apply* (pixel layers: what is hidden is deleted; one undo step); *Delete*.

### 1.4 Adjustment layers

The half-filled circle button in the panel lists them; the new layer goes above the active one and changes everything below it (in its group, if that is isolated; its base, if it is clipped).

| | Settings |
|---|---|
| Brightness and contrast | both −100 to 100 |
| Levels | for RGB, red, green, blue: input black, white and midtones (0.10–9.99), output black and white, over a histogram |
| Curves | for RGB, red, green, blue: up to 16 points, over a histogram |
| Hue and saturation | hue ±180°, saturation and lightness ±100, *Colorize* |
| Colour balance | cyan–red, magenta–green, yellow–blue for shadows, midtones, highlights; *Keep brightness* |
| Invert | none |

- Each starts neutral (but Invert), so adding one changes nothing until a slider moves. It has opacity, blend mode (Luminosity on Curves keeps the colours), visibility and clipping like any layer. It never changes how see-through anything is.
- It always comes with a mask: showing everything, or made from the selection. As it has no pixels, **painting with it active paints on that mask** (Hide first); no need to choose anything.
- The editor is live. A drag of a slider is one undo step; so is each arrow key press, as for opacity now. *Reset* returns to neutral, *Compare* shows the picture without the layer while held (nothing is recorded).
- Black and white is saturation −100. An adjustment with nothing below it does nothing.

### 1.5 What the known commands do

| | With structure |
|---|---|
| Add | above the active layer, in its group; with an open group active, at the top inside it; with a closed one, above it. Clipped only where §1.2 needs it. Images from outside follow the same rule |
| Duplicate layer (new, `Ctrl/Cmd+J`) | the marked or active layers with masks, settings and contents, just above ("Layer 2 copy"). With something selected and a pixel layer active: only the selected pixels, on a new layer. (`Ctrl/Cmd+D` stays what it is, a float) |
| Delete | a group goes with all in it. One pixel layer always stays: where it wouldn't, the button is disabled. Active is then, as now, the one that was above it, here in the same group, else the one below in it, else the group |
| Merge down (`Ctrl/Cmd+E`) | onto the layer directly below in the same group, if that is a pixel layer (hidden ones as now): both masks are worked in. Merged into the base it is clipped to, it leaves the base's opacity, mode and mask as they are, so the picture doesn't change; merged onto another clipped to the same base, the result stays clipped. An adjustment is worked into that one layer. Disabled, with the reason, onto a group or an adjustment, and from an unclipped layer onto a clipped one (nothing single would look like both) |
| Merge clipped layers (the same command with a pixel layer active that others are clipped to) | the base and all shown that is clipped to it become one layer with the base's name, opacity, mode and mask; the picture doesn't change. Merge down is there again after that (as Photoshop's Merge Clipping Mask), so what is clipped never lands on another base. Hidden ones stay clipped to the result; where only such are left the command is Merge down, which releases them |
| Merge group (`Ctrl/Cmd+E` with a group active) | one pixel layer in its place with the group's name, opacity, mask and mode (Pass through becomes Normal, and what its layers did to those below the group is then gone, as in Photoshop). It stays clipped, or a base, as the group was |
| Merge marked | the marked layers as they look together, in the topmost's place. They must be of one group, and with each clipped one its base, or all be clipped to the same base (the result then is too); else it is disabled ("Mark layers of one group, with what they are clipped to"). What is clipped to a marked base goes along |
| Merge visible, Flatten | as now: one layer of all that shows. For Merge visible it goes to the **top level**, unclipped, in the place of the lowest top-level item it holds anything of (just above that, if it is a group that stays), so that no group's opacity or mask counts twice; hidden layers stay, with the groups they are in, and are released where their base went into the picture. Flatten drops them and lays the picture on white |
| Move tool | what has the ring (§1.3): a pixel layer, or a group with everything in it, each with its mask if they move together (*Move with layer*); a mask that has it, or an adjustment's, alone. What leaves the page is cut off, as now, and Undo has it |
| Transform (`Ctrl/Cmd+T`), nothing selected | the same, scaled, turned, skewed or flipped together. The box is that of the pixels, but masks go along whole, also where they reach beyond it (§3.5). Perspective is for a single layer; on a group its corners don't offer it |
| Lifting, nudging, copying selected pixels with a group active | nothing, and the chip says "Choose one layer to move its pixels"; where its mask has the ring, and for an adjustment, they act on the mask |
| Paste | what was copied here floats on the active layer, as now, and wherever a mask is painted on (§1.3; so with an adjustment too) on that mask, by its brightness. With a group or an adjustment that has no mask a layer is added first, where Add puts it, which Escape or Delete takes back with the float: just what an image from outside does, whatever is active |
| A brush, fill, shape or Clear with a group or an adjustment active that has no mask | nothing, and the chip says "Choose a layer to paint on" |
| Fill; wand and eyedropper on "this layer" | the active layer's own pixels, without mask and clipping (fill and eyedropper: the mask's, while that is edited). With a group active wand and eyedropper take the whole picture, as the wand does with an adjustment |
| Select pixels | the active layer's own pixels; a group's as they look together |
| Clear | the active layer or mask, as now. On a mask that hides, so the trash button's name says it there: "Hide everything on the mask", with something selected "Hide what is selected on the mask" |
| Turn, flip, resize, crop the image | masks go along with the layers; where canvas is added, a mask goes on as it was made: showing or hiding (§3.4). White added goes on the lowest pixel layer, wherever that is, and the dialog's preview shows it at that layer's opacity times its groups'. Where a group, a base or a mask keeps it from showing there, the preview shows none and the hint says "The bottom layer gets the white, but its group, mask or clipping hides it, so you won't see it yet" |
| Alpha lock | as now, per pixel layer. Neither masks nor clipping need it |

**Paint that can't be seen.** When a stroke, shape or fill lands only where the layer's mask, its base or a group's mask hides it, the chip says so ("The mask hides what you painted here", "Layer 3 is clipped to Layer 2, which has nothing here"). A press on a hidden layer, or one in a hidden group, does nothing as now, and now says why.

**Blend modes.** Layers get the nine modes canvases have and Ketchup lacks: Color dodge, Color burn, Hard light, Difference, Exclusion, Hue, Saturation, Color, Luminosity.

### 1.6 Child Mode

It shows the drawing with all its structure and offers none of it; no mask is edited there. What a child paints has to show, so the layer chosen before stays the one painted on only where paint shows by itself: a pixel layer, shown, neither clipped nor masked, in no hidden, clipped or masked group. That others lie above it is no reason to leave it: a page to colour has its lines above, and today's drawings behave so. Anywhere else (a group, an adjustment, a hidden, clipped or masked layer) a press with a painting tool first chooses the topmost item, if that is such a layer at the top level and not locked, or else adds a layer on top of everything; never one further down, which the picture above would cover. The press is held, as one that closes a menu is (`_dismissingPress`), until it has moved a few pixels or ends, so a pinch's first finger adds nothing; then it is played back there.

**The bucket, the eraser and the rest** need more than a layer to paint on:
- *The bucket* looks for its area on the layer where that is at least half opaque at the tap or nothing else is shown, else in the picture as it looks, and paints it on the layer (`planFill` and `planSymmetricFill` are given the `PixelSource` to look in, and take the pixels they change from the layer). A tap inside an outline then fills that, whichever layer the outline is on. (Tried with an empty layer over an outlined square: the layer alone gives 100% of the page, the picture 7.8%, the square's inside.) In a plain drawing it changes only where an empty place of a see-through layer is tapped, which floods the page today.
- *The eraser* adds no layer, since there is nothing on an empty one. It takes the topmost item where painting would, and is disabled where it can't, until something has been painted; if it is in hand as that comes about, the pencil is taken, as for a tool Child Mode lacks. So a child rubs out what it drew, and not, unseen, what lies in groups or under clips.
- *What else goes to the active layer* (all of it works there today) asks the same place. A paste of what was copied here goes where a press would paint, on a layer added for it if need be; an image from outside comes on a layer of its own on top of everything. Ctrl/Cmd+T and the Move tool take, like the eraser, only a layer that is there, and else do nothing. So no group is moved there, and nothing lands on a mask.

The place (`paintPlace(layers, activeId)` in `layer-tree.ts`) is asked for **at each press or command**, not on entering. So opening Child Mode records nothing, and it holds after undo, redo and a reload, whatever they made active, without a step that would end Redo. An `add-layer` entry only ever adds an empty layer, so Child Mode's Undo and Redo go past it as they do past `selection` steps (`_nextStep`), and no press of theirs seems dead. On leaving, the layer that was active before the first such change is active again, if it is still there (as with symmetry). Clear leaves one blank layer, as now (made from the lowest pixel layer, plain and at the top level), and Undo brings the structure back.

## 2. Where it is

### 2.1 The layers panel

One command table (`LAYER_COMMANDS` in a new `layer-commands.ts`, after the model of `SELECTION_COMMANDS`: label, keys, when it is possible and what is said when not) feeds the context menu, the ⋯ menu, the buttons and the shortcuts, so they can't differ.

**Rows**, top to bottom as now: indentation, eye, picture, mask's picture, name, lock, up/down. A group has a ▸/▾ button and a folder instead of a picture; an adjustment its icon, a button that opens and closes its editor. A clipped row has a ↴ before its picture and is set in 10 px. A mask turned off is crossed out. Rows of a drawing without structure look as they do today, but for the ↴ button in the active one.

**Width.** In the sidebar's 200 px a name has 36 px today ("Layer 12" is cut off), so there is no room for a second picture. When a drawing first holds a group, a clipped layer, a mask or an adjustment, the sidebar becomes 256 px and its rows compact, until another document opens. Everything gives way to **the name**, by which people find a layer:
- pictures are 32 × 24 instead of 48 × 36;
- lock and up/down are in the active row only, beside its blend mode and its opacity; any other locked layer has a small lock on its picture's corner;
- indentation is 12 px a level for two levels, then 4 for each further one.

So the name of a clipped layer with a mask has 78 px two groups deep, 70 four deep and 46 ten deep, with the list's scrollbar (mocked in the app; in today's rows it would have none), and one that is cut off is whole in its tooltip. Rows are 45 px high instead of 61: at 1366 × 650 the list shows an active layer with its mask's buttons and four more. The phone's sheet keeps today's pictures and buttons, which leave that name 102 px at 390 and 72 at 360.

**The active row** has, as now, blend mode and opacity, plus the ↴ button beside the mode; with a mask, a row of its buttons (§1.3). Buttons that switch have `aria-pressed`; all have names and tooltips with their keys.

**The bar below** has six icon buttons: Add, Group, Mask, Adjustment ▾, Delete, ⋯ (names in tooltip and `aria-label`; on the phone also below the icon). ⋯ and the context menu: Duplicate, Group / Ungroup, Clip / Release, Add mask, Add mask that hides, Select from mask, then as now Merge down (or Merge group, Merge clipped layers), Merge visible, Flatten image, Select pixels.

**Marking several.** On the desktop Ctrl/Cmd+click on a row marks it besides the active one, Shift+click marks up to it, a plain click ends it. (On a picture, Ctrl/Cmd+click selects pixels, as now.) On touch, *Select layers* in ⋯ turns the bar into Group, Merge, Duplicate, Delete, Done, and taps on rows mark them. Marks live in the panel, aren't stored, and only these commands and dragging heed them; tools work on the active layer alone.

**Dragging.** The line shows where the row will go, indented to the level it will have. At the bottom end of a group, where both "last in the group" and "below the group" are possible, the pointer's horizontal place decides: left of the picture of the row above means outside, and every 12 px further left one more group out. Dropping on the middle half of a group's row puts it in, at the top; a closed group opens after 600 ms over it. A group can't go into itself. Near the list's ends it scrolls.
- By touch a row is dragged at once, as now, while the whole list fits. Where it has to scroll, a swipe scrolls it (it can't today: rows have `touch-action: none`) and holding a row for 300 ms picks it up, with a small lift and, where there is one, a vibration. From then on a `touchmove` listener that isn't passive prevents the default; without it a vertical move after the hold ends in `pointercancel` and scrolls (tried: 144 px, with it 0). If the browser takes the touch away all the same, the row goes back. By touch a `contextmenu` is only prevented and opens nothing, since a long press is a hold here; ⋯ has everything that is in it.
- **Up and down buttons** go through the list row by row, into open groups and out again, so everything a drag can do has a way by keyboard and screen reader. The spoken status says where it went ("Layer 3, now in Group 1").

**Names for screen readers.** The list is a `list`, each row an item whose name is a button (`aria-current` on the active one; until now a layer couldn't be chosen by keyboard), with hidden text for "in Group 1", "clipped to Layer 2", "mask being edited". Group toggles carry `aria-expanded`.

### 2.2 The adjustment editor

`adjustment-editor` is a box beside the sidebar, over the top right corner of the canvas: 264 px wide, as high as it needs to be and at most as high as the canvas. (In the panel it wouldn't fit: at 1366 × 650 list and editor would share 316 px, and curves need 362.) The list keeps its place and its height.
- It shows the active adjustment. ✕, Escape with the focus in it, or the icon in the adjustment's row closes it, and it then stays closed until that icon is pressed (`aria-expanded`) or an adjustment is added. With another kind of layer active it isn't there. Opened by key it takes the focus, and gives it back to the icon.
- Painting, panning and zooming go on beside it, so the mask can be painted and the sliders moved by turns. `drawing-app` tells `drawing-canvas` how much of it is covered, and the chip stays clear of that.
- Number fields stand beside the sliders. The curve's field is 246 px wide and 240 high, or as low as 112 where the canvas is low; the histogram of Levels 160, or as low as 80. Colour balance shows one tone at a time, midtones first: *Shadows*, *Midtones*, *Highlights* are where Curves has its channels, then come its three sliders and *Keep brightness*. (All kinds were mocked in the app and none scrolls: by mouse they are 112 to 362 px high; by touch, with fields of 36 px, Colour balance takes 274 of the 292 there are at 844 × 390, and the curve is 142 high there, the histogram 98.) A press in the curve's field adds a point, a drag moves it, dragging it out or Delete removes it, and points are focusable (arrow keys move by 1, with Shift by 10; hit area 24 px, by touch 44).

**On the phone, upright,** choosing or adding an adjustment turns the layers sheet into the editor alone: a bar with ‹ Layers, the name, Compare, Reset, then the fields, at most 45% of the height (380 px at 390 × 844, 230 of them the curve), without the dark backdrop, so the drawing above it is seen as it changes. A tap on the drawing closes it and paints nothing (`markDismissingPress`). **On its side** (up to 500 px high, where the dialogs change too) 45% would be too little: there it is the box, at the right edge above the toolbar (at 667 × 375 with a curve 160 px high), and behaves as on the desktop.

### 2.3 Mask paint

In the bar (and on the phone in the tool's sheet) *Hide*, *Show* and the slider take the colour controls' place while a mask is edited, for every tool that has them; they are narrower, so the bar keeps to one row from 1024 px.

### 2.4 Shortcuts

`Ctrl/Cmd+G`, `+Shift+G`, `+Alt+G`, `+E`, `+J`, and `Shift+M`. None is used by the app today (taken: Ctrl+A C D S T V X Y Z 0 + −, Ctrl+Shift+A E Z, Shift+D H I L R V, letters for tools), and pages may take them from the browser. `Ctrl+Alt+G` is read by `e.code`, since a Mac types © with it. They do nothing in Child Mode, mid-gesture, on a repeat, or read-only, as the image commands. Every command that changes the stack first finishes what is under way (`finishWork`) and, where it reads the selection or the active layer, waits for a selection being worked out (`whenSettled`), as the layer and selection commands do now.

## 3. Design

### 3.1 The model

```ts
interface LayerBase { id: string; name: string; visible: boolean; opacity: number;
  parent?: string;          // the group it is in; absent at the top level
  clipped?: boolean; mask?: LayerMask }
interface PixelLayer extends LayerBase { kind?: undefined; blendMode: BlendMode; alphaLocked: boolean; canvas: HTMLCanvasElement }
interface GroupLayer extends LayerBase { kind: 'group'; blendMode: BlendMode | 'pass-through'; closed?: boolean }
interface AdjustmentLayer extends LayerBase { kind: 'adjustment'; blendMode: BlendMode; adjustment: Adjustment }
type Layer = PixelLayer | GroupLayer | AdjustmentLayer;
interface LayerMask { mask: Mask; outside: 0 | 255; enabled: boolean; linked: boolean }
interface Adjustment { type: AdjustmentType; settings: … }   // immutable; replaced, never written to
```

- `DrawingState.layers` stays one array, bottom first. **A group stands directly above the last thing in it, and what is in it is contiguous below it.** So a plain drawing is the array it is today, "above" and "below" keep their meaning, and it is Photoshop's own order.
- A union, so the compiler finds every place that takes for granted that a layer has a canvas (`tsc` covers `tests/` too); `kind` is absent on pixel layers, so tests, stored records and snapshots without it stay valid. `LayerSnapshot` follows the same split (`imageData` on pixel layers only).
- `src/engine/layer-tree.ts` (pure): `stackTree(layers)` (nested items, each with its run of clipped ones), `baseOf` (where there is none, `clipped` counts as not set), `isShown(layer)` (with its groups and base), `descendants`, `placeAt`, the one function every reordering uses (it keeps the array contiguous and applies §1.2's rules), `flatLayers`, and `repairStack`: an unknown parent becomes the top level, a cycle is cut, strays move to just below their group; **no layer is ever dropped**. It runs on load and does nothing to a sound stack.
- `flatLayers(layers)`: the pixel layers in order where that is all there is to the picture: every *shown* layer is a pixel layer in Normal, without an enabled mask and unclipped, inside groups that are Pass through (or Normal) at 100% without mask. Without groups it is the `layers` array itself; with them, an array of the shown ones. Otherwise null.
- **Trees, and the flat list of a drawing with groups, are kept by array** (`WeakMap`): `_layerStacks` flattens everything anew for another array (112 ms with six 4096² layers), so a pan or a stroke must get the same list each time. That asks for a rule: where a layer's place, clipping, visibility, opacity or mode changes, or a mask comes, goes or is turned off or on, `layers` is a new array before the next draw. Commands do that already; undo, which writes into the layers, does it from now on (§3.6). (What a mask holds may change in place, as pixels do: the signature in §3.3 sees that.)

### 3.2 What a stack looks like

This is the definition. Colours are sRGB bytes as everywhere in the app; D is an RGBA surface, see-through at first; items are taken bottom to top.

```
list(items, D):  for each shown item, with coverage m (its enabled mask, else 1) and opacity w:
  adjustment:              D.rgb = mix(D.rgb, B(mode, D.rgb, f(D.rgb)), w·m)      alpha stays
  pass-through group with nothing clipped to it and not clipped:
        w = 1 and m = 1:   list(children, D)
        else:              C = copy of D;  list(children, C);  D = D·(1−w·m) + C·w·m      (premultiplied)
  anything else:           S = its pixels, or list(children, empty);  S = S·m
        for each shown layer clipped to it, with its own m', w':
          adjustment:      as above, on S
          else:            T = its pixels or list(children, empty);  T = T·m'
                           S.rgb = mix(S.rgb, B(mode', S.rgb, T.rgb), T.a·w')     alpha of S stays
        D = S over D with mode and w                                               (W3C compositing)
picture = list(top level, see-through);  then laid on white, on the checkerboard, or on nothing
```

`B` is the W3C blend formula, on straight colour.

- **The picture is made on nothing and laid on its background afterwards**, so the checkerboard or an export's white never takes part in a blend. Today a non-normal layer over see-through parts blends with the checkerboard on screen and with white in the export; both give way to Photoshop's rule: over nothing, a colour is itself. This is the one thing that looks different in stored drawings, and only for blend modes over see-through areas; over anything opaque, paper above all, nothing changes.
- **Canvas operations where they are exact, pixel loops where they aren't.** Plain layers, isolated groups: `drawImage` with mode and alpha. Masks: `destination-in`. Clipped in Normal: `source-atop`, which leaves alpha alone (measured difference 0). Clipped in another mode: canvases can't (Multiply then `destination-in` puts the alpha of half-transparent pixels, every antialiased edge, off by up to 64), so `blendKeepingAlpha`, which alpha lock already uses; `blend-math.ts` gains the modes layers have and brushes don't. Pass-through with opacity or mask: `destination-out`, then `lighter`: within 2 of the exact mix, and exactly C where w·m is 1. Adjustments: loops on straight bytes; the way there and back through `getImageData` loses nothing (measured), so a neutral one changes no pixel.
- **Why the plain path may stay.** Normal layers laid one by one on a background, or first together and then on it, agree by associativity: measured difference 0 with an opaque layer at the bottom, up to 3 of 255 on random half-transparent noise without one, which is what `_layerStacks` accepts today.
- **Against Photoshop**: groups, clipping, masks and layer modes follow its defaults. Different: Soft light (W3C's formula, as now), the inner formulas of Brightness/contrast and Colour balance (Photoshop's aren't published), and 8 bits throughout.

**The adjustments** (`src/engine/adjustments.ts`, pure): a registry `Record<AdjustmentType, AdjustmentKind>` with `label`, `neutral`, `normalize(stored)`, `reach(settings)` and `compile(settings)` → `(rgba: Uint8ClampedArray) => void`, cached per settings object.
- `c` clips to 0…1. *Levels*: `c((v − black) / (white − black)) ^ (1/gamma)`, then to the output range; clipped before the power, or a value below black would have none, and white is kept at least 1 above black. *Curves*: natural cubic spline through the points, clipped, level beyond the ends. Both: channel first, then RGB. *Brightness/contrast*: GIMP's: with b = brightness/200 and c = contrast/100, `b < 0 ? v(1+b) : v+(1−v)b`, then `(v−½)·tan((c+1)π/4)+½`. *Invert*: `255−v`. All are three tables of 256 bytes.
- *Hue/saturation*, on HSL's hue, S and L of a pixel: turn the hue; then saturation, which leaves a pixel with S = 0 as it is (a grey has no colour to strengthen, and the formula would divide by 0): for `s > 0` `v + (v−L)·k` with `k = 1/(s+S ≥ 1 ? S : 1−s) − 1`, for `s < 0` `L + (v−L)(1+s)`; then lightness `l < 0 ? v(1+l) : v+(1−v)l`. Colorize makes HSL(hue, s, L) instead. *Colour balance*: GIMP's: each channel gets shadows·`c((⅓−v)/¼+½)`, midtones·`c((v−⅓)/¼+½)·c((⅔−v)/¼+½)` and highlights·`c((v−⅔)/¼+½)`, times 0.7, as tables; *Keep brightness* then gives the pixel its old L. These two go pixel by pixel, with a direct-mapped memo of 16384 colours where it pays (hue/saturation). Every channel is clipped before it is stored. (Hue/saturation, levels and brightness/contrast were run as written here over all greys and 200,000 colours, sliders at their ends, middle and neutral: every result is a number, hue and saturation move no grey, neutral settings change nothing.)
- **Where live filters will plug in**: `reach` is how many pixels around it a pixel depends on: 0 for all of these, and asserted. `adjust()` in the renderer is the only place that runs one; `grown(rect, layerId)` in `layer-tree.ts` is the only place that says how far a change below spreads, and returns `rect` today; and `list` already takes the rectangle to make as an argument, so an item can ask for a larger one below itself. A blur is then an entry in the registry with a reach, plus the tests.

### 3.3 Drawing it

`src/engine/stack-renderer.ts`: `renderStack(target, layers, rect, source, scale = 1)` puts the picture of `rect` on `target`. It works in tiles of 512², each made on scratch canvases from a small pool (one per open isolation; `mixed` needs 3), so its memory doesn't depend on the document.
- `source` answers for each layer: its picture at that scale (its canvas, or a reduced copy), its mask's coverage of a rectangle, and what is live in either (§3.5). By default that is its canvas and `Mask`, and nothing live.
- A mask's tile is 0 (skip the layer in this tile), 255 (nothing to do) or bytes, which go through one small canvas. **No mask ever has a document-size canvas for showing it.**
- Pixels are only read from a scratch canvas by way of one 512² `willReadFrequently` canvas, never from a layer or the picture. Reading a canvas makes a browser move all of it off the GPU; so a stack with adjustments costs one 1 MB readback per tile and adjustment, on a GPU too.
- Scratch canvases are 513², and a document of at most 512² is made in two halves, because Chromium rounds a canvas drawn whole otherwise than a part of it. With that, 30 overlapping regions redone one by one gave exactly the full picture for twelve kinds of stack on documents of 64², 300², 512² and 1000², on an accelerated canvas too (1000²); without it, single levels were off with opacity and in groups.
- `stackCost(layers, rect, scale)` walks the same tree without drawing: how many megapixels `renderStack` would draw (every draw counts its area, three times if it resamples: 5 ms a megapixel against 1.6) and how many it would send through loops.

`src/components/stack-view.ts` (a class with a host interface, like `SymmetryOverlay`) keeps **the picture**: a document-size canvas of the stack, see-through, and which of its 512² tiles are out of date. `_composite` becomes: `_flat()` → today's code, on that array (an active layer that isn't in it counts as above all, so there is one flattened copy below it); else checkerboard, `stackView.draw(ctx)`, float outside the page, border. So pan and zoom are one `drawImage`. The first use frees `_layerStacks`, `_baseCache` and `_tintPreviewCanvas` (up to three document-size canvases) and makes one; going back to today's code frees the picture.
- **`_flat()` is what everything in `drawing-canvas.ts` asks**: `flatLayers(layers)`, but null in two more cases, as today's code takes whatever is live for the active layer's own pixels:
  - *while a mask is being painted on* (`_target()`, §3.4), turned off or not: grey strokes would flash on the drawing, and a paste meant for the mask would be exported on the layer;
  - *with a group active, from the first frame that needs the picture until another item is made active*: a move or transform of it, a step of its opacity. No layer's canvas is touched before the release (§3.5), so today's code would show, sample and export a group being moved where it was. And going back flattens every layer anew (some 150 ms with eight of 4096²), after a release, Escape or Undo as well as whenever the slider touches 100%, for a path that is there for strokes, which a group never gets. Choosing another layer does that anyway, today too, and with it the picture goes. Only choosing a group makes no picture.
- **What is out of date is found, not reported**: at each draw it compares a signature it kept of every layer (order, parent, kind, clipped, shown, mode, opacity, settings, canvas, revision, `Mask`; copied values, since undo changes layers in place). Same revision: nothing. Another: the regions `getEditsSince` knows, else all. Another `Mask`: the tiles that aren't the same object. Anything else: all. What a gesture has just committed is in the picture already (§3.5, *Release*).
- **What a frame may cost.** Drawing is counted, loops are timed. On a GPU the time a draw takes in JavaScript says nothing, since it is only queued: on the emulated one 32 megapixels a frame took the script 0 ms and the frame 150. So a frame may hold **16 megapixels of drawing** (26 ms without a GPU; a sixth of what a step of the opacity slider draws today with six 4096² layers), or **24 ms of loops**, by the milliseconds per megapixel the last ones took, or shares of both that add up to one. The time of a loop includes the readback before it, which waits for all that is still queued, so it is true on a GPU too.
- If bringing the visible tiles up to date fits that, a draw does it, as always for a document of 1000² with ten layers and no loops. For a single change outside a drag (undo, a fill, an eye pressed) four times as much counts as fitting: a tenth of a second after a press disturbs less than a picture that goes soft and sharp again. Otherwise (a slider's or float's drag on a large document, the first draw) it shows **the reduced picture**: the same renderer at 1/2, 1/4, 1/8…, the finest that fits, never coarser than half the view's own resolution. For it, it keeps reduced copies of layers and masks, and the picture of everything below the lowest top-level item that changes, so a drag redoes only that item and what is above. (The first such frame also makes the copies: 5.5 ms for a 4096² layer. The same cap keeps them to some 64 MB together.)
- **One picture per drag.** A drag (of a slider, a layer, a float or its handles) that has needed the reduced picture once keeps it until it is let go, so the display never goes back and forth; a float at rest is in the full one. A stroke is never the reason to leave the full one, whatever a frame of it costs: a brush is at most 150 px wide, so a frame's region is seldom over 400², and even a swipe of 1000 px within one frame takes 44 ms in `mixed`. (Many symmetric copies or wide scatter cost more, and nothing else changes.)
- **The full picture follows in slices**, one an animation frame, none while a pointer is down: first the reduced picture once more at the view's resolution if it was coarser, then the full one, 256² at a time, visible tiles first. It takes over once what is visible is done; the reduced one and its copies go 2 s after. A slice starts at 4 megapixels, doubles up to 16 while frames come within 20 ms of each other, halves when one takes over 34, and holds at most 8 ms of loops. (On the emulated GPU 160 megapixels queued by a clock that said "under 8 ms" went out in one go and held a frame up for 733 ms; in such slices the longest took 117, and all was done in 1300.)
- So at rest the screen shows the document's own pixels at every zoom, those an export has; during such a drag, only the order of reducing and blending differs.

| 4096², ms | plain, 10 layers | mixed |
|---|---|---|
| a stroke's region redone, 120² / 200² / 400² / 800² | 0.3 / 0.6 / 2.5 / 12 | 1.5 / 3.4 / 13 / 54 |
| the whole frame with a 200² region | 3.3 | 7.1 |
| the picture made anew, in slices | 275 | 1500 |
| *today, six layers: stroke frame* | *7.5* | *10 with one Multiply layer* |
| *today, six layers: a step of the opacity slider* | *112* | *83* |
| the reduced picture at 1024²: opacity with four layers above / a curve on top / a clipped Multiply above | 12 | 14 / 33 |
| the same, a group of eight layers moved / turned: as one image (§3.5) | 7 / 8 | |
| the same, layer by layer / with a mask each | 46 / 54 | 151 |

Loops, per megapixel: tables 9–14 ms, hue/saturation 31 on a painting (noise: 72), a mask's bytes 11, a clipped Multiply 34. On the accelerated canvas a stroke over ten plain 4096² layers takes the same 17 ms a frame, the screen's own, by the picture and by today's code, and 33 against 50 in the frame after a commit has read its layer.

**Who else uses it**

| | where `_flat()` is null |
|---|---|
| `renderFlattened`, `saveCanvas`, `exportImage` | the picture, brought up to date, on the background; with `leaveOut`, `renderStack` without those; with `maxSide` (and for the canvas size dialog, whose thumbnail is 512 wide), the picture reduced |
| project thumbnail | as now, a small copy of the display (`_renderThumbnail`), whichever picture that shows. An autosave comes 500 ms after a change and mustn't bring the picture up to date in one go: 1500 ms for `mixed`. While a mask is shown alone it is `drawReduced`, or the project list would show the drawing as its mask |
| the export dialog's `layers` | visible top-level pixel layers with nothing clipped to them, plus the rest under their names; only such a pixel layer can be the "paper" left out |
| eyedropper on all layers, loupe | `renderStack` of the 11 × 11 pixels under the pointer, on white, each time (under 1.5 ms). No sampling buffer, and nothing else is brought up to date |
| wand on all layers (`flattenedPixels`), Child Mode's bucket | a `PixelSource` over `renderStack`, read in the slices they run in now |
| navigator, `symmetry-preview` | `stackView.drawReduced(ctx, w, h)`, from whichever picture is up to date, else made at that size from reduced copies; the drawing also while a mask is shown alone |
| merge down, merge group, merge visible, flatten, Select pixels of a group | `renderStack` of just those layers |
| thumbnails | a pixel layer's own pixels as now; a mask's from 48 × 36 look-ups in the `Mask`; groups and adjustments have icons |
| histogram of the editor | `renderStack` below the adjustment at most 256² large, on opening and 250 ms after a change |

Where it isn't null, each of them keeps the code it has.

### 3.4 A mask that is painted on

**`Mask` is right as it is**, as the thing layers, history and storage hold: immutable, so undo is a pointer; tiled, so a stroke replaces a few of 256 tiles and the rest is shared; its facts are cached per tile. (A 4096² mask takes 0 bytes when plain, up to 16 MB, a quarter of a layer, when soft all over.) Two things are missing, and neither belongs in `Mask`:
- *What lies outside.* A `Mask` reads 0 there. A layer mask knows its `outside`, what holds beyond the page: 255 for "shows everything" and "hides what is selected", 0 for "hides everything" and "shows only what is selected". *Invert* turns it over with the rest. It is used where canvas is added, where a moved mask leaves room, and in a PSD ("default colour"). `translateMask` and `transformLayerMask` in new `src/engine/layer-mask.ts` run the existing operations on the inverted mask where it is 255.
- *Something to draw on.* `MaskSurface` (`src/engine/mask-surface.ts`): a document-size canvas with the mask as opaque grey, only while a mask is being edited (made in 68 ms at 4096² with every tile soft, in a few ms usually), one at a time, freed on leaving. All tools draw on it as on any opaque layer, which is why all of them work. `sync(mask)` rewrites the tiles that aren't the same object (after an undo). `take(region)` reads back what a tool changed, makes each pixel `round((0.3 r + 0.59 g + 0.11 b) · a / 255)` (a grey stays exactly itself, a hole is 0), puts colours and holes back as opaque grey, and returns the new `Mask`.

**One paint target.** `DrawingCanvas._target(): { ctx, layer, mask, alphaLocked } | null`: the mask's surface if the state's `editMask` is on (or the layer has no pixels) and there is a mask, else the layer's canvas; null where there is neither. That is where paint goes. Move, Transform and what lifts or copies pixels take a group's mask only with `editMask` on, which is the ring of §1.3; making a group's mask leaves it off. `_getActiveLayerCtx()` returns its `ctx`; the places that take `layer.canvas` or `layer.alphaLocked` for the active layer directly (fill, `fillSelection`, `_eraseSelected`, lifting, `selectLayerPixels` excepted) go through it. `_paint` (`{ stroke, fill }`) gives the colours: the state's, or `maskColor` for both, and the three places that set the stroke colour from a pick set `maskColor` instead, to the brightness by `take`'s formula. The eraser on a mask begins an ordinary Normal stroke in the opposite grey. What is live on a mask that is turned off is where the renderer doesn't look, so nothing on the picture moves. `editMask` and `maskColor` aren't stored: after a reload the pixels are edited. Switching between layer and mask first finishes what is under way (`finishWork`), as changing the layer does, so typed text and floats land on what they were begun on.

"Show mask alone" is today's `_composite` with the surface as the only layer (the navigator and the project's thumbnail go on showing the drawing, §3.3), so strokes, shapes and floats on it preview as they do on any layer.

`_pushDrawHistory` stays the one way to a history entry: with a mask as target it calls `take` on the region, sets `layer.mask` to the new mask, and pushes the same `patch` with `onMask: true` (ImageData in grey). Committing 200² this way costs a readback of the region, as on a layer.

### 3.5 What is live is in the picture

Where `_flat()` is null, everything not yet committed is drawn *in its layer's place*, by the calls that commit it: hidden by masks, clipped, under the layers above. `StackView`'s host says what is live, for any number of layers and for a layer's pixels and mask apart:

```ts
interface LiveContent {
  of(layer: Layer): { pixels?: LivePart; mask?: LivePart } | null;
  whole?: { id: string; matrix: DOMMatrix };  // this item goes by this matrix with all that is in it
}
interface LivePart {
  region: PixelRect[] | null;   // what may differ from the last frame; null: everything
  key: string;                  // the same for the same result
  offset?: Point;               // whole pixels: the layer is read from there (a mask: `outside` where it has nothing)
  replaces?: boolean;           // `draw` starts from nothing (a mask: from `outside`), not from the layer as it is
  draw?(ctx: Ctx2D): void;      // ctx maps document pixels, at the picture's scale; on a mask in opaque grey
}
```

| Gesture | `region` | what is drawn |
|---|---|---|
| Stroke | `takePreviewRegions()` or `takePreviewDelta()` | tint, limit, `paintStroke`, which gets an offset for its target, since its in-memory modes read by absolute position |
| Shape, text, stamp, paste, lifted pixels | its box now and at the last frame | the function that commits it (`drawLimited`, `_drawWholeFloat`), once per change, on a canvas of its box that the tiles take from: cut into tiles its edges come out up to 57 levels off, so 0 to 2. An unmoved lift is `_beforeDrawCanvas` |
| Any of them on a mask | likewise | the same on a copy of the surface's tile, then made into coverage (15 ms per megapixel) |
| Moving layers, masks, a group | everything | an `offset`; **no canvas is touched until release** |
| Transforming a group or a masked layer | everything | each its companion (below) |

**In the reduced picture** shapes, text and floats draw as above, on a context scaled to it (`drawLimited` then makes its canvas at that scale, as `_drawLimitedInView` does for the view). What is moved or transformed as a `whole`, if it is isolated or flat inside and every mask in it goes along, is drawn as *one* image of it, made from the reduced copies when the drag begins; the full picture, once at rest, draws each layer as the commit will. A stroke works in document pixels; it comes here only if it begins before the full picture is ready: its region, rounded out to whole reduced pixels, is made at full size on a scratch, then reduced into the layer's reduced copy (5 to 9 ms a frame for regions of 200² to 800²; a region reduced alone equals that part of the whole: difference 0). A stroke called off reduces the region from the layer again.

**Release.** What the picture shows last is what is committed, so it isn't worked out again. A stroke's `commit` lays its last dabs; the regions stamped since the last frame are redone, and for all the rest the view takes over the layer's new revision (or `Mask`) as shown: committed pixels equal the live ones exactly (difference 0 for five brush operations in three stacks, regions against a full redo). An accelerated canvas rounds a few dozen pixels otherwise, by 1. A shape, text or float is antialiased afresh on the layer, 2 levels off at most (5 in single pixels; a scaled float in up to some fifty pixels by up to 10): with the `key` of the last frame its box stays as shown and is redone quietly in the slices; with another it is out of date like any change. So a pen-up neither pauses nor changes sharpness. After a drag in the reduced picture that one stays until the slices are done. A press that ends without a commit marks what it had touched as out of date.

The preview canvas then has only boxes, handles, guides, and the quarter-strength ghost of what a selection will cut off. Where `_flat()` isn't null shapes, text and floats are shown as today.

**Transforming a masked layer or a group.** `TransformManager` learns to lay *companions*: other images under the same transform by the same code, each from a rectangle of its own on the page (`commitCoverage` does that once, at the end, for one of the float's size; `_getWarp`'s source and cache become a small class, one per image).
- **The box** with the handles is that of the pixels, for a group of all its pixels, hidden layers' too, since they go along (`contentBox`, below). Where there are none (an empty layer, a group of adjustments) it is the box in which the linked masks differ from their `outside`; where that is empty too nothing starts, and the chip says "There is nothing here to transform".
- **The box doesn't cut anything.** A linked mask's companion is all of it: the rectangle in which it differs from `outside` (inverted where that is 255), laid by the same matrix at its own place (as the grey opposite to `outside`, as strongly as the mask differs from it, so its edges run out into `outside`). So a mask made from a 500² selection with one small stroke in it still lets the rest of its area be painted after a turn, a curve masked off on half the page stays off there when its group is nudged, and Transform does what the Move tool does.
- **In perspective** (a single layer) the mask beyond the pixels' box goes on by the same map: a bilinear map taken on a larger rectangle is again one, so it is the same warp with the corners the map gives that rectangle. That holds until the map folds, which is when its Jacobian (linear, so the corners decide) isn't positive any more: the mask's rectangle is taken in towards the pixels' box until it is, and beyond that the mask is `outside`. (Tried on four quads with a mask of 900 × 700 round pixels of 220 × 160: within the pixels' box it agrees with a warp of that box alone within 1, on its rim 3; mild ones took all of the mask along, strong tapers 49% and 7% of the way to its edge.)
- **The mask alone** (being edited, or an adjustment's) is the float itself, with that box, and leaves `outside` behind.
- **For a group nothing is lifted**: each pixel layer and linked mask is a companion, and the commit writes them one by one. The display draws them tile by tile, each from the part of it that the tile maps back to, since a canvas of the box, or of a mask, for each would take too much memory. That is within 2 of the commit, but for single pixels, some 40 in two million, when scaled, and for the rim of a turned layer that reached the page's edge, which gets its exact antialiasing after release. `allowPerspective` is false then. If the page goes while a group is being transformed, only the transform is lost, no pixel: the layers are as they were.

**Where a group's gesture starts and ends** (eight 4096² layers, without a GPU):
- *Its box.* `contentBox(layer)`, kept by canvas and revision, is exact, as what it missed would stay behind. It halves the layer three times, each time laying four samples over each other (`imageSmoothingEnabled` off, drawn at half size, a quarter pixel to either side), so that no pixel is lost however faint, reads the eighth, and then the four edges from strips of 8 px: 50 ms a layer, 0.4 s in all, and only once. (Reading a layer whole, as for a single one today, takes as long, and 64 MB.) It equalled the box read whole for single pixels down to 1 of 255 on 400 pages of any size and for sprays, on the emulated GPU too, and for strong and faint strokes of all thirteen brushes. Halving with smoothing takes 0.26 s, but misses up to 831 pixels of such a stroke.
- *Releasing a move* needs no box. The strips that leave the page are read (as all pixels are, by way of the small canvas of §3.3), and each layer is drawn shifted on a spare canvas that takes its place (`layer.canvas`, as cropping does): 0.17 s in one go. In place, by a copy and back, it would be 0.45; one layer's release takes 0.08 today.
- *✓ on a transform* reads what changes before and after for every layer, the afters from one spare canvas, and then writes the afters into the layers: 0.25 s for eight with a shape of 1000² each, at the very most, all painted over, 1.3 to 1.8 s (0.13 of it the writing). Turning the image takes today's app 1.5 s with those eight.
- *Both are all or nothing.* Everything that can fail for want of memory (strips, befores, afters, masks, the spare canvas) is there before the first layer is touched; so is the new mask of a single layer before its pixels are laid. If it fails, a moved group is back where it was, a transform stays as it is, and the chip says "There isn't enough memory for this". Where work has to end (another layer, Undo, leaving the page) the transform is then called off, which loses no pixel, as none was lifted.

**A save with a float live** stores what its commit would give, as now. On a mask the float has cut its hole in the surface only, `layer.mask` is still the old one; `previewFloatCommit` lays the float on a copy of the surface, `take`s that, and gives `{ layerId, mask, entry }`: this mask goes into the layer's blocks, the entry into history, so the two agree, and the layer's pixels aren't read at all (`getFloatKey` says `onMask`). An unmoved lift stores `layer.mask`. `_floatCommitKey` holds the pixels' revision and the `Mask` itself (numbered in a `WeakMap`), since painting on a mask bumps no revision. A lifted layer with its linked mask gives both, and one `patch` with both.

### 3.6 History

What a build of today could have recorded is recorded as today (a layer added, deleted, reordered or merged at the top level of a flat stack, visibility, opacity, name, mode, lock), so plain drawings make the same entries. New:

| Entry | Holds | For |
|---|---|---|
| `patch` with `onMask` | as `patch`, grey | everything drawn on a mask |
| `patch` with `mask: { before, after }` | also the `LayerMask` before and after | Apply; moving or transforming a layer with its mask |
| `mask` | `layerId`, `LayerMask \| null` before and after | add, delete, invert, move or transform the mask alone: what changes coverage |
| `props` | `layerId`, `{ clipped?, maskEnabled?, maskLinked?, adjustment? }` before and after | clipping, releasing the last of a run, a mask turned off or unlinked (a flag, never the mask), adjustment settings |
| `add-layer` in a group or clipped | as now, the snapshot with its place; `active`, what was active before, where that isn't the layer below | every empty pixel layer added. Its undo and `cancelExternalFloat` both send `active` with `remove-layer`, so Escape on an image pasted with a group active makes the group active again |
| `stack` | order as `{ id, parent, clipped }[]` before and after; snapshots of layers `removed` and `added`, a duplicate only as `{ id, name, copyOf }` (below); active layer before and after | group, ungroup, moving in the list, releasing with others above, adding an adjustment, deleting with structure, every duplicate, every merge that isn't today's |
| `move` | `dx`, `dy`, per layer the strips that left the page, masks before and after | moving a group. Shifting back by whole pixels is exact (measured) and the strips fill the rest, so ten layers of 4096² moved 100 px to one side take 16 MB, not 1.3 GB |
| `several` | `patch` entries, one per layer, each the box of what changed | transforming a group. Ten full layers of 4096² take 1.3 GB, as a crop of them does today, and push out all older steps; accepted, since `MAX_DOCUMENT_PIXELS` bounds both |

**A duplicate's entry holds no pixels.** When it is redone, the layer it was copied from is again exactly as it was then (tried after painting on it and undoing that: no pixel looks different), so redo copies that once more, with its mask and settings. Eight layers of 4096² take 0.35 s, for their canvases; snapshots would take as long again and 512 MB, the whole budget where a browser doesn't tell its memory, and push out all older steps. (A layer made of only the selected pixels has a snapshot, as have the layers that merging makes and that merging and deleting take away, as now.)

Masks before and after share tiles, and `historyCost` counts each tile array once per stack, towards the budget of drawing steps. (Read back from storage, two masks share no tiles, in memory neither: what `serializedHistoryCost` counts, once per `id`, is what they then take, and the oldest steps may go for it.) Any entry may carry `selection`, as now. A slider's drag is one entry, made on `change` from the settings it began with, as `commit-opacity`. A `crop` keeps its shape: its snapshots hold structure and masks too. Undo and redo of structure go to the app as `layer-undo` with `action: 'stack'`; `props` writes into the layer and sends `refresh`, as visibility and opacity do. `_bumpLayerRevisions` (whose `never` check makes the compiler ask for each new type) bumps pixel revisions only where pixels change: not for `mask`, `props` or `onMask`, and for `stack` only layers that come back. If undo takes away a mask being edited, its layer's pixels are edited.

**Undo draws before the app has rendered.** `_replay` composites in the same turn, while the context still has the old array, into whose layers undo may just have written. The tree kept for that array would be wrong, its tiles taken for up to date, and nothing would redo them. So `_onLayerUndo` ends by handing the new context on (`_provider.setValue(this._buildContextValue())`, as `_whenSettled` does). (Tried: without that line the canvas draws two layers after undoing an added one, with it one, and the present tests pass.) `_applyCrop` composites as early, so `_onCropCommit` ends with the same line, or that draw would have the new canvases with the old size and array. (Tried: crops, undone and redone, end in the same document, view and screen as today.) So the picture is never made for the old stack, and a Redo in Child Mode that takes an `add-layer` and the stroke after it in one step finds the layer the stroke is on. A layer that a press or a paste in Child Mode adds is handed on the same way.

### 3.7 Storage

`SerializedLayer` and the snapshots gain optional `kind`, `parent`, `clipped`, `closed`, `adjustment`, `mask`; `imageBlobRef` is there for pixel layers only. A plain drawing's records don't change by a byte.
- **A layer's mask is stored in blocks of 1024²** (`{ outside, enabled, linked, width, height, blocks }`), each a small `Mask` through the existing codec, null where it is all `outside`. A save writes only blocks with a tile that isn't the same object as at the last save and keeps the other references, as unchanged layers keep theirs. (In one piece a much painted 4096² mask is 1.4–1.8 MB and takes 170–410 ms to pack after every stroke; a block is a sixteenth.) The blocks belong to the state record alone (`stateBlobRefs`). Masks in history entries are stored whole and as selections are: packed once per `Mask` (`encodeMask` keeps the result), **a blob for each record** and only the `id` in common, since cleanup deletes the blobs of an entry that leaves the stack without asking who else has them. Masks are immutable, so a save's snapshot of them is a reference. (Moving or transforming a group stores each of its layers whole again, as moving a layer does now.)
- `stateBlobRefs`, `collectBlobRefsFromEntry`, `checkHistoryRecord`, `serializeSnapshot` and `historyCost` learn the new fields; each has a `never` check or gets one.
- **IndexedDB version 11**, a gate without a schema change: a version 10 build would fail on a layer without an image and drop entries it doesn't know. It gets the `VersionError` and messages it already has for that.
- A host's own `StorageBackend` that drops unknown fields would lose structure (§3.8); README already asks for whole records, and names these fields now. `MemoryBackend` stores what it gets.

### 3.8 What can go wrong

| | What happens |
|---|---|
| A project stored by the live app | opens as it is, takes the flat path, and is stored the same |
| The page goes at any moment | as now: state and history are written in one `writeTogether`; structure, masks and pixels are of the same moment, since all are snapshotted in the same turn |
| A mask's block is undecodable, malformed or not in storage (`PixelDecodeError`, `MalformedRecordError`, `StorageNotFoundError`) | that part of the mask is `outside`; the layer's pixels are untouched; a notice says "Part of a layer's mask couldn't be read" |
| Reading a block fails otherwise, `NotReadableError` and the browser's `NotFoundError` included (so not `isCorruptRecord`, which counts them) | it may pass, and the next save would make the loss final: the load fails and never saves over the project, as for a layer's pixels |
| A layer record with neither `kind` nor image (a host's backend dropped the fields) | is skipped, what was in it goes to the top level, and a notice says that groups or adjustments are missing. A stack left without a pixel layer gets an empty one; records of which none can be used fail the load, not start afresh |
| A pixel layer's image can't be read | as now |
| Damaged structure (missing parent, cycle, order) | `repairStack`; every layer stays |
| An adjustment of a kind this build doesn't know, or bad settings | kept as stored and written back; does nothing; its row says "Unknown adjustment". Bad values are normalised |
| An entry that can't be decoded | the existing rule: it goes with everything older (or, to redo, after it) |
| An entry that names a layer or mask that isn't there | does nothing to it; the rest is applied |
| Two tabs, taking over, a stolen lock, updates | nothing new: all of it is in the same two records |
| No memory for a canvas or a read in Duplicate, a merge, Apply or a gesture's release | all of them are made (`allocateLayerCanvas`) before the state or a layer is touched, as `_transformDocument` does: nothing has changed, and a notice, for a gesture the chip, says why |
| No memory for the picture | `allocateLayerCanvas`'s probe fails: the view is drawn from the reduced picture alone (after a group's gesture in an otherwise flat stack, by today's path from the release on), export through `renderStack` on its own canvas or its present error |
| Sizes | `documentSizeError` and `MAX_DOCUMENT_PIXELS` count pixel layers; groups and adjustments have no canvas |

Merge, flatten, apply, delete and clear keep all they replace in their entry. Where the newest entry is larger than the budget it stays, as now.

### 3.9 For hosts and for PSD

The API doesn't change: `exportImage` renders the picture. The model maps to Photoshop's one to one: order and groups to section dividers (`pass`, open or closed), `clipped` to clipping, `mask` with `outside`, `enabled`, `linked` to the mask's default colour, disabled and position flags, the six kinds to `brit`/`CgEd`, `levl`, `curv`, `hue2`, `blnc`, `nvrt`. What those hold beyond ours (hue ranges, vibrance) is the next feature's to keep or bake.

## 4. Left out, and why

- **Fill and gradient layers, layer styles, vector masks, smart objects**: each a feature; gradients come later in the series.
- **Live filters** (blur and so on): their place is §3.2.
- **More adjustments** (vibrance, selective colour, gradient map, posterise, threshold): one registry entry each. Six cover what people use most; the gradient map waits for a gradient editor.
- **Editing hue by colour range; auto levels**: wanted by few, and much UI.
- **Linear dodge ("Add") and other modes canvases lack**: every layer using one would go through pixel loops; PSD import decides whether that is worth it.
- **A red overlay for masks**: "Show mask alone", the ring and the live result do; it can be added in `StackView.draw`.
- **Tools acting on several marked layers** (moving them without a group): group them, `Ctrl/Cmd+G`, and move the group.
- **Perspective on a group, moving selected pixels of all its layers**: rare, and slow.
- **Isolation by "knockout", per-channel blending, 16 bits**: not in an app like this.
- **A WebGL compositor**: faster on large stacks with a GPU, but every layer would be in memory twice, and a second renderer would have to agree with the first, which must exist anyway.

## 5. Work packages

Every package: British English in the texts, tests that fail without the change, `check.sh` green, `CLAUDE.md` (and `README.md` where people see something) updated for what it adds, checked at 1280 × 800 and 390 × 844 touch. After each, a drawing of plain layers makes the same display bytes, history entries and stored records as at the branch's start (but for what §1.6 changes in Child Mode); package 1 adds that test (`tests/plain-stack.test.ts`, and in the browser a scripted session compared with the build before this branch).

### 1. One renderer
*Files*: new `src/engine/layer-tree.ts`, `stack-renderer.ts`, `src/components/stack-view.ts`; `types.ts` (the union), `engine/types.ts` and `blend-math.ts` (modes), `stroke-buffer-pool.ts` (offset), `mask-limit.ts` (`drawLimited` at a scale), `drawing-canvas.ts` (`_composite`, `renderFlattened`, the eyedropper, live strokes, shapes, text, floats, move), `drawing-app.ts` (`_compositeLayers`, `ExportSource`, `_documentThumbnail`, `_onLayerUndo`, `_onCropCommit`), `export-dialog.ts`, `navigator-panel.ts`, `symmetry-preview.ts`, `tools/wand.ts`, `layers-panel.ts` (the longer mode list).
§3.1 to §3.3 and §3.5 without masks' surfaces, companions and adjustment kinds; the renderer handles all of §3.2, adjustments through the registry's interface, and all of `LiveContent`, a mask's part and several layers at once included, though only tests use those yet. Visible: nine blend modes, and any drawing with a blend mode goes through the picture.
*Tests*: the tree (`flatLayers`, `baseOf`, `isShown`, `repairStack` on broken parents, cycles and orders); the renderer against a small reference written straight from §3.2 in floating point, for every item kind, mode, mask, clipping and nesting on random pixels: within 2 per level of nesting, compared premultiplied (the straight colour of a nearly transparent pixel is off by far more through rounding alone), alpha of clipped and adjusted pixels exact; a neutral adjustment changes nothing; pass-through at 100% equals no group; what goes out of date for each kind of change; undo and redo of `clipped`, visibility, mode, opacity and an added layer, through `DrawingCanvas.undo` with the real app, show the right picture in that very turn and make it once; a crop draws only with the new size and array; panning, and a stroke, in a grouped flat drawing rebuild no flattened copy; an autosave and the eyedropper leave what is out of date as it is; a stroke only marks its region; its commit redoes no more than what was stamped since the last frame, a shape's or float's nothing on the spot; cancel restores; the choice between full and reduced picture by `stackCost` at the caps (with a clock that says 0 too), once per drag and never back; slices that grow, shrink and stop for a pointer; a flat stack never makes a picture, and its calls are today's; with a group active in one, its opacity through 100% and back in one drag flattens nothing and keeps one picture.
*Browser*, without a GPU and on the emulated one (the flags are at the top): canvas before and after release at 100% identical for strokes (plain, wet, eraser, Multiply, locked, symmetric, limited; on the GPU within 1), within 2 (5 in single pixels) for shapes, text, stamps, lifted and perspective floats, within 12 in at most a hundred pixels and 2 elsewhere for scaled ones, on a Multiply layer, below others; no change of sharpness at any release at 100%; screen at 100% equals `exportImage` laid on the checkerboard; regions redone equal a full redo; the table of §3.3; dragging a slider at 4096² takes under 33 ms a frame after the first and the full picture follows without a task over 50 ms; a stroke begun while it does shows at once.

### 2. Groups and clipping: operations, history, storage
*Files*: `layer-tree.ts` (`placeAt`), new `src/components/layer-commands.ts` and `src/utils/layer-ops.ts` (pure: layers in, layers and entry out), `types.ts`, `drawing-app.ts`, `drawing-context.ts` (`layerCommand(command, ids?)`, `moveLayers(ids, place)`, `setGroupClosed`), `drawing-canvas.ts` (undo, redo, revisions, messages, paste, `cancelExternalFloat`, crop, Child Mode's press and `_nextStep`), `tools/fill.ts` and `symmetric-fill.ts` (where to look), `app-toolbar.ts` (Child Mode's eraser), `resize-canvas-dialog.ts` (the hint), `layers-panel.ts` (indented rows, the commands in its menus), `history-size.ts`, `storage/types.ts`, `storage-serialization.ts`, `project-service.ts`, `indexeddb-backend.ts` (v11).
§1.1, §1.2, §1.5's list commands, paste, Clear, whole-image commands and all merges, §1.6, `stack` and `props`, §3.7 for **all** fields at once (masks and adjustments too, though nothing makes them yet), so the version rises once; the shortcuts but `Shift+M`. Groups can be made and used by key and menu; rows are indented simply until package 3, and until package 5 Move and Transform do nothing with a group active and say "Choose one layer to move its pixels".
*Tests*: every operation of §1.5 and every rule of §1.2, each undone and redone to identical pixels, order, parents and active layer; the picture is unchanged by grouping neighbours, merging a clipped layer into its base or a base with its run, and merging an isolated group; Merge visible with something hidden in a group at 50%; ungrouping a base and a clipped group; a mark that Merge refuses; a duplicated group undone, redone, stored and redone after a reload, with an entry and a record that hold no pixels, also where its layers were painted on before the undo; a duplicate and each merge with the canvas or snapshot of one layer failing, after which document, history and stored records are as before and the notice shows; which layer is active after deleting; the last pixel layer; releasing the middle of a run, clipping a base that has one; paste with a group active, then Escape, after which the group is active; turning, cropping and growing a drawing with groups, with white where the lowest pixel layer is in a hidden group; Child Mode's press with each kind of active layer, after undo and after reload, its Undo past the added layer and a Redo of layer and stroke in one step, a pinch there, and the layer that is active on leaving; its bucket in an outline on a layer below, in a group, on the added layer itself and with the butterfly, and in a drawing of one layer to the same bytes as before; its eraser with nothing painted yet and after; there, with a group, a hidden, a masked and a plain layer active, a paste, a dropped image, Ctrl/Cmd+T and the Move tool; reload with groups, clipping and history on both sides; a version 10 project opens; blobs of dropped entries go and those of the state and of entries that share a mask's `id` stay, gc and project deletion included; each row of §3.8, a block with `NotReadableError` leaving the stored project untouched; a backend that drops fields; `modified` and `markSaved`.
*Browser*: a drawing made by the live build opened, grouped, undone, reloaded; an older build beside the new one shows its message.

### 3. The layers panel
*Files*: `layers-panel.ts`, with rows in new `layer-row.ts` and dragging in new `layer-drag.ts`; `drawing-app.ts` (width), `utils/focus-editor.ts` if focus needs it.
§2.1 but for masks and adjustments: rows, folding, the ↴ button, the bar, menus, marks, dragging in and out, touch, up and down, names and focus.
*Tests*: drop places for every gap, both levels at a group's end, onto a group, into itself; up and down visit every place and back; marks by click, range and on touch; a list that scrolls and one that doesn't, a hold then a vertical move, a `contextmenu` from touch, a `pointercancel` while a row is held; Escape order (drag, menu, marks, sheet); focus stays on the pressed button; a plain drawing's rows as before but for the bar and the ↴ button; rows compact from the first structure until another document opens, with lock and arrows in the active one and the badge on others.
*Browser*: 40 layers in 6 groups by mouse, keyboard only, and touch at 390 × 844; the name of a clipped layer two groups deep has at least 70 px beside the place of a mask's picture, in the 256 px sidebar with the list's scrollbar (Playwright shows it without its default `--hide-scrollbars`) and on phones 360 and 390 px wide; nothing overflows at 200 and 256 px; screenshots of a plain drawing beside the old build.

### 4. Masks
*Files*: new `src/engine/layer-mask.ts`, `mask-surface.ts`; `drawing-canvas.ts` (`_target`, `_paint`, `take` in `_pushDrawHistory`, live masks, chip), `drawing-app.ts`, `drawing-context.ts` (`editMask`, `maskColor`), `layer-commands.ts`, `layer-row.ts`, `tool-settings.ts` (§2.3), `app-toolbar.ts` (`_clearLabel`; the phone's colour button if it shows there), `selection-controller.ts` (messages), `document-transform.ts` and `_applyCrop`.
§1.3, §3.4, the mask rows of §3.5 and §3.6, "paint that can't be seen", whole-image commands. Until package 5 a layer and its mask move apart: `linked` is stored, its button comes then.
*Tests*: mask from nothing, from a selection, with Alt, and a selection from a mask, with the selection ended and back on undo; each tool on a mask, with a selection, with symmetry; the trash button's name on a layer and on a mask, with a selection and without; a group's ring after choosing it, making its mask, pressing either picture and `Shift+M`, with paint on the mask and another chip each time; the eraser's opposite; colours come back after editing, changing layer, undo, reload and a save in between; a pick from all layers and from this one, with the tool and with Alt, changes only the mask's grey; a save while a mask is shown alone stores a thumbnail of the drawing; `take` keeps greys exact, turns holes and colours into grey, and shares untouched tiles; undo and redo of 50 mask strokes give the very masks; a stroke changes no pixel revision and a save after it writes one block and no layer; turning off and on writes no blob; turning off, inverting, applying (a picture unchanged), deleting; `outside` for each of the four ways to make a mask and for Invert, on growing the canvas, four turns, crop; text and floats on a mask, put away and committed; a save with a float live on a mask, lifted, moved and pasted, then a reload without its commit: mask and history agree, and committing it as saved stores nothing new; a mask that is off in an otherwise plain drawing: a stroke, an unmoved lift, a paste and an export with it leave the picture and the layer's pixels alone; Child Mode; groups and adjustments with masks.
*Browser*: shade inside a masked shape at 4096² with six layers: frames within 3 ms of the same strokes on the layer; before and after release identical; keyboard only (`Shift+M`, `B`, `E`); on the phone: mask from a selection, paint, bring back, turn off, reload; package 3's width of a name with real masks.

### 5. Moving and transforming together
*Files*: `transform-manager.ts` (companions, `allowPerspective`), new `src/utils/content-box.ts`, `drawing-canvas.ts` (move tool by offset, linked masks, groups, `_flat()` during a group's gesture), `types.ts`, `history-size.ts`, `storage-serialization.ts` (`move`, `several`).
§1.5's Move and Transform rows, the rest of §3.5.
*Tests*: a group of plain layers only, in an otherwise plain drawing: a drag and a transform waiting for its ✓ show on the display, in the navigator, to the eyedropper and in an export, which is what the commit then gives (within 2, but for what §3.5 names); neither release, Escape nor Undo flattens layers in that turn; choosing another layer brings today's path back and frees the picture; choosing the group makes none; a layer with its mask, without, the mask alone; a group with a mask: all of it with the folder chosen and right after making the mask, without the mask where that doesn't move along, the mask alone with its picture chosen; a canvas, a read or a mask failing at one layer of a group, for a release and for ✓: every layer's pixels are as they were, nothing is in history, the transform is still there, and called off by another layer or Undo; a mask much larger than the pixels (a stroke in a mask from a 500² selection; "shows everything" with a part hidden beyond the pixels), scaled, turned, in perspective up to where that folds, and then painted on beyond the old box; the same moved by Transform and by the Move tool; a group with a curve masked off on half the page nudged; a group of masked adjustments alone, and one with nothing to transform; moved out over the edge and undone gives every pixel back; a group with nested groups and masks moved, scaled, turned, flipped, each one step, undone exactly; the strips' cost; cancel leaves everything as it was; save, reload and crash in the middle of each; arrow keys; a pinch during the drag.
*Browser*, without a GPU and on the emulated one: `contentBox` equals the box read whole, for single pixels from 1 of 255 on, lines, sprays and strokes of every brush, on pages of any size; preview against commit at 100% for masked and grouped layers, scaled, turned and in perspective (within 2, but for what §3.5 names); dragging a group of eight 4096² layers stays under 20 ms a frame after the first, also turned and with masks, among plain layers and in `mixed`; pressing Ctrl/Cmd+T, letting go of a move and ✓ take what §3.5 says.

### 6. Adjustment layers
*Files*: new `src/engine/adjustments.ts`, `src/components/adjustment-editor.ts`, `curve-editor.ts`; `layer-commands.ts`, `layer-row.ts` (the icon), `layers-panel.ts` (the menu, the phone's sheet), `drawing-canvas.ts` (the chip beside the editor), `drawing-app.ts` (the editor's place, open or closed), `drawing-context.ts` (`setAdjustment(id, settings, done)`).
§1.4, §2.2, the histogram.
*Tests*: each kind against its formula at the ends, the middle and neutral, on greys, black and white too (white paper stays white at every saturation; levels below input black give output black); settings normalised; the memo gives what the formula gives; each tone of Colour balance keeps its values as another is shown; curves with points at the edges, dragged across each other, removed; one drag is one step; painting with one active paints its mask; clipped, in an isolated and in a pass-through group, masked, at 50%, in Luminosity; merge down works it in; an unknown kind survives load and save; the editor opens with an adjustment, stays closed once closed, goes with another kind of layer and in Child Mode, and gives its focus back; a press beside it paints on the mask and leaves it open, a tap beside the phone's sheet closes that and paints nothing.
*Browser*: every slider live at 4096² with six layers (frames under 40 ms); the editor for each kind whole and without scrolling at 1366 × 650, 1024 × 768, 844 × 390, 667 × 375 and 390 × 844, clear of the chip; on the phone the drawing stays visible while a slider moves; the editor by keyboard alone; export equals the screen.

### 7. The whole of it
*Files*: `docs/performance/profile.js` (a `stack` group), `README.md` (a section "Layers"), `CLAUDE.md` (a section "The layer stack" in place of the flat list's), fixes wherever they fall.
A drawing as people make them (paper, line art, clipped shades, a masked photo, groups, two adjustments), made from nothing on desktop, tablet and phone, saved, reloaded, exported, embedded, handed to a second tab. Entering and leaving Child Mode with it. The tables of §3.3 measured on the build, plain drawings against the build before the branch, and the results put into this document as §3.10. Memory of the picture, reduced copies and surfaces after closing, switching projects and leaving the page.
*Tests*: one long scripted session with random operations of all kinds (seeded), after each of which undoing all and redoing all gives the same picture, structure and masks, and a reload the same again.
