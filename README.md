# Ketchup

A drawing app that runs in the browser, with a mouse, a pen or your fingers: brushes, layers with masks, groups and filters, selections, symmetry and perspective, Photoshop files in and out, and a mode for children. Drawings are stored in your browser, on your own device.

**Drawing**: [Getting started](#getting-started) · [Brushes](#brushes) · [Colours](#colours) · [Clean shapes](#clean-shapes) · [Smudging](#smudging) · [Liquify](#liquify) · [Gradients](#gradients) · [Symmetry](#symmetry-drawing) · [Perspective and grids](#perspective-and-grids)

**The picture**: [Selections](#selections) · [Layers](#layers) ([blend modes](#blend-modes), [groups and clipping](#groups-and-clipping), [masks](#masks), [adjustments](#adjustment-layers), [filters](#filters)) · [Changing the whole image](#changing-the-whole-image) · [Turning the view](#turning-the-view)

**Keeping it**: [Installing](#install) · [Projects as files](#projects-as-files) · [Watching how a drawing was made](#watching-how-a-drawing-was-made) · [Exporting](#exporting)

**For developers**: [Embedding](#embedding) · [Development](#development)

## Getting started

Open the app and draw: there is a page and a brush already. On a computer the tools are on the left, the settings of the one in use in the bar at the top, and the layers on the right. On a phone everything is at the bottom, where a second tap on a tool opens its settings and **⋯** has the rest. What you draw is saved as you go, and `Ctrl/Cmd+Z` takes back up to 50 steps, also after you closed the page.

- **Draw** with the pencil (`B`) and rub out with the eraser (`E`). `[` and `]` change the size, `{` and `}` the hardness.
- **Lines, rectangles, circles and seven other shapes** share one button; choose which in the bar. **Text** (`X`) is typed right on the page.
- **Fill** (`G`) pours a colour into an area.
- **Stamps** (`S`) put a picture of your own on the page with each click. The last twenty of a project stay to hand.
- **Look closer** with two fingers, `Ctrl/Cmd` and the wheel, or `Ctrl/Cmd` with `+`, `-` and `0`, and move the page with the hand (`H`) or by holding Space.

Hold the pointer over a button to read its name and key. **Child Mode**, in a phone's ⋯, leaves six tools, the colours and a mirror with a butterfly on it, always shows the whole page, and saves a picture at one tap.

## Brushes

The picture of a stroke in the bar opens the brushes to choose from; *Brush settings* beside it says how the one in use paints: its tip, spacing and hardness, scattering, changes of colour, paper grain, how it runs dry, and whether it blends with the paint that is there. A pen's pressure and tilt work wherever it reports them, and *Stabilizer* steadies the line.

Under *Custom* in those settings are your own, which are there for every drawing:

- **From image…** makes a brush whose tip is that image, and *Define brush* in the *Selection* panel one of what is selected: dark parts paint.
- **Import brushes (.abr)…** reads Photoshop's brush files.

## Colours

The colour button in the top bar, or `O`, opens the picker (on a phone, the button beside *Colour* in the tool's settings).

- **Turn the ring** for the hue, and choose how strong and how bright the colour is in the square. The arrow keys work there too, with Shift in steps of 10.
- **Before and now** are side by side; press *before* to go back to the colour there was as you opened the picker.
- **Hex** takes three or six digits. *Numbers* has hue, saturation and brightness, and red, green and blue.
- **Pick** takes the next colour you click or tap in the drawing, with any tool, even while text, a crop or a transform is waiting to be finished, and all of that stays as it is. With the keyboard, the arrow keys move the magnifier and Enter takes the colour.
- *Recent* has the last twelve colours you painted with, in any drawing on this device.

A filled shape, and a brush whose *FG/BG* mixes in a second colour, have two: *Stroke* and *Fill*.

### Palettes

Below the wheel is the open palette. *Basic* is always there and always the same; the others are your own, for all your drawings, up to 64 of them with up to 1024 colours each. On a phone the first colours of the open one are beside *Colour* in the tool's settings as well.

- **+** adds the colour you have now.
- **Change the order** by dragging a colour. With a finger or pen hold it for a moment first, until it rises. A longer hold, or a right click, opens a menu to replace, move or remove it. If holding is hard, choose **Edit colours** in ⋯: until you press *Done*, a press on a colour opens that menu.
- **With the keyboard**, arrow keys go from colour to colour, Enter takes one, `Alt` with an arrow moves it and Delete removes it.
- **What you removed** comes back by *Put back* below the colours, or by `Ctrl/Cmd+Z` while you are in the picker, until you change something else in the palette or close the picker.
- **From this drawing** and **From a picture…** in ⋯ make a palette of the colours in it: flat colours exactly as they are, and of soft or shaded paint up to sixteen that stand for it.
- **Import…** in ⋯ reads `.gpl` (GIMP, Krita, Inkscape), `.ase` (Adobe) and `.aco` (Photoshop) files. The first two can also be dropped on the window. Colours for print and in Lab are converted and may look slightly different.
- **Export as .gpl** and **Export as .ase** write files that those programs read. New palettes, renaming and deleting are in ⋯ too.

Palettes are kept in this browser, apart from your projects. A backup of all projects (see [Projects as files](#projects-as-files)) has them too.

## Clean shapes

Draw a line, an arc, a circle, a triangle, a rectangle or another figure of straight sides with the brush or the eraser, and **hold still at the end** for a moment: it becomes a clean one, painted with the same brush. Still holding, drag to turn it or change its size; Shift, or a second finger, makes it regular: a circle, a square, a line in steps of 15°. Escape puts back what you drew, and so does *As drawn* on the canvas once you let go. *Hold to snap to a shape* in the brush's settings turns it off; airbrushes never do it.

With the shape tools, Shift makes a square, a circle or another regular shape, and a line in steps of 15°.

## Smudging

**Smudge** (`Z`, on a phone beside the pencil) pulls paint along as a finger would: drag from one colour into another to blend them, or out over an edge to draw it out. *Strength* says how far paint goes, and with a pen so does the pressure; `[` and `]` change the size. In *Smudge settings* (on a phone, below):

- *Softness* fades the finger out towards its edge, and *Tip of the brush* gives it the shape of your brush.
- *Finger painting* begins each stroke with the colour on your finger.
- *All layers* picks up all that shows and puts it on the layer you are on, so you can smudge on an empty one above and leave the drawing below as it is.

It keeps to a selection, to a layer whose padlock is closed and to the guides, is mirrored by symmetry, and works on masks. A big finger may take a moment to catch up, above all with many mirrored copies; you can go on meanwhile, and Undo or Escape calls the stroke off.

## Liquify

**Liquify** (`Shift+Z`, on a phone beside Smudge) bends what is on a layer as if it were soft: put a smile on a face, or make a straight tree crooked.

- *Push* moves things along as you drag. Hold still for the others: *Twirl right* and *left* turn what is under the brush, *Pinch* draws it together and *Bloat* blows it up, each the more the longer you hold; `Alt` as you press does the opposite. *Restore* straightens again what you rub over.
- **It stays open until *Done*** (Enter), which makes one step of it all. Until then Undo and Redo go through your single presses (one Undo too many, and Redo has them again as one step), *Reset* takes everything back, and *Cancel* (Escape) leaves as if nothing had been. If that was a slip, *Bring back* has it all again for 15 seconds. You can zoom, pan, turn the page or look at something else meanwhile; another tool or command keeps what you have.
- However often you push something about, it stays as sharp as it was, since it is always bent from what was there at the start.

It keeps to a selection and to a layer whose padlock is closed, is mirrored by symmetry, and works on masks.

## Gradients

**Gradient** (`Shift+G`, on a phone beside the fill) lets one colour go over into another: drag from where it begins to where it ends. It starts as your stroke colour that fades out, laid over what is there, which makes a sky on a white page or the shadow in a selected shape.

- *Linear* goes along your drag, *Radial* outwards from its start, *Reflected* to both sides, and *Angle* once round. Shift keeps the line to steps of 15°.
- **It stays open until *Done*** (Enter): drag an end, the line or a dot on it, or change its kind, colours or opacity, and it is drawn anew. A new drag beside it replaces it. *Cancel* (Escape) takes it away; if that was a slip, *Bring back* has it again for 15 seconds. Another tool or command keeps it. Enter with none open lays one from top to bottom.
- **The strip in the bar** opens its colours. Press on the strip to add a stop, drag one to move it, drag it off or press Delete to remove it, and give it a position, an opacity and a colour: *Stroke* or *Fill*, which go by the drawing's two, or one of its own. Below are gradients to choose from. *Save* adds yours, for every drawing; a right-click on one, or a long press, removes it.

It keeps to a selection and to a layer whose padlock is closed. On a mask one drag fades the whole layer out.

## Symmetry drawing

With the brush, the eraser, Smudge, Liquify, a shape or the fill, open **Guides** in the top bar (on a phone, *Symmetry* in the tool's settings) and mirror what you draw left/right, up/down or four ways, or draw a kaleidoscope of 3 to 16 slices. `Y` turns it on and off. Drag the handles beside the canvas, or use "Move centre", to move the centre (by click, tap, or the arrow keys and Enter). *Angle* tilts the mirror lines, and *Show symmetry lines* hides the lines while the mirroring carries on. They are never part of the image. A fill also fills the matching shape on each mirrored side; a shape with no counterpart is filled alone. Turning or flipping the image takes the lines along. In Child Mode, the butterfly button mirrors left to right.

## Perspective and grids

Below symmetry, **Guides** also has 1-, 2- and 3-point perspective, a grid and an isometric one. `Shift+Y` turns the one you chose on and off. Their lines are never part of the image, and turning, flipping, cropping or resizing the image takes them along.

- **Strokes follow them.** With the brush, the eraser or Smudge a stroke runs along the nearest line of the guides from where you begin; so does the line tool. Hold Shift as you begin to draw one freely, or untick *Follow* and hold Shift for those that should follow.
- **Rectangles and ellipses lie in the scene.** With 2- or 3-point perspective drag about level for one on the floor (above the horizon, on the ceiling) and slanted for one on a wall; with 1-point, along a line to the point for the floor or a side wall, and across it for the wall in front. The canvas names the side while you drag. Shift, pressed after that, makes a square or a circle in a grid, on an isometric side or on the wall in front.
- **Put the points where you need them.** *Edit points* lets you drag them and the horizon. A point beside the view has a handle at its edge, which says how far off it is; zoom out as far as 2% to reach it. Arrow keys move the handle you used last, and the fields in the panel take exact positions, also far beside the page.
- Grids have a *Spacing* and an *Angle*. *Show lines* hides the lines while strokes go on following them.

## Selections

With the select tool, drag to select an area; its outline marches and stays until you deselect, with any tool. The bar (on a phone, the tool's settings) has five shapes for it:

- **Rectangle** and **ellipse**: drag; Shift pressed after the drag has begun makes a square or circle.
- **Lasso** (`F`): draw round the area.
- **Polygon**: click its corners; a double click, a click on the first corner, Enter or *Done* closes it, and Backspace takes the last corner back.
- **Wand** (`W`): click a colour to select what is like it, as far as *Tolerance* says: only what hangs together with it (*Connected*), on this layer or as the drawing looks (*All layers*). To move or delete a shape you picked without leaving a thin line of its edge, *Grow* the selection by 1 or 2 px first.

*Smooth edge* softens the steps along the outline; turn it off for pixel art. The four buttons beside the shapes start a new selection, add to the one there is, subtract from it or keep only what both have; holding Shift, Alt or both as you press does the same. Ctrl/Cmd+Shift+A, "Select pixels" in the layers panel's menus or Ctrl/Cmd+click on a layer's picture there select what is on a layer.

Once something is selected:

- Drag inside the outline to move the pixels, or drag a handle to resize or turn them (with Shift evenly, with Alt about the middle); the ✓ and ✗ beside them, Enter and Escape, or a click outside finish or call it off. The outline goes along, and pixels and outline are one undo step. Ctrl/Cmd+drag moves only the outline.
- The arrow keys move the pixels by 1, with Shift by 10. With the move tool, a drag from anywhere moves them.
- Ctrl/Cmd+C, X, V and D copy, cut, paste and duplicate, Delete clears the area, and Ctrl/Cmd+T shows the transform's settings.
- Ctrl/Cmd+A selects all and Shift+I inverts. A click outside, Escape, or *Deselect* on the canvas ends the selection, and Shift+D ends it or brings back the last one.

All of this is also in the **Selection** panel in the bar (on a phone, below the shapes in the tool's settings), with a few things that have no key:

- *Move outline*: until *Done* or Enter, drags and the arrow keys move the outline without the pixels.
- *Grow* and *Shrink* move the edge by the *Amount*, and *Soften* blurs it, so that what you paint, move or delete fades out there. What isn't selected is shaded for a moment, to show how soft the edge has become. Where the selection reaches the edge of the page it stays full, unless you tick *Also at the page's edge*. Select all, soften by 100, invert and fill make a vignette.
- *Define brush* makes a brush tip of what is selected.

A big change of a large image can take a second or two. You can go on meanwhile, and Escape or *Cancel* on the canvas calls it off.

While something is selected, the brush, the eraser, Smudge, Liquify, fills, gradients, shapes, text, stamps and "Clear" change only what is inside, and soft edges in proportion. What will be cut off shows faintly while you draw a shape, type or place a stamp. Alt+Backspace fills the area with the colour. Text typed where nothing is selected isn't lost: it waits until you deselect or discard it, and with another tool in use *Edit text* on the canvas brings it back.

The fill tool's *Tolerance* says how different a colour may be and still be filled.

What is selected is undone, redone and saved with the project.

## Layers

The panel on the right (on a phone, *Layers* at the bottom) lists the layers, the topmost first. A press on one makes it the one you paint on; the eye hides it, the padlock keeps what is see-through on it that way, and a double press on its name renames it. The buttons below the list add layers, group them, give them masks, add adjustments and delete; every command is in the menus, the **⋯** button or a right click on a layer.

So a figure can be put together without ever spoiling a part of it: lines on a layer of their own; below them the colours, with the shadows on a *Multiply* layer clipped to them; all of it in a group, which moves as one; a photo behind it, cut out with a mask; and curves on top for the light of the whole. All of it can be undone, is stored with the project, and shows in an export as on the screen.

### Blend modes

In the layers panel, the list beside a layer's opacity says how it mixes with what is below it: sixteen modes, from Darken and Multiply to Hue and Luminosity. Over see-through areas a layer keeps its own colours, on screen as in an export.

### Groups and clipping

- **Group** (Ctrl/Cmd+G) puts the active layer into a group, with what is clipped to it. A group can be hidden, faded or given a blend mode as one, and hold further groups; its triangle folds it. Grouping neighbouring layers changes nothing in the picture: a new group lets its layers "Pass through". (Only several clipped layers with blend modes, or a clipped adjustment, that go into one without the layer they are clipped to are on their own there.) With Normal or another blend mode, they mix only among themselves first. **Ungroup** is Ctrl/Cmd+Shift+G.
- **Clip to layer below** (Ctrl/Cmd+Alt+G) shows a layer only where the one below it has something, so you can shade a shape without going over its edge. Several in a row clip to the same layer, and stay with it when it changes places in the list, is grouped or duplicated. The same command releases it, as does the ↴ button beside the layer's blend mode.
- **Duplicate** (Ctrl/Cmd+J) copies a layer, or a group with all that is in it. With something selected, only the selected pixels go to the new layer.
- **Merge** (Ctrl/Cmd+E) makes one layer of a group, of a layer and all that is clipped to it, or of a layer and the one below.

**Moving and transforming a group.** With a group chosen, the move tool moves everything in it, hidden layers too, and Ctrl/Cmd+T scales, turns, skews or flips it all at once, as a single undo step.

**Changing the order.** Drag a layer up or down the list; a line shows where it goes. Drop it on the middle of a group to put it in, at the top; hold it over a closed group to open that. Below the last layer in a group, drag to the left to come out of the group. On a touch screen, hold a layer for a moment to pick it up when the list is long enough to scroll. A layer's arrows go through the list a row at a time, into open groups and out again.

**Several layers at once.** Ctrl/Cmd+click marks layers besides the active one, Shift+click all up to it. On a touch screen choose *Select layers* in ⋯ and tap them. The buttons, menus and shortcuts, and dragging, are then for all of them. A plain click, Escape or *Done* ends it.

**By keyboard**, Tab to a layer's name: the arrow keys go from name to name and fold groups, Enter chooses, Shift+Enter marks up to there, F2 renames, and the menu key opens the menu.

To paint, or to move only what is selected, choose a layer: a group has no pixels of its own, though it may have a mask (below). In Child Mode, a layer that paint wouldn't show on is left alone, and what is painted goes on the topmost layer or on a new one above everything.

### Masks

A mask hides parts of a layer, or of a whole group, without deleting anything: paint on it to hide, and paint again to bring back.

- **Make one** with the mask button below the layers list or Shift+M. It shows everything at first, or with something selected only that. With Alt (or *Add mask that hides* in ⋯) it is the other way round.
- **Paint on it.** The mask's picture beside the layer's own has a ring while it is the one being edited, and the canvas says so. In place of the colours there are *Hide*, *Show* and a slider for anything between. The eraser does the opposite, so `B` hides and `E` brings back. Everything else works on a mask too: shapes, fill, gradients, text, stamps, smudging, selections, symmetry.
- **Go back to the layer** with *Edit layer* on the canvas, a press on its picture, or Shift+M, which switches between the two. A group has no pixels, so with a group chosen paint always goes to its mask.
- **The buttons under the layer**, which ⋯ has by name, turn its mask off and on, show it alone in black and white, invert it, link it to the layer, select what it shows (also Ctrl/Cmd+click on its picture), apply it, which deletes what it hides, or delete it.

A linked mask goes along when its layer, or the group around that, is moved or transformed. Unlink it to slide the picture about behind it, or choose the mask's own picture to move only the mask.

If a stroke doesn't show because a mask, a group or the layer below hides it, the canvas tells you which.

### Adjustment layers

An adjustment changes the colours of everything below it without touching a pixel, so it can be altered or deleted at any time. The half-filled circle below the layers list adds one: *Brightness and contrast*, *Levels*, *Curves*, *Hue and saturation*, *Colour balance*, *Invert*, *Posterise* (a few flat steps of each colour), *Threshold* (black and white) or *Gradient map* (dark to light becomes the colours of a gradient).

- **Set it** in the box that opens beside the list (on a phone, a sheet at the bottom). The drawing changes as you drag, and each drag is one undo step. Hold *Compare* to see the drawing without it; *Reset* starts over. The icon in its row opens and closes the box.
- **On a curve**, press to add a point, drag to bend, drag a point out or press Delete to remove it. The arrow keys move the chosen point by 1, with Shift by 10.
- **Use it on a part.** With something selected, a new adjustment works only there. It always has a mask, so painting while it is active hides it from where you paint.
- **Use it on some layers.** Clip it to the layer below, or put it in a group whose blend mode is *Normal* instead of *Pass through*. *Merge down* works it into the layer below.

Opacity makes it weaker, and Curves in *Luminosity* change light and dark but not the colours.

### Filters

Under *Filters* in the same menu are *Blur*, *Sharpen*, *Noise* (the look of grain or paper) and *Pixelate*. They are layers as well, with a mask, opacity and a box of their own, so nothing is lost and you can go on painting below them. But when added, a filter works on the active layer or group alone, and stays with that wherever it goes.

- **This layer** and **All below** in its box say what it works on, and switch between the two. Dragged in the list, it works on the layer it is dropped above.
- **Keep the outline**, for Blur and Pixelate, changes the colours of a shape but not its edge. It is on from the start for a layer whose transparent pixels are locked.
- **Apply to layer** works it into the pixels for good. The picture stays as it is; if that can't be, the button says why. To change only a part of a layer: select it, add the filter, apply it.
- Its mask goes along when its layer is moved or transformed, unless you unlink it.
- **A glow** is a Blur whose mode is *Screen*, on bright lines on a layer of their own. **A vignette**, a picture that gets darker towards its corners, is *Curves* or *Brightness and contrast* with a radial gradient on its mask.

Paint under a wide Blur can end up too faint to see, which the canvas tells you. *Resize image* makes a filter's radius or size larger or smaller along with the drawing.

## Changing the whole image

Click **Image** (the picture and the size) in the top bar (on a phone: More, then "Whole image") to resize the image, resize the canvas around it, or rotate and flip it. *Resize image* stretches or shrinks the drawing, smoothly or pixel by pixel. *Resize canvas* adds or trims space around it, with a preview; the arrows between width and height turn the size on its side. Each applies to every layer and is one undo step. `Shift+H` flips the image left to right, handy for checking a drawing, `Shift+V` flips it upside down, and `Shift+L` and `Shift+R` turn it left and right. On a large drawing this can take a few seconds, as can merging or turning many layers; a sign on the canvas says what is being done.

A new project can be any size, too: "This screen", which is where a phone starts, makes one that fills the space you have to draw in. Its background is white or transparent.

Opening a project makes room for it: what the one before took in memory is freed. If there still isn't enough for it, Ketchup says so and offers to try again; the project stays stored as it was. If the browser ends the page while a project opens, as phones do that run out of memory, the next start leaves that one closed, opens another and offers to try it again.

## Turning the view

Turn the page as you would a sheet of paper, or mirror it to see mistakes: only what you see changes, never the drawing.

- **With two fingers**, turn them on the canvas while you pinch or drag. The page catches when it is upright or at a quarter turn. The hand tool's bar (on a phone, *View* in the menu) has a tick box to switch this off.
- **With the keyboard**, `4` and `6` turn it by 15°, `5` puts it upright and `N` mirrors it.
- **With a mouse or pen**, hold Space and drag to move the page with any tool, or Shift+Space to turn it.
- **With buttons**, below the navigator, in the hand tool's bar and in a phone's menu; a field there takes any angle.

While the page is turned or mirrored, a badge on the canvas says so; press it to go back. A project opens again as you left it.

## Install

On browsers that support Progressive Web Apps, use the browser's install action to add Ketchup to your home screen or applications. Once the app has been loaded online, its interface is also available offline; drawings and projects remain in local browser storage. Installed from Chrome or Edge on a computer, it also opens `.ketchup` and Photoshop files by a double-click.

## Projects as files

Projects are stored in the browser, on the device they are made on. To take one elsewhere, or to have a copy that outlasts the browser's storage, choose **Save a copy to a file…** in the project menu at the top left (on a phone: More, "Save a copy…"; `Ctrl/Cmd+Shift+S`). The `.ketchup` file holds the whole project: every layer with its groups, masks and adjustments, the selection, the tools, the recent stamps, and the brush in use if it is one of your own. The dialog names those, since they go to whoever gets the file. The undo steps stay behind, and so does the [time-lapse](#watching-how-a-drawing-was-made) unless you tick **With its time-lapse**: whoever gets the file then sees everything that was on the page as you drew. It is a copy: the project itself stays in the list and goes on saving itself. The button in a project's row does the same without opening it.

**Open a file…** (`Ctrl/Cmd+O`), or dropping it anywhere on the window, opens such a file as a new project and never replaces one. Later versions of Ketchup go on opening the files you save now. A file that is damaged is opened as far as it can be read, once you agree to what would be missing. A picture opens as a project of its own size, too; dropped on the window it becomes a layer of the open drawing instead.

Photoshop files (`.psd` and `.psb`) open the same way, with their layers: names, groups, clipping, opacity, blend modes, masks and the adjustments that Ketchup has. If nothing that shows is lost, the project is simply there. Otherwise you see first what will be different, with the picture that is saved in the file beside what it looks like in Ketchup: effects such as drop shadows are missing, and text, shapes and smart objects become pixels. You can open such a file **with its layers** or **as one picture**, exactly as it was saved. **What differs** in the message after opening shows the comparison again. The way back is PSD in the export dialog (below). A file that is larger than Ketchup or your device can hold is offered at half the size or less. Files in Lab or multichannel colour can't be opened; those for print can, with colours that are near.

**Back up all projects…** in the same menu makes one file of every project, as last saved, and all your brushes, palettes and gradients, for a new device or for safe keeping: browsers can lose what they store. Opening that file shows what is in it. Tick the projects you want back and press **Restore**; those that aren't in your list are ticked already, and so are your brushes and palettes if some are missing. Nothing you have is replaced: a project that is still here comes back beside it as a copy, and one whose name another project has gets a number after it. Time-lapses are in a backup unless you untick them. Where there isn't room for both, a drawing comes back without its own, which is said beside its name. A project that can't be read, when backing up or restoring, is named and doesn't keep the others from it.

**Storage…**, also there, says whether the browser keeps your drawings or may delete them when space runs low, what they take, and when you last made a backup. Chrome and other browsers built like it are asked to keep them without a word, once you have drawn something; others may put a question to you, so there Ketchup asks you first, once, on another day than your first. Safari deletes what a site stores after seven days without a visit, unless Ketchup is on your Home Screen or in your Dock. There it starts empty: back up in Safari first and open the backup in the installed app.

If the browser's storage is full or a project can't be stored for another reason, the message that says so offers a copy in a file, with what is on screen in it.

## Watching how a drawing was made

Ketchup records how a drawing comes about: what each step changed in the picture, and for a brush stroke the way it took. **Time-lapse…** in the project menu (on a phone, in *More*) plays it from the first stroke, as long as you like or as it was drawn. Drag the slider to go back and forth. *Larger* fills the window. **Make video** makes an MP4 of just what plays, up to 1080×1920 or 1920×1080 and ten minutes, which you can download or, on a phone, share. The browser makes it on your device: Chrome, Edge, Safari 16.4 or later, and Firefox on a computer can. *Export image* leads there too.

- What you undo isn't in it, but what you painted over, hid or deleted later is, and so it is in a video. Layers, selections and clock times aren't recorded as such, and nothing is while Child Mode is on.
- The recording stays in this browser. It is never in the images you export, and only in a file you save where you ticked the box for it. A drawing opened from such a file can be watched from its beginning, and goes on being recorded. Of a file that lacks its last changes, because recording was off for a while, the rest comes in at once.
- Under *Recording* you can turn it off for this drawing or for new ones, see how much room it takes, and delete it, or those of all drawings. Deleting them leaves the drawings as they are.
- A recording takes at most 100 MB, and all of them together a tenth of what the browser gives Ketchup. Beyond that the oldest parts are kept in less detail. If storage is full, time-lapses are shortened or deleted to make room for your drawings, and Ketchup tells you.

An editor in another page records nothing unless that page asks for it ([Embedding](#embedding)).

## Exporting

The download button (on a phone, More, then "Export…"; Ctrl/Cmd+S or Ctrl/Cmd+Shift+E on a keyboard; the drawing itself is saved as you go) opens a dialog with a preview. Choose PNG, JPG or WebP (where the browser can write it), a size from 0.5x to 3x or a width or height of your own, and a transparent background, then download the image, copy it, or share it on touch devices that support that. The settings of the last export are remembered, so pressing Enter exports the same way again. A file name or size you typed is offered again for that project until you close the tab (the name also goes when you rename the project, the size when the drawing's proportions change). A drawing with see-through areas keeps them unless you untick "Transparent background"; otherwise, and in a JPG, they are filled with white. For one drawn on the white first layer, "Transparent background" makes the white see-through: laid on white the image looks the same, but white inside the drawing goes too, so another project starts without it. White paper on a layer of its own is left out instead. In Child Mode the button downloads a PNG straight away.

**PSD** takes the layers along, for Photoshop, Krita and other programs: names, groups, clipping, opacity, blend modes, masks and adjustments, with a picture of the whole for programs that show only that. It has the drawing's own size, and what is see-through stays so. Whatever the other program would show differently is listed below the formats before you download. Filters, which Photoshop has only for its own layers, are in the picture of the whole but not in the layers, unless you apply them first. A clipped group, for example, which Photoshop doesn't have, becomes something that looks the same: its layers clipped one by one, or one layer. The selection, tools and brushes stay behind, so to go on in Ketchup, save a copy to a file instead (above); the dialog has a link for that.

## Embedding

Another page can host the editor and keep the image itself, for example an app that stores images on its own server. `npm run build:lib` writes `dist-lib/ketchup.js`, one self-contained ES module (Lit included) that defines the `<drawing-app>` element when loaded:

```html
<drawing-app embedded tabindex="0" style="height:80vh"></drawing-app>
<script type="module">
  import './ketchup.js';

  const app = document.querySelector('drawing-app');
  await app.whenReady();
  await app.openImage(await (await fetch('/image.png')).blob(), { name: 'image' });

  app.addEventListener('save-request', async () => {
    const blob = await app.exportImage({ type: 'image/png' });
    const res = await fetch('/image.png', { method: 'PUT', body: blob });
    if (res.ok) app.markSaved(blob);
  });
</script>
```

The `embedded` attribute (or property, set before the element is connected) means the host owns the document. The editor then keeps its working state in memory instead of IndexedDB and does not autosave it (unless you pass your own `storageBackend`), hides project switching and creation (recent stamps carry over from one opened document to the next), and answers the Save button and Ctrl/Cmd+S with a `save-request` event instead of opening the export dialog.

To keep more than a picture, such as layers and masks to go on with later, store the document as a Ketchup file, with or instead of the image: `exportProject()` gives a `Blob` of the type `application/x-ketchup`, and `openProject()` opens it again. It opens Photoshop files (PSD and PSB) too, and its `notes` then say what of the file is lost; `exportImage({ type: 'image/vnd.adobe.photoshop' })` writes one.

```js
const file = await app.exportProject();
if ((await fetch('/drawing.ketchup', { method: 'PUT', body: file })).ok) app.markSaved(file);
// Later:
const { notes } = await app.openProject(await (await fetch('/drawing.ketchup')).blob(), { name: 'drawing' });
```

Store the file as it is, byte for byte. A page that lists such files may read their small picture without opening them: bytes 12 to 15 (big-endian) are the length of a JSON text in UTF-8 that begins at byte 20; `projects[0].thumbnail` in it is null or an index into its `blobs`, a list of `[size, type]`; and the contents of those blobs follow the JSON end to end. It is a PNG of at most 256 pixels a side that shows the whole page (in files of projects not changed since Ketchup had files, the view as it was last).

With the attribute `record-time-lapse` (or the property `recordTimeLapse`) the editor also records [how the document comes about](#watching-how-a-drawing-was-made); without it, it records nothing. **Tell the people who draw.** The editor itself says nothing of it, and a recording, a video and a file with one show what was painted over or deleted, though not what was undone. The recording is kept with the editor's other working state, belongs to the document and goes with it. To go on with it another day, store it in the file:

```js
app.recordTimeLapse = true;
const file = await app.exportProject({ timeLapse: true }); // `openProject()` takes it up again
const video = await app.exportTimeLapse({ seconds: 15 }); // an MP4
```

A custom `storageBackend` implements the exported `StorageBackend` interface (see `MemoryBackend` for a complete one). Its `blobs.get` should reject with the exported `StorageNotFoundError` (or any error whose `name` is `"StorageNotFoundError"`) for a blob that no longer exists: loading then drops the undo steps that needed it instead of failing. Any other error fails the load and leaves stored data as it is. Store and return records whole, including fields it doesn't know, since newer versions add some: a layer's `kind`, `parent`, `clipped`, `closed`, `adjustment` and `mask` hold the groups, clipping, masks and adjustments, and a layer without `imageBlobRef` is a group or an adjustment. A drawing whose records come back without them opens with its pixel layers in one list, and says so. A page with an older copy of the library keeps adjustments and filters that it lacks, and shows them as unknown. Reject writes that run out of space with `StorageQuotaError`. Optionally, `addProject(contents, signal)` stores a whole project at once or, if anything fails, nothing of it; without it the editor stores the parts one after another and takes them back. Optionally too, `timeLapses` (a `TimeLapseStore`) keeps the recordings; a backend without it records nothing. `projects.delete` must delete a project's recording with it. `palettes` (a `PaletteStore`) keeps the person's palettes, which are of no project; without it they last for as long as the editor does. A store that gives no answer within 30 seconds counts as one that rejects. Then `exportProject({ timeLapse: true })` still resolves, to a file without what couldn't be read of the recording, while `exportTimeLapse()`, `deleteTimeLapse()` and `openProject()` of a file whose recording can't be stored reject.

| Member | What it does |
|--------|--------------|
| `whenReady()` | Resolves once storage is open and a document is on the canvas. |
| `openImage(blob, { name })` | Replaces the document with the image, at its own size, on one layer, with empty history. Transparency is kept. Rejects, leaving the document as it was, when the image is larger than the document limit or the browser cannot hold a canvas that large. This, `newDocument` and `openProject` run one at a time, in call order. |
| `newDocument(width, height, { name, background })` | Replaces the document with a blank one; `background: null` makes it transparent (default white). |
| `openProject(blob, { name, psd, signal })` | Replaces the document with the project in a Ketchup file, or a Photoshop file: layers, groups, masks, adjustments, selection, tools and recent stamps, with empty history, the whole page in view and not in Child Mode. A time-lapse in the file comes in if `recordTimeLapse` is on. Resolves to `{ notes }`, sentences for the person about what of the file isn't there (of a Ketchup file as a rule none; of a Photoshop file whatever is missing, looks different or becomes pixels, and that it was made smaller if it was too large). `psd: 'flat'` opens the picture that is saved in a Photoshop file on a single layer instead of its layers; the default is `'layers'`. Rejects, leaving the document as it was, when the file is damaged, cut short, of another kind, a backup of several projects, made by a newer Ketchup in a way this one can't show, or too large for the device: with an error named `FileProblem` (the class is exported) whose `message` can be shown as it is. An `AbortSignal` calls it off, with the signal's reason. |
| `exportImage({ type, quality, background })` | Commits work in progress (a transform, a floating selection, text) and flattens the visible layers into a `Blob`. Runs in call order with `openImage`, `newDocument` and `openProject`: it renders the document open when it was called, after any replacement called before it. Transparent by default; JPEG gets a white background. A browser that cannot encode `type` returns PNG, so check the Blob's `type`. With `type: 'image/vnd.adobe.photoshop'` the `Blob` is a PSD with all layers, hidden ones too, at the document's size and transparency (`quality` and `background` don't apply); that rejects with a `FileProblem`, whose `message` can be shown as it is, for a drawing too large for a PSD (2 GB). |
| `exportProject({ timeLapse })` | Commits work in progress like `exportImage`, and in the same order, and resolves to a Ketchup file (`application/x-ketchup`) of the document with everything but its undo history. With `timeLapse: true` what was recorded is in it too (default false). |
| `recordTimeLapse` | Whether to record how the document comes about (attribute `record-time-lapse`, default false; only heeded when embedded). Turned off, what was recorded stays. |
| `showTimeLapse()` | Opens the app's viewer, where the person can watch the recording, make a video of it and delete it. |
| `exportTimeLapse({ seconds, background, signal, onProgress })` | Resolves to a video (`video/mp4`, no sound) of what was recorded, `seconds` long (default 30, at most 600) or as long as drawing took if that is less, on `background` `'white'` (default) or `'black'` where the page is see-through. Of the document that is open when it is called, whatever is opened meanwhile. `onProgress` gets how much is done, 0 to 1. Rejects with a `FileProblem` where nothing is recorded or the browser can't make videos, and with the reason of `signal`. The video isn't a copy of the document, so don't give it to `markSaved`. |
| `deleteTimeLapse()` | Deletes what was recorded, without asking. With `recordTimeLapse` on, recording goes on from the document as it is. |
| `modified` | True when the document changed since it was opened or last marked saved, including text still being typed. Undoing back to that point makes it false again, unless the undo history has since dropped it (it keeps 50 steps). |
| `markSaved(blob?)` | Records the document as saved as the export that produced `blob` (an image or a Ketchup file) has it, so edits made while the host was storing it, and later exports still in flight, still count as modified. Without `blob`, the last export's document, or the document as it is if nothing was exported. A `blob` exported before the document was replaced is ignored; one that no export returned counts as no `blob`. |
| `palettes` | The person's palettes beside *Basic*, as `{ name, colours }[]` with colours as hex digits (`#12ab34`). Set it, also before the editor is in the page, to offer your own: they take the place of all there are, and what is no colour is left out. In memory unless `storageBackend` has `palettes`. |
| `palettes-change` event | Somebody has changed `palettes` in the editor. |
| `save-request` event | Save was asked for (button or Ctrl/Cmd+S). Only fired when embedded. |
| `modified-change` event | `modified` flipped; `detail.modified` is the new value. |

All events bubble and cross shadow roots. Documents are limited to 16384 pixels a side.

## Development

```bash
npm install
npm run dev        # the app at localhost, as you change it
npm run build      # type check and production build
npm run build:lib  # the editor as one file, for other pages
npx vitest run     # the tests
```

It is built with Lit, TypeScript and Vite, and has no server. `CLAUDE.md` describes how it works inside, and `docs/plans` why.
