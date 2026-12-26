# Time-lapse: plan

Ketchup records how a drawing comes about, by itself, so that it can be watched again from the first stroke, scrubbed through and shared as a video. What is recorded is the **picture, step by step**: after each step the part of the finished picture that changed, at video size, and for a brush stroke also the path it took, so that it grows on screen as it was drawn. Nothing is ever painted a second time by the engine. A recording therefore looks the same on every device and in every later build, whatever becomes of brushes, tips, blend modes or the renderer, and every kind of step is in it, those still to be invented too.

Numbers were measured with small Playwright scripts and a prototype of recorder, player and muxer in headless Chromium 159, 4 cores, no GPU, on 4096×4096 unless said otherwise. No other browser could be tried; §3.10 says what rests on documentation.

## 1. What people can do

### 1.1 Recording

- **It is on by default** in the standalone app, for new drawings and for those that exist, until someone says otherwise (§1.4). A time-lapse nobody switched on beforehand is the one people miss, and the cost isn't felt (§3.9).
- **The first time**, when the first step outside Child Mode has been recorded and no pointer is down, a notice stands in `.canvas-area`: "Ketchup records how you draw, so that you can watch it again or share it as a video: under Time-lapse in the project menu. The recording stays on this device." ("… in the More menu" on a phone) with **OK** and **Don't record**. Until it is on screen nothing is written to storage. *Don't record* turns both switches of §1.4 off (this drawing's and the one for new ones) and says for six seconds "Not recording, and what was recorded since you were asked is deleted. You can turn it on under Time-lapse in the project menu." The notice stays until answered, by its buttons, by turning a switch or by opening the viewer, which has the switches, and doesn't come back once it was in view for ten seconds. What one tab is told the others know.
- **Don't record deletes only what was recorded while the notice waited**, of this drawing and of others drawn on meanwhile. What a file or a backup brought stays, and so does what was recorded before, should the browser have lost what was set and the notice come a second time; those drawings just aren't recorded any further. For that, what is recorded before there is an answer goes in records of its own, and the settings (`unanswered`) say of each drawing which is the first of them.
- **An existing drawing** begins with the picture as it is now; its past isn't there and nothing pretends it is. The film opens with that picture. A picture, a PSD or a Ketchup file without a recording (§1.5) begins the same way.
- **What is in it**: every step that changes the picture, as it looked with all layers. Strokes grow along their path. Everything else (fill, shape, text, stamp, image, float, transform, move, layer, mask, adjustment, merge, showing and hiding) dissolves in. A crop, turn or resize cuts to the new page. Selecting, naming, locking, zooming and choosing leave nothing, as nothing of the picture changes.
- **What isn't**: anything not committed yet (a float before ✓, a slider before release, typed text); clock times (only how long each stroke took); layers as such; hidden layers; and **undone work**. A recording is what the steps now standing have made: Undo takes the step out of it (from storage too, at the next save), Redo puts it back. So nobody shares what they took back, repeated attempts at a line cost no space, and there is no option to show them.
- **Child Mode** records nothing, shows no notice and has no controls. What was drawn in it comes into the film as one change when Child Mode is left.
- **Gaps**: work done while recording was off, in Child Mode, or lost to a crash before it was stored comes in as one dissolve. The film never stops, jumps back or ends in something else than the drawing: its last picture is made from the drawing itself. (Only a tab that shows a drawing which another tab edits ends on the recording's.)

### 1.2 Watching

- **Time-lapse…** in the project menu (desktop) and the More menu (phone) opens a dialog (§2.2) and starts to play, except with reduced motion, where it waits on the finished picture for *Play*.
- Play, pause, and a scrubber for the whole film that shows the drawing going forward and back under the finger (§3.6). Pausing or thinking while drawing never shows: only strokes take time.
- **Larger** has the film fill the window, with nothing but the transport below it.
- **Length**: 15 s · **30 s** · 1 min · 2 min · As drawn. A film never plays slower than it was drawn, so lengths that aren't shorter than *As drawn* aren't offered; a drawing of ten strokes has *As drawn* alone. The last choice is remembered.
- The film begins with half a second of the first picture and ends with two seconds of the finished one; both count towards the length.

### 1.3 Sharing it as a video

- **Make video** makes an MP4 of what the viewer plays: same length, same pictures, 30 frames per second, up to 1080×1920 or 1920×1080 in the page's own proportions, without sound. A progress bar and *Cancel* show meanwhile; then type, size in pixels, length and MB, with **Download** and, where the device can share such a file, **Share…**. (Two presses, since browsers allow sharing only right after one, and making may take longer.)
- A drawing whose first or last picture has see-through areas has **Background: White · Black** in the viewer; the film has the same. Any other is on white, whatever was chosen before, as only pages of another size show it.
- The dialog always says, below what the film can be, where a video can be made of it: "The video shows everything that was on the page as you drew, also what was painted over, hidden or deleted since."
- *As drawn* longer than ten minutes can be watched, not made ("Choose a shorter length to make a video.", beside *Make video*, which is `aria-disabled` then).
- A browser without a video encoder can watch, and says why it can't make one: "This browser can't make videos. Chrome, Edge, Safari 16.4 or later, and Firefox on a computer can."

### 1.4 Keeping, limiting, deleting

- The dialog's last section has two switches and, where something is stored, "12 MB, on this device" with **Delete time-lapse…** ("Delete how “Dragon” was drawn? The drawing itself stays. This cannot be undone."). After deleting, recording goes on from the picture as it is, if it is on. That picture waits in memory for the first step, so until then, as in an older drawing that was never recorded, the line is "Nothing is stored" and there is nothing to delete. A recording of which storage has nothing yet (the first save is still to come, or fails) is "12 KB, not stored yet".
  - **Record this drawing** is for this one alone. Off keeps what there is; what is undone later still leaves it.
  - **Record new drawings**, with "Also older ones that have no time-lapse yet.", is for every drawing that has no choice of its own yet, whenever it was made. A drawing's own is made with its first recorded step or by its switch; turning this one leaves the open drawing as it is. So whoever said *Don't record* isn't recorded in an older drawing opened later either, and whoever keeps one drawing private still has the next one's film.
- With recordings of more than one drawing: "All drawings: 240 MB" and **Delete all…**, which leaves the switches as they are.
- **A drawing's recording takes at most 100 MB, all of them together a tenth of what the browser gives Ketchup, between 1 and 4 GB** (never more than a quarter of it, on a device with little room). An hour of steady painting takes about 14 MB (§3.9), so the first bound is reached after some seven hours of one drawing, the second after 70 to 280 of all. Then the oldest parts are kept at half the size, as single pictures only where that isn't enough, and last of all fewer of those: old work gets coarser, recording never stops and nothing is asked. Someone who puts filter after filter on a photo gets there sooner, at a megabyte or more a step, and the bound holds all the same. The line then reads "100 MB, on this device. The oldest part is kept in less detail."
- **It never costs the drawing its place.** If storage is full as a drawing is saved, time-lapses give way before the save counts as failed, but no more of them than it takes: one drawing after the other, the one changed longest ago first and the open one last (§3.9). A notice says what it was: "Storage is full. To make room for your drawing, the time-lapses of 3 older drawings were shortened." / "… were deleted." / "… this drawing's time-lapse was shortened." A new project finds its place in the same way. Nor does it keep a drawing out: where a file or a backup finds no room, the dialog offers to make some by shortening or deleting the time-lapses of other drawings (§3.9), and nothing of them goes unasked, since the file still has what it brings. It isn't offered where all of them together wouldn't make up what is lacking, as far as the browser says how much that is. These notices stay until they are closed, also if the save failed in the end: what became of the recordings is so all the same.
- Deleting a project deletes its recording.

### 1.5 Files, backup, copies

- **Save a copy to a file** has a box **With its time-lapse (12 MB)**, unticked, with "Shows everything that was on the page as you drew, also what was painted over or deleted." Whoever gets the file can then watch it, and the drawing goes on being recorded there if recording is on. Undone work isn't in the file either, and if the recording lacks something of the drawing beside it (it was off for a while, a float was up), that comes in as one dissolve when the file is opened. Unticked, the file has nothing of it. The box is there only where something is recorded, and unticked again each time: the next file may be for somebody else.
- **Back up all projects** has **With their time-lapses (240 MB)**, ticked, since a backup is one's own; restored projects have theirs again. A drawing whose switch is off stays so in a backup, ticked or not. Where there is only room for a drawing without what it brings, from a file or a backup, it comes in alone, and the person reads "There was no room for its time-lapse."
- PNG, JPG, WebP and PSD never contain any of it. Work kept as a new project ("Keep as a new project") takes over the switch of the drawing it comes from: it begins a recording of its own, or none if that one had been switched off.

### 1.6 For hosts of the embedded editor

Off, unless the host turns it on; no notice, no menu entry, nothing stored. It is the host's to tell its users.

```ts
recordTimeLapse: boolean;                 // attribute `record-time-lapse`, default false
showTimeLapse(): Promise<void>;           // the viewer
exportTimeLapse(options?: { seconds?: number; background?: 'white' | 'black'; signal?: AbortSignal; onProgress?: (share: number) => void }): Promise<Blob>;
deleteTimeLapse(): Promise<void>;
exportProject(options?: { timeLapse?: boolean }): Promise<Blob>;   // default false
```

`exportTimeLapse` defaults to 30 seconds and rejects with a `FileProblem` where nothing was recorded or no encoder is there. `openProject` takes a file's recording in if `recordTimeLapse` is on, else leaves it out. In the embedded viewer the *Delete all* line and the switches are missing. A backend without `timeLapses` (§3.5) records nothing, and `showTimeLapse` rejects there as well.

What a host turns off stays until it is deleted or another document is opened, and goes on where it is turned on again. A drawing's own switch, which may be in a file from the app, doesn't count here (`ignoresSwitch`), nor is any setting of the app on the same site read or written. A document whose recording is damaged opens without it, which `notes` say. `exportTimeLapse` takes the document in its turn among the host's calls, recording and all, and makes the video after that, so whatever is opened next neither waits for it nor takes anything from it.

## 2. Where it is

### 2.1 Entrances

- `PROJECT_COMMANDS` gets `{ id: 'time-lapse', label: 'Time-lapse…', short: 'Time-lapse…', icon }` between *Save a copy* and *Back up*: a play triangle in a circle with an arrow around it, in `tool-icons.ts`. The desktop's project menu, the phone's More menu and the phone's screen over a read-only drawing take it from there. In the two menus a small word at the end of the row, where shortcuts stand, says **On** or **Off**, so the state can be seen without opening anything; it is part of the button's name ("Time-lapse…, on"). A tab that only shows a drawing which another edits doesn't know and says neither. Where nothing keeps recordings (a backend without `timeLapses`) there is no entry.
- In the export dialog, under the formats, a text button **Make a time-lapse video…**, where a recording has at least one step, also if that is known only once the dialog is open. It closes that dialog and opens the viewer. This is where people look who think "share".
- **No shortcut of the app's own**: the viewer is opened seldom, and what is free with Ctrl/Cmd+Shift belongs to browsers (T, N, W, P, B, O, R, Delete). Standalone only the menu is needed; the menu is hidden in Child Mode as before.
- `_projectCommand('time-lapse')` finishes a stroke, shape or move under way (`finishStroke`), typed text and a fill, as Export does; a float or crop stays, and the last picture shows the float where it is. Not while `_betweenProjects`. In a read-only tab it plays what is stored. That may have gone on since this tab loaded the drawing, if it shows any (`_hasContent` is false, where *Save a copy* reads from storage too), so there the film ends on the last recorded picture and takes nothing from the canvas. With stranded work it answers `KEEP_FIRST` like the other commands: what is stored is another tab's by then.

### 2.2 The viewer

`time-lapse-dialog` extends `EditorDialog` (heading, scrolling body, fixed footer; bottom sheet on upright phones; Escape and focus as in the others), `--dialog-width: 720px`.

```
Time-lapse                                        "Dragon"
┌────────────────────────────────────────────────┐
│                    stage                       │   canvas, role=img, "Time-lapse of Dragon"
└────────────────────────────────────────────────┘   a press on it plays and pauses
(▶) ├────────────●──────────────┤ 0:12 / 0:30  (⤢)
Length      (15 s)(30 s)(1 min)(2 min)(As drawn 14:20)   radios, 44 px high on touch
Background  (White)(Black)                               only if something is see-through
The video shows everything that was on the page …
▸ Recording   On · 12 MB                                 <details>: switches, sizes, delete
──────────────────────────────────────────────────
                               [Close] [Make video]
```

- The stage keeps the last page's proportions within 50% of the window's height. It shows the pixels of a small page (pixel art) hard-edged, where that is six times as small as a video or more; one that is shown only a little larger than it is would have some rows twice as high as others, and ragged lines. In a window at most 500 px high (a phone on its side) stage and transport stand left, the rest right. Nothing scrolls but the body; at 390×844 stage, transport and lengths are in view without scrolling.
- **Larger** (⤢, F) makes the dialog as large as the window, on every device, with stage and transport alone; **Smaller** (the same button), F or Escape goes back. It is the dialog that grows: the Fullscreen API is for videos only on an iPhone, and Escape would be the browser's.
- **Keys** (within the dialog; none reach the app): Space or K plays and pauses unless a button, radio or the summary has focus, for which Space is its own; on the scrubber ←/→ go a second, Page Up/Down five, Home/End to the ends; F is *Larger*. Enter outside a button does nothing. First focus is *Play*.
- **Names and speech**: the button is "Play" / "Pause"; the scrubber is `input type=range` named "Position" with `aria-valuetext` "12 seconds of 30"; a drag of it pauses the film, which goes on after if it was playing. Nothing is announced while it plays; "Paused at 12 seconds", "The end", "Making the video", "Video ready, 4.2 MB" go to a polite live region.
- **Footer**: *Make video* → progress with "Making the video… 42%" and *Cancel* → "MP4 · 1080 × 1350 · 0:30 · 4.2 MB" with *Share…* and *Download*. Another length or background brings *Make video* back; one that was made is kept until then or until the dialog closes. Escape while it is being made calls that off and leaves the dialog open. The file is "Dragon time-lapse.mp4" (`exportFileBaseName`). Downloading it, or a sharing that fails, leaves the dialog open and says so beside the size: "Saved “Dragon time-lapse.mp4”. Look in your downloads.", "The video is ready now. Press Share again.", "Couldn't share the video. Download it instead." What goes wrong while it is made stands in the same place, with *Try again*, or *Reload* where the app was updated meanwhile. The viewer pauses as making begins, or both would take twice as long, and can be played on.
- **A tab that only shows the drawing** has *Record new drawings* alone, and "Another tab has this drawing open. That is where its recording is switched on and off, or deleted."
- **States**: nothing recorded and on: "Nothing recorded yet. Draw something, then come back." Nothing and off: "This drawing isn't being recorded." with *Record from now on*, which is its switch. Reading takes longer than 300 ms: "Reading…" over the stage. A part that can't be read is passed over (§3.8). A browser that can't record (§3.3): "This browser can't record drawings." In a tab that only shows the drawing, with nothing stored: "Nothing of this drawing is recorded yet." Storage that can't be read, or a film that can't be made or begun, as for want of memory: "The recording couldn't be read." A deletion that couldn't be stored: "The time-lapse couldn't be deleted. Try again." (it is, with the next save).
- It is one of `_forms`: it is dismissed, and a video under way called off, when the tab goes read-only, hands over or switches, and an update's reload waits for it.

## 3. Design

### 3.1 Why pictures

| | pictures of changed parts, with paths | strokes, replayed by the engine | a video while drawing |
|---|---|---|---|
| looks the same later | always | only while every brush, tip, pattern, blend, rounding and the RNG order stay as they are for ever | always |
| all kinds of steps | by nature | each needs its own replay, also of images, PSDs, filters | by nature |
| strokes grow | yes, very nearly as they did (§3.6) | exactly | they pop in, or the encoder runs while drawing |
| undo | cut off the end | cut off the end | impossible, or a video per step |
| seeking | ≤ one record, §3.6 | from the start, or with pictures as well | by key frames |
| cost while drawing | 6–9 ms after a stroke | none | an encoder beside the drawing, where there is one |
| an hour | 14 MB | 1 MB and all images | 5–20 MB |

The engine's replay would be smallest and exact today, but it would freeze the engine: CLAUDE.md's rules on seeded streams hold within one session, and no build could ever change a preset, `applyGrain` or `warpPerspective` again without spoiling every recording. History entries aren't usable either: they are per layer, trimmed to 50 and hold what was hidden.

### 3.2 What is captured, and when

`TimeLapseRecorder` (`src/time-lapse/recorder.ts`), owned by `DrawingApp`, is there while this tab edits a drawing. For one that isn't recorded and has no recording it reads the header (there is none) and does nothing more. Where there is a recording but recording is off, or in Child Mode, it is *paused*: it holds no picture, gives no trace, and only follows history (§3.4), so that work undone then leaves the recording too.

Recording size (`recordingSize`): the page as it is, with odd sides too, if its short side is ≤ 1080 and its long one ≤ 1920; a larger one is reduced until they are. So a small drawing keeps its very pixels. `last` is the recorded picture as the player will have it (RGBA, 4.7 MB for a square page, 8.3 at most).

1. **What changed.** `history-change` comes within the release, so there the recorder only works out which steps are new (§3.4) and keeps their entries. The job, in its slices, then marks **blocks** of 128×128 recorded pixels (64 where 128 would be more than 512 document pixels a side, as for 8192²; `blocks.ts`). Of a page that is reduced a change counts for two recorded pixels around it, as what is reduced is drawn with some of what lies beside it:
   - of a `patch` (with `parts`, or as one of `several`) those in which its `before` and `after` differ, looking no further than the first pixel that does (37 ms for a page of 4096² in which nothing does);
   - of a change of a layer's mask, as a `mask` entry or as the `mask` that a `patch` carries, also those in which the two let through differently: tile by tile, of which only those are looked into that aren't the same array or number. No mask, or one that is off, is 255 everywhere; `outside` is only beyond the page. A move or transform of a layer with its linked mask, and *Apply mask*, need both: an evenly coloured layer moved with its round mask at 4096² changed the picture in 15 blocks, of which the pixels mark 6 and the two together all.
   - Either, below a layer with a `reach`, is widened by `grown`. `isUnseenStep` marks nothing. Anything else marks the page, a `move` too: finding the box of what moved (`contentBox`) takes 33 ms a layer in one piece, capturing the page 0.25 s in slices that nobody feels.

   A step that falls out of history while it waits goes on waiting, but its entry is let go of, with its boxes, and the tiles that its masks don't share, marked whole. Where a step waits whose entry isn't there at all, the page is marked. One that is *called off* is dropped instead: Escape on a pasted picture, or a pinch whose press added a layer, takes the `add-layer` entry itself away (`_takeLayerBack`), so that it is neither applied nor redoable, though it never fell out. Falling out is for the oldest steps, as many as `getHistoryTrimmedCount` rose by in that change; any other that is gone was called off.
2. **When.** A job starts in a task of its own after the frame that showed the change (`requestAnimationFrame`, then the next task): for a stroke just drawn at once, for any other step, Undo and Redo when none has come for 150 ms, as Redo goes on while its key is held. (No other key repeats steps: arrow keys move a float (`nudgeSelection`), which is one step once it is put down, and layer and image commands ignore `repeat`.) It works in slices that end once 4 ms are over (`Slices`, which gets that as an option). It stops while a pointer is down (`HeldPointers`), a gesture, float, transform of a group, held slider (`openStep`) or fill is under way, and goes on after; `DrawingCanvas.isSettled` says all that, and is asked again after 100 ms, then at longer intervals of up to a second. Blocks marked and steps waiting stay for the next job. So someone who draws without any pause gets one frame with several strokes in their order, and memory is bounded by the page's blocks. Steps that change all of a grainy page can come faster than it is looked at (an opacity under a held key at 1080×1080: 0.2 s a step), and each would be in that frame once more. Its patches can't replace each other, as each foretells from those before, so once they are over 4 MB as another step comes the frame is begun anew. Otherwise ten seconds of that made a frame of 45 MB, where a reader takes 16 (§3.3).
3. **From what.** `DrawingCanvas.drawCommitted(ctx, rect): boolean` draws a rectangle of the committed picture, 1:1 and see-through, or returns false if it can't cheaply:
   - *flat*: the two flattened stacks the display keeps (`_layerStacks`) and between them the active layer. A stack of a single layer isn't kept as a copy; that layer and the active one are taken by `partOfLayer` (exported from `stack-renderer.ts` for this), as a layer's canvas is in memory, not on the GPU, and drawing it there may upload all of it. The number of layers doesn't matter.
   - *not flat*: the stack view's full picture where it `isWhole` and fresh there. If it is still being made, the job waits (`StackView` gets one callback, `onWhole`, of which the canvas makes the event `picture-whole`), unless the project is being left, when it is made with `drawPart`; so it is, in parts of 64, where there is no room for a full one (`cramped`) or a mask is shown alone (`makesCommitted`).
4. **Reduced** on scratch canvases that are never read: halved as often as it goes, each block with a margin of two source pixels at the coarsest level and aligned to it, so that a block comes out the same each time. Where the page ends in the middle of a coarsest pixel its last row and column are repeated up to its end, without smoothing, which would mix them with the nothing beyond (at 8192×5734 the recording's last row was only 98% there). Measured: after 40 strokes with undos the recorded picture is within the 2 levels of its coding of one taken anew, on pages 1500, 2600, 4096 and 8192 pixels wide. Against a page that is reduced in one go a few pixels on hard edges differ by more than 4, at most 19 at 4096² and 371 of 1.7 million at 2600×1820, by up to 16: the browser rounds the weights of neighbouring pixels to sixteenths, one way or the other by where what it draws begins. The last step, to recording size, is drawn on a small `willReadFrequently` canvas, and only that is read, as `takeSurface` has it: on the emulated GPU of the layer stack plan a slice took 9.4 ms where the scratch itself was read and 5.6 this way. A block with all its layers takes 9.2 ms there, where a processor does the GPU's work, and 2.7 without a GPU. A slice takes blocks until its 4 ms are over, so at least one.
5. **Compared** with `last` pixel by pixel (transparent pixels count as zeros), encoded (§3.3), and `last` moves on to what the player will have. When no block is left, the steps and patches become one **frame**.

The first picture of a page that nobody has painted on is known (§3.5) and needs no capture, so the first stroke is in, however soon it comes. For any other drawing without a recording it is taken when the drawing is on screen and idle (0.25 s in slices for 4096² with ten layers, 0.9 s for 8192×5734 with two), and stored only with the first step, so that looking at old drawings writes nothing; a stroke that begins before it is taken is in it. One that has a recording costs reading its header at opening, and `last` is decoded at the first step, or at once where the page has to be compared (§3.4, rule 5).

**The path.** `StampStrokeEngine` gets `StrokeOptions.trace?: StrokeTrace`, null unless recording. `_stampPoints` calls `trace.add(x, y, reach, time)` for each dab of the stroke itself, scattered ones where they lie: four numbers into a typed array, no random numbers, nothing the stroke depends on. `reach` is how far the paint goes from there: half the long side of a round or calligraphy tip, half the diagonal of any other, as leaning stretches it, and a pixel. The time is the `timestamp` last given to `stroke()` or `tick()`, which the engine keeps for this: the pointer events' own clock, also for a press that is played back. The first and the last dab are always kept (the last when the stroke ends: a broad one's end would else lie in no point's reach, and stand there from the start). In between a dab counts if it is `max(2 recorded px, reach / 8)` from the last that did, or 100 ms later (so a held airbrush grows), and every `apart`-th of those is kept. `apart` is 1; at 8192 points every other is dropped and it doubles. The trace also has one number for the whole stroke, `solid`: how much of its reach a dab fills at once, 0 to 100. That is hardness × flow × short side by long side of the tip, and 0 for the tips with holes (fan, splatter, image). `_endStroke` puts the trace and the stroke's symmetry transforms into `strokePaths: WeakMap<HistoryEntry, StrokePath>` before it pushes the entry; Redo of that entry finds it there again.

### 3.3 The recorded picture

`src/time-lapse/picture-codec.ts`, plain integer arithmetic. A **patch** is a box, a run-length mask of its changed pixels, and their new values. A pixel is changed if a channel is more than 2 of 255 off; the colour of one that is wholly see-through counts as 0. Its value is predicted from the pixels left, above and above left in the picture itself (the MED predictor of JPEG-LS), the difference divided by 5 and rounded, so it is within 2 levels and fits a byte; the differences of green, those of red and of blue less green's and, unless all zero, those of alpha are stored one after the other. Since both sides predict from the picture as recorded, errors don't add up. Everything of a frame then goes through `deflate`.

```
frame     = u32 length of what is deflated, u32 length of the body, u32 ms, the body deflated
body      = u8 1, u32 length, JSON { strokes: [{ points, apart, solid, ms, symmetry? }] },
            per stroke x, y, reach (half pixels) and time (4 ms), each as differences in varints,
            u16 patches, each: u16 x y w h, u8 flags (1 has alpha, 2 is exact), u32 length, runs, G, R−G, B−G, A
```

In full, as this is read for ever:

- Numbers are big-endian, what is deflated is as `CompressionStream('deflate')` makes it (zlib's format), varints have seven bits a byte, the lowest first. A difference of x, y or reach is stored as twice itself, or twice its size less one if it is negative; `time` only grows. A transform of `symmetry` is `[a, b, c, d, e, f]`, itself first.
- Runs go through the box row by row: how many pixels stay, how many are others, how many stay, and so on, together as many as the box has.
- In the first column the pixel above stands for the one left, in the first row the one left for the one above, in both for the one above left; what the page's first pixel is predicted from is 255. The prediction is the smaller of left and above where above left is no smaller than either, the larger where it is no larger than either, and else left + above − above left.
- Differences are signed bytes, and so is the sum of red's or blue's with green's, which wraps. The value is the prediction and five times that, held to 0 to 255; in an exact patch the prediction and the difference itself, modulo 256.

A record's first picture is one patch of all pixels. Where the record goes on from the one before (`'on'`, §3.4) it is coded exactly (with the colours, too, that rounding leaves in pixels that no longer show: the next ones are foretold from them), for a thousandth more of its size: in steps of five the page would move by up to two levels at each new record, on screen as well.

The lengths and the time stand before what is deflated, so that a film can time a record's frames, `write` part a row and `readFrame` refuse a size without inflating anything. A frame always has a body, and a row at most 16,384 frames; what comes after those isn't read. (The recorder never puts more than about 400 into a record. A blob of 60 MB of zeros was five million frames before that, 1.2 GB of them, and held the page up for a second at a time.) `tests/time-lapse-codec.test.ts` has a frame of version 1 byte by byte with the picture it makes, which a decoder written from these words alone made of it too; both are as fixed as the fixture of §3.8. A frame whose body would come to more than 16 MB, which no reader takes, is stored without its strokes' paths and dissolves in.

The JSON's length is a u32, since a frame can hold any number of strokes and each has its symmetry's transforms in there: with a mirrored kaleidoscope of 16 slices that is 3 to 4 KB a stroke, and 64 KB would be full after about 20.

`ms` is what the frame takes *as drawn*: a stroke's own time held between 60 ms and 4 s, 300 for anything else, 600 for what was missed. (What a record's first picture takes, its header says, §3.5.) Which steps a frame shows isn't in it; only the header knows, as long as that matters (§3.4). Idle time isn't recorded, so there is none to cut out.

Where `canCompress()` is false (Safari before 16.6), nothing is recorded.

### 3.4 Records, and how history moves the end

A recording is a list of **records**, each a whole first picture (frame 0: one patch of everything) and the frames after it. A record ends when its frames come to twice its first picture, within 256 KB and 2 MB, or 400 in number, and the next begins with `last` encoded whole (no capture). A new one also begins with another page size. So seeking never decodes more than one record, and damage costs only the record it is in. Nothing is ever added to a record from a file or to one made smaller (§3.9): after the former the next begins with its last picture, after the latter with the page captured whole. A record that begins `'on'` has the last picture of the one before to the bit where both are `full`; once either is made smaller, only as near as half the size is.

The recording mirrors the history: what stands in it is what the steps that stand have made. For that the header marks where in it each step stands. The marks are an unbroken run of history, oldest first, of which the newest 120 are kept (history holds 50 such steps):

```ts
interface StepMark {
  step: string;     // the first 8 characters of its key (`stepName`), or '#' and its index where it has none
  n: number;        // the record
  first: number;    // the first frame that has anything of it; one past the last if none has, as nothing of it shows
  last?: number;    // the picture after this frame is the drawing with this step on top; absent if it is in the middle of a frame
}
interface FramePlace { n: number; frame: number }   // the first frame that goes; frame 0: all of the record
/** Which frames go and which marks stay, which steps are to be recorded then, and whether the page has to be compared whole for that. `starting`: asked as a recorder starts. */
function placeOf(marks: StepMark[], now: { applied: string[]; redo: string[]; starting: boolean }): { cut: FramePlace | null; marks: StepMark[]; add: string[]; whole: boolean };
```

- `applied` and `redo` are the keys of the entries on both sides of the history index, without those of type `selection`. Keys come from `_entryKeys: WeakMap<HistoryEntry, string>`: made when first asked for, used by the save in place of the `generateUUID()` it calls now, and filled when history is loaded, with a record's `entryKey` or, where an older build stored none, `#` and its `index`, which is what `historyKeys` goes by there too. So a step has the same key after every reload.
- When a job is done its steps are marked: all of them with its frame as `first`, the last of them with it as `last` too. If nothing visible changed no frame is made, and `last` is the one before. **A recording's first picture, and a page compared whole (rule 5), mark steps as well**, whether a frame came of it or not: those applied by then, or, if there are none, `''`, which is nobody's key. So the first step recorded has one before it like any other, in a new drawing as in one from a file.

`placeOf` (`history-place.ts`) is pure, takes microseconds, and is asked at every `history-change` and as a recorder starts:

1. The recording stands on the newest applied step that is marked.
2. If none is: on the mark before that of the first redoable step, where there is one. (What came before that step has fallen out of history, or was `''`, and so stands.)
3. Else on the last mark, unless that step is redoable: in a session that has followed history all along it can only have fallen out at the bottom, too. Not when `starting`, as history may have been lost since the marks were stored.
4. From a mark without a `last` it goes back to the newest that has one. All frames after that one's `last` go, with their marks. The steps in between and the applied ones after are to be recorded.
5. If all that leads nowhere, it isn't known what the steps there are now followed. The mark that 1 to 3 led to, or else that of the first redoable step that has one, takes the frames from its `first` on along, and with 0 the whole record, whose first picture has the step in it. Without such a mark nothing is cut, as nothing says that what is there doesn't stand. Either way the marks begin anew, all applied steps are to be recorded, and the page is compared whole: what differs becomes one frame, or none.

If a cut leaves no record, one begins with the picture as it is.

So a stroke is one step to add, also the first; Undo is a cut, back to the first picture if need be; undoing the very step that a recording began with has it begin anew without that; undoing a step that shows nothing cuts nothing; Redo records the step again, which costs what a stroke costs, so no frames are kept for it. Steps made with recording off, in Child Mode or missed in a crash are one frame. A cut into a frame that has several strokes takes it off, and those of its steps that stand are recorded again, with their paths. A drawing from a file has a recording without marks and no history, so rule 5 has its page compared once it is on screen and idle (about 0.5 s in slices): whatever the recording lacks is one frame, stored with the next save, and the file needn't say whether the two agree. The first stroke then is a step like any other.

Tried with a model of a drawing, its history, saves and the recorder (`tests/time-lapse-place.test.ts`, which goes through 2,400 of them each time), 600,000 runs of 60 random steps, undos, redos, trims, pasted pictures put down or called off, reloads, crashes, losses of history, copies opened from files, records made smaller, and recording off, on and in Child Mode: the last picture was always the drawing's, no picture had undone work in it, no frame waited for a step that can't be covered (§3.5), no step after a marked one had the page compared whole, and wherever it wasn't, all that had changed was of the steps to be recorded. Undone work can stay only where the recording's own write failed though the drawing's didn't, the tab died before the next one, and what was undone had been replaced: that looks like steps that fell out of history.

After a cut `last` has to be what it was. Each frame made in this session keeps the values it overwrote (3–4 bytes per changed pixel, the newest within 8 MB together), which puts `last` back in under a millisecond: trying a line ten times costs ten strokes. The frame being made counts as one: a step undone before that is finished takes back what was captured. Beyond those, `last` is decoded from its record, in slices, before the next block is compared. Frames that nobody has stored are cut back to the first of them where they come to more than 32 MB, and their steps wait again, as something missed. If the record hasn't that picture any more (§3.5, *Full storage*), the next begins with the page captured whole.

### 3.5 Storage

IndexedDB version **12** with two stores; older builds get their `VersionError`, as with every version before. In `ketchup-file.ts` the matching line of `needs` is §3.8's.

```ts
interface TimeLapseHeader {                       // 'time-lapses', by projectId
  projectId: string; version: 1; revision: number; bytes: number;
  on?: boolean;                                   // the drawing's own switch; without one it goes by the setting
  records: RecordHead[];
  steps: StepMark[];
}
interface RecordHead { n: number; w: number; h: number; begins: 'start' | 'on' | 'page'; frames: number; bytes: number; ms: number; detail: 'full' | 'half' | 'picture' }
// 'start': the page captured whole, which what was before, if anything, dissolves into; 'on': the last picture of the record before; 'page': of another size, a cut.
// `ms` is of the frames after the first picture, which takes 600 ms itself, or none if it began 'on' or is the film's first
// 'time-lapse-frames', by [projectId, n, frame]: { …key, data }, one frame or several end to end, beginning with `frame`
type TimeLapseRow = ArrayBuffer | Blob;

interface TimeLapseStore {
  header(projectId: string): Promise<TimeLapseHeader | null>;
  headers(): Promise<TimeLapseHeader[]>;
  /** A record as it is now, head and rows read in one transaction. */
  record(projectId: string, n: number): Promise<{ head: RecordHead; rows: TimeLapseRow[] } | null>;
  /** All of it in one transaction, or in two where storage is full; false, and nothing written, if the stored header hasn't the revision `from`. */
  write(change: { header: TimeLapseHeader; from: number | null; cut: FramePlace[]; add: { n: number; frame: number; data: TimeLapseRow }[] }): Promise<boolean>;
  delete(projectId: string): Promise<void>;
}
```

The recorder writes a row per frame: appending is one small write however long the recording is (0.2 ms until it is in; a tail that is rewritten would write a megabyte per save), and a cut is a range delete. A record that was halved (§3.9) or comes from a file has two rows, its first picture and all other frames; of such a row `write` puts the part before a cut back, each frame saying its length. Nothing is ever cut out of a file's, as the only mark in it can be one at its end. The header is about 10 KB after seven hours. `StorageBackend.timeLapses` is optional, like `brushes`; `IndexedDBBackend` and `MemoryBackend` have it.

**Full storage.** Chromium refuses a transaction that puts anything while the origin is at its quota, even if the same one deletes far more; one that only deletes goes through. So where `write` is refused for want of room, it first deletes in a transaction of its own what the change cuts and doesn't put anew (comparing the revision there, too), and then does the whole again. Whatever makes room or is deleted by hand goes through `write`, so this is in one place. Should the page go between the two, the header says more than there is. Therefore **a record holds what its rows hold**: whoever reads one counts the frames it finds, the film plays those in the time the header gives them, the recorder leaves out records at the end that have no rows, and with them the marks that name them (it reads the newest before its first step; a mark that stayed would have rule 1 of §3.4 cut at a record that is no longer there, and an undone step stay in the film), and the next `write` for that record puts the header right.

**With the saves.** The recording is written after the drawing, never instead of it or in its way:

- In `_save`, once state and history are written and inside the same `ketchup-save:<id>` lock (`writeState`, after `finishWrite`), `recorder.store(covered)` writes the cuts and the unbroken row of frames up to the last one whose steps are all *covered*: applied in the history just stored, or fallen out at its bottom before the snapshot, from where nothing can undo them. (`recorder.standing()`, taken with the snapshot, is just that: all steps that stand then, whether they are marked, in a frame or still waiting.) So the recording is never ahead of the stored drawing, and has no hole either: every step puts the save off (`_scheduleSave`), so drawing without a pause of half a second leaves more steps waiting than history holds (tried with 120 such strokes: saves after the 11th and the last, when 70 had fallen out). What it writes as `steps` is as of the last frame stored. `store` can't throw: a failure is logged, and the frames wait for the next time.
- Frames finished after the save that had their steps are written by `_storeTimeLapse`, 2 s later, under the same lock and the same conditions (`_canSaveProject`, `_holdsProjectLock`).
- Whatever leaves the project in good order (`_beginSwitch`, `_handOver`, `_reloadForUpdate`, `_replaceWith`, and storage closing for a newer build) awaits `_storeBeforeLeaving` after `finishWork`: `recorder.settle()` records what waits (a few blocks), or as much of it as can be now, for 500 ms at the most; then it saves, as it did before, and if something of the recording isn't stored by that (`recorder.hasWork`), `_storeTimeLapse` writes it at once, since its timer ends with the recorder. An untouched drawing costs nothing here.
- A page that is hidden, which gives no more frames for a job to begin after, one that is left, and an editor that is taken out of its page save at once, as before, and then record and store what is left (`_storeRecording`). A page that is closed may still lose the last strokes' frames: they are one frame when it opens again.
- Nothing is written before the first step since the drawing was opened, be it done, undone or redone, nor before the person was told that drawings are recorded (`mayStore`). What they say of a recording is, at once: that it is on or off (`setOwnSwitch`), or to go (`deleteAll`).
- A backend without autosave (embedded, in memory) is written to after each job, up to the last step that stands.
- `write` compares `revision`. If another tab or *Delete all* has changed the recording, nothing is written, and the recorder reads the header again and places itself as at loading. If somebody has said something of the recording that is still to be stored, that is then done to what the other tab left, in up to three tries, and else with the next save. So no lock beyond the project's is needed for deleting and shortening.
- A save with a live float stores its commit as a step, which isn't on the canvas yet and so isn't recorded. Committing pushes that very entry, and it is recorded then; if the page goes first, it is one frame when the project opens again.
- **When there is a recorder** one method says, `_syncRecorder`: where this tab may save the drawing (`_canSaveProject`, not stranded, no project being entered) and the backend has a `timeLapses`. (Whether there is a recording only the header tells, which the recorder reads.) `willUpdate` calls it, a few comparisons, since all that ends this right or gives it back changes a `@state`: a lock that was stolen, a project deleted elsewhere, storage closed for an update, `_keepAsNewProject`, a project taken back after a hand-over, Child Mode, a switch. Being read-only isn't enough to end it: a tab that hands over is that already while it still saves. A recorder that ends drops what it hasn't stored.
- A drawing comes onto the canvas in several ways (`_showStored`, `_resetToFreshProject`, a host's picture that `openImage` paints after that, `_showKept` for `_bringBack`), but always within `_enterProject`. So the recorder is ended there as that begins, before anything of the open drawing is let go of (`_letGoOfDocument` empties history, which isn't undoing), and another begins at its end, with what is on the canvas by then. A document put back after a host's `openImage` failed thus goes on being recorded: its history entries are the same objects, and its recording is still in the backend.
- `_showFreshDocument` notes the background of the page it has made (`_blankPage`), as does `_bootstrapProjects` for the first page there ever is, which the canvas itself has made white, and `openImage` takes that note away as it paints. Only where it is still there at the end of `_enterProject` is the first picture known without looking.
- `ProjectService.deleteProject` deletes the recording with the other records. `addProject` puts the header and each record's two rows in the transaction that stores the rest, where no bytes can be waited for: like the other blobs they were copied before (`ownBlob`), and cut in two where the first frame's length says. `addProjectInSteps` does it as a last step, taken back with the rest. At a start, when idle, recordings of projects that no longer exist are deleted: the headers are read first and the list of projects after them, or a project that another tab makes or restores in between would look gone.

### 3.6 The film

`Film` (`src/time-lapse/film.ts`) is what the viewer shows and the video is made of; both ask it for the picture at a time, so they can't differ. It is given a source (`{ records, record(n) }`), a background, the last picture or null, and `show`, which is told what part of `film.picture` is another now. `seek(t)`, `advance(dt)`, `setLength(seconds)` and `close()` are all there is to do with it. Whoever works between its pictures, as the video does, gives it the `Slices` to do its own in, and finds in `failure` why it can't go on. What it plays of one record is a `Reel` (`reel.ts`).

- **The source** of the open project is the recorder's. Opening the viewer waits for `recorder.settle()` (*Reading…* meanwhile, ten seconds at the most), so the newest stroke is in; only while a float is up, or on a very slow machine, do steps that still wait come in with the end. `recorder.source()` is then fixed: of the stored rows as many as stand, whatever the next save has yet to cut off or adds meanwhile, and after them the frames still in memory. In a read-only tab, which has no recorder, it is what stands of the store (`standingPart`, §3.8). Each record keeps the part of the film it had at opening: if another tab has cut, shortened or deleted it since, what `record(n)` finds is played in that time, by the head that comes with it, and with nothing found the picture stays.
- `timeline(records, seconds)` is pure: half a second of the first picture, the frames in proportion to their `ms`, two seconds of the end. *As drawn* (null) is the sum of all `ms`, and no film is slower than that; one that so comes to less than five seconds, as in the first minute of a drawing, has a tenth of it for the first picture and two fifths for the end. Whole records are placed from the header alone; within one, the frames' `ms` are read with it.
- **Seeking and scrubbing.** `film.seek(t)` only says where to go. One loop works towards the newest place in `Slices` and shows between them what it has got to; it is never begun anew for a newer place, or a finger that keeps moving would see nothing until it rests. Forward it goes on from where it is, which looks like the film played fast. Back within a record it starts from the nearest picture kept: one every 50 frames, as they are decoded. What it then passes on the way is before the place that was asked for and would look like going to and fro, so it is only shown once the picture has stood still for 50 ms. Nor does it show anything more often than every 16 ms, or than every other slice where showing takes long: on a slow device that took three quarters of the time, and the finger was two seconds ahead. Into another record it shows that one's first picture before it may be led away again; until that is there the one on screen goes on in the same direction, forward to its end or back to its beginning, which is the way there. That of the next one in the same direction is made meanwhile, and of the records on both sides once it has arrived; those of the two on either side are kept, as a finger that goes to and fro over the bounds of records would else wait for them each time. All that stays within 64 MB, with kept pictures of the record that is played further apart on a large page. Work that is to be seen goes in slices of 8 ms, or as long as the page itself took between two of them, up to 24 (`most` of `Slices`): on a slow device, where showing a picture takes the page 40 ms, it would else get a fifth of the time. A recording in which nothing was see-through so far is copied and not laid on the background, and squares side by side are laid in one go.

  Tried in the viewer with 1500 strokes of a whole painting at 1440×1080 (7.4 MB, five records), dragged through in three seconds, back, and to and fro, by mouse and by touch: the stage never stood still for more than 0.08 s; slowed down to a quarter, about a phone, 0.16 by mouse and 0.25 by touch. Playing them in 30 seconds it changed 55 times a second, and stood still for 34 ms at the most (0.1 s). It opens after 0.15 s (0.5).
- **On the background.** The recorded picture is straight RGBA, as the codec needs it. What is shown is another, opaque one: of each pixel that changes, old and new value are laid on the background first, and only then is anything mixed. (Mixed as they are, paint on an empty place would come out of transparent black: `#803020` half faded in over white would be 160,140,136 and not 192,152,144.)
- **Strokes growing** (`reveal.ts`). A frame's patches give old and new value of each changed pixel. Each kept point of the path that covers a pixel at distance d adds `w = (1 − d²/r²)²` to it. With `gap = apart · max(2, reach / 8)`, how far kept points lie apart (§3.2), r is `max(reach + gap / 2, gap + 1) + 0.5`: with `reach` alone the edge between two points, and most of a thin pen's line, would lie in no point's circle, come in all at once and leave a row of dots running ahead. With N the sum over the whole path, n over the path so far and `a = 2 − solid / 50`, the pixel shows `old + (new − old) · n(N + a) / (N(n + a))`, `old` as long as n is 0, and at the stroke's end exactly `new` (four basic operations on doubles, so every device shows the same). So a hard brush at full flow stands at once as wide as its tip, a soft brush has a soft front, and paint that is built up builds up. Symmetry's copies count like the stroke. What no point covers follows the stroke's time: one in a thousand of a fine spray's pixels, none of another brush's, but what a stroke changes elsewhere, as through a filter with a `reach`. (In a spray of more than 8192 dabs, some 27,000 px of path at 40 px, it is 15%, and the error 5.7.) In a frame of several strokes a pixel comes with the last one that covers it.
- Anything else dissolves over its time. What has less than a thirtieth of a second of the film, stroke or not, is simply there. (No dissolve is made longer than its time, or it would run into the strokes after it.)
- A frame's strokes grow one after the other in the time that is theirs; what else is in it comes in the rest of its time, after them.
- Following a path costs its points times what they reach times symmetry's images, 65 ms for a brush of 600 px in 32 images. Where a frame would come to more than 100 million pixels (a fifth of a second here), only every 2nd to 16th point counts, reaching as much further; where even that is too much, it dissolves.
- A record that begins `'start'` dissolves in, `'page'` is a cut. A record that is damaged ends where the damage is.
- **Pages of other sizes** (`page-fit.ts`): the frame is the last page's; earlier pages are fitted into it and centred on the background, averaged where they get smaller and mixed from the two nearest pixels where they get larger. A record at half its size is fitted likewise and always fills the frame, though its sides were rounded up; so does a page that is off by no more than a pixel and 0.4%, which rounding or a changed size leaves.
- **The end** is `renderFlattened(background, …)` at the film's size, to which the last recorded picture dissolves in 200 ms. So the film ends in the very drawing, whatever went before. Where the tab hasn't the drawing (`_hasContent`, §2.1) the last recorded picture is the end.
- If the device can't keep up (more than a quarter of a second behind), the film's clock waits (`advance`): it plays slower rather than skipping. The video has the right time regardless.

How near is a growing stroke to what was on screen while it was drawn? Compared at two moments with the engine's own preview, as the mean error over all pixels of the stroke, in levels of 255 (4096² unless said). The middle column shows what the tip's own reach and `solid` are for:

| | half the diagonal as `reach` for all, points a quarter of it apart, a = 2 | as planned |
|---|---|---|
| ink pen 2–8 px / 16 / 60 / 200 px | 0.6–1.4 / 1.0–1.6 / 2.0–2.9 / 4.8–7.0 | 0.7–1.8 / 0.7–1.6 / 0.9–1.8 / 1.9–2.7 |
| hard round 60 / 200 / 400 / 600 px | 2.1–2.5 / 5.5–6.6 / 9.6–12.7 / 13.4–13.5 | 0.7–1.6 / 1.9–2.7 / 2.7–3.6 / 3.7–4.4 |
| chisel 200, calligraphy 100 px | 4.1–5.8, 2.1–3.6 | 3.3–3.4, 2.4–3.7 |
| soft round 160 / 400 px | 1.5–2.2 / 2.9–3.6 | 0.7–1.4 / 1.0–1.8 |
| soft round 120 px, circling over itself | 6.2–8.0 | 1.7–2.6 |
| wet 100, charcoal 60, flat 80, dry 150, fan 120, splatter 100 px | 0.7–2.3 | 0.7–2.1 |
| spray 40 and 200, confetti 80 px | 0.6–2.8 | 0.6–3.1 (one confetti stroke 4.2) |
| at 8192²: pen 4–16, hard round 400, soft round 160 px | 0.6–1.5, 5.5–6.6, 1.0–1.7 | 0.8–1.5, 1.8–2.7, 0.7–1.4 |

On a see-through page the pen, the hard, the soft and the wet brush came to 0.8–2.7 over white and 0.5–2.2 over black. What stays different: the front of a very broad brush goes on by an eighth of its radius at a time, that of a chisel is as round as its longest side, and where a soft stroke crosses itself the first pass is a little too dark or light. After every stroke the picture is the recorded one again.

### 3.7 The video

Loaded with `loadPart` when *Make video* is first pressed (`src/time-lapse/video/`): nobody else pays for it.

- `VideoEncoder` with, in this order, what `isConfigSupported` takes: `avc1.640028`, `avc1.4D0028`, `avc1.42E028` (all with `avc: { format: 'avc' }`), then `vp09.00.40.08`. H.264 in MP4 is what every player and service takes. Where only VP9 is there, the ready line says "Some apps can't play this video." 8 Mb/s asked for at 1080p, in proportion below, half for films over a minute; `latencyMode: 'quality'`; a key frame every 2 s.
- **Size**: the film's, i.e. the recording size. A page whose sides are at most half of 1080 and 1920 (pixel art) is enlarged by the largest whole factor, hard-edged. A side under 240 px is filled up with the background to 240, since encoders in hardware have smallest sizes. Encoders want even sides: one that is still odd gets its last row or column of pixels twice. Only the video is touched by that, never the recording.
- **Frames** at exactly 30 per second, timestamps counted in 90000ths. Each is a `VideoFrame` of I420 bytes converted by our own BT.709, limited-range arithmetic over the background, only where the picture changed since the last (a still picture costs nothing). So the colours don't depend on what a browser makes of an RGB frame. Measured: `#803020` comes back as 129,48,34, white, grey and black exactly.
- **`mp4.ts`**, our own muxer, about 200 lines: `ftyp`, `moov` before `mdat`, one track with a second's frames to a chunk, `stts` constant unless an encoder leaves frames out (the one before stays for longer then), `stss`, `ctts` only if an encoder reorders, and then `edts`/`elst` too, which starts the film at the first frame's composition time (`ctts` alone makes many players begin a frame or two late), `colr` nclx 1/1/1 limited, `pasp` 1:1, `avcC` or `vpcC` from the encoder's `decoderConfig`, `stco` or `co64`. Encoded chunks go into `Blob`s of 8 MB, so a long film isn't held in memory.
- It works in `Slices` with an `AbortSignal`, one for the film, the conversion and the encoding together: a slice of each to a frame would add up. It waits for `dequeue` while four frames are in the encoder, and looks again every 100 ms, as not every browser may tell. An encoder of which nothing comes is followed by the next codec of the list; one that fails on the way (a phone that slept) gives "The video couldn't be finished. Try again." Calling it off closes film and encoder at once.
- Phones that go to sleep take the encoder away, so the screen is kept on meanwhile (`navigator.wakeLock`) where the browser lets us.
- No `MediaRecorder`: it records in real time, with uneven timing, in a format we can't choose. No GIF or animated WebP: 30 s at this size would be tens of MB, a GIF has 256 colours, and no browser makes either by itself. No WebM: MP4 holds both codecs.

Measured in Chromium, with its H.264 encoder in software:

| | took | size | longest step |
|---|---|---|---|
| 1500 strokes in 30 s, 1440×1080, in the dialog | 3.1 s | 10 MB (VP9 17 MB) | |
| 300 strokes in 15 s, 1080×1920 | 2.3 s | 2.9 MB | 14 ms, but for one of up to 22 as it begins |
| changes of the whole page in 15 s, 1920×1080 | 3.4 s | 1.5 MB | 14–16 ms, and one or two of up to 23 |
| 900 strokes in 10 min, 1080×1920 | 49 s | 65 MB | 15 ms, once 21 |

The film of ten minutes took no more than 280 MB of memory at any time, and didn't take more as it went on. `ffprobe` and `ffmpeg` read videos of 1920×1080, 1080×1920, 64×64, 33×33, 1×1, 1079×801, 1920×96 and 95×1801, see-through ones, ones with a crop in the middle, and VP9, without a complaint: 30/1, bt709 limited, each frame there and none more than a millionth of a second off its time. The frames are 30 to 50 dB from the film's pictures, the first ones all but exact. Only of the 1500 thin lines in as many colours the last is 24 dB from the drawing, which is what half as many pixels for the colour do.

### 3.8 Files

- In `.ketchup`, a project gets `timeLapse: { version: 1, records: [{ …as in the header, blob }] }`, each blob a record's frames end to end (§3.3). No `steps`, as no history goes along either. With it goes the line `{ feature: 'time-lapse', says: 'the time-lapse', essential: false }` in `needs`, which `KNOWN_FEATURES` gets: older builds ask "Without the update these are missing: the time-lapse" and open the rest. `Packing` collects such lines; a file without a recording is byte for byte what it is now. In a backup, a drawing whose own switch is off has `on: false`, also without records, and then needs no line.
- `ProjectParts` gets `timeLapse: Renamed<StoredTimeLapse, Ref> | null` (its records name their blob `blobRef`) and `mapBlobRefs` its place (`kind: 'time-lapse'`), so that contents, files, backups and `addProject` have it from one place. `storedContents` and `_liveContents` take it only when asked (`TimeLapseChoice`: `timeLapse`, and `keepsSwitch` for what stays with the same person), making the blobs from the rows a record at a time (`timeLapseContents`, `record-blobs.ts`), without decoding anything. A record that can't be read costs only itself; the file's dialog says so.
- **Only what stands goes along.** `_liveContents` waits for `recorder.settle()`, without a limit as its dialog has a bar, and takes `recorder.source()`, frames in memory included, in the very turn in which it takes the layers: just what the viewer shows, and never ahead of the drawing beside it. `storedContents` takes `await standingPart(store, header, state)`: the rows up to where `placeOf` cuts, given the `historyKeys` and `historyIndex` of the stored state, since a failed write may have left frames there of steps undone since. What a recording lacks of the drawing beside it comes in when the file is opened (§3.4, rule 5), so such a file isn't refused or marked. *Open what can be read* (`_openWhatIsLeft`) takes the recording and its switch along, as a backup does, since nothing leaves the browser there.
- A recording from a file has no `on` but that one, so whether the drawing goes on being recorded is the setting's to say here, not the file's.
- **Reading is untrusting**: `normalizeTimeLapse` takes at most 4096 records with sides of 1–1920, odd ones too; `readFrame` checks each length against what is left, a body of at most 16 MB, boxes within the picture, points up to 8192, `apart` a power of two and `solid` 0 to 100, `symmetry` at most 32 transforms of finite numbers, runs that add up. `checkContents` looks only at sizes and lengths, not at pixels, so opening isn't held up: a record whose blob doesn't begin with a whole frame is "a part of the time-lapse" that can't be read, about which the person is asked, and is left out. What a head says of its frames, bytes and time isn't believed either: `addProject` counts them anew in the blob (`measuresOf`), up to where it is whole, and stores no record without any. A record that turns out damaged when it is played ends where the damage is, and the film goes on with the next one's first picture. The person is told in the viewer: "Part of the recording couldn't be read." A recording whose header makes no sense is left out by `withoutParts` ("The time-lapse can't be read.").
- **Stored** it is with the project, all or nothing. `recordingOf` takes from each blob, before the transaction begins, the first picture and the rest as two blobs of their own, which are its rows, and the transaction only puts them. A backend without `addProject` has the recording written last, and taken back with the rest. `addProjectIfRoom` is what a file and a backup go through: where the browser has no room it stores the project without its recording, then, and only then, `makeRoom` is asked for the drawing alone (§3.9).
- `tests/version-1.test.ts` and its files stay as they are. A fixture with a recording comes beside them, `version-1-time-lapse.ketchup`, and is as fixed from then on: frames of this version must play for ever, with the same pixels.

### 3.9 What it costs

| | measured |
|---|---|
| recording off | the header read at opening, `trace` null, no canvas; where there is a recording from before, `placeOf` for each step |
| while a stroke is drawn | one `trace.add` per dab; frames 16.6 ms in the median with and without, 54–56 at the 95th percentile (58 without) |
| the release, the next press | 14 ms (14 without); 19.5 (21 without), 40 strokes 60 ms apart, ten layers; with a Multiply 11 (12) and 16 (17) |
| work after a stroke | 3.7 blocks, in slices of 4 ms: 3.6 ms a block in the median, 5.5 at the 95th percentile, 12 at the longest; with a Multiply 1.2. Most of that is `partOfLayer`, which drawing the layer would save here and cost on a GPU |
| the same on the emulated GPU | 11.6 ms a block; frames 21–22 ms with and without, 98–111 at the 95th percentile (90–108 without); release 60 (53–63 without) |
| hardly any pause between strokes (15 ms) | nothing lost: several strokes to a frame; presses as before in the median, 24 ms at the 95th percentile (19 without) |
| first picture of a drawing, or a change of everything | about 0.25 s, in slices; 0.9 s at 8192×5734 with two layers |
| a drawing opened from a file with a recording | once the 0.25 s, and decoding the last record |
| memory | `last` 4.7–8.3 MB, scratch 2 MB, overwritten values up to 8 MB, frames not stored yet up to 32 MB; while the viewer is open up to 64 MB more |
| a save | one transaction after it, 0.2 ms per frame |
| a stroke, stored | 0.4–3 KB ink, 5–12 KB brushes of 90–200 px, 30–50 KB at 600 px; its path 0.1–0.2 KB (spray 0.4–1.3 KB) |
| 425 strokes of a painting | 2.65 MB; so 1500 an hour ≈ 9 MB, with first pictures ≈ **14 MB** |
| the same at half size | 33% |
| decoding | 0.35 ms per stroke, 150 ms for all 425; bit for bit the recorder's `last` |
| a record's first picture | 50–96 ms (0.2 s at a quarter of the speed); a kept one 2 ms. Scrubbing: §3.6 |
| reading a record of 300 rows | 16 ms |
| deleting 100 MB | 70 ms; the browser counts it as free at once |
| halving a record of four whole pages of 1080×1350 with grain, 6.1 MB | about 0.9 s, in slices of 4 ms; it takes 1.2 MB then |
| 109 MB in one drawing, and 80 in two others where 150 are allowed | ten records halved, 9 s with nobody drawing, 22 s beside 36 strokes |
| drawing beside that, at a quarter of the speed | strokes as long as without (331 ms in the median, 329 without), frames 36 ms at the 99th percentile (32 without) |

On the finished branch once more, both built, 40 strokes a run beside the build without any of this: a press, a move and a release take as long as there with recording on and off, in the median and at the 95th percentile, to within the 1 ms or so by which runs differ, and frames stay at 16.7 ms: on ten layers of 4096² (12 runs), on four with a Multiply (9), and at 1600² with 15 ms between strokes (9), where none was lost either.

What scales with the document is only what changes all of it. Work after a stroke scales with the stroke; reduction needs its document pixels once.

**The bounds** (`shorten.ts` says what to do next, from the headers alone, and makes a record smaller; `RecordingKeeper` in `keeper.ts` does it: one `write` per record, in slices of 4 ms once nobody has drawn for a second, and not while the viewer is open). The open drawing's own records are made smaller by its recorder (`shorten`), so that what it holds and what is stored change at once. A piece of grainy pixels takes the browser 22 ms to deflate if it is 256 KB large, so frames are deflated 32 KB at a time, and inflated in pieces too, which makes no difference to their bytes. There are three ways to make a record smaller, none of which is ever done to a drawing's newest one. Records carry their own size, so `Film` needs nothing for this.

- `half` decodes it, averages 2×2 (an odd last row or column with itself) and encodes it again, as two rows; its strokes' paths (x, y and reach) and the offsets of their symmetry's transforms are in pixels of the record too, so they are halved with it: 33% of the size, about a second for 425 strokes. Its frames stay the same in number and order, so marks in it hold, and Undo can cut into it as before.
- `picture` deletes its frames but the first, which are always whole rows. If the record after it began `'on'`, it begins with `'start'` from then on: the picture it went on from is gone, so it dissolves in rather than have everything in between appear at once. Marks of frames that are gone become ones in the middle of one (`first: 1`, no `last`), so Undo to such a step goes back to that picture, and the page is captured anew. But a mark whose `last` was the record's last frame, where the next one began `'on'`, stands at that one's first picture now, which is the same: `n` of that, `last: 0`, and `first: 0`, or 1 if nothing of the step shows. Else that picture would seem to be from nowhere, and stay when its last step is undone (once in some 40,000 of the model's runs).
- `gone` deletes it, where only pictures are left to take from, or there would be no bound for a drawing of very many: one after the other where they stand closest together, so that those left show the way from beginning to end. The first stays. Marks in it become ones past the end of the record before.

Where part of a record can't be read, what is before that is kept, as a film shows no more of it either.

What asks for it:

- *One drawing over 100 MB*, looked at after each `store`: its oldest full record becomes `half`, one after the other, until it is at 95 MB; when all but the newest 20 MB are half, the oldest half ones become `picture`, and then pictures go. No record is spared for the marks in it, or the bound wouldn't hold: a change of a whole page of 1080×1620 with a little grain takes 1.2 to 1.6 MB, so that fifty filters on a photo, with their records' first pictures, come to 110 MB, and halving the oldest of those brings them under it.
- *All together* (`allowance`: a tenth of `navigator.storage.estimate().quota`, held to 1–4 GB and then to a quarter of the quota; 1 GB where the browser doesn't say), summed over `headers()` as a project is opened, once a backup was restored (`lookAnew`), and each time the open drawing's recording has grown by 10 MB: until they are 5% under it, **every** other drawing's records become `half` first, from the drawing changed longest ago (`updatedAt`) on and each from its oldest record, only when none is left are the half ones made `picture`s, in the same order, and then pictures go. The open drawing's isn't touched for this, nor any newest record, so all together can stay above it; `giveRoom` is there for storage that is full. A drawing open in another tab may be touched: `write`'s revision has that tab read its header again.
- *Recordings without a project*, which a tab can leave that ends while a project is deleted, are deleted the first time that a tab looks, and first of all where room is needed. The headers are read before the list of projects, as a recording is never stored before its project is in that.

**No room.** The keeper's `giveRoom(bytes, own, taken)` deletes until that many bytes are free, and says whether anything came free. The order: other drawings' older records become `picture`s, from the drawing changed longest ago on; then other drawings' recordings go whole, in that order; then, only if one is given as `own`, that drawing's older records become `picture`s, and then its recording goes. What is dearer is only touched by another call, once what is cheaper gave nothing any more: nobody knows how much is really lacking, and `bytes` is more than that. Only what is stored can give room: what still waits in memory is left there. Each step is a `write`, which goes through where storage is full (§3.5). What tries to store something calls it in rounds (`roomFor` and `withRoom` in `storage/room.ts`): `bytes` is twice what it had to store, at least 16 MB, and doubles with each further round, so few are needed whatever the browser says about its storage. After each it tries again, and it stops as soon as that goes through. What was done over all rounds (`taken`) makes one notice (§1.4).

- *A save* (`_save`, on a `StorageQuotaError`, with what the run had handed to the blob store, which `trackingBlobs` counts): at once and with `own`, before it counts as failed, since work is at stake. If nothing is left to give, the banner comes as it does now.
- *The entry of a new project* is stored before its first save, and full storage refuses even that. So every `projects.create` of the app goes through `_createProject(name)`, which makes room as a save does: for *Keep as a new project*, where work is at stake (`own` is then the recording of the drawing it comes from), and for *New project*, whose first save would do the same a moment later. With nothing left to give, the first says "Storage is full, so the copy could not be saved." as now, and *New project*, which only logs it today, "There is no room for a new project. Delete projects or brushes you no longer need."
- *A project from a file or a backup* (`addProject` in `_storeAndEnter` and, by a `makeRoom` in its options, in `restoreBackup`, whose brushes ask as well), where nothing is: the file still has it. First it is stored without the time-lapse it brings, if it brings one, and the person reads "There was no room for its time-lapse." If the drawing alone doesn't fit either and other drawings have time-lapses, `open-file-dialog`, which is up, asks (`ask`): "There isn't enough room in this browser for “Dragon” (120 MB)." "The time-lapses of your other drawings take 800 MB. Make room by shortening or deleting the oldest of them? The drawings themselves stay." with **Make room** and *Cancel*. One answer holds for the whole restore, and no notice says it again. The question isn't asked where all their recordings are less than the browser's estimate says is lacking. The open drawing's stays. Where there are none, and for a host's `openProject`, which has nobody to ask, the messages are those there are now.
- *Brushes* defined or imported apart from that are small: their message says what helps, "There is no room to store brushes. Time-lapses take 800 MB: delete some under Time-lapse in the project menu, or projects or brushes you no longer need."

A failed `store` alone takes nothing from anybody: its frames wait in memory, up to 32 MB; beyond that they are dropped and those steps become one frame once there is room. The viewer then says "Paused: storage is full." beside the size. (Where the drawing can't be saved either, its recording only waits for that, and the banner says why.)

### 3.10 What rests on what

Tried here, in Chromium: all of §3.9; the player and the growing strokes; H.264 and VP9 encoding and playing from our MP4 at sizes from 64×64 to 1920×1080; scrubbing. Storage as well, with a quota set by `Storage.overrideQuotaForOrigin` and filled up by recordings of six drawings: a transaction that deletes 1.65 MB and puts a header of 10 KB is refused, and goes through after one that only deletes. Four such drawings (strokes of 60 to 400 px at 2048² and 3000², rows as buffers and as blobs) failed to save for want of room and were saved after the first round of giving room, ten records, of which the first took two transactions and the others one. With the finished parts and storage filled to the last 200 bytes: a save, a new project, a copy of a drawing taken by another tab, a project, a PSD and a backup from files, and both ways to delete (package 5). **Resting on documentation**:

- `VideoEncoder` in Safari 16.4 and later and in Firefox 130 and later on computers, not on Android; H.264 there where the system has it. `isConfigSupported` decides at run time, never the browser's name.
- That those encoders take I420 `VideoFrame`s made from bytes, and keep the colour space in `VideoFrameInit.colorSpace`. The file says bt709 itself in any case.
- That phones share an MP4 through `navigator.share`; `canShareFile` asks.
- What a real GPU makes of the capture. On the emulated one a slice can't be under the 9 ms of a single block. But it comes after the frame that showed the stroke and not while a pointer is down, and has only one block where more would take over 4 ms.
- That deleted rows make room for new ones at once in Safari and Firefox too. If one counts them later, a save takes more rounds and recordings give more than they had to.
- Safari deletes the storage of pages not used for seven days unless they are installed. That holds for drawings as well; the roadmap's persistent storage is the answer for both.

### 3.11 Files that change

| New | |
|---|---|
| `src/time-lapse/picture-codec.ts`, `frame.ts`, `varints.ts` | patches; a frame to bytes and back, untrusting |
| `src/time-lapse/stroke-path.ts` | `StrokeTrace`, `StrokePath`, `strokePaths` |
| `src/time-lapse/history-place.ts` | `placeOf`, `standingPart` |
| `src/time-lapse/recorder.ts`, `blocks.ts`, `capture.ts` | jobs, `last`, records, `store`; the blocks that a step can have changed; reducing one |
| `src/time-lapse/settings.ts` | what localStorage says of recording |
| `src/time-lapse/film.ts`, `reel.ts`, `reveal.ts`, `page-fit.ts`, `timeline.ts` | playing, seeking, laying on the background; one record as it is played; strokes growing; pages of other sizes |
| `src/time-lapse/shorten.ts`, `keeper.ts` | the bounds: what to do next, and a record made smaller; `RecordingKeeper`, which does it, and makes room |
| `src/storage/room.ts` | trying again once room was made |
| `src/time-lapse/video/{make-video,i420,mp4}.ts` | loaded on demand |
| `src/time-lapse/record-blobs.ts` | a recording as one blob a record, for a file or to hold on to; what a blob holds |
| `src/storage/indexeddb/indexeddb-time-lapses.ts` | the store; `MemoryBackend`'s in `memory/index.ts` |
| `src/components/time-lapse-dialog.ts` | the viewer |

| Changed | |
|---|---|
| `engine/stamp-stroke.ts` | `StrokeOptions.trace`, one call in `_stampPoints`, the time it needs |
| `engine/stack-renderer.ts`, `utils/slices.ts`, `utils/canvas-helpers.ts` | `partOfLayer` exported; how long a slice is, and how large a piece that is deflated, as options |
| `components/drawing-canvas.ts`, `stack-view.ts` | `drawCommitted`, `makesCommitted`, `isSettled`, the trace of a stroke; `onWhole`, `drawMade` |
| `components/drawing-app.ts` | owns the recorder (`_syncRecorder`); `_entryKeys`; saves, leaving, loading, notice, command, `_createProject`, host API; owns the keeper |
| `components/project-commands.ts`, `tool-settings.ts`, `app-toolbar.ts`, `tool-icons.ts`, `export-dialog.ts` | entrances |
| `components/editor-dialog.ts` | the progress bar, which `open-file-dialog` had to itself |
| `components/save-file-dialog.ts`, `open-file-dialog.ts` | the boxes; the line for what can't be read; the question about room |
| `storage/types.ts`, `indexeddb-backend.ts`, `project-service.ts`, `indexeddb-add-project.ts`, `memory/index.ts` | version 12, the optional store, deleting, adding |
| `utils/project-contents.ts`, `files/{ketchup-file,normalize-state,check-contents,backup,file-problem}.ts` | §3.8; `makeRoom`, the question's words (§3.9) |

`DrawingContextValue` gets one field, `timeLapse: { on: boolean; hasSteps: boolean; lacksRoom?: boolean } | null` (null where there is none to offer; `lacksRoom` only while the recording waits for room), which changes only when one of those does, never per stroke. The settings are localStorage `ketchup-time-lapse`: `{ record, told, seconds, background }`, validated on read; `record` is *Record new drawings*. Whether a drawing is recorded is `header?.on ?? record`: its first stored step writes `on`, and so does turning either switch while it has none; deleting recordings keeps the header for it, without records. `_keepAsNewProject` gives the new project the `on` that this tab last knew of the old one, whose own may be gone with it. Embedded it is `recordTimeLapse` alone. Other tabs hear of `record` and `told` by the `storage` event.

## 4. Left out, and why

- **Sound**, live streaming, working together, animation by hand: outside of this feature.
- **Showing undone steps**: it would keep what people took back, against §1.1, and at 30 seconds nobody could see it.
- **Cutting the film** (from here, to here) and choosing what to hide: Procreate has neither; every video editor and phone gallery trims, and deleting the recording begins it anew.
- **Recording at 4K**: four times the space and work for a video that is mostly watched on phones.
- **Layers in the recording**, or replaying into a drawing: a time-lapse is to be watched.
- **Showing the pen or the pan and zoom** of the person drawing: the whole page is the better film, as in Procreate and Krita.
- **An `.mp4` beside each save**, a gallery of recordings, uploading anywhere.
- **A worker for the recorder**: the work is under ten milliseconds per stroke and mostly drawing from canvases that the page owns; sending pixels over would cost as much.

## 5. Work packages

Each ends with the full check, a commit and the app as good as before or better. Browser checks run at 1280×800 and 390×844 with touch.

### 1. The recorded picture, the film and the stores

- *Files*: `picture-codec.ts`, `frame.ts`, `varints.ts`, `stroke-path.ts`, `reveal.ts`, `timeline.ts`, `film.ts`, `reel.ts`, `page-fit.ts`, `history-place.ts`; `utils/slices.ts`; `storage/types.ts`, `indexeddb-time-lapses.ts`, `indexeddb-backend.ts` (version 12), `memory/index.ts`, `project-service.ts` (deleting).
- *Behaviour*: nothing uses it yet, but storage opens at version 12 and deleting a project deletes its recording. `Film` takes a source, a background and a last picture (§3.6), and knows no component.
- *Tests*: random pictures and patches come back within 2 levels, bit for bit as the recorder's `last`, over 500 frames; a frame of 120 strokes with 32 copies each comes back as it was; frames with every field out of range, truncated at every byte and with wrong runs throw and allocate nothing large; `placeOf` against the model of §3.4, with everything that happens in it: the last picture is the drawing's; no picture has undone work in it; a page that wasn't compared whole changed only by the steps to be recorded; and a drawing recorded from its first step on, without a trim or a reload, has a frame for each step that shows and none compared whole. By name: the first three strokes of a new drawing, of an existing one and of one from a file that agrees with its recording, none of them compared whole; undoing the step a recording began with; an empty layer as the first step, undone; a picture pasted and called off, with and without steps waiting before it; `standingPart` with rows of undone steps left behind; `timeline` adds up for each length; seeking anywhere, back and forth, gives what playing up to there gives; with a new place asked for at every step, a picture still shows after each slice; a step half faded in on a see-through page, on white and on black; every pixel of a line of 2 to 8 px at 4096² and 8192², and of strokes of 60 to 600 px up to their very ends, has a point; what a growing stroke shows of a hard dab is there at once and as wide as the dab; a record that has shrunk or gone since opening, or has fewer rows than its header says, plays on; a record after a `picture` dissolves in; `write` refuses another revision, cuts within a row of several frames and is all or nothing, and against a store that refuses every transaction with a put in it until something was deleted, it deletes first, only what isn't put anew, and then goes through; upgrade from 11 (`indexeddb-upgrade.test.ts`).
- *Browser*: `Film` over a recording made by a script; compare growing strokes with §3.6's table, pens and a see-through page included.

### 2. The recorder

- *Files*: `recorder.ts`, `blocks.ts`, `capture.ts`, `settings.ts`; `stamp-stroke.ts`, `stack-renderer.ts`, `drawing-canvas.ts`, `stack-view.ts`, `drawing-app.ts`.
- *Behaviour*: §3.2, §3.4, §3.5 with saves, leaving, loading, what was missed, Child Mode, read-only, taking over, `_keepAsNewProject`. It runs only where localStorage `ketchup-time-lapse` has `record: true`, which nothing sets yet: no one is recorded before there is a way to see and stop it.
- *Tests*: a stroke with a trace is byte-identical to one without; every kind of history entry (a table over the type `HistoryEntry['type']` that doesn't compile with one missing, and with a `patch` that has `parts`, `onMask` or `mask`: an evenly coloured layer moved with its linked mask, a mask applied) ends with `last` equal to the drawing; `stack-session.test.ts` gets the same check after each of its random steps, undos and reloads; a picture dropped and called off, also after steps made with recording off, is in no frame and keeps nothing from being stored; the colour of an undone stroke is in no stored frame, also if it was undone with recording off or in Child Mode; a failing `write` fails no save; frames are never ahead of the stored history; 120 steps before the first save, also with a small byte budget for history and with an undo and another step while that save is under way, are all in the stored film; history without `entryKey`s has nothing compared whole at this reload or the next; nothing is compared or read within `history-change`; a held Redo of whole-page steps is captured once; hand-over, crash (records dropped) and Child Mode give one frame, and a lost history none if the drawing is the same; the recorder ends with a stolen lock, a project deleted elsewhere and closed storage, but not before a hand-over has saved; a project left with nothing else to save has its last frame stored; a newest record without rows is left out with the marks in it and the page captured whole, and undoing the first step after such a start takes it out of the film; recording begins with the first stroke of a new project, of the first one ever, after a failed load, after `newDocument`, with the picture painted after `openImage`, and goes on in a document put back by `_bringBack`; `_letGoOfDocument` cuts nothing; a page of 33×33 is recorded pixel for pixel; the page's last row and column are as opaque as it is, at sizes that aren't a multiple of the coarsest pixel; storage that closes for a newer build, a page that is hidden and an editor taken out of its page have the last frames stored; a drawing kept as a new project keeps its switch, also where the old one was deleted; off makes no canvas and gives no trace.
- *Browser*: strokes with all presets, fill, text, float, group transform, masks, adjustments, crop and turns at 4096² with ten layers, flat and not: `last` within the 2 levels of its coding of a capture made anew, and within 4 of the drawing reduced whole but for the few pixels of §3.2 after each; the timings of §3.9 with and without, also on the emulated GPU of the layer stack plan; a reload in the middle of a stroke.

### 3. Watching

- *Files*: `time-lapse-dialog.ts`, `project-commands.ts`, `tool-icons.ts`, `tool-settings.ts`, `app-toolbar.ts`, `drawing-app.ts`.
- *Behaviour*: §1.1's notice and default (recording is on from here), §1.2, §1.4's section with switches and deleting, §2.1's menu entry, §2.2 without the video, the recorder's `source`.
- *Tests*: the notice's rules (nothing written before it shows, *Don't record*, not in Child Mode, not embedded); after refusing in one drawing, drawing in an older one stores nothing; neither switch changes what the other is for; the newest stroke is in the film before any save; a read-only tab with an older drawing or none ends on the last recorded picture; states; keys and names; dismissal and focus; lengths offered; On/Off in the menus; the context changes only with the state.
- *Browser*: screenshots of every state at 1280×800, 390×844 and 844×390; playing 1500 strokes; scrubbing by touch and mouse, where the stage must not stand still for more than 0.1 s here and 0.3 s slowed down to a quarter; *Larger* and back; reduced motion; keyboard alone; a read-only tab.

### 4. The video

- *Files*: `video/make-video.ts`, `i420.ts`, `mp4.ts`; `time-lapse-dialog.ts`, `export-dialog.ts`.
- *Behaviour*: §1.3, §3.7, the footer's states, the entrance in the export dialog.
- *Tests*: the muxer's boxes, sizes and offsets read back by a small parser in the test, with and without reordered frames (the first one shown at 0), past 4 GB with a faked size; colours of `i420` against known values; codec order and falling back; cancelling at each stage leaves nothing running; a chunk that can't be loaded gives `NotLoaded`'s buttons.
- *Browser*: `ffprobe` and `ffmpeg -v error` on films of 1920×1080, 1080×1920, 64×64, 33×33, 1079×801, 1920×96, see-through, with a crop in the middle, 15 s to 10 min; frame count and times exact; the last frame against the drawing; no step over 16 ms; memory over a 10-minute film.

### 5. Bounds and full storage

- *Files*: `shorten.ts`, `keeper.ts`, `storage/room.ts`, `recorder.ts`, `drawing-app.ts`, `time-lapse-dialog.ts`, `open-file-dialog.ts`, `files/{backup,file-problem}.ts`; `frame.ts` and `canvas-helpers.ts` for the size of a piece.
- *Behaviour*: §1.4 (bounds, room, *Delete all…*), §3.9 from *The bounds* on, recordings without a project, `_createProject`.
- *Tests*: with small bounds: order of shortening, every other drawing's halves before any picture, the newest record never touched, Undo into a record made half and into one made a picture, 120 whole-page changes of a grainy photo within the bound, the film's length and end right after each; a stroke half grown, with symmetry and without, is in the same place in a record and in its halved one; `allowance` for quotas of 0.5 GB to 1 TB and none; a `StorageQuotaError` in state, history, thumbnail and recording; a save that lacks 1 MB shortens only as much as the first round frees, one that lacks more goes on in the order given, and the notice says so; *New project* and *Keep as a new project* with full storage, and with nothing left to give; a file, a PSD and a restore that find no room ask once, do nothing on *Cancel*, go through after *Make room*, and never touch the open drawing's; without time-lapses their messages are as before; two tabs shortening and recording at once (`revision`).
- *Browser*: a recording of 100 MB made by a script: opening the viewer, playing at 15 s, seeking, drawing meanwhile; a drawing with more than the allowance beside it. Storage that is really full, since a made-up `StorageQuotaError` hides what §3.5 says of it: `Storage.overrideQuotaForOrigin`, set before the page opens the database, as Chromium keeps for a while what it last knew of the room, then filled up to where a put of 200 bytes is refused. With it a save, *New project*, *Keep as a new project*, *Delete time-lapse…* and *Delete all…* all go through, and films shortened that way play to the right end.

### 6. Files, backup, hosts, and the whole of it

- *Files*: §3.8's; `save-file-dialog.ts`, `open-file-dialog.ts`; host API in `drawing-app.ts`, `index.ts`; `README.md`, `CLAUDE.md`.
- *Behaviour*: §1.5, §1.6. The README says what is recorded, where it stays and how to stop it, and tells hosts that informing people is theirs. CLAUDE.md gets a section *Time-lapse* with the rules: only the picture is recorded and never replayed by the engine; whatever changes the picture must be a step; whatever brings a drawing onto the canvas does so within `_enterProject`; the frame format is fixed; storing follows the drawing's save and may never fail it; a record holds what its rows hold, and only `write` makes room; a project's entry is made by `_createProject`.
- *Tests*: a file without the box is byte-identical to one of before and contains nothing of the recording; with it, it plays the same pictures after reading; the new fixture; old fixtures unchanged; damaged and hostile recordings; files saved after a while with recording off, with a float up, with steps not stored yet, and with an undone step whose cut isn't stored: none has undone work in it, and opened again each ends in its drawing, with one frame more only where something was missing; backup and restore with and without, a drawing whose switch is off staying so, and one stored without its time-lapse for want of room; `addProject` all or nothing with a recording, without reading its bytes in the transaction, and drawing on after it; embedded: nothing recorded or offered by default, each method of §1.6.
- *Browser*: the whole way on both sizes: draw, undo, reload, crop, watch, make, share (stubbed), save with it, open that file, go on drawing, watch again; then the hot paths of §3.9 once more on the finished branch.
