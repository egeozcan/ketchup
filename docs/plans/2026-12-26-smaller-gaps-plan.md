# The smaller gaps: plan

Five things people miss who come from Procreate, Photoshop, Krita, Clip Studio or Kleki: turning the view, holding a stroke to snap it to a clean shape, perspective guides, a colour wheel with palettes, and stored projects that the browser keeps. With them go the small faults that finished features left behind. They share the canvas, its gestures, its keys and a bar that is nearly full, so §1 says where everything lives before anything else is decided.

Numbers were measured with small Playwright scripts, a prototype of the turned view in a copy of the app, and prototypes of the other parts (the recognition on 32 000 figures that people drew), in headless Chromium, 4 cores, **no GPU** (everything is rasterised on the CPU, so times are for comparing, not for promising). Each is the median of several runs. No other browser could be tried; §8 says what rests on documentation or on judgement.

## 1. Where everything lives

### 1.1 Controls

One set of render functions serves all places of a control, as for symmetry and selections.

| What | Desktop and tablet | Phone | Keys |
|---|---|---|---|
| Turn the view | a second row in the navigator; the hand tool's bar, in place of colour and size, which do nothing there, for a hidden sidebar; two fingers | More → *View*; the hand tool's sheet; two fingers | `4` `5` `6`, Shift+Space+drag |
| Mirror the view | beside it | beside it | `N` |
| That it is turned | the *view badge* on the canvas, top left; a press on it turns it upright | the same, bottom left | `5` |
| Hold to snap | brush panel, below *Stabilizer*: **Hold to snap to a shape** | the same, in the brush's sheet | none |
| Guides | the Symmetry button's panel, now **Guides**: its first section is symmetry, unchanged but for one name (its *Show guides* becomes *Show symmetry lines*), its second *Perspective and grids* | the same two sections in the tool's sheet, each with a small picture of its lines (§4.2) | `Y` symmetry as now, `Shift+Y` guides |
| Colour | the colour button's panel, with the new picker in place of the swatches and the native one | the tool's sheet: a 44 px button with the present colour, then the first 18 swatches of the open palette, which only take the colour, as now; the button opens the picker as a page of the same sheet, where all swatches are, with their order and removal | `O` |
| Palettes | in the colour panel, below the wheel | in the same page | none of their own; on a colour those of §1.3 |
| Storage | project menu: **Storage…** | More, with the project commands | none |

Nothing is added to the bar. "Guides" is shorter than "Symmetry" and keeps the butterfly, its place and all width steps, so the bar stays on one row from 1024 px as it does now; the tooltip and accessible name say "Symmetry and guides". The button is lit while either is on. Existing users find symmetry's tiles first in the panel, where they were.

In **Child Mode** none of this is there: two fingers pinch and pan without turning, the keys do nothing, holding snaps nothing, guides are neither shown nor followed, and the colours stay the row of buttons it is. A child can't get into a state it can't read, and its bar is full.

### 1.2 Three rules

1. **What is drawn lies along the document's axes; what is steered goes by the screen.** Shapes, crops, rectangle selections, text, stamps, boxes of transforms, Shift's constraints, the 15° steps and the guides are the document's: a crop can only be cut along pixels, a selected rectangle keeps hard edges, and the same command gives the same pixels however the paper lies. Panning, the arrow keys, the order of ✓ and ✗, labels, cursors and the wheel are the screen's.
2. **Shift makes the thing regular, from the press on, unless it already had something to say at the press.** Where it has (it adds to a selection, or turns *Follow* round with guides on), it makes regular once it is let go of and pressed again. That is what the select tool does now (`constrain`: a square at once with nothing selected); shapes, hold-to-snap and guides follow it. So for everybody without guides, Shift and then a drag gives a square, a circle or a straight line, as in every other program. With the shape tools and held figures it counts for 150 ms more after it is let go of, on the screen as well, so that key and button needn't be let go of in order.
3. **An upright view takes the path it takes now**: the same canvas calls with the same numbers. A view at a quarter turn, or mirrored but not turned, takes that path too, and its picture is turned whole at the end (§2.7); other angles are a branch beside it, never a generalisation through it.

### 1.3 Gestures and keys

Every new one against what is there. "—" means it had no meaning in that place.

| New | Before | With other things |
|---|---|---|
| Two fingers turn | pinch and pan | the same gesture; turning only begins once it is clearly meant (§2.2). A pinch still takes back what its first finger began, so tap tools, held presses, Alt sampling and a float lifted by the press are as now. Palms: a touch during a pen stroke is ignored as now |
| Space+drag pans, Shift+Space+drag turns | nothing on the canvas; on a button that has the focus it presses that; in text a character, also after a click on Bold | see below the table. macOS uses Ctrl/Cmd+Space, Windows Alt+Space, so neither is taken. Korean and Japanese input methods may take Shift+Space: pressing Space first and Shift after it works, and `4`/`6` do |
| `4` `5` `6` turn left, upright, turn right | — (digits were free) | Krita's keys. By `code` (`Digit4`…), so AZERTY needs no Shift; not with Ctrl/Cmd/Alt (browser tabs), not in text |
| `N` mirrors the view | — (a free letter) | `Shift+H` flips the image, for good; the tooltips of both name the other |
| `O` opens and closes the colour panel (on the phone, the tool's sheet at its colour page) | — | the focus goes to the ring, and back to the editor as `O` or Escape closes it (§5.1). Not in text; Ctrl/Cmd+O stays *Open a file*. Only where the bar has a colour: with the eraser, stamp, select and hand tools, and while a mask is painted, the key isn't taken, as `Y` isn't where symmetry doesn't show |
| `Shift+Y` guides on and off | — | `Y` is symmetry; both may be on. The kind stays chosen while they are off; before any was, it is 1-point. The status says which: "1-point perspective on". With the tools that show guides |
| Holding a stroke still for 0.6 s | — for ordinary brushes; an airbrush sprays on | so it never fires with an airbrush. The hold of the layers list, the phone's context menu and the tap tools aren't strokes, and a system's own long press doesn't follow a drag. Move, select, crop, stamp, text and fill have no hold |
| Second finger while a shape is held | a second finger cancels the stroke | only once something has snapped, and only if the stroke is a finger's; before that it is a pinch as now. It may lift up to 150 ms before the first |
| Shift with a shape tool, before or during the drag; Shift while a stroke is held as a shape | — (shape tools ignore Shift) | square, circle, steps of 15°, by rule 2 also if it was down before the press |
| Shift as a brush stroke, line, rectangle or ellipse begins, guides on | — | that one goes against the *Follow* switch; pressed anew it makes regular (with guides followed: §4.1). Alt at the press samples, as now |
| Escape while a shape is held | cancels nothing of a stroke | puts the stroke back as drawn; then Escape means what it does now |
| Enter, Escape, arrows in *Edit points* (§4.3) | a float, crop, polygon, symmetry centre | only one of these is ever under way: starting any of them ends *Edit points* with what there is, and starting it finishes them (`finishWork`) |
| *Pick from the drawing* waits (§5.1): the next press on the canvas, arrows, Enter, Escape | those of whatever is under way: the caret's arrows, a float's and a crop's Enter and Escape | the pick's, until it has its colour or is called off; what is under way stays as it is. Two fingers, the wheel, Space and the keys of the view move the view meanwhile |
| On a swatch of the colour panel that got the focus other than by a press: Enter or Space takes it, arrows go on, Alt+← → move it, Delete or Backspace removes it, the menu key or Shift+F10 opens its menu | Enter commits a float or crop, or goes into text being typed; arrows move the caret or, with the move tool, the pixels; Delete clears what is selected; Alt+← is *Back* in browsers on Windows and Linux | theirs alone: they end in the panel, also where nothing comes of them. After a *press* on a swatch they go where they go now: Delete clears what is selected, Enter and arrows go on in the text. Alt+Backspace stays *Fill* |
| Ctrl/Cmd+Z in the colour panel, or on the phone's page of it, wherever in there the focus is and whatever brought it, while a line offers to put back a colour that was removed | Undo | puts that colour back, the last one first, and is Undo again once there is none. A field that is typed in keeps it for what was typed. (After a press on a swatch it was the drawing's at first: whoever had just removed one with the mouse lost a stroke instead) |
| On ring and square: arrows, with Shift too, Home, End | — | theirs by key or press, as with every slider of the app now |
| A finger or pen held on a swatch of the colour panel, on the phone of its page (not of the tool's sheet) | — (a tap takes the colour, however slow) | from 300 ms on it is picked up and can be dragged. Let go of where it was (within 8 px) it still takes the colour, and only after 500 ms, what systems count as a long press, opens its menu. By our own timer, since iOS sends no `contextmenu`; Android's is only prevented, as in the layers list. A swipe before that scrolls the panel |
| Browser and system | — | iPadOS: three-finger gestures and the pen's double tap aren't touched. Android: no edge gestures. `touch-action: none` on the canvas already keeps the page from zooming |

**Space.** A mouse click leaves the focus on what was clicked, and Space presses that. Tried in the app as it is: after a click on *Undo*, tapping Space undid another step, and after a click on the pencil, Space and a drag painted. So:

- The app remembers what the last pointer's press left the focus on, up to 0.5 s after it, so that what the app itself moves then (a row that takes the focus along) belongs to the press. For as long as the focus is there Space is the canvas's, also on a button, tick box, slider or list; both its `keydown` and its `keyup` are prevented, so nothing is pressed again, whichever of them a browser clicks on, and a host's page doesn't scroll. Enter still presses a button.
- **Focus that came any other way is the control's**: by Tab or another key, by a screen reader or another aid, by a script, and all of it before the first press. So nothing is out of reach.
- **While text is being typed on the canvas Space is a character**, whatever has been pressed since: it goes back into the text as every other character does, and a press on the canvas sets the caret or ends the text. In fields, dialogs and menus, too, it types or presses as now.
- Otherwise, with Space down, wherever it was pressed in the editor, a press on the canvas pans and never reaches a tool, so Shift and Alt of selection modes, floats and crops don't meet it.
- Space pressed while a press is down does nothing to that press. The window losing the focus lets go of it. So does Cmd as it comes up, by whatever key or pointer event says so: a Mac sends browsers no `keyup` for a key that is let go of while Cmd is down, and every press would pan from then on. If Space is still down, its next repeat brings it back. In Child Mode Space is as it is today.

**A control that got the focus in such another way has its keys**, a swatch those of the table and a button Enter and Space, also while text is being typed: today they go into the text, and Bold can't be pressed by key at all. (With a float or a crop Enter on a button commits that, as now.) After a press everything goes where it goes now, or somebody who has just clicked a colour for his text would lose a line break or a swatch.

Tried with the app's own bar: *hello*, a click on Bold, Space, *world* gives "hello world"; a click on Bold, Tab to Italic and Space turns Italic on, and "!" then goes on in the text; with everything selected Delete on a swatch reached by Tab leaves the drawing alone, on one that was clicked it clears it, as now. A button that a script gave the focus, before any press or 0.7 s after a click on *Undo*, is pressed by Space; a layer's arrow that was clicked, and moved with its row, isn't.

`utils/focus-origin.ts` (`FocusOrigin`, given the editor and what counts as text) has all of it: it marks the keys that are for what has the focus (`isForFocused(e)`, as `markDismissingPress` marks presses), which the panel and `_onKeyDown` ask. At each key it compares `deepActiveElement()` with what the press left; `focusin` won't do, since it doesn't leave a shadow tree in which both the old and the new place are, and so isn't heard by the app for moves within the editor (tried).

Everything a gesture does has a button and a key or a number field: turning (§2.3), points of guides (number fields, §4.3), regular shapes (the shape tools with Shift; the shape need not be held), order and removal of swatches (§5.3). What changes is told in the canvas's status region, and nothing is told by colour alone.

## 2. Turning the view

### 2.1 Behaviour

- The view has an **angle** (−180° to 180°, clockwise) and may be **mirrored**. Neither changes the drawing, makes an undo step, marks it modified or reaches an export, a thumbnail or the time-lapse.
- **Mirroring** flips what is on screen about the middle of the view, at any angle: what leaned right leans left. It is nearly free, since the view is a matrix, and is what painters use to see mistakes.
- The angle is part of the view and goes wherever zoom and position go: it is there again after a reload, and in a `.ketchup` file and a backup, so a restored project looks as it was left. On a screen of another size, where today the whole page is shown instead of the stored position, the whole page is shown at its angle. A project that opens turned shows the badge. New projects, pictures and PSDs open upright, and so does everything in an embedded editor.
- *Zoom to fit* (Ctrl/Cmd+0), the size commands and showing the whole document keep the angle and fit the turned page. **Upright** (`5`, the badge) sets angle 0 and not mirrored about the middle of the view, and leaves zoom alone.
- Turning is refused during a press that draws or drags, in Child Mode and in a tab that is read-only behind its overlay; it is fine with a float, a crop, a polygon or text under way, which turn with the page.

### 2.2 With two fingers

- Turning begins once the fingers have gone **28 CSS px along the circle through them** (its diameter being the least distance they have had in this gesture) and at least 10°: 16° for fingers 200 px apart, 11° at 300 px, 32° at 100 px. People who only pinch turn their fingers by some degrees without meaning to, less in pixels the closer they are; an angle alone would be wrong for one of the two. If the view is neither upright nor at a quarter turn, 10 px and 4° do.
- What was turned until then isn't caught up with, so there is no jump. From there the page follows the fingers, with the point between them under them, and within 5° of upright and of each quarter turn it lies there exactly (and, once they lift, on whole pixels: §2.5). The angle is shown on the badge meanwhile.
- **Two fingers turn the view**, a tick box in More → View and in the hand tool's bar, turns it off on this device; keys and buttons go on working. Default on. Someone who never turns two fingers that far sees no difference.

### 2.3 By mouse, pen and keyboard

- Shift+Space+drag turns about the middle of the view by the angle the pointer goes round it, with the same 5° catches; nearer than 24 px to the middle it waits. Space+drag pans, with any tool. The cursor is a hand or a turning arrow as soon as the keys are down.
- `4` and `6` go to the next multiple of 15°, about the middle of the view. `5` is upright.
- **The navigator's second row** (24 px high): turn left, a number field with the angle ("17°", −180 to 180, whole or tenths), turn right, *Mirror* (`aria-pressed`), *Upright* (`aria-disabled` while it is). With a window at most 500 px high it folds with the rest. With `(pointer: coarse)` the row is 44 px high and has the four buttons at 44 px, which is what a sidebar of 200 px holds; the field is left out there, since the badge says the angle and the hand tool's bar has a field. The hand tool's bar and More → *View* have the same five, at 44 px by touch, with a slider (−179 to 180, as its two ends would else be the same view) in place of the field on the phone, and *Fit*. All three are one element, `view-controls`, which follows the viewport context by itself: neither bar nor toolbar is rendered when the view changes.
- **The badge**: a button, 32 px high (44 by touch), with a needle that points to the page's top and "17°", "Mirrored" or "17°, Mirrored" (whole degrees, but tenths below a half, or a page that is turned would say 0°); name "View turned by 17°. Turn upright". It is there only while turned or mirrored. It takes no press while a pointer is down on the canvas. Where a handle or button of a float, crop, selection or symmetry lies under it, it moves along its side as the chip does (`_placeAlong`, for both). 4.5:1 contrast on its own dark ground.
- Status: "View turned by 15°", "View upright", "View mirrored". No animation, so nothing to reduce.

### 2.4 Tools in a turned view

| Tool | What it does |
|---|---|
| Brush, eraser | the same pixels for the same path on the page. The pen's tilt and barrel are the hand's, on the screen, so they are turned back before the engine gets them (`penOnPage`): `tiltX` and `tiltY` are angles whose tangents make the vector the pen leans by, so (tan `tiltX`, tan `tiltY`), each limited to 89.9° as in the engine, goes through the inverse of `viewLinear`, and the arc tangents of the result are the new angles. Turning the degrees themselves would give another lean (60° in a view at 17°: a dab at −11.4° in place of −17°). `twist` goes less the angle, and mirrored the other way round. A tip's own fixed angle is the page's |
| Shapes, crop, rectangle and ellipse selection | boxes along the document's axes, so on screen they lie as the page does. Rounding to whole pixels is the document's |
| Lasso, polygon, wand, fill, eyedropper | the pixel under the pointer: `floor` of the document point. The eyedropper and its loupe round today, which is half a pixel off; that becomes `floor` too, the one thing to change upright as well |
| Text | runs along the page; caret, selection and box turn with it |
| Stamps, pasted and dropped images | lie upright on the page, so turned on the screen, as on paper; centred where the pointer or the middle of the view is |
| Transform, move | the box turns with the page. Shift keeps to the document's axes and turns the box to 15° of the page |
| Arrow keys | move by whole document pixels along the axis that is nearest to the arrow as seen: → always goes to the right. At exactly 45° the axis clockwise of the arrow. The same for the symmetry centre, "Move outline" and points of guides |
| Rotate and flip *image* | as now, of the document; the angle of the view stays |

### 2.5 The view as one value

`src/utils/view.ts`, pure:

```ts
interface View { zoom: number; panX: number; panY: number; angle: number; mirrored: boolean }
viewLinear(v): Linear             // R(angle)·M, without zoom; exact 0 and ±1 at quarter turns (as `turn` in symmetry.ts)
isUpright(v); isSquare(v)         // angle 0 and not mirrored; a multiple of 90°, mirrored or not
toView(v, p); toDocument(v, p)
applyView(ctx, v)                 // upright: translate(panX, panY), scale(zoom, zoom), as now; else one transform(…)
pageBox(v, w, h)                  // the page's bounding box, relative to its origin, in document pixels
visibleRect(v, viewW, viewH)      // the part of the document's plane the view shows, as a box
turnAbout(v, at, angle); mirrorAbout(v, x); zoomAbout(v, at, zoom)
onPixels(v)                       // { view, dx, dy }: a square view on whole CSS pixels, and what that took off its pan
shownShare(v, w, h, viewW, viewH) // of the page, relative to the most there could be
stepOf(v, key)                    // an arrow key as a document vector
```

`panX, panY` stay **where the document's origin is in the view**, so a view point is `pan + zoom·L·p`. Panning by a distance, zooming about a point and growing the view by half on each side are then the formulas of today at every angle. Turning keeps the document point under `at`. Fitting and centring use `pageBox`, whose corner is 0, 0 when upright, so the sums are the same.

**Whole pixels.** A quarter turn about the middle of the view puts the origin on half pixels whenever the view's width and height differ by an odd number, as they do in a window of 1280×800 (1019×744), and lines of 1 px come out grey. So a turn or mirroring that ends in a square view (by key, button, field, badge or the end of a gesture) rounds the origin with `onPixels`, as do centring, fitting and restoring, and `_resizePan` becomes `_rest`: what rounding took off, kept for as long as the view is the one it was taken off, and put back before the next resize, turn or mirroring. After 4000 turns by 15° the view was where it had begun, to the pixel; without `_rest` it had crept by 2 and 4 px. Panning and zooming round where they do now, at every angle.

`drawing-canvas.ts` holds one `_view`; `_zoom`, `_panX`, `_panY` stay as accessors on it, so that untouched upright code reads as before. `ViewportValue` gets `angle` and `mirrored`. Held presses (`_recordHeld`) keep the whole view of each event.

### 2.6 Everything that takes the view to be upright

Found by going through every use of zoom, pan and the view's size (96 lines in `drawing-canvas.ts` alone). "As upright" means that a square view paints this upright and only the finished picture is turned (§2.7); the other angles need what is said here.

| Place | What happens to it |
|---|---|
| `_composite` | upright as now; a square view paints as upright on a canvas of its own; else `applyView` in place of translate and scale. What it calls takes the view and size being painted from `_painted`, not from the display. Page border and mask tint are drawn in document space as now |
| `_compositeFlat` | nothing for the view: it draws in document space. What of a stroke it redoes comes from `_takeStamped` (§2.7) |
| `_drawCachedBase` | as upright; else any matrix: box of the four corners, whole device pixels apart, phase kept |
| `_drawCheckerboard` | in document space, so it turns with the page |
| `_compositeStack` | as upright; else visible part = `visibleRect`, and the scale given to `StackView.draw` = zoom × device scale, not `getTransform().a`. `_drawWithout` likewise |
| `StackView` | takes a box and a scale. The tiles of a turned view's box are at most twice as many. `update`, the first half of `draw`, says where the picture has changed (§2.7) |
| `_drawFloatInView`, `_drawLayerWithTransformInView` | as upright; else the latter has an affine box already, and the former gets it |
| `_drawLimitedInView` | `inView` uses all four corners |
| Stroke preview, dirty regions, symmetry's copies | document space; §2.7 says what is redrawn |
| Ants: `mask-outline.ts` | `edges` stays; a turned view fills `has` by `classifyTurned` (§2.7). `OutlineView` gets the linear part; `prepareOutline` builds the same cells |
| Ants between ticks: `selection-ants.ts` | CSS `matrix(…)` of the new view after the inverse of the drawn one, in place of translate and scale |
| `mask-shade.ts` | a turned branch that looks up each view pixel's middle |
| Selection's handles, polygon, "Move outline" | document space with the view's matrix. The box and ellipse under way are drawn as paths through it, not as view rectangles; `hitTest…` stay in document space, where distances are the screen's over zoom at any angle |
| Crop overlay, `hitTestCropHandle` | the same; its square handles and its square reach turn with it. The size label is drawn upright, below the lowest corner on screen |
| `TransformManager`, `transform-handles.ts` | `updateViewport(view)`. Handles, rotation handle: document space. `getButtons`: the same candidates and the same tests, with the screen's axes as unit vectors in document space ((1,0) and (0,1) when upright, so the same sums), and reading order by the screen. ✓ and ✗ glyphs are drawn upright and never mirrored |
| Cursors of handles | the handle's direction on screen, to the nearest 45° |
| Labels (size, angle, copies) | upright, beside the pointer |
| Text field and caret | drawn through `applyView`; the hidden textarea, which places an input method's window, goes to the caret's point in the view |
| Brush cursor | nothing: it is a ring of the brush's size, whatever the tip, and at the pointer |
| Stamp cursor | through the view; it also gets the selection's cut (§7) |
| Loupe | its 11×11 pixels are drawn through the view's turn, so they stand as the picture around them does; the middle pixel is the one picked |
| Chip and its `grips` | grips are already view points, from `toView` |
| Symmetry overlay | lines through the view; the centre's handles stay beside the page's edges, wherever those are on screen, and `pointerMove` measures its catches in view pixels |
| `symmetry-preview` (phone), layer thumbnails | the page upright: they show the drawing, not the view |
| Navigator | the picture stays upright and unmirrored, as the fixed point to find one's way by; the frame becomes the view's four corners, with a thick side where the screen's top is. A drag moves the frame with the pointer. `navigator-pan` carries the document point for the middle instead of a pan, and `drawing-canvas.centreOn` does the sums that the panel and `_onNavigatorPan` each did |
| `zoomIn`, `zoomOut`, wheel, navigator's zoom | `zoomAbout` |
| Fit, `minZoom`, `frameDocument`, `centerDocument` | with `pageBox`, angle kept |
| `resetView`, a new document, `showWholeDocument` in Child Mode | upright. `showWholePage()` is the same with the angle kept |
| `_visibleDocumentFraction`, asked last by `restoreViewport` | it takes the page for the box from the origin on, so a page of 800×600 in the middle of a view of 1019×744 counts as 25 % visible at 90° and 2 % at 180°, below the half at which the view is given up. It becomes `shownShare`: the area of the turned page inside the view over that of the same page in the view's middle, which is the most there can be. Upright it is the same number (tried on 100 000 views) |
| `_resizeToFit`, its carry | unchanged (half the change of size), at any angle |
| `restoreViewport` | takes the `View`. Half the change of size is added as now; square views go to whole CSS pixels, others have no grid to be on and keep the fraction. Where it calls `resetView` today (another screen size, too little of the page in view), it calls `showWholePage()` |
| `getViewport`, `setViewport`, `KeptDocument.viewport` | a `View`; set without angle it keeps what there is |
| Playback of held presses | with the view of each event, whole |
| `viewScale` of a stroke | zoom, unchanged: turning doesn't scale |
| `_handleExternalImage`, paste, drop, stamp | centre from `toDocument` |
| Playing, exporting, saving, `isSettled` | don't know the view |

### 2.7 What it costs, and what is redrawn

4096², four layers, a view of 1019×744 CSS pixels, milliseconds a frame, at 1 and 2 device pixels per CSS pixel:

| | upright | 90°, 270° | 180°, mirrored | 17° |
|---|---|---|---|---|
| whole frame, 100 %, flat | 1.6; 35 | 4; 44 | 2; 40 | 22; 67 |
| the same at 300 % | 16; 37 | 17; 43 | 16; 40 | 21; 56 |
| whole frame, 100 %, a layer in Multiply | 0.7; 19 | 1.7; 26 | 1; 22 | 7; 29 |
| **a stroke**, 100 % | as a whole frame | as a whole frame | as a whole frame | **0.2; 0.5** |
| a stroke, whole page in view | 6; 14 | 8; 22 | 6; 18 | **1.9; 1.8** (whole: 20; 47) |
| **a float of 300 px dragged**, 100 % | 1.4; 38 | 2.5; 44 | 1.7; 42 | **7.9; 28** (whole: 17; 63) |
| a float of 1000 px, filling the view | 1.7; 46 | 2.7; 52 | 1.9; 49 | 22; 76 |
| **a pan**, 100 % | as a whole frame | as a whole frame | as a whole frame | **1.5; 3.4** |
| `has` for the ants, 1036×760; 2000×1200 | as now | 4.6; 15 | as 90° | 6.1; 15 |

**Square views** (a quarter turn, mirrored, or both). Drawing the layers themselves at 90° takes the CPU 39 ms a frame in place of 1.6, and 147 in place of 35, since each row of the screen runs across the rows of the layer. So the frame is painted upright, by the code of today, as the view of a canvas of the turned size (`_squareCanvas`; for 90° its pan is `panY, width − panX`), and laid on the display by one draw that moves whole pixels, without smoothing. That is up to 2.5 ms on top of an upright frame, and up to 9 at 2 device pixels, for strokes, floats, moved layers and sliders alike; nothing about them has to be known. And what shows is, to the byte, what an upright view shows: none of its pixels differed, at 1, 1.25, 1.5 and 2 per CSS pixel. The canvas takes as much as the display's bitmap (3 MB; 12 at 2 per CSS pixel) and is freed in any other view. Overlays (`#preview`) are drawn through the matrix.

**Other angles** redraw only what changed, clipped to whole device pixels, for a pixel of the page (which smoothing mixes with its neighbours) and 2 of the device more around it. `_paintTurned` and `turned-frames.ts` find out what that is, or that it is the whole view:

- Null unless the last frame was of the same view, sizes, order, look of the layers and active layer, and where parts would take more than 0.6 of the view.
- *Strokes*: what the dabs since the last frame touched.
- *What floats or is moved* over flat layers (`_float`, a layer moved): its box in the last frame, its box now, and for a lifted part the box it came from. For a moved layer that is its `contentBox`, asked at the first move (42 ms at 4096² the first time, then kept).
- *A change of pixels* (a release, Undo, Redo, a fill): `getEditsSince` the last frame's revision.
- With a picture of the stack, `StackView.update` brings that up to date before anything is drawn and says where it has changed, as it finds out anyway (strokes, floats, shapes, text, stamps, changes of pixels). That is anywhere if it shows another of its pictures than last time (a reduced one, or the full one again), and for a layer, a group or a mask that is moved or transformed as a whole, for which the whole picture is made anew; in a reduced one regions grow by two of its pixels. Beside that only the part of a float beyond the page is added.
- A change that is reported without anything of this being another: whole.
- *Pans*: the origin moves by whole device pixels, the canvas is drawn onto itself shifted, and the uncovered strips are drawn. The carry of the rounding goes into the next move.
- Once nothing has been pressed for 0.3 s, one whole frame evens out what the parts have rounded otherwise.

Whole frames at 17° remain: while turning and pinching, for a slider of opacity or of an adjustment and a float or moved layer that fills the view (as in the table: up to 22 ms, and 1.5 to 2 times upright at 2 device pixels), and when the stack's picture changes for a finer one. All that is on the CPU; a GPU has no trouble with any of it.

The regions of a stroke have three readers: the clip, the copy that a stroke is merged on (`_tintPreviewCanvas`) and the stack's picture, whose `fresh` is also called by whoever draws a part of it between frames. The engine empties `takePreviewRegions` and `takePreviewDelta` as they are read. So only `_takeStamped(reader)` asks it: it puts what it gets on a list for each reader, and each empties its own. A frame that doesn't bring the merged copy up to date leaves its list as it is. A figure laid anew puts its tiles on the first two (§3.4).

Redrawing in parts gave the same pixels as whole, for floats too; at some angles 1 or 2 levels of difference, and in zoomed-out views at 213° up to 44 in nine of ten thousand values, until the whole frame. It has no seams, as the clips are on whole device pixels.

**Before the release and after it** the same thing is in the same place, at every angle: to the byte, between frames that were drawn whole, for what is in the stack's picture (unless a reduced one stood in for it), for a moved layer, and for strokes that are merged on a copy of their layer first (the eraser, brush modes); between frames redrawn in parts within what the paragraph above says. What else is under way over flat layers is laid on the screen by itself and merged only as it is committed, so its edges can be smoothed otherwise, as they are now:

- *Strokes and floats*: the same pixels in a square view at 100 %. At other zooms and angles two pictures are sampled in place of one. Over white a stroke then differs by 1 of 255; over a painted ground a hard one by up to 40 at 130 % upright, today, and by 29 at 17°, the outer edge of an opaque float by 52 and 46.
- *Shapes and text*, which are drawn through the matrix: the same pixels upright at 100 %. At 90° an ellipse differs by up to 67 and text by 108, mirrored by 16 and 8, at 17° by 94 and 192, against 111 and 126 today, upright at 130 %. Each pixel that is clearly painted in one has paint of the other on it or beside it.

*Ants*: above 100 %, each view pixel takes the document pixel under its middle; below, each cell of 2ⁿ pixels goes to the view pixel its middle is in, with n one step finer than upright allows (`floor(log2(1/(zoom·√2)))`), since a cell's diagonal must fit: no view pixel on the page was left without one at 17°, 45° and 90°. That is within the time `_cost` already allows for.

**Upright** nothing changes: same calls, same numbers, checked by `tests/plain-stack.test.ts` and by comparing frames with the build before. **At angles between** the browser's bilinear sampling applies; lines of 1 px at 17° stay unbroken and even.

### 2.8 Storage

`ProjectStateRecord` gets `viewTurn?: { angle: number; mirrored: boolean; panX: number; panY: number }`, written only while turned or mirrored; `zoom, panX, panY` then hold the upright view with the same document point in the middle, so a build before this shows the right place, upright, and drops the field at its next save.

Files and backups hold the state record, view included, and open with it; so they hold `viewTurn` too. `utils/stored-view.ts` makes it (`viewRecord`) and reads it (`viewOfRecord`; `viewTurnOf` by range: angle finite and wrapped, `mirrored` true or false, pan within `MAX_PAN`, or it is left out alone), for storage and for `viewOf` in `normalize-state.ts` alike; `_forHost` drops it beside `zoom` and `panX`; "knows every field of a state" in `ketchup-file.test.ts` and its fixture get it. No line of `needs`, no new version: a build before this rebuilds the record without it and shows the drawing upright.

## 3. Holding a stroke to snap it

### 3.1 Behaviour

- Draw with the brush or the eraser, and at the end **hold still for 0.6 s with the pointer down**. If what was drawn is clearly a line, an arc, a circle or ellipse, a triangle, a rectangle or another figure of straight sides, it becomes that, painted with the same brush. Else nothing happens, and the stroke goes on.
- *Still* is within 4 CSS px for a mouse or pen, 8 for a finger, since the pointer came there. The clock restarts on leaving that circle. The stroke must be at least 40 CSS px long. After a hold that recognised nothing it is asked again only once the pointer has left the circle and stopped anew. A clock that rings late says that the page was busy: it waits another 50 ms, so that moves of the pointer that are waiting behind it come first.
- **It stays exactly as it snapped** until the pointer is further than that radius both from where it had come to rest and from where it was as the stroke snapped (a hand that trembles by 3 px may be 6 from either end of that). Nobody holds quite still, and the hand slips as it lifts: 3 px beside a figure of 100 px radius would be a turn of 1.7°, enough to lift one end of a level side by 6 px. Nothing is laid anew meanwhile either.
- **From there it follows the pointer**, measured from the point where that left the circle, so that nothing jumps: of a line or arc the end, with the start fixed (that end is beside where the pointer rests, although the path is cut where it entered the circle); of a closed one size and turn about its middle. **Shift**, or for a finger's stroke **a second finger**, makes it regular while it is down: lines and chords in steps of 15°, a circle, a square, an equilateral or regular figure in steps of 15°. It stays so for 150 ms after either is let go of, on the screen as well, and a release within that records what is seen: two fingers never lift at the same moment. A Shift that has been down since the press counts as well, unless it freed the stroke from a guide (rule 2). Escape puts the stroke back as drawn and ends it for this stroke. That goes on from there if the pointer never left the circle; else nothing more is drawn until it is let go of, or a line would lead across the drawing from the stroke's end to wherever the figure had been taken.
- **Nearly regular is regular** without any of that, as it snaps and for as long as it is adjusted: lines and the chords of arcs within 2° of level or upright, boxes and ellipses within 6° of the page's axes lie on them; ellipses whose sides differ by less than 10 % are circles, rectangles by less than 7 % squares, and stay so. So someone with only a pen, whose palm may lie on the screen and is ignored, gets there too.
- **On release it is one undo step**, like any stroke. The chip says for 5 s "Snapped to an ellipse" with **As drawn**, which takes that step back and records the stroke as it was drawn instead. Whoever only paused at a corner, and drew on while the line or arc followed, gets all of it: what the pointer did after the hold is a part of the stroke once it has gone 40 px of the screen from there, and nearer it only put the figure right. (Nothing tells the two apart as they happen: the end of a line swings as far when it is aimed.) With a closed figure the stroke was back where it began, so all that follows only put it right, however far it went. The first time ever, it says "…Hold at the end of a stroke to snap it. You can turn this off in the brush's settings.", and stands for 10 s, as that takes longer to read. While held: "Ellipse. Shift makes it a circle" ("A second finger makes…", or only "Ellipse" with a pen). Said to screen readers as well; a short `vibrate(10)` where there is one.
- **On by default**, **Hold to snap to a shape** turns it off on this device. An existing user meets it only by resting for over half a second at the end of something that is a clean figure already, is told what it was, and has *As drawn* and the switch.

### 3.2 With everything else

| | |
|---|---|
| Airbrush brushes | never: holding builds up paint, which is what they are for. The tick box says "(not with airbrushes)" while one is chosen |
| Guided strokes (§4) | never: they are straight already |
| Stabilizer | goes by the pointer's own samples, not the lagging line; the figure isn't stabilised |
| Wet brushes | the figure picks up from the layer as it was before the stroke, like the stroke: the snapshot is kept |
| Symmetry, selection limit, alpha lock, brush modes, eraser, masks | the engine lays the figure as it laid the stroke, with the options of the press |
| Fades, tapers, depletion | go by the length of the new path, as in a stroke of that length |
| Pinch | before anything has snapped, a second finger cancels the stroke as now; after, it is the regular shape. If the first finger lifts first, the figure is recorded as shown and the other does nothing until it lifts |
| A press that waited for a selection to be worked out (`_heldPress`) | the stroke that is played back stays as drawn: nothing of it was on the screen, so resting while it waited says nothing. If the pointer is still down then, the clock starts anew from there |
| Undo, Ctrl/Cmd+Z while held | records the figure and takes it back, as for a stroke |
| Pointer cancelled, tab hidden, editor leaves the page | as for a stroke |
| Strokes of more than 20 000 samples | aren't kept, so don't snap |

### 3.3 Recognition

`engine/shape-recognition.ts`: `recogniseShape(points, viewScale): CleanShape | null`, pure, no randomness, 0.5 ms for 4800 samples. The path is cut where the pointer entered the circle it is held in, and resampled to 96 points.

1. *Line*: ends further apart than 90 % of the length and no point further from the chord than 5 % of it (or 2 CSS px).
2. *Arc*, if it isn't closed: turning one way (net turn at least 80 % of all turn) and nowhere further than 2.5 % of the length from the best circle. One that goes round more than once is closed, however far apart its ends are.
3. *Closed*: the ends nearer than 18 % of the length, and a turn of 220° to 450° in all. What goes past the joint is cut off first, at the two points of the first and the last fifth that are nearest to each other (0.15 of the length lost by it counting as distance).
4. *Ellipse*: from the area's second moments; distance at most 6.5 % of the mean radius on average (root mean square), 15 % at worst.
5. *Straight sides*: corners by Douglas–Peucker at 3.5 % of the length on the closed path, begun at its farthest point; a line fitted to each side without its ends, corners where they meet. It counts with 3 to 8 corners that all turn the same way, each by 29° or more, no side under 7 % of the way round, and sides that are straight: on average within 2.5 % of their own length for 3 or 4, within 1.2 % for more, whose sides a circle's would pass for otherwise. In all the sides may turn by 70° at most, by the middle 70 % of each, and no corner may be further than 6 % of the length from what was drawn: the two curves of an eye or a leaf, a slice of melon and a bar with round ends would become figures whose corners stick out well beyond them. It wins over an ellipse if it fits better by 40 %, with more than four corners by 60 %. Four corners within 12° of right angles are a rectangle; else the sides stay as fitted.

These numbers come from people's hands: 32 000 figures drawn in one stroke for 20 words of Google's web game *Quick, Draw!* (raw strokes, CC BY 4.0), half of them to set the numbers and the other half to try them. They were drawn in a hurry; who holds a stroke to have it snapped takes more care. Of that other half:

| drawn | became | stayed |
|---|---|---|
| line (3032) | 88 % a line, 2 % an arc | 9 % |
| circle (1534) | 85 % an ellipse, 0.3 % straight sides | 15 % |
| square (1130) | 94 % four sides | 6 % |
| triangle (1316) | 78 % a triangle, 2 % four sides | 19 % |
| hexagon, octagon (1763) | 17 % straight sides, 30 % an ellipse, 2 % an arc or a line | 51 % |
| zigzag, squiggle, star, snake, cloud (4192) | 0.2 % anything | 99.8 % |
| mountain, feather, banana, pear, leaf, string bean, river (1966) | 3 % anything | 97 % |
| potato, moon (1146) | 28 % an ellipse, 1 % other | 72 % |
| the first stroke of an eye, leaf, mouth, watermelon (2654) | 17 % an ellipse, 8 % an arc, 7 % a line, 2 % straight sides | 66 % |

So a figure of 5 to 8 sides snaps where its corners are sharp, and else stays or, being nearly round, becomes an ellipse. (Numbers set by synthetic wobble alone had turned a third of the circles and more than half of the potatoes into polygons.) There was no data for arcs; with synthetic wobble of 2, 5 and 9 px on 260 px, 86, 58 and 31 % were found. Of 1000 each of the letters S, 2, 8, e, a and L, spirals, hatching, hearts and random walks none became anything; of flowing curves with little bend 11 % a line and 2 % an arc. Those, and potatoes, are why there is a hold, a message and *As drawn*.

### 3.4 Painting it

- `StampStrokeEngine.relay(path)`: puts buffer, distance, `_prevStamp`, smoother and both random streams back to where `begin()` had them, **with the same seed**, options and layer snapshot, begins a new `trace`, and lays `path`. `begin` is split so that both run the same lines. `freshSeed()` is drawn by the canvas at the press.
- `path` is the figure as points no further than 0.05 px from it (chords of circles by that sagitta, corners exact), and `PathSmoother.addLinear` walks them straight, without its spline and without the stabilizer, and leaves `flush` nothing to finish. Measured: dabs of a circle of radius 1600 are within 0.0498 px of it; two layings are the same bytes.
- Pressure, tilt, twist and time come from the drawn stroke at the same share of its length, without its part inside the hold's circle. A closed figure begins at the point nearest to the stroke's start and goes round the way it was drawn; its last tenth eases to the pressure, tilt and twist it began with, so that there is no step at the joint. Samples without any pressure, as some pens report where they lift, are left out.
- **What is shown anew** goes by the tiles of 128² that a stroke touches, which the engine keeps already (`_dirtyTiles`). `relay` gives those of the figure before and of the new one, joined in rows, 24 rectangles for a diagonal and 36 for a circle, since the two boxes around them are nearly the whole page.
  - In the stack's picture a held figure is the live part that the stroke was, whose `fresh` gives its tiles before and now, with the flag `relaid`, by which its `region` is all of where it is and nothing is added to that. So `StackView` makes anew the blocks of 256² in which it was and is (it goes by blocks for so many rectangles; 2.3 megapixels a laying for a circle whose own tiles are 1.6), nothing adds up the longer somebody adjusts, and the commit settles as that of any stroke. (Not a `key` for each laying, as a shape has: the reduced copies of layers take a stroke in as it is at the document's own size, while what has a key is drawn over them reduced, and would look another as it snaps.)
  - Where a stroke is merged onto a copy of its layer first (the eraser, a layer below 100 %, a brush mode, alpha lock) or is limited, `_compositeFlat` takes the rectangles as it takes those of symmetry's copies. Today it makes only the stroke's present bounds anew, which would leave the stroke as drawn beside the figure. A turned view's clip takes them too. The recorded region is that of the last laying.
  - Tried on circles, diagonals and rectangles in eleven cases: with the rectangles the frame before the release was the one after it, in a stack to the byte. Over flat layers zoomed out some 30 to 130 of 3 million values differed, by up to 7 levels; 39 do between frames at rest and under way already with nothing drawn.
- **Cost**, 4096², four layers, round brush of 20 px, milliseconds; in brackets with the two boxes:

| | circle, radius 1450 | diagonal, 4200 px |
|---|---|---|
| laying it | 50 | 25 |
| showing it over flat layers | 8 | 8 |
| the same with the eraser, a layer at 50 % or a brush mode | 17 (42) | 12 (41) |
| the same with alpha lock and a brush in Multiply | 25 (83) | 16 (82) |
| showing it in a stack with a layer in Multiply | 70 (214) | 40 (216) |
| the same with alpha lock and a brush in Multiply | 73 (254) | 45 (246) |

Other brushes lay 10 000 px in 54 (spray) to 127 ms (charcoal), wet ones in 87, and four-way symmetry takes 2.4 times as long. The kaleidoscope is another matter, as it lays each dab up to 24 times: a circle of radius 1230 with a round brush of 24 px takes 0.8 s with 8 slices and 1.3 with 12 (at 2048² 0.5 and 0.8), one with a wet brush of 200 px and 8 slices 2.4, and one of 500 px 4.7. At 2048² the circle takes 24 ms to lay and 20 to show in a stack.
- **Pace.** Laying and the frame that shows it count together: at most one a frame and never more than a third of the time (the next waits twice what both took), and what took more than 50 ms waits until the pointer has rested for 0.1 s. Between, a thin two-tone line on `#preview` shows the figure at the pointer; it costs next to nothing, and so never sticks under a moving hand. The release lays the final one if that isn't there.
- **In slices** where it is more, or nobody knows yet how much it is: `relay(path, trace, work)` stops after so much work, which is counted in pixels of the dabs, not in ms, since the browser may only note what is drawn and paint it after the script is done; `layOn(work)` goes on. As a figure snaps up to 6 megapixels are laid, about 50 ms without a graphics card, and then a slice a frame that is made larger or smaller to take 25 ms, with the line over the stroke as it was drawn until all is there. A figure that changes meanwhile is begun anew once the hand rests. So with the kaleidoscope no frame of holding or adjusting took more than 80 ms where the snap alone had frozen the page for 0.4 to 4.8 s; the figure is there after 0.7 s at 2048² with 12 slices, and after 1.1 at 4096². A release before that has to lay the rest in one go: with the busy sign of §7 ("Drawing…"), and so do *As drawn* and Escape where the figure took more than 0.1 s.
- **As built**, on that document, all presets of the brush, flat, in a stack, with the eraser, alpha lock and a brush mode, and at 17°: a circle snaps in 6 to 76 ms of laying and 7 to 135 ms of showing, and two seconds of adjusting it ran at 52 to 61 frames a second without a long task, the line at the pointer.
- *Time-lapse*: the trace is the new one, so the film shows the figure's own path growing; `tests/time-lapse-trace.test.ts` gets a case.
- **As drawn**: the canvas keeps the raw samples (with times) of the last snapped stroke (`HoldToSnap.asDrawn`), its options and seed for as long as the message stands: until the next press, step or 5 s (the first time 10). It takes the step back as Undo does and, with those, begins, feeds and commits the stroke through the ordinary path. Nothing else can have come between, or the button is gone. With each preset, stabilised or not, the layer is to the byte what the same press without a hold makes of it.

`components/hold-to-snap.ts` (`HoldToSnap`, host interface like `SymmetryOverlay`) has the clock, samples, grab and pace, and `Regularity`: Shift and second finger with their 150 ms (on the screen by a timer, in a press that is played back by the times of its events); `engine/clean-shape.ts` the figures: `adjusted(shape, grab, to)`, `regular(shape)`, `outline(shape)`, `carriedOn(shape, to)`, `pathAlong(shape, drawn)`, `describeShape(shape)`. The shape tools ask the same `Regularity`, and `regularEnd` (`tools/shapes.ts`) makes their box square, by its longer side, or their line one in steps of 15°. A regular figure with an odd number of sides may stand on a corner or on a side, whichever is nearer.

## 4. Guides

### 4.1 What there is

One of: **1-point, 2-point, 3-point perspective, Grid, Isometric** or off. Symmetry is apart from it: both can be on, and then each copy of a stroke is the mirror image of the guided one.

- *Show lines* and **Follow** are two switches, both on when a guide is first chosen. As the first stroke of this device has followed one, the chip says so once: "Strokes follow the guides. Shift at the start draws freely" (by touch, where there is no Shift, only the first sentence), with **Don't follow**, which turns *Follow* off; or somebody who only wanted a grid to look at wouldn't know why every stroke is level.
- **Following**: a stroke with the brush or eraser goes along one line of the guides from where it began. Its first dab is laid at the press, so a tap makes a dot. Then it waits until the pointer is 8 CSS px away, takes the family of lines nearest to that direction, and from there every sample is put on that line at right angles. It keeps that family to the end, also through the vanishing point.
- Families: 1-point: the horizon's direction, the one across it, and the point. 2-point: both points and the direction across the line through them. 3-point: the points. Grid: its two directions. Isometric: 30°, 90° and 150° to the horizon.
- **Shift at the press** turns following round for that stroke: free with *Follow* on, guided with it off. That is how one draws a figure into a scene without going to the panel.
- *Line tool*: from its start along the nearest family, chosen anew as it moves.
- *Rectangle and ellipse tools*: in perspective, with no plane to choose. The dragged diagonal lies between two neighbouring families as seen from where it began, and those are the figure's sides; an ellipse is the image of the circle in that box. So with two or three points **a drag about level draws on the floor (above the horizon the ceiling), a slanted one on a wall**, and isometric on the top or a side. With one point it is the slant that counts: one like that of the line to the point is on the floor if it is flatter than that line and on the side wall if it is steeper, and one the other way is on the wall that faces you. With the first positions, on a page of 2048×1536 (0° is to the right, clockwise; the opposite direction gives the same):

| begun at | dragged |
|---|---|
| 1-point: 600, 1100, left of the point and below the horizon | 0 to 90° facing wall, to 136° side wall, to 180° floor |
| 1-point: 600, 400, left of it and above | 0 to 34° ceiling, to 90° side wall, to 180° facing wall |
| 1-point, right of it | the mirror image of these |
| 2- and 3-point: 1024, 1100, below | 0 to 11° floor, to 90° wall to point 1, to 169° wall to point 2, to 180° floor |
| 2- and 3-point: 1024, 400, above | 0 to 8° ceiling, to 90° wall to point 2, to 172° wall to point 1, to 180° ceiling |
| Isometric, anywhere | 0 to 30° top, to 90° left side, to 150° right side, to 180° top |

  - The nearer to the horizon, the flatter lies the floor and the fewer directions it has; on the horizon none. Still every figure can be drawn: of 98 000 random boxes on all planes each came from exactly two of its four corners, and from the other two the drag gives another plane.
  - *On a family itself* the figure has no width, and beyond it opens on the next plane. So nothing jumps as a drag crosses a line (corners moved by 0.2 px for a drag of 300 px turned by 0.01°), and no plane is held on to: one that stayed for 3 or 8° would jump by 18 to 430 px after them, and narrow figures on the next plane couldn't be drawn.
  - Nobody has to work it out: the figure shows while it is dragged, and the chip names the plane ("Floor", "Wall to point 1", "Facing wall", "Left side"; the points are numbered as in *Edit points*). Only this name waits, so that it doesn't flicker: within 3° of a family it stays, and screen readers get it once it is the same for 0.5 s. The panel says below *Follow*: "Rectangles: drag level for the floor, slanted for a wall", with one point "…drag along a line to the point for the floor or a side wall, across it for the wall in front".
  - *Begun on a vanishing point* (within 8 CSS px of it) a drag has the plane between the other families: with 1-point the wall that faces you, at whose middle the point is; with two points there is a wall to the other one, with three the plane of the other two.
  - Corners that would lie behind a vanishing point or further off than eight times the page keep the last end that worked.
- Other shapes ignore guides, and Shift is for them what it is without.
- **Shift pressed during the drag of a figure that follows** makes a rectangle or ellipse equal-sided where that has a meaning: where both its directions are the same everywhere, so that a pixel is as long along one as along the other (Grid, Isometric, and with 1-point the wall that faces you). That gives an isometric circle, say. On a plane that runs to a vanishing point a square depends on how deep the scene is, which nobody has said, so there Shift does nothing; nor does it for a line, which lies along its family already. Of one that was freed by Shift at the press, Shift pressed anew makes a square, a circle or steps of 15° as without guides.
- What isn't asked to follow: fill, text, stamps, selections, crop. The lines show with the tools that show symmetry's.

### 4.2 Setting it up

Tiles for the five kinds and *Off* (`aria-pressed`; *Off* keeps the kind for `Shift+Y`), in the panel's second section (44 px on the phone), then by kind X and Y of each point, with 1-point how the horizon leans, and *Edit points*, or *Spacing* (4 to 1024 px) and *Angle* (−45° to 45°, isometric −30° to 30°, after which the lines repeat), and *Show lines* and *Follow*. In the bar's panel Enter in a field applies the number and stays there, as leaving the panel would close it; a panel taller than the window scrolls. A first choice is useful as it is: horizon at 45 % of the page's height, the point in the middle; two points half a page beside the page; the third two and a half pages below; grids begin in the page's corner, with 16 squares along its longer side (4 px each on pages under 64 px).

**On the phone** the sheet covers the drawing, so the section has the small picture that symmetry's has, for the same reason: `symmetry-preview`, beside the settings, with the guides' lines on the drawing (the numbers of points stand below it in the sheet's whole width, as on a phone 360 px wide `-1024` had no room beside it, and *Edit points* and the tick boxes are beside it), made by the same `guideLines` at the picture's scale (never nearer than 4 CSS px there), so that a kind, *Spacing* and *Angle* are seen as they are set. With symmetry on too, both pictures show both, and as symmetry's does it shows the lines with *Show lines* off as well.

### 4.3 Editing the points

- **Edit points** (on the phone it closes the sheet, like "Move centre") shows a handle for each point, numbered 1 to 3, and the horizon as a line with a grip in the middle of the view. Drag a point anywhere; drag the grip to raise the horizon with its points; with 1-point its ends lean it. A press beside the handles pans, two fingers or the wheel zoom, and the lowest zoom here is 2 %, so points far beside the page can be reached. *Done* or Enter keeps, *Cancel* or Escape puts back, *Reset* gives the first positions, for the page as it is now; then the view is what it was before.
- **What is under a press**: each handle takes a finger within 22 px, a mouse or pen within 11. A point goes before the horizon: its ends, and then its grip, move along it until they are clear of the points (as `placeAlong` has it at a side), since with 1-point as first placed the grip would lie on the point, in the middle of the view. Of points the nearest is meant, of two as near the lower number; those out of view are kept apart along its edge. All are `grips()`, so chip and badge keep off them.
- A point out of view has its handle at the view's edge, on the way to it, with an arrow and its distance ("1 ← 5400 px"). Dragging that turns the direction and keeps the distance from the page's middle.
- A press that goes less than 3 px only chooses the handle, for the arrow keys: at the end of a horizon that leans a little, the slightest move would put it straight. What is stored of the view meanwhile is the one from before, so that a reload doesn't open the project at 2 %.
- X and Y of each point are number fields in the panel: that is the way by keyboard, and for exact positions. Arrow keys move the handle used last (Shift 10).
- Like symmetry's settings, guides aren't undo steps.

### 4.4 Geometry

- `engine/guides.ts`, pure: `GuideSettings`, `normalizeGuides`, `firstPlacement(kind, width, height)`, `guideOf(settings)` (a `Guide`: the kind that is on, with its placement; null while they are off), and of a guide `familiesAt(guide, p)` (unit vectors), `chooseFamily`, `onLine`, `planeOf(guide, a, b)` (two families and a name), `quadBetween(guide, plane, a, b, page, equal)`, `mapUnit(quad)` (the projective map of the unit square), `guideLines(guide, look)` (those in a part of the document's plane, parallel ones at least so far apart). What a stroke and a figure do with them is in `components/guide-following.ts`, *Edit points* in `components/guide-points.ts`.

```ts
type Kind = 'one' | 'two' | 'three' | 'grid' | 'isometric';
interface GuideSettings {
  on: boolean; kind: Kind;              // the kind stays chosen while it is off; 'one' at first
  lines: boolean; follow: boolean;
  placed: Partial<Record<Kind, Placement>>;   // each kind keeps its own; absent until it is first chosen
}
interface Placement {
  points: { x: number; y: number }[];   // document pixels: the vanishing points, or a grid's origin
  angle: number;                        // of the horizon with 1-point, of a grid's lines
  spacing: number;
}
```

- **Positions are always numbers.** As a kind is first chosen, by its tile or by `Shift+Y`, `firstPlacement` works them out for the page as it is, and from there they belong to the drawing. A "where it is by default" that is worked out anew for each page (as symmetry's centre has, which is meant to be the middle of whatever page there is) would come loose from the drawing with the first crop, and most people will never move the points.
- **Two points are never the same**, or there would be no direction across the line through them: `normalizeGuides`, through which every drag, typed number, change of the page and stored record goes, puts one that is nearer than 1 px to a point of a lower number (nearer than 0.999, or rounding would never let it be clear) in the first clear place in the range of six: 1, 2 and 3 px to the right of that, then to the left. The third point can take at most two of the three on either side, so one is always clear, and nothing goes round. The horizon is level then.
- Points may be up to 10⁶ px off. A sample put on a line towards one is within 2.3·10⁻¹⁰ px of it (measured over 200 000 pairs), and dabs of a stroke fed so through a stabilizer of 80 ms and the spline within 2·10⁻¹² px: samples on a line stay on it. Within 8 CSS px of a vanishing point its family has the direction of the drag.
- The line is chosen by the canvas before the engine gets a sample, so preview, commit, trace, undo and symmetry have the same stroke. `ShapeType` drawing gets the corners or the flattened ellipse (0.05 px) by `drawGuidedShape`, in both `_renderShapePreview` and `_commitShape`, with the region from its points.
- *Extreme pages*: 16384×64 and the other way round, tested; families are angles, never slopes.
- **Lines on screen** (`GuideOverlay`, beside `SymmetryOverlay`): for each point the rays at a step of 15°, 7.5°, 3.75° and so on, so that 8 to 16 cross the page (which counts as at most 120° wide as seen from the point, or one on the page would have rays only 24 px apart), or, zoomed in, a part of it as large as the view: the step halves as the zoom doubles, and each finer set begins only where its rays are 24 CSS px apart, so that they don't crowd at the point, which those of 15° go on to, or nothing would say where it is; for grids each 1st, 2nd, 5th, 10th… line, so that those of one direction are at least 24 CSS px apart, and at least the view's diagonal × n / (200 − n), with n directions, so that there are never more than 200, for rays either: a step that could bring more into a view anywhere on the page isn't taken. None of it depends on where the view is, so no line comes or goes in a pan. They are cut to the page, as symmetry's are, but while points are edited go on to them. A line is 1 px wide, in the blue of symmetry's, over a light one of 3 px at half strength, which shows on any ground; one that lies level or upright on the screen is put on whole device pixels, or of two beside each other one would come out sharp and one blurred. All are unbroken, and symmetry's are dashed, so the two are told apart; which point a line belongs to its direction says, not a colour.
  - They have **a canvas of their own**, `#guides`, under the ants' and `#preview`, at the display's resolution (3 MB; 12 at 2 device pixels per CSS pixel). Only the handles of *Edit points* are on `#preview`, drawn by `_drawOverlays`: there the lines would be laid anew at every move of the pointer, since `_renderPreview` empties all of it (tried: 1 to 43 ms a move). Only while a shape is dragged out, which is on `#preview` till it is let go of, `#guides` is put above that (the class `shaping`), so that its lines lie over the shape then as they do afterwards; symmetry's are drawn over it for the same reason. For so long a line that crosses a handle of the symmetry centre lies over that too.
  - It is drawn for another size or setting (a point being dragged: at most once a frame), and for another view as the ants are: a CSS matrix moves it at once with the page. While the view is only panned that is all, until it rests or a strip wider than a quarter of the view is bare; while it is zoomed or turned it is drawn anew for at most a tenth of the time, and no sooner than 125 ms after the last (the script takes 0.2 ms of a drawing, so what the browser does for it later can't be measured there: without the second limit they were drawn in every frame, and one of a pinch took up to 50 ms instead of 17), and once more when it rests. Until then a strip that is uncovered may be without lines. Hovering, strokes, dragged shapes and held figures draw nothing of it. Under other tools it is hidden and keeps its picture; without lines there is no canvas and no work.
  - Tried in the app with the closest isometric lines there can be, 138 in a view of 1019×744, at 1 and 2 device pixels per CSS pixel: drawing them takes 6 and 17 ms (two-tone and dashed it would be 11 and 20). A move of the brush over the page, or of a rectangle being dragged, takes 0.5 and 1.3 ms, with the lines or without. Frames of a pan take 4.4 and 13 ms against 3.7 and 12, of a zoom 5.5 and 20 against 5.2 and 19; at 2 they come every 21 and 29 ms in place of 17 and 23. As built, no median frame is longer than without guides, upright and at 17°; a pinch at 2 device pixels per CSS pixel takes 2 to 3 ms more a frame on average, and the frames in which the lines are drawn anew, eight a second, up to 50 ms more (on the CPU, as everything here).

### 4.5 The document changes, storage

`transformGuides` and `restoreGuides` in `utils/document-guides.ts`, after `document-symmetry.ts`: the points of every kind that is placed go where the drawing goes, moved by hand or not, without being kept on the page. A turn turns the angle too, a flip negates it (brought back to −90° to 90° for a horizon, −45° to 45° for a grid, −30° to 30° for an isometric one, which look the same); scaling scales spacing by the width. Where a picture is made wider or higher alone, a horizon that leans leans as the drawing then does, and grids keep their angles, as squares and equal sides are what they are for. On a page of 1600×1200 the point of 1-point, never moved, is at 800, 540: with 400 px cut off the left it is at 400, 540, and after a turn of the page to the right at 660, 800 with an upright horizon. `crop` entries get `guides?: GuideChange` beside `symmetry`, with the placements on both sides, so undo gives back exactly those, save what was changed since, as for symmetry. What was changed since goes with the page, but may not fit there: a grid at 10 px that is undone to a quarter of the size stays at the least spacing, 4. So the entry takes on the placements just before and after each Undo and Redo of it, and the way back has the 10 again (of symmetry's centre, which is kept on the page, too), also after a reload in between: the next save stores that entry's record anew, in its place and under its key, by which the marks of a time-lapse name it, with the pixels as they are stored (`_planHistorySave`). A damaged placement is left out, and made anew with its kind. `DrawingState.guides` is stored in the tools' record of each project through `normalizeGuides` (off where absent). A `.ketchup` file has it as well, since `normalizeState` reads the tools' record through the same `toolsFromRecord`, with `needs: { feature: 'guides', says: 'the perspective guides or grid', essential: false }` only while they are on.

## 5. Colour

### 5.1 The picker

`color-picker.ts`, one element, used for the stroke's and the fill's colour, for text (the stroke's), and for the brush's second colour (the fill's). The native picker goes, except in Child Mode's bar.

- **A ring for hue around a square for saturation and brightness**, 264 px across, the ring 26 px wide. HSV, because it is what the same people know from Photoshop, Krita, Kleki and Clip Studio; because its square shows every colour of a hue with none missing or clipped, which a perceptual one can't; and because it gives every colour back exactly. Colour harmony by eye is the ring's; perceptual steps are what colour dynamics uses inside.
- **Hue, saturation and brightness** as three sliders with fields, and **Red, green, blue** as fields, behind *Numbers* (remembered open or closed); **hex** always.
- **Before and now**, two large halves: before is what was chosen when the panel opened; a press on it goes back.
- **Pick from the drawing** picks once, as Alt does while painting, for the stroke or the fill, whichever the panel is open at, and takes no tool. (The eyedropper, `I`, stays what it is: it sets the stroke's colour, and taking it commits typed text and floats and drops a crop.)
  - The panel closes, or the phone's sheet, the editor gets the focus, and the chip, also with a float or a crop and before all else it might say, says "Click the colour for the fill" ("…for the stroke", "…for the text"; on the phone "Tap…") with **Cancel**. With a crop set up, where there was no chip until now, it stands above the crop's buttons, as they would lie on each other on a tablet, and so does what it says after the pick.
  - The next press on the canvas is the pick's, whatever lies there, also a float's ✓. The loupe follows the pointer, a finger from its press on, and the colour is taken where the press is let go of. Beside the page or where nothing is painted, on this layer if that is what the eyedropper is set to, there is none, which the chip says ("No colour there on this layer. Click the colour for the fill"); then, and if it becomes a pinch, nothing is taken and the pick goes on waiting.
  - By keyboard the arrows show the loupe in the middle of the view, with the pixel it is on under its middle, or go on from where a mouse has it, and move it by a pixel of the page as seen, with Shift by 10 (the colour is told once it rests for 0.5 s, with its name: "Light blue, #99ccff"), and Enter takes it, but not while still held from pressing the button. Where it would leave the view, the view goes along.
  - The second press of a double click there means nothing, unless it is dragged: with the brush it would leave a dot.
  - Then the chip says "Fill: #12ab34" with a swatch of it, for its usual 5 s (the phone's bar shows no colour), the status region too, and tool, float, crop and open text are what they were; text has the focus and its caret again, and the new colour if it was for the stroke (tried: setting a colour ends none of them).
  - Escape and *Cancel* call it off. So does any other key (but modifiers and those of the view, Space too, which is no character meanwhile), command, tool or press in the editor (but in the navigator and on the view's badge), which then does what it does, and `finishWork`, but not for a save that isn't the end of the work (`keepCrop`).
  - With the bucket the stroke's colour is what it fills with, so there it says "for the fill".
  - It picks from what the eyedropper is set to, all layers or this one, with a float as it shows. `components/colour-pick.ts` (`ColourPick`, host interface like `SymmetryOverlay`) is asked by the canvas's pointer handlers after pinch, pan and palm and before everything else, and by `_onKeyDown` before all else. Its loupe, drawn by the same `drawLoupe` (`components/loupe.ts`) as the eyedropper's, is a small canvas of its own that CSS puts in place, so what is on `#preview` (typed text, a float's box, a crop) stays and isn't drawn anew. `ctx.pickFromDrawing('stroke' | 'fill')`.
- **Recent**: the last 12 colours that were *painted* with, newest first: a shape's outline and what it is filled with, both of a brush that varies towards the second, nothing for the eraser, a mask or a brush that clears. Kept on the device, with whether *Numbers* are open (`utils/colour-settings.ts`, localStorage `ketchup-colours`), and the same in all tabs; embedded in memory; not fed by Child Mode.
- Then the palette (§5.3).
- *Stroke | Fill* tabs on top where the shape is filled (*Fill* is ticked), or the brush an *FG/BG* above 0, or the panel was opened at *Fill*. In the bar the button shows both chips then, the fill's behind the stroke's, in the width it has now, and the native field beside *Fill* becomes a button that opens the panel at *Fill*, and closes it. (Pressed by key it brings the focus to the ring, as the panel is elsewhere in the bar, and Escape brings it back.) Another tool without a fill has an open panel go to the stroke.
- **The brush's second colour**: *Fill colour* in the brush panel (*Color dynamics*) becomes such a button too. It closes that panel, since only one is ever open, and opens this one at *Fill* with the focus on the ring, as `O` does. On the phone it opens the same page of the sheet, whose *Back* leads to the brush's settings again.
- **By keyboard and screen reader** ring and square are real controls under their pictures: visually hidden range inputs, so that every screen reader, also a phone's, can turn them. The ring is one, "Hue", 0 to 359°, with a value text such as "210°, blue". The square is one tab stop, the group "Saturation and brightness", with two: ← and → change the saturation, ↑ and ↓ the brightness, whichever has the focus, which goes to the one that is changed; "Saturation 60 %", "Brightness 80 %". Steps are 1, with Shift 10, Home and End the ends. The focus shows as a ring of 2 px around the marker. *Numbers* isn't needed for it. All these keys, and those of swatches (§5.3), end in the panel (`stopPropagation`, as in `moveInMenu`), or Delete on a swatch would clear what is selected as well; for swatches only where they got the focus other than by a press (§1.3).
- **By `O`** the panel opens with the focus on the ring, which shows it (a press on its button leaves the focus there, as with every panel now, and the panel is next by Tab). `O`, or Escape after `O`, or after it the key of a tool that has no colour, closes it and gives the focus to the editor (`focusEditor`), so that the next key is the drawing's again; Escape in a panel that a press opened gives it to the button, as now.
- **On black, white and grey** the ring changes only the square's tint, since such a colour has no hue, and the first colour everybody has is black. So that it doesn't look broken, the square's marker, in its corner or on its grey side, swells to twice its size while the ring is turned, and the line under the wheel, whose room is always there, says "Black has no hue. Now choose in the square." (or "White", "Grey"); screen readers get it as the ring's value.
- Panel: 296 px wide, as high as the window allows, scrolling below the wheel; on the phone the page scrolls. **Where there isn't the room for it all below the wheel** (598 px from the panel's top to the window's end, by touch 743: a phone held sideways, a window 600 px high), and the phone's sheet is at least 560 px wide, **all else stands beside the wheel**: tabs, before and now with hex and *Pick*, recent, palette, and *Numbers* last, so that the swatches are there as it opens whatever *Numbers* are. That is the order of the keyboard and the screen reader too, first the wheel, then the other column downwards, which scrolls by itself. `ToolSettings._layPicker` settles it as the picker opens and for another width of the window, not as only its height changes, or a keyboard on the screen would move the field that is typed in. The wheel itself has `touch-action: none`; the ring takes a finger up to 14 px outside its edge and 4 px inside, 44 px in all; every other press inside the ring is the square's, also one beside it; and a drag that began on ring or square stays with it wherever it goes.

### 5.2 Exactness

- The state is the hex, as now: six digits, what is painted to the byte. The picker keeps h, s, v as real numbers beside it and makes them anew only if the hex becomes another than its own. (It may be drawn anew before the app has handed on what was chosen: the hex there was says nothing then.) **All 16 777 216 colours come back from h, s, v** (tried). A grey keeps the hue there was, black hue and saturation too, so dragging through black doesn't lose the colour.
- **What the square shows at a point is the colour picked there**, and what the ring shows is the hue picked there: a press on the ring changes the hue and keeps saturation and brightness, so its pixel, that hue at its fullest, is the colour itself only when both are 100 %. Both are filled pixel by pixel, by the same function that a press uses, which takes the pixel it is on. (A canvas gradient would be interpolated and rounded in its own way.)
- **The square's edges are the ends.** Of its n pixels a side (144 CSS px, so 144, 180, 216 or 288 of them at 1, 1.25, 1.5 or 2 per CSS pixel) number i stands for i/(n − 1), the first for exactly 0 and the last for exactly 100 %; a press or drag beyond the edge is on the last pixel there. So the corners are `#000000`, `#ffffff` and the hue at its fullest, on every screen: by the pixels' middles black would be `#010101` up to 1.5 per CSS pixel, and white `#fefefe`, a mark nobody sees on white paper but a fill does.
- The picker puts ring and square on whole pixels of the screen, wherever its panel or sheet is, and as large as so many of those are. Tried so in the app at eight ratios from 1 to 3, with 150 presses each: at 1, 1.5, 2 and 3 the pixel seen is the colour picked, to the byte. At ratios such as 1.25 the browser may still lay the picture up to one device pixel aside, which was at most 2 of 255. The corners were exact at all.
- The square is drawn when the hue changes, 1 ms at 288² device pixels, at most once a frame; the ring once per size.
- Whole numbers of h, s, v can't name every colour (rounded so, 88 % of colours would change, by up to 3 of 255). So fields show rounded numbers, and typing in one changes that one and leaves the other two as they really are; a field left as it was changes nothing. Hex takes 3 or 6 digits, with or without #; anything else stays marked until left, and then goes back.
- Rounding everywhere is to the nearest byte, `round(255·x)`.

### 5.3 Palettes

- A list of names above the swatches, kept for all projects. **Basic**, first and fixed, is today's 18 colours in today's order, so nobody loses anything. Which one is open is remembered.
- Swatches of 28 px, nine to a row. By touch each is 36 px in a target of 44×44 px, six to a row of the 264 px in the panel, eight on a phone's page. A press takes the colour, and the swatch that is the present colour has a ring and a tick. **+** adds the present colour (if it is there already, that one flashes and is told). The row with the name, **+** and ⋯ stays in view above a long palette, the line with what is said (below) under it.
- In ⋯: *New palette*, *From this drawing*, *From a picture…*, *Import…*, *Export as .gpl*, *Export as .ase*, *Edit colours*, *Rename*, *Delete palette…*. In Basic everything that would change it, **+** too, is `aria-disabled` and says so, with *Copy to a new palette* beside that sentence and in ⋯.
- **Order**: drag a swatch: with a mouse at once (after 5 px), with a finger or pen by holding it for 300 ms, when it rises (`vibrate(10)`). **Held for 500 ms and let go of where it was, it opens its menu**, and from then on it shows ⋯ to say so; before that a release in place takes the colour, or slow tappers would meet a menu with *Remove* in it. (What the browser makes of that release is prevented: it is a tap on whatever lies there by then, near the bottom of a phone the menu itself.) So one hold serves both, and neither gets in the other's way: *Replace with present colour*, *Move left*, *Move right*, *Remove*. A right click and the menu key open it too. Who can't hold has **Edit colours** in ⋯: until *Done*, in a line above the swatches, or until the panel closes, a press on a swatch, or Enter, opens its menu instead of taking it.
- By keyboard: arrows go from swatch to swatch, Enter takes, Alt+arrow moves ("Moved to 3 of 12"), Delete removes. What is removed can be put back from a line in the panel, "Removed #12ab34 · Put back", which stays until the panel closes or something else in the palette changes, or by Ctrl/Cmd+Z while the focus is in the panel, by a press too (§1.3); of several the last one first, then the one before it. Removing tells screen readers so. The focus goes to the swatch that has taken the place.
- **From this drawing / a picture**: from single pixels, never from a reduced copy, in which every edge is an average of two colours: 64 rows across the page with up to 1024 pixels each, and the eight pixels around each of them (`ctx.paletteFrom()`, over `DrawingCanvas.drawnAsShown()`, so what is on screen, in strips of three rows, which are read back all at once, as each reading may bring whole layers out of the graphics card; a picture is only read, not opened). Only opaque pixels count, or, if hardly any are, those more than half opaque.
  1. *The paper*: the commonest colour, if more than half of the pixels have it. It is in the palette, and all shares below are of the rest, since most drawings are mostly paper.
  2. *Flat colours*: each that at least 1 % of the rest has, and at least three pixels, counting only pixels beside one of the very same colour, which the blended ones of an edge hardly ever are. Of several nearer to each other than 0.01 in OKLab, which nobody can tell apart, only the commonest.
  3. Pixels that neither have one of these nor are beside one are soft or shaded paint. If they are at most 20 % of the rest, the palette is done. Else it is filled up to 16 colours, by at least 4, by median cut of those pixels in OKLab, each counting by the square of its distance from the paper, so that faint edges don't take the places, and each group giving its actual colour nearest to its mean.

  Sorted by hue, greys first. Always the same for the same picture.
  - Tried on 27 drawn pages and on six strokes in six colours with each of the 13 presets, at 8, 24 and 60 px, on a white page of 2048². Flat drawings with and without outlines, pixel art and line art of 2 to 6 px gave exactly their colours, and so did (as built, distances in OKLab, of 100) Round and Ink Pen, and Flat, Chisel and Calligraphy from 24 px, but for a second near-black. Chisel and Calligraphy at 8 px, and Charcoal and Soft Round from 24, gave the six, within 2, and tints of them; Soft Round, Charcoal and Flat at 8 px and Fan each of the six, on average at most 9 beside it, and so did Confetti, which varies its colours itself; Spray 14. Splatter, Dry and Wet Brush gave tints, those of the Wet Brush nearly white, since hardly anything on the page came nearer to their colours (8 to 44). Lines of 1 to 1.5 px give black, or nearly, with their greys.
  - Shares of the rest alone, without a look at the neighbours, give black line art 14 greys, since most pixels of a thin line are its edges. With 0.5 % in place of 1 a gradient sky counts as twenty flat colours. So a flat colour on less than 1 % of what is painted is missed: the eyedropper and **+** add it.
  - As built, at 4096² it takes 0.1 s where the stack's picture is made, 0.5 over eight flat layers, and 3 right after a change that has the picture made anew, 0.3 for a photo of 12 megapixels (development build, no GPU). So it goes in `Slices`, the panel says what it does, and it begins again if the drawing changes meanwhile, the third time in one go.
- Limits: 64 palettes, 1024 colours each, names of 64 characters.

Files (`files/palette-file.ts`; at most 1 MB, every length checked as the PSD reader does, a `FileProblem` for people). Of one that ends early, or counts wrongly, what is there is taken, and said to be not all:

| | read | write | rounding |
|---|---|---|---|
| `.gpl` (GIMP, Krita, Inkscape) | yes, with names | yes | none: whole bytes |
| `.ase` (Adobe) | RGB, grey, CMYK, Lab; groups become palettes | RGB | 32-bit fractions: all 256 values come back (tried) |
| `.aco` (Photoshop) | versions 1 and 2: RGB, HSB, grey, CMYK, Lab | no: `.ase` is read by the same programs | 16-bit: all 256 come back, written as 257 or as 256 times a byte (tried) |

RGB is taken as sRGB. CMYK is converted without a profile and Lab from D50; the notice says "Some colours were converted and may look slightly different" then. Colours without a name are written under their hex digits, which other programs show, and come back without one. `.gpl` and `.ase` are known by their first bytes (`sniff.ts`), so dropping one on the window imports it, also in a tab that only shows its project; `.aco` has none and goes by *Import…*.

### 5.4 Where palettes are stored

`StorageBackend.palettes?: PaletteStore` with `list()`, `put(palettes)`, `delete(ids)`; `Palette = { id, name, colours: { hex, name? }[], changed }`.

- `IndexedDBBackend` keeps them in **localStorage**, one key each (`ketchup-palette:<id>`). A store of their own would need version 13 of the database, and the builds that are out there would then refuse to open it: too much for lists of a few hundred bytes. One key is written whole or not at all, other tabs hear of it by the `storage` event, and all of them together stay under 1.5 million characters (more is refused with a message, and a full localStorage says so too). Two tabs changing one palette: the later write counts.
- `MemoryBackend` in memory. A host's backend without it: as in memory, for as long as the element lives. For hosts there is also `app.palettes` (get and set, `{ name, colours: string[] }[]`, also before the element is in the page) and a `palettes-change` event for what somebody changes, so a site can offer its own colours.
- A host's store that doesn't answer within 30 s counts as one that fails, as one of recordings does, or an embedded editor would never open.
- Read when the colour panel first opens (on the phone the tool's sheet, if another than Basic is open), never at start; embedded, where a host may ask for them, with the first document. A change is there at once and stored after it (`PaletteShelf` in `utils/palettes.ts`); if that fails it is taken back, and the line says why.
- **Backups** have them (`palettes` in the manifest, `needs` with `essential: false`), and *Restore* offers "Your palettes (3)", ticked where one is missing: that is one whose colours no palette here has, whatever it is called by now. It comes in beside those that are here, so restoring twice adds nothing. A `.ketchup` file of one project doesn't: *From this drawing* finds its colours, and nobody gives away their collection unasked.

## 6. Projects the browser keeps

Browsers may clear a site's storage when space runs low, and Safari after seven days of browser use without a visit, unless the site is installed. `navigator.storage.persist()` asks for an exception. In Chromium it answered in 4 ms, without a question, and here with no (a site must be used or installed first); Firefox asks the person.

- **Nobody who only looks is asked, and nothing is asked while drawing.** Standalone only, and only for storage of the app's own; an embedded editor never calls it, shows none of this, and leaves it to its host, as does one with a host's backend.
- *Somebody has drawn in a project* if it has a step of history or more than one layer. One that came from a file and has neither is still in that file.
- *Where the browser decides by itself* (`navigator.userAgentData` or `window.GestureEvent` exists): after a save, at most once a day, with at least one stored project somebody has drawn in, `persist()` is called unless `persisted()` already. Nothing is said.
- *Everywhere else a question may come*: only from a press. A notice asks once, at a start (not in the middle of something), if there is work from an earlier day: "Your browser may delete your drawings if space runs low. Ask it to keep them?" with **Ask it to keep them** and **Not now**. Neither makes it come back, nor does having had it in view for 10 s; who left before that is asked at a start on another day. It waits for another start where somebody has pressed something by then, a dialog is up or another notice stands there, and goes out of the way of the one about recording.
- *In Safari, not installed*, the notice at such a start says instead, once: "Safari may delete your drawings after seven days without a visit. It doesn't once Ketchup is on your Home Screen or in your Dock. There it starts empty, so back up here and open the backup there." with **Back up…** and **OK**. (What is installed there has a storage of its own: WebKit copies at most the cookies. Merely to say "add it to your Home Screen" would have people find an empty app and leave their drawings behind in the one that forgets.) Other browsers on an iPhone, which are WebKit too, are "This browser".
- **Storage…** (in `PROJECT_COMMANDS`, not embedded, not in Child Mode) opens a dialog that says how things stand, whenever one wants to know:
  - "**The browser keeps your drawings** until you delete them." or "**The browser may delete your drawings** if space runs low." with **Ask it to keep them**; after a no, also after one that came unasked: "It said no for now. It is more likely to agree once Ketchup is installed or used often." and how to install it; another no is "It still says no", or the button would seem dead. Where the person was asked: "The answer was no. You can change that in the browser's permissions for this page." Safari: "…if space runs low, and after seven days without a visit", with the way to the Home Screen or the Dock and the backup.
  - "240 MB used of about 10 GB" (`navigator.storage.estimate()`, rounded; left out where there is none), and what of it are time-lapses.
  - "Last backup: 3 weeks ago" or "never", with **Back up all projects…**. That is the sure way, and it says so.
- Kept in localStorage `ketchup-storage`: `{ asked?: number, answered?: boolean, tried?: number, lastBackup?: number }`; `lastBackup` once the file has been handed to the browser or shared. `utils/storage-keeping.ts` decides, from these and the browser's answers, as a pure function `whatToDo(facts)`; the app only carries it out.

## 7. What finished features left behind

Checked against the code. **Settled in packages 6 and 7:**

- *Work without a sign.* A long synchronous command shows one painted frame before it begins: a pill in the middle of the canvas, over a phone's sheets too, "Transforming…", "Turning the image…", "Merging…", "Undoing…", with `role="status"` and a ring that turns by a CSS transform, which the compositor carries on with while the page is busy (still with reduced motion). It fades in from 150 to 300 ms after that, by the compositor too, so that nothing flashes where the work was quicker than it looked (within the keyframes, not by `animation-delay`, since WebKit starts an animation on the compositor only once it is active). `utils/before-long-work.ts`: `LongWork`, one for each editor, with `soon<T>(label, work: () => T, size): T | Promise<T>`; the app has it, and the canvas from the app.
  - *Where*, with what it took at 4096² with four or five layers: a turned group put down (0.9 to 1.3 s), also on the way to another tool, layer or command or by Undo; turning, flipping and resizing the image (0.6 to 1.3), a crop (0.9); merging and flattening (0.2 to 0.4), applying a mask (0.3), clearing (0.2 to 0.3), duplicating and deleting several layers; undo and redo of all these (0.1 to 0.3).
  - Where fewer than 8 megapixels are gone through, a tenth of a second here, `work` runs at once, and its answer is there, as now. What is only copied or put back takes a third as long and counts so (undo, redo, duplicating, deleting), a group moved by whole pixels a tenth. Else the sign shows, `work` runs as the second animation frame begins (or after 100 ms in a hidden tab, and 500 where no frame comes, as in a host's frame that is scrolled out of view), and the promise has its answer or its error. **There is no state in between to know about: whatever comes in that gap runs the waiting work first, without a sign, and then does its own thing** (`runWaiting()`, first in every press, key, command, Undo, save, export, switch, hand-over, dismissal of dialogs and `finishWork`; every function of the context does so but those that only look, and a click counts if no pointer made it, since that of the press which began the work comes in the gap, too). An autosave that comes due then waits. Only `pagehide` drops it, as if it hadn't been pressed: its promise ends in an `AbortError`.
  - *Why it couldn't be done* gets to where it goes now. What can be known at once (`_transformDocument` up to `canAllocateCanvas`: not editable, too large, no such canvas) is still answered at once and nothing waits. What only the work finds out comes by the promise: the image menu puts it in the notice; a size dialog's `apply` may give `string | null | Promise<string | null>`, and with a promise the dialog stays up as the sign itself, since it lies over the canvas: its button says "Resizing…" with the ring, fields and buttons are `aria-disabled`, and it closes, or shows the reason and is itself again, when the answer comes.
  - *Without one still*: beginning the transform of a group (0.2 s for three layers at 4096², once), the Move tool's release, Fill and Delete of a selection (0.3 s there), and a group's transform that a command of the selection ends.
- *Typed text lost.* A press with the Text tool that waits for a selection job (`_heldPress`) now has the hidden text field take the keyboard at once, a finger's as it lifts, so that characters, Backspace, Enter, input methods and a phone's keyboard work as ever; the text box has what is in it once it is there. Escape drops press and text, and another one the job. Another press or tool ends the typing as it would end the box.
- *A stroke or shape without memory at its release* stays on the layer today, without an undo step. Whatever draws and records does both within `_orPutBack`, which catches the `RangeError`, puts `_beforeDrawCanvas` back (or the mask's surface), and says "There isn't enough memory for this": strokes, shapes, fills, Clear, Fill and Delete of a selection, and lifting pixels. (No revision is bumped: nobody has seen the layer meanwhile, as with a stroke that is called off.) Typed text stays in its box, and a press that can't keep a copy of its layer draws nothing.
- *Undo during a stroke that lies wholly outside the selection* takes back the step before. `undo` compares `_history` before and after `_endStroke`, as it does for a transform, and ends there if nothing was recorded; so with a move that there was no memory for.
- "Only the selected area can be painted" after a mere click with a shape tool: only where the shape has a size. "This layer is hidden" after Undo has shown it: undo and redo `hush`. In Child Mode the status region says nothing of the selection. *Soften* is told although its box is the same ("Edge softened. Selected…"; a text that is the one before gets a no-break space, or a screen reader would say nothing). Shift+M on a group says "the mask of Group 1" or "Group 1 with its mask". The stamp's cursor is cut by the selection. The adjustment box hides while a crop is set up (not the phone's sheet, which closes then as before), and its icon says why meanwhile. The mask chip may be as wide as its side allows where it is below that box. The hint of the select tools: 4.5:1, and it takes what room is left on the bar and shows if that is enough (a container query), so it never takes a row, whatever the editor's or the window's width. The shape tile's label breaks at 320 px.
- *Symmetry set up before Child Mode* survives a reload within it: `symmetryBeforeChild` (the settings, through `normalizeSymmetry`) is stored beside `activeBeforeChild`, goes into files and backups with it (`normalizeState`, the test of its fields), and is what `_forHost`, which turns Child Mode off, puts in the place of `symmetry`.
- *A float that was saved and then committed* left the layer other than history and storage had it: it was drawn twice, on a copy for the save and on the layer for the commit, and one canvas smooths otherwise than another (most pixels of a scaled float by up to 8 levels, its edges by up to 100, not by 1 as was thought). The commit now lays the very pixels that were stored. Found by the last pass, whose random sessions turn the view, set guides and symmetry and snap strokes, too.
- *Enter in the middle of a crop's drag* cut a page of fractions of a pixel, and with a mask on a layer the page hung for good; the live version does so too. Enter ends the drag first now. A project that was stored with such a page gets the size its layers have (`withWholePage`), also in a file and in its undo steps. (Found by random sessions once all packages were together.)
- *A copy just downloaded* counts when opening a file while saving fails: the download remembers the project's content version, and only later work asks. So for a copy that was shared, and whatever the drawing is left for (another project, a new one); not for a copy without its damaged parts, nor for closing the page.
- *The time-lapse recorder* tries a store that didn't answer again at a later save instead of ending for the session; shortening stops at the first refusal for quota and deletes whole recordings from there, beginning with the one it was refused for, whose frames may be gone by then; so also in the upkeep where the browser allows less by now.
- The unused `_storageProvider` and `_serviceProvider` (the providers are kept alive by their host) and `_saveInProgress` are gone, `_clientToDoc` was already. The `flush` group of `docs/performance/profile.js` works again since package 1 (nine runs, three of them on a busy machine; what had failed isn't known). The two tests near their time limit look at each pixel or dab without an `expect` of its own, which took most of their time; so do two others, and those that really wait or draw for seconds have a limit that a busy machine doesn't reach.

**Not settled, and why:**

| | |
|---|---|
| A download named "download" for a name with an emoji | not a fault: it only happens where the system has no UTF-8 locale, as in the test machine. With one the name is right, and `/ * ?` are replaced |
| A faint rest after subtracting a soft selection | invisible, and exact arithmetic there would cost every such step |
| First save a third slower; 50 to 100 ms on leaving; 0.2 to 0.4 s at the end of opening eight 4096² layers; 0.8 s for the viewer without room | each buys something worth more (no long tasks, a whole recording) and is under a second, once |
| The stamp tool's three rows and the phone's two in landscape | need another bar, not a patch; the bar is one row for every tool that is used for long |
| Cancel in the last moments of an opening; a PSD's report under a press on Cancel; colour balance noted although it matches | nothing is lost, and the first two are fractions of a second |
| The viewer's sheet growing by a line; speckled thin lines in the small stage; Redo after a reload recorded again; an undone step staying stored, unplayed | small, and only in the viewer or in storage |
| A tap on *Apply* within 350 ms of a touch drag; a pinch with one finger on a notice | the browser's own handling of gestures across elements; a second tap does it |
| `TIP_VARIANT_COUNTS` | is used |
| The one failed two-tab run | nothing to go by after six clean ones; the seed is run again in package 7 |

## 8. What rests on what

| Claim | Rests on |
|---|---|
| Costs of turned frames, of square views painted upright, parts, floats, shifted pans; sharpness and rounding at quarter turns | measured here, on the CPU. With a GPU whole frames are quicker and the parts no slower; the design doesn't need it |
| Space on a clicked button, keys of a control that Tab or a script reached, both with text being typed | tried in Chromium, before and after; not in Firefox and Safari, where preventing both events has to do |
| Drawing a canvas onto itself shifted | the HTML standard (as if copied first); same pixels here, by whole device pixels |
| Planes of guided rectangles, and that nothing jumps between them | computed, for all kinds |
| Seed, spacing, accuracy of re-laid and guided strokes; what showing a held figure costs, by tiles and by boxes | measured with the engine and a prototype of `relay` in the app |
| Colours of a drawing by single pixels and their neighbours, 1 % and 20 % | 39 pages of strokes with the app's brushes and 27 drawn ones. Those that came out exact had at most 12 % of such soft pixels, the others at least 22; and it matters little, since the flat colours are in the palette either way |
| What the guides' lines cost, hovering, dragging and as the view moves | measured in the app with a prototype of their canvas, on the CPU |
| What the square shows is what is picked | screenshots at eight ratios, in Chromium |
| A finger's hold by our own timer | as the layers list does it; that iOS sends no `contextmenu`, and 500 ms for a long press, are documentation |
| Rates of recognition | 16 000 figures of people's that the numbers weren't set by; arcs on synthetic wobble alone. How often somebody rests for 0.6 s at the end of such a figure without meaning it is judgement; the numbers err on the side of leaving a stroke as it is |
| 28 px of turning before it counts; 150 ms after Shift or the second finger | map libraries use the same measure (25 px); judgement |
| Colours, `.ase` and `.aco` numbers | tried over all values |
| `persist()` silent in Chromium | measured. Firefox asks, Safari doesn't, seven days: their documentation. A browser that isn't known is treated as one that asks |
| What Safari puts on the Home Screen or in the Dock starts with a storage of its own | WebKit's documentation; tried with the browser's answers made up, as were Firefox's |
| Shift+Space with input methods | documentation; hence the other two ways |
| The sign appearing and turning while the page is busy | measured: a frame every 16 ms through 1.3 s of work, in Chromium. That other browsers run such animations apart from the page, too, is their documentation; where one didn't, the sign would stay unseen, and all be as before |

New in stored things: `viewTurn`, `guides`, `symmetryBeforeChild` in state records, and so in files and backups; `guides` in `crop` entries; `palettes` in backups. All are optional; older builds drop them. IndexedDB stays at 12, `.ketchup` at version 1. The fixtures of `version-1.test.ts` open as before.

For hosts: `palettes`, `palettes-change`, `StorageBackend.palettes`; everything else works embedded without being asked for, and nothing new is stored there: what is kept in localStorage otherwise (the gestures, the recent colours, what was told once) lasts for as long as the page is open.

## 9. Left out, and why

- **Turning with the trackpad**: only Safari tells pages about it. **Turning one's own fixed tip with the view**: the same stroke would paint something else in another view.
- **Animated turning**, momentum: nothing gained, and something to reduce.
- **A quick pinch to fit**: fires by accident; Ctrl/Cmd+0 and *Fit* are there.
- **Snapping to open zigzags, elliptical arcs, hearts, stars and arrows**: handwriting is full of the first two, and the others are tools.
- **A step for each adjustment, or editing a figure after its release**: undo steps are strokes; Ctrl/Cmd+T transforms.
- **A ruler as a guide of its own**: a held line, the line tool with Shift, and a grid at an angle do what it would. **Curved rulers, five-point perspective, several guides at once**: rarely used, much to set up.
- **Finding vanishing points from lines in a photo**: number fields and far handles come first.
- **Perspective for the other shapes, text and stamps**: a stamp or text can be warped as a float.
- **A perceptual picker beside HSV, colour harmonies, CMYK and wide-gamut colours**: the canvas is sRGB with 8 bits.
- **Names for single colours by hand; folders of palettes; `.swatches`**: names in files are kept and shown.
- **Reminders to back up**: the dialog says how long it is; nagging would be switched off with the useful message.

## 10. Work packages

Each ends with the full check, a commit and the app as good as before or better. Browser checks run at 1280×800, 1024×768 with touch and 390×844 with touch, at 1 and 2 device pixels per CSS pixel. From package 2 on every check on the canvas is made upright, at 90°, at 17° and mirrored.

### 1. Turning the view

- *Files*: `utils/view.ts`, `utils/view-turning.ts` (what two fingers and a drag turn by, and how angles are read and written), `utils/gesture-settings.ts` (localStorage `ketchup-gestures`: `turn`, and `snap` for package 2), `utils/focus-origin.ts`, `utils/stored-view.ts`, `components/view-commands.ts` (the table and keys), `components/view-controls.ts`, `components/view-badge.ts`; `drawing-canvas.ts`, `drawing-app.ts`, `drawing-context.ts`, `navigator-panel.ts`, `app-toolbar.ts`, `tool-settings.ts`, `selection-controller.ts`, `selection-ants.ts`, `symmetry-overlay.ts`, `transform/{transform-manager,transform-handles}.ts`, `tools/{select,crop}.ts`, `engine/{mask-outline,mask-shade}.ts`, `components/stack-view.ts`, `utils/pointer-pressure.ts`, `storage/types.ts`, `files/normalize-state.ts`, `tests/ketchup-file.test.ts` with its fixture.
- *Order*: first `_view` and `applyView` with the angle always 0 and no change to be seen; then every row of §2.6; then square views on their own canvas and the other angles in parts; last the gestures, keys and controls.
- *Behaviour*: §2.
- *Tests*:
  - The view: `toDocument(toView(p))` within 10⁻⁹ for random views, exact at quarter turns; 1000 turns, pinches and mirrorings about random points leave the point under the fingers within 10⁻⁶ px, and within half a pixel each way once the view is square, whose origin is then whole; at odd and even sizes of the view, any number of turns and mirrorings and then *Upright* gives the first view back, to the pixel; `stepOf` at every multiple of 1°; the fingers' threshold and catches.
  - Upright canvas calls as recorded before (`plain-stack.test.ts`, plus frames with a float, crop, selection and symmetry); a square view's calls are those of an upright view of the turned size, and one draw more.
  - For random views, each tool pressed at the view point of a document pixel hits that pixel (brush dab, fill, wand, eyedropper, crop corner, each handle, ✓ and ✗, symmetry handle, text caret); the same strokes, shapes, transforms and selections by document points give the same bytes in every view; a pen's lean and direction against altitude and azimuth, at 5 leans and all angles, mirrored too, and its twist.
  - Parts drawn against whole: strokes (plain, eraser, symmetry, limited), a float moved, scaled and warped, a moved layer and group, a shape and text in the stack's picture, release, Undo; `_stamped` read by one reader leaves the others theirs. Ants and shade of a turned view against a pixel by pixel reference.
  - Reload at 17°, 90°, 180° and mirrored, at 100 % and in the middle of a large page, on the same screen and another size: the angle stays. `viewTurn` stored, damaged, absent, in a file, a backup, and dropped for a host.
  - Space: after a click on *Undo*, a tool, a swatch, a tick box, a slider and a list it presses nothing and a drag pans; after Tab or an arrow key moved the focus it presses, and so it does where a script did (before any press, and 0.7 s after one, also within one component), but not on what a press moved with the focus (a layer's arrow); with Space down on a button reached by Tab a press on the canvas still pans; in a field, a dialog and Child Mode it does what it does today; let go of outside the window. With text open: *hello*, a click on Bold, Space, *world* is "hello world"; after Tab to Italic, Space and Enter press it and the text stays as it is, and a letter goes on in the text; with a float Enter still commits.
  - Child Mode; held presses played back after the view was turned.
- *Browser*: every tool at 17°, at 90° and mirrored: what is seen before the release is what lies there after it, to the byte where §2.7 says so (whole frames are compared: 0.3 s after the last press), else with nothing but edge pixels apart, and those no further than upright at 130 %, but for text at 17° (192); lines of 1 px without a grey pixel at 100 % after turning to 90° by key, by fingers and from the badge, at 1280×800 and 1281×800; the timings of §2.7; the upright frames of the old build and the new compared byte for byte; pinch, turn, lift one finger, a third; badge against chip, crop's buttons and adjustment box; the bar at 1024 px; keyboard alone.

### 2. Holding a stroke

- *Files*: `engine/shape-recognition.ts`, `engine/clean-shape.ts`, `components/hold-to-snap.ts`; `stamp-stroke.ts`, `path-smoother.ts`, `stack-source.ts`, `stack-view.ts`, `drawing-canvas.ts`, `drawing-app.ts` (Escape), `selection-controller.ts` (a message with a button), `gesture-settings.ts` (`snap`), `tool-settings.ts`, `tools/shapes.ts` (Shift); `tests/fixtures/drawn-strokes.json`.
- *Behaviour*: §3, and Shift with the shape tools (§1.2).
- *Tests*: that fixture has 40 one-stroke figures of each of the 20 words of §3.3 (from `storage.googleapis.com/quickdraw_dataset/full/raw/<word>.ndjson`, of which a range request gets the first megabytes; with its source and licence, CC BY 4.0): its rates are written down with it when it is made, near those of the table, and no change may make them worse unseen; synthetic figures and letters with fixed seeds; the same points give the same figure, also turned by 90° and mirrored; `relay` against `begin` with the same path (bytes), for all presets, wetness, symmetry, limit, alpha lock and masks, twice in a row; the rectangles a `relay` gives cover the old figure and the new, `_compositeFlat` clears both, and `StackView` makes anew no more than the blocks of 256² that the old and the new tiles are in, as much on the hundredth laying as on the second; dabs within 0.05 px; release, undo, redo and reload give the preview's pixels; *As drawn* gives the bytes of the stroke without a hold; no snap for an airbrush, below 40 px, within 0.6 s, while creeping by 5 px; held with a jitter of 3 px and released with a slip of 3 px (7 by finger): along the axes, the same size, laid once; past the circle no jump, and the catches hold; a second finger before and after, lifted 100 ms before the first and 200 ms; a press played back after a selection job, let go of and still down; with the shape tools and a held stroke Shift from before the press, from the middle of the drag, and let go of; Escape; pointer cancelled; the trace; the mouse's, pen's and finger's circles.
- *Browser*: a figure that shrinks as it snaps and as it is adjusted, with the eraser, on a layer at 50 %, with *behind*, *clear*, multiply and alpha lock, on a mask and in a stack that isn't flat: the frame before the release and the one after it are the same pixels, at 100 %; figures drawn by script with each preset at 4096², over flat layers, in a stack that isn't flat, and there with alpha lock and a brush mode: laying and showing against the table of §3.4, and adjusting for two seconds with frames and long tasks counted; screenshots of the chip; writing and hatching for a minute with pauses of up to 0.5 s without a snap.

### 3. Guides

- *Files*: `engine/guides.ts`, `utils/document-guides.ts`, `components/guide-overlay.ts`, `components/guide-following.ts`, `components/guide-points.ts`, `components/guides-panel.ts`; `symmetry-panel.ts` (*Show symmetry lines*, with its test and the README), `symmetry-preview.ts`, `drawing-canvas.ts`, `drawing-app.ts`, `tool-settings.ts`, `app-toolbar.ts` (the phone's badge), `tools/symmetric-shapes.ts`, `types.ts`, `utils/tool-settings-record.ts`, `files/ketchup-file.ts` (`needs`), history serialisation.
- *Behaviour*: §4. What the overlay shows depends on nothing that changes while drawing.
- *Tests*: every sample of a guided stroke on its line within 10⁻⁶ px for points up to 10⁶ px away and pages of 16384×64; the family chosen for all directions around the bisectors; two and three points on each other, by drag, number and record, at fractional places such as 1023.729 and at both ends of the range: every family a finite unit vector, and normalising again changes nothing; a tap; a start on a vanishing point; Shift at the press both ways, and pressed anew with each kind and tool; `Shift+Y` before any kind was chosen, and after a reload with guides off; guided with stabilizer, symmetry, limit, masks, eraser; quads of rectangles have their sides through the points, for all planes; the table of §4.1 for every degree, also right of the point and on the horizon; corners across each family without a jump, and the name in the chip without a flicker; random boxes each drawn from two of their corners; the ellipse touches the middles of its box's sides as projected; preview and commit; crop, resize, turn, flip, undo and redo of each, with points moved, far off and never touched, of the kind that shows and of the others, by where a drawn line meets its point, and the horizon's direction with 1-point; a grid's origin likewise; normalising; file with and without; settings changed in the middle of a stroke count from the next; `GuideOverlay` counts its drawings: none in a hundred hovers, a stroke, a dragged rectangle and a held figure, none in a pan of less than a quarter of the view but one after it, for the view as it is, at most a tenth of the time in a pinch; never more than 200 lines at any zoom, with one, two or three points in the view, and the same ones wherever the view is panned; which handle a press takes, with 1-point as first placed, with points outside the view and on the horizon's ends.
- *Browser*: setting up three points on the phone and by keyboard; on the phone choosing each kind, *Spacing* and *Angle* with the sheet open, the small picture in view and right, alone and with symmetry; points far out at 2 %; lines at every zoom, on white, black and grey, with symmetry's; a cube drawn with nine strokes; with the closest isometric lines, upright and at 17°, at 1 and 2 device pixels per CSS pixel: a hover and a dragged guided rectangle take no more than 0.3 ms longer than without guides and draw no line, a pan and a pinch have a median frame no more than 2 ms longer, the longest of a pan of half a view is no longer than without guides (beyond noise), that of a pinch no more than one drawing of the lines longer, and in every frame the lines are where the page is; with 2-point on 4096×3072 at 300 % rays of both points in view wherever one looks.

### 4. The colour picker

- *Files*: `components/color-picker.ts`, `components/colour-swatches.ts` (an element: colours in rows, with their keys), `components/colour-pick.ts`, `components/loupe.ts` (out of the canvas, with a mark for the middle pixel that shows on white too), `utils/colour.ts` (hex and HSV, names, and what ring and square stand for), `utils/colour-settings.ts`; `tool-settings.ts`, `drawing-app.ts`, `drawing-context.ts`, `drawing-canvas.ts` (`floor` in sampling is package 1's), `selection-controller.ts` (a message with a colour), `tools/crop.ts` (a crop's handles among the `grips`), `focus-origin.ts` (two editors on a page), `app-toolbar.ts`.
- *Behaviour*: §5.1, §5.2, with the 18 colours below the wheel as now. "Color" becomes "Colour" throughout, as in most of the app.
- *Tests*: all colours through h, s, v; for every device pixel at 1, 1.25, 1.5 and 2 the square's colour is the colour picked, and the ring's is its hue at its fullest, which is the hue picked; the corners `#000000`, `#ffffff` and the full hue at each of these, by a press and by a drag past them; the ring on black, white and grey: the message, and the hue kept for the next press in the square; roles, names, value texts and arrow keys; `O` with every tool and on a mask, where the focus goes by it, by Escape and by the button, and a tool's key right after; hue and saturation kept through grey and black; typing in each field; a field left alone; hex forms; before and now; recent only by painting, not on a mask, with the eraser or in Child Mode; *Pick from the drawing* from each tab, with a brush, a shape, text open, a float under the move tool and a crop set up, by mouse, finger and keys, with the chip clear of the crop's buttons at 1024×768 and 820×1180: that colour alone is another, tool, history, text with its caret, float and crop are the same; let go of beside the page, a pinch, Escape, *Cancel*, another key and another tool; on a float's ✓; *Fill colour* of the brush from its panel, and the tabs with and without FG/BG; closing the panel by a press paints nothing; Enter, Space, arrows and Delete on a swatch reached by Tab, and after a press on one, each with a selection, with text open and with a float under the move tool: the drawing, its history, the text and the colour are what §1.3 says.
- *Browser*: by finger, pen and keyboard; a screenshot of the square against what is picked, at 1, 1.25 and 2; screen reader names and values; the bar at 1024 px for every tool; the panel at 1024×600; the phone's page and back, also from the brush's settings; a pick by finger with the keyboard up, and with text over flat layers, which stays in view under the loupe; the painted pixel equals the chip.

### 5. Palettes

- *Files*: `components/palette-view.ts`, `components/swatch-drag.ts` (presses on a swatch), `engine/palette-from-picture.ts` (with the OKLab of `ink-model.ts`), `engine/adobe/colours.ts` (inks and Lab, out of the PSD reader), `files/palette-file.ts`, `storage/{types,local-palettes}.ts`, `storage/memory/index.ts`, `storage/indexeddb/indexeddb-backend.ts`, `utils/palettes.ts`, `utils/edge-scroll.ts` and `utils/fit-menu.ts` (shared with the layers panel); `color-picker.ts`, `colour-swatches.ts`, `colour-settings.ts` (which palette is open), `tool-settings.ts` (the phone's sheet), `files/{sniff,ketchup-file,backup,open-file}.ts`, `open-file-dialog.ts`, `save-file-dialog.ts`, `drawing-app.ts`, `drawing-context.ts`, `index.ts`, README.
- *Behaviour*: §5.3, §5.4.
- *Tests*: each format written and read gives the same bytes, names with umlauts and empty ones; files of GIMP, Krita and Adobe programs as fixtures made by hand from their formats' descriptions; truncated at every byte and with wrong lengths; CMYK and Lab against known values; median cut deterministic; from a drawing: flat drawings with outlines and line art exact, shaded ones not taken for flat, a page with a flat sky and a shaded rest, an empty page, one dot; Alt+arrow, Delete, Ctrl/Cmd+Z after it and without it, and the menu key on a swatch with a selection, with text open and with a float, Alt+← on the first one without the browser going back; two tabs; localStorage full, blocked, damaged; backup with and without, restored twice, opened by the previous build's reader; hosts with and without a store, `palettes` set and read back.
- *Browser*: six strokes in six colours with each preset on a white page, whose colours are all in *From this drawing* as §5.3 says; dragging by mouse, finger and pen; let go of in place after 100, 400 and 600 ms, held and moved, a swipe over swatches, *Edit colours*; targets measured at 44 px; order and removal by keyboard; import by drop; 1024 colours; nothing read at start.

### 6. Lost input, lost strokes, and a sign of long work

- *Files*: `utils/before-long-work.ts`, `components/busy-sign.ts`; `drawing-canvas.ts`, `drawing-app.ts`, `layer-commands.ts` (what is long, and its label), `utils/layer-ops.ts` and `transform/companions.ts` (how many pixels), `editor-dialog.ts`, `resize-{image,canvas}-dialog.ts`.
- *Behaviour*: the first four points of §7.
- *Tests*: for each long command, in the gap: Undo, Redo, a key, a press, a save, an export, a project switch, a hand-over and `finishWork` give what they would have after a command without a gap (`stack-session.test.ts` runs some of its steps so); `pagehide` in the gap; a refusal known at once and one of the work itself, from the menu and in a size dialog, which stays open with the reason, and Escape and Enter in that dialog's gap; `RangeError` at `getImageData` for a stroke, shape, fill, mask and move, each with the layer as before and Undo as before; text typed during a job; Undo during a stroke outside the selection, with and without steps before.
- *Browser*: a transformed group at 4096²: the sign is painted before the long task, and turns during it; nothing flashes for quick commands.

### 7. Storage, and the small faults

- *Files*: `utils/storage-keeping.ts`, `components/storage-dialog.ts`, `project-commands.ts`, `drawing-app.ts`; for §7: `storage/types.ts` and `files/normalize-state.ts` (`symmetryBeforeChild`), `selection-panel.ts`, `selection-controller.ts`, `drawing-canvas.ts`, `time-lapse/{recorder,keeper}.ts`, `docs/performance/profile.js`, the two tests; README and CLAUDE.md.
- *Behaviour*: §6 and the rest of §7.
- *Tests*: `whatToDo` for each browser's answers, first visit, only looking, second day, answered, installed, embedded, Child Mode, private windows without `storage`; `persist` never called without a press where a question may come; each fault of §7 by a test that fails before.
- *Browser*: the dialog in all its states; the notice at a start and never during a stroke; the last pass over all five features together: a guided and a snapped stroke with symmetry at 17°, mirrored, on a mask, in a colour of a palette, undone, redone, reloaded, and played as a time-lapse.

## 11. The finished branch beside the live version

With none of it in use, upright: 186 states of the same strokes (all 13 presets), shapes, eraser, moved and lifted pixels, crop, undo, symmetry and a stack with a layer in Multiply, at three zooms and at 1, 1.25 and 2 device pixels per CSS pixel, with the same random numbers: display, preview canvas and layer were the same to the byte in every one.

Production builds, 4096², five layers, a view of 1019×744, milliseconds, live version → finished branch, medians of several runs taken in turn:

| | 1 device pixel | 2 device pixels |
|---|---|---|
| a frame of a pan, whole page; 100 % | 0.6 → 0.7; 1.3 → 1.4 | 1.7 → 1.8; 35.0 → 34.2 |
| a frame of a stroke | 4.5 → 4.8; 1.6 → 1.6 | 14.2 → 14.0; 34.6 → 34.6 |
| its press, which varies by a third from run to run | 24.2 → 26.3; 15.6 → 14.1 | 62 to 88 → 60 to 68; 82 → 86 |
| its release | 88.5 → 87.3; 64.5 → 63.0 | 140 → 137; 140 → 132 |
| a frame of a shape | 2.7 → 2.6; 1.4 → 1.3 | 12.6 → 12.9; 34.6 → 33.9 |
| undo | 21.7 → 21.0; 3.1 → 2.6 | 74 → 69; 71 → 68 |
| with a layer in Multiply: pan | 4.4 → 5.0; 1.1 → 1.0 | 18.1 → 18.0; 23.7 → 23.4 |
| the same: stroke | 6.3 → 6.3; 1.7 → 1.6 | 19.8 → 19.2; 24.5 → 24.7 |
| the same: release | 79.7 → 78.4; 64.2 → 65.0 | 112 → 108; 112 → 112 |

The release of a stroke, measured again in 6 runs of 12, took 86.1 → 86.7, and saving after it 54 → 55. The page is there as soon as before (229 → 228 ms empty, 159 → 159 with a stored project of 2048² and four layers). The script is 416 KB in place of 355, compressed.

A project drawn in the live version opens here with the same pixels, view, tools and all its undo steps, and one that was gone on with here, turned, with guides and a snapped stroke, opens in the live version, upright, likewise.
