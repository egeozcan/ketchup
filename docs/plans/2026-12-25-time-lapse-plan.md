# Time-lapse: plan

Ketchup records how a drawing comes about, by itself, so that it can be watched again from the first stroke, scrubbed through and shared as a video. What is recorded is the **picture, step by step**: after each step the part of the finished picture that changed, at video size, and for a brush stroke also the path it took, so that it grows on screen as it was drawn. Nothing is ever painted a second time by the engine. A recording therefore looks the same on every device and in every later build, whatever becomes of brushes, tips, blend modes or the renderer, and every kind of step is in it, those still to be invented too.

Numbers were measured with small Playwright scripts and a prototype of recorder, player and muxer in headless Chromium 159, 4 cores, no GPU, on 4096×4096 unless said otherwise. No other browser could be tried; §3.10 says what rests on documentation.

## 1. What people can do

### 1.1 Recording

- **It is on by default** in the standalone app, for new drawings and for those that exist. A time-lapse nobody switched on beforehand is the one people miss, and the cost isn't felt (§3.9).
- **The first time**, when the first step outside Child Mode has been recorded and no pointer is down, a notice stands in `.canvas-area`: "Ketchup records how you draw, so that you can watch it again or share it as a video. The recording stays on this device." with **OK** and **Don't record**. Until it is on screen nothing is written to storage. *Don't record* deletes what there is, sets the switch off for this and new drawings, and says for six seconds "Not recording. You can turn it on under Time-lapse in the project menu." It stays until answered, and doesn't come back once it was in view for ten seconds.
- **An existing drawing** begins with the picture as it is now; its past isn't there and nothing pretends it is. The film opens with that picture. A picture, a PSD or a Ketchup file without a recording (§1.5) begins the same way.
- **What is in it**: every step that changes the picture, as it looked with all layers. Strokes grow along their path. Everything else (fill, shape, text, stamp, image, float, transform, move, layer, mask, adjustment, merge, showing and hiding) dissolves in. A crop, turn or resize cuts to the new page. Selecting, naming, locking, zooming and choosing leave nothing, as nothing of the picture changes.
- **What isn't**: anything not committed yet (a float before ✓, a slider before release, typed text); clock times (only how long each stroke took); layers as such; hidden layers; and **undone work**. A recording is what the steps now standing have made: Undo takes the step out of it (from storage too, at the next save), Redo puts it back. So nobody shares what they took back, repeated attempts at a line cost no space, and there is no option to show them.
- **Child Mode** records nothing, shows no notice and has no controls. What was drawn in it comes into the film as one change when Child Mode is left.
- **Gaps**: work done while recording was off, in Child Mode, or lost to a crash before it was stored comes in as one dissolve. The film never stops, jumps back or ends in something else than the drawing: its last picture is made from the drawing itself.

### 1.2 Watching

- **Time-lapse…** in the project menu (desktop) and the More menu (phone) opens a dialog (§2.2) and starts to play, except with reduced motion, where it waits on the finished picture for *Play*.
- Play, pause, and a scrubber for the whole film. Pausing or thinking while drawing never shows: only strokes take time.
- **Length**: 15 s · **30 s** · 1 min · 2 min · As drawn. A film never plays slower than it was drawn, so lengths that aren't shorter than *As drawn* aren't offered; a drawing of ten strokes has *As drawn* alone. The last choice is remembered.
- The film begins with half a second of the first picture and ends with two seconds of the finished one; both count towards the length.

### 1.3 Sharing it as a video

- **Make video** makes an MP4 of what the viewer plays: same length, same pictures, 30 frames per second, up to 1080×1920 or 1920×1080 in the page's own proportions, without sound. A progress bar and *Cancel* show meanwhile; then type, size in pixels, length and MB, with **Download** and, where the device can share such a file, **Share…**. (Two presses, since browsers allow sharing only right after one, and making may take longer.)
- A drawing with see-through areas has **Background: White · Black** in the viewer; the film has the same.
- The dialog always says, beside the button: "The video shows everything that was on the page as you drew, also what was painted over, hidden or deleted since."
- *As drawn* longer than ten minutes can be watched, not made ("Choose a shorter length to make a video").
- A browser without a video encoder can watch, and says why it can't make one: "This browser can't make videos. Chrome, Edge, Safari 16.4 or later, and Firefox on a computer can."

### 1.4 Keeping, limiting, deleting

- The dialog's last section has **Record this drawing** (a switch), "12 MB, on this device" and **Delete time-lapse…** ("Delete how “Dragon” was drawn? The drawing itself stays. This cannot be undone."). After deleting, recording goes on from the picture as it is, if the switch is on. The switch is per drawing, and new drawings start with the last choice; a line under it says so ("New drawings are recorded too."). Switching off keeps what there is.
- With recordings of more than one drawing: "All drawings: 240 MB" and **Delete all…**, which leaves the switches as they are.
- **A drawing's recording takes at most 100 MB, all of them together at most 1 GB.** An hour of steady painting takes about 14 MB (§3.9), so the first bound is reached after some seven hours. Then the oldest parts are kept at half the size, later as single pictures: old work gets coarser, recording never stops and nothing is asked. The line then reads "100 MB, on this device. The oldest part is kept in less detail."
- **It never costs the drawing its place.** If storage is full as a drawing is saved, time-lapses give way before the save counts as failed: first all of them become single pictures, then they go. A notice says so: "Storage is full, so time-lapses were shortened to make room for your drawing." / "… were deleted to make room …".
- Deleting a project deletes its recording.

### 1.5 Files, backup, copies

- **Save a copy to a file** has a box **With its time-lapse (12 MB)**, unticked, with "Shows everything that was on the page as you drew, also what was painted over or deleted." Whoever gets the file can then watch it, and the drawing goes on being recorded there. Unticked, the file has nothing of it.
- **Back up all projects** has **With their time-lapses (240 MB)**, ticked, since a backup is one's own; restored projects have theirs again.
- PNG, JPG, WebP and PSD never contain any of it. Work kept as a new project ("Keep as a new project") begins a recording of its own.

### 1.6 For hosts of the embedded editor

Off, unless the host turns it on; no notice, no menu entry, nothing stored. It is the host's to tell its users.

```ts
recordTimeLapse: boolean;                 // attribute `record-time-lapse`, default false
showTimeLapse(): Promise<void>;           // the viewer
exportTimeLapse(options?: { seconds?: number; background?: 'white' | 'black'; signal?: AbortSignal; onProgress?: (share: number) => void }): Promise<Blob>;
deleteTimeLapse(): Promise<void>;
exportProject(options?: { timeLapse?: boolean }): Promise<Blob>;   // default false
```

`exportTimeLapse` defaults to 30 seconds and rejects with a `FileProblem` where nothing was recorded or no encoder is there. `openProject` takes a file's recording in if `recordTimeLapse` is on, else leaves it out. In the embedded viewer the *Delete all* line and the switch are missing. A backend without `timeLapses` (§3.5) records nothing.

## 2. Where it is

### 2.1 Entrances

- `PROJECT_COMMANDS` gets `{ id: 'time-lapse', label: 'Time-lapse…', short: 'Time-lapse…', icon }` between *Save a copy* and *Back up*: a play triangle in a circle with an arrow around it, in `tool-icons.ts`. The desktop's project menu, the phone's More menu and the phone's screen over a read-only drawing take it from there. In the two menus a small word at the end of the row, where shortcuts stand, says **On** or **Off**, so the state can be seen without opening anything; it is part of the button's name ("Time-lapse…, on").
- In the export dialog, under the formats, a text button **Make a time-lapse video…**, where a recording has at least one step. It closes that dialog and opens the viewer. This is where people look who think "share".
- **No shortcut of the app's own**: the viewer is opened seldom, and what is free with Ctrl/Cmd+Shift belongs to browsers (T, N, W, P, B, O, R, Delete). Standalone only the menu is needed; the menu is hidden in Child Mode as before.
- `_projectCommand('time-lapse')` works in a read-only tab (it plays what is stored) and not while `_betweenProjects`. It finishes a stroke, shape or move under way (`finishStroke`), as Export does; a float or crop stays, and the last picture shows the float where it is.

### 2.2 The viewer

`time-lapse-dialog` extends `EditorDialog` (heading, scrolling body, fixed footer; bottom sheet on upright phones; Escape and focus as in the others), `--dialog-width: 720px`.

```
Time-lapse                                        "Dragon"
┌────────────────────────────────────────────────┐
│                    stage                       │   canvas, role=img, "Time-lapse of Dragon"
└────────────────────────────────────────────────┘   a press on it plays and pauses
(▶) ├────────────●───────────────────┤ 0:12 / 0:30
Length      (15 s)(30 s)(1 min)(2 min)(As drawn 14:20)   radios, 44 px high on touch
Background  (White)(Black)                               only if something is see-through
The video shows everything that was on the page …
▸ Recording   On · 12 MB                                 <details>: switch, sizes, delete
──────────────────────────────────────────────────
                               [Close] [Make video]
```

- The stage keeps the last page's proportions within 50% of the window's height. In a window at most 500 px high (a phone on its side) stage and transport stand left, the rest right. Nothing scrolls but the body; at 390×844 stage, transport and lengths are in view without scrolling.
- **Keys** (within the dialog; none reach the app): Space or K plays and pauses unless a button, radio or the summary has focus, for which Space is its own; on the scrubber ←/→ go a second, Page Up/Down five, Home/End to the ends. Enter outside a button does nothing. First focus is *Play*.
- **Names and speech**: the button is "Play" / "Pause"; the scrubber is `input type=range` named "Position" with `aria-valuetext` "12 seconds of 30". Nothing is announced while it plays; "Paused at 12 seconds", "The end", "Making the video", "Video ready, 4.2 MB" go to a polite live region.
- **Footer**: *Make video* → progress with "Making the video… 42%" and *Cancel* → "MP4 · 1080 × 1350 · 0:30 · 4.2 MB" with *Share…* and *Download*. Another length or background brings *Make video* back; one that was made is kept until then or until the dialog closes. Escape while it is being made calls that off and leaves the dialog open. The file is "Dragon time-lapse.mp4" (`exportFileBaseName`).
- **States**: nothing recorded and on: "Nothing recorded yet. Draw something, then come back." Nothing and off: "This drawing isn't being recorded." with *Record from now on*. Reading takes longer than 300 ms: "Reading…" over the stage. A part that can't be read is passed over (§3.8). A browser that can't record (§3.3): "This browser can't record drawings."
- It is one of `_forms`: it is dismissed, and a video under way called off, when the tab goes read-only, hands over or switches, and an update's reload waits for it.

## 3. Design

### 3.1 Why pictures

| | pictures of changed parts, with paths | strokes, replayed by the engine | a video while drawing |
|---|---|---|---|
| looks the same later | always | only while every brush, tip, pattern, blend, rounding and the RNG order stay as they are for ever | always |
| all kinds of steps | by nature | each needs its own replay, also of images, PSDs, filters | by nature |
| strokes grow | yes, very nearly as they did (§3.6) | exactly | they pop in, or the encoder runs while drawing |
| undo | cut off the end | cut off the end | impossible, or a video per step |
| seeking | ≤ one record, §3.7 | from the start, or with pictures as well | by key frames |
| cost while drawing | 6–9 ms after a stroke | none | an encoder beside the drawing, where there is one |
| an hour | 14 MB | 1 MB and all images | 5–20 MB |

The engine's replay would be smallest and exact today, but it would freeze the engine: CLAUDE.md's rules on seeded streams hold within one session, and no build could ever change a preset, `applyGrain` or `warpPerspective` again without spoiling every recording. History entries aren't usable either: they are per layer, trimmed to 50 and hold what was hidden.

### 3.2 What is captured, and when

`TimeLapseRecorder` (`src/time-lapse/recorder.ts`), owned by `DrawingApp` and there only while recording is on. Recording size (`recordingSize`): the page, never enlarged, reduced until the short side is ≤ 1080 and the long ≤ 1920, sides even. `last` is the recorded picture as the player will have it (RGBA, 4.7 MB for a square page, 8.3 at most).

1. **What changed.** On `history-change` the recorder works out which steps are new (§3.4) and marks **blocks** of 128×128 recorded pixels (64 where 128 would be more than 512 document pixels a side, as for 8192²). A `patch` entry marks only blocks in which its `before` and `after` differ, looking no further than the first pixel that does; one from below a layer with a `reach` is widened by `grown`. `isUnseenStep` marks nothing. Anything else marks the page.
2. **When.** A job starts in a task of its own after the frame that showed the change (`composited`), and works in slices that end once 4 ms are over (`Slices` with that budget). It stops while a pointer is down (`HeldPointers`), a gesture, float, transform of a group, held slider (`openStep`) or fill is under way, and goes on after; `DrawingCanvas.isSettled` says all that. Blocks marked and steps waiting stay for the next job. So someone who draws without any pause gets one frame with several strokes in their order, and memory is bounded by the page's blocks.
3. **From what.** `DrawingCanvas.drawCommitted(ctx, rect): boolean` draws a rectangle of the committed picture, 1:1 and see-through, or returns false if it can't cheaply:
   - *flat*: the two flattened stacks the display keeps (`_layerStacks`) and between them the active layer. A stack of a single layer isn't kept as a copy; that layer and the active one are taken by `partOfLayer` (exported from `stack-renderer.ts` for this), as a layer's canvas is in memory, not on the GPU, and drawing it there may upload all of it. The number of layers doesn't matter.
   - *not flat*: the stack view's full picture where it `isWhole` and fresh there. If it is still being made, the job waits (`StackView` gets one callback, `onWhole`); where there is no room for a full one (`cramped`) or a mask is shown alone, `drawPart`, in blocks of 64.
4. **Reduced** on a scratch canvas: halved as often as it goes, then drawn to its size, each block with a margin of two source pixels at the coarsest level and aligned to it, so that a block comes out the same however the page is cut up (measured: within 4 of 255). The scratch is an ordinary canvas, and all blocks of a slice are read back at once, only at recording size: on a GPU that is one small read per slice. The number of blocks per slice (1 to 16) follows what the last slice took.
5. **Compared** with `last` pixel by pixel (transparent pixels count as zeros), encoded (§3.3), and `last` moves on to what the player will have. When no block is left, the steps and patches become one **frame**.

A new blank page needs no capture: its picture is known, so the first stroke is in, however soon it comes. For a drawing opened without a recording, the first picture is taken when it is on screen and idle (0.25 s in slices for 4096² with ten layers, 0.6 s for 8192²), and stored only with the first step, so that looking at old drawings writes nothing; a stroke that begins before it is taken is in it. One that has a recording costs reading its header at opening, and `last` is decoded at the first step.

**The path.** `StampStrokeEngine` gets `StrokeOptions.trace?: StrokeTrace`, null unless recording. `_stampPoints` calls `trace.add(x, y, reach, time)` once per stamp, with `reach` widened by the scatter distance: four numbers into a typed array, no random numbers, nothing the stroke depends on. It keeps a point if it is `max(2 recorded px, reach / 4)` from the last kept one or 100 ms later (so a held airbrush grows), and at 4096 points drops every other. `_endStroke` puts the trace and the stroke's symmetry transforms into `strokePaths: WeakMap<HistoryEntry, StrokePath>` before it pushes the entry; Redo of that entry finds it there again.

### 3.3 The recorded picture

`src/time-lapse/picture-codec.ts`, plain integer arithmetic. A **patch** is a box, a run-length mask of its changed pixels, and their new values. A pixel is changed if a channel is more than 2 of 255 off. Its value is predicted from the pixels left, above and above left in the picture itself (the MED predictor of JPEG-LS), the difference divided by 5 and rounded, so it is within 2 levels and fits a byte; green, red−green, blue−green and, unless all zero, alpha are stored one after the other. Since both sides predict from the picture as recorded, errors don't add up. Everything of a frame then goes through `deflate`.

```
frame     = u32 length of the body, body deflated
body      = u8 1, u16 length, JSON { steps: string[], ms, strokes: [{ points, ms, symmetry? }] },
            per stroke x, y, reach (half pixels) and time (4 ms), each as differences in varints,
            u16 patches, each: u16 x y w h, u8 has alpha, u32 length, runs (varints), G, R−G, B−G, A
```

`steps` are the first 8 characters of the `entryKey`s of the history entries that the frame shows. `ms` is what the frame takes *as drawn*: a stroke's own time held between 60 ms and 4 s, 300 for anything else, 600 for a new page or a gap. Idle time isn't recorded, so there is none to cut out.

Where `canCompress()` is false (Safari before 16.6), nothing is recorded.

### 3.4 Records, and how history moves the end

A recording is a list of **records**, each a whole first picture (frame 0: one patch of everything) and the frames after it. A record ends when its frames come to twice its first picture, within 256 KB and 2 MB, or 400 in number, and the next begins with `last` encoded whole (no capture). A new one also begins with another page size, and at a gap. So seeking never decodes more than one record, and damage costs only the record it is in.

The recording mirrors the history: what stands in it is what the steps that stand have made. `history-place.ts` is a pure function used at every `history-change`, at loading, and when recording comes on again:

```ts
/** Where the recording has to be cut, and which steps are to be recorded then. */
function placeOf(header: Marks, now: { applied: string[]; redo: string[]; fellOut: boolean }): { cut: StepMark | 'nothing'; add: string[] } | 'gap';
```

- `applied` and `redo` are the keys of the entries on both sides of the history index, without those of type `selection`. Keys come from `entryKeys: WeakMap<HistoryEntry, string>`: made when first asked for, used by the save in place of the `generateUUID()` it calls now, and filled when history is loaded.
- `Marks` are `at`, the keys of the last applied and first redoable step when the recording was last right, and `steps`, for the newest 120 steps the record and frame after which each stands (or that it is in the middle of a frame).
1. If `at` is what `now` says, nothing is to be done. (A project from a file, which has no history on either side, goes on like this.)
2. Else the newest applied step that is marked, or, with none, the place just before the first redoable step that is: everything after it is cut off, and the applied steps after it are to be recorded. During a session, steps that fell out of the 50 at the bottom (`getHistoryTrimmedCount`) count as applied.
3. Else it is a gap: what is there stays, and a new record begins with the picture as it is.

So a stroke is "one step to add"; Undo is a cut; Redo records the step again, which costs what a stroke costs, so no frames are kept for it; Undo of a step from before the beginning cuts to nothing and the first picture is taken anew; after a crash the steps the recording missed are one frame; recording switched on again needs nothing of its own. A cut into the middle of a frame that has several strokes takes that frame off, and those of its steps that stand are recorded again, with their paths.

After a cut `last` has to be what it was. Each frame made in this session keeps the values it overwrote (3–4 bytes per changed pixel, the newest within 8 MB together), which puts `last` back in under a millisecond: trying a line ten times costs ten strokes. Beyond those, `last` is decoded from its record, in slices, before the next block is compared.

A frame of steps that changed nothing visible isn't made; the steps get the mark of the one before.

### 3.5 Storage

IndexedDB version **12** with two stores; older builds get their `VersionError`, as with every version before. In `ketchup-file.ts` the matching line of `needs` is §3.8's.

```ts
interface TimeLapseHeader {                       // 'time-lapses', by projectId
  projectId: string; version: 1; revision: number; on: boolean; bytes: number;
  records: { n: number; w: number; h: number; begins: 'start' | 'on' | 'page' | 'gap'; frames: number; bytes: number; ms: number; detail: 'full' | 'half' | 'picture' }[];
  at: [string | null, string | null]; steps: StepMark[];
}                                                 // 'time-lapse-frames', by [projectId, n, frame]: { …key, data: ArrayBuffer }

interface TimeLapseStore {
  header(projectId: string): Promise<TimeLapseHeader | null>;
  headers(): Promise<TimeLapseHeader[]>;
  frames(projectId: string, record: number): Promise<ArrayBuffer[]>;
  /** All of it in one transaction; false, and nothing written, if the stored header hasn't the revision `from`. */
  write(change: { header: TimeLapseHeader; from: number | null; cut: { n: number; frame: number }[]; add: { n: number; frame: number; data: ArrayBuffer }[] }): Promise<boolean>;
  delete(projectId: string): Promise<void>;
}
```

One row per frame: appending is one small write however long the recording is (0.2 ms until it is in; a tail that is rewritten would write a megabyte per save), and a cut is a range delete. The header is about 10 KB after seven hours. `StorageBackend.timeLapses` is optional, like `brushes`; `IndexedDBBackend` and `MemoryBackend` have it.

**With the saves.** The recording is written after the drawing, never instead of it or in its way:

- In `_save`, once state and history are written and inside the same `ketchup-save:<id>` lock (`writeState`, after `finishWrite`), `recorder.store(projectId, stored)` writes the frames whose steps are in the history just stored, and the cuts. So the recording is never ahead of the stored drawing. It can't throw: a failure is logged, and the frames wait for the next time.
- Frames finished after the save that had their steps are written by `_storeTimeLapse`, 2 s later, under the same lock and the same conditions (`_canSaveProject`, `_holdsProjectLock`).
- Whatever leaves the project in good order (`_beginSwitch`, `_handOver`, `_reloadForUpdate`) first awaits `recorder.settle()`, which finishes the job under way (a few blocks), for 500 ms at the most. A page that is just closed may lose the last strokes' frames: they are one frame when it opens again.
- A backend without autosave (in memory) is written to after each job.
- `write` compares `revision`. If another tab or *Delete all* has changed the recording, nothing is written, and the recorder reads the header again and places itself as at loading. So no lock beyond the project's is needed for deleting and shortening.
- A save with a live float stores its commit as a step, which isn't on the canvas yet and so isn't recorded. Committing pushes that very entry, and it is recorded then; if the page goes first, it is one frame when the project opens again.
- Read-only, stranded and closed tabs have no recorder. `_showStored` starts it, `setHistory` for another document ends it.
- `ProjectService.deleteProject` deletes the recording with the other records, `addProject` stores it in its transaction (`addProjectInSteps` as a last step, taken back with the rest). At a start, when idle, recordings of projects that no longer exist are deleted.

### 3.6 The film

`Film` (`src/time-lapse/film.ts`) is what the viewer shows and the video is made of; both ask it for the picture at a time, so they can't differ.

- `timeline(records, seconds)` is pure: half a second of the first picture, the frames in proportion to their `ms`, two seconds of the end. *As drawn* is the sum of all `ms`. Whole records are placed from the header alone; within one, the frames' `ms` are read with it.
- `film.seek(t)` decodes from the record's first picture (kept decoded) or goes on from where it is, and says which rectangle of its RGBA picture changed. It works in `Slices`; a newer seek ends an older one. The next record is read and inflated ahead.
- **Strokes growing** (`reveal.ts`). A frame's patches give old and new value of each changed pixel. Each kept point of the path that covers a pixel at distance d adds `w = (1 − d²/r²)²` to it. With N the sum over the whole path and n over the path so far, the pixel shows `old + (new − old) · n(N + 2) / (N(n + 2))`, and at the stroke's end exactly `new` (four basic operations on doubles, so every device shows the same). So a hard line stands at once, a soft brush has a soft front, and paint that is built up builds up. Symmetry's copies count like the stroke. A pixel no point covers (under a clipped group, an effect of an adjustment) follows the stroke's time. In a frame of several strokes a pixel comes with the last one that covers it.
- Anything else dissolves over its time, at least 100 ms if it has that. When a stroke has less than a thirtieth of a second, it is simply there.
- **Pages of other sizes**: the frame is the last page's; earlier pages are fitted into it and centred on the background.
- **The end** is `renderFlattened(background, …)` at the film's size, to which the last recorded picture dissolves in 200 ms. So the film ends in the very drawing, whatever went before.
- If the device can't keep up (more than a quarter of a second behind), the film's clock waits: it plays slower rather than skipping. The video has the right time regardless.

How near is a growing stroke to what was on screen while it was drawn? Compared at two moments with the engine's own preview, as the mean error over all pixels of the stroke, in levels of 255:

| | without `w` (whole pixel at first touch) | as planned |
|---|---|---|
| ink pen 16 px | 1.2–2.1 | 1.2–1.9 |
| charcoal, flat, spray | 1.9–2.9 | 1.7–1.9 |
| wet brush 100 px | 3.1–3.4 | 2.1–2.4 |
| soft round 160 px | 8.9–12.0 | 2.2–3.4 |
| soft round 120 px, circling over itself | 22–37 | 9–11 |

What stays different: where a soft stroke crosses itself, the first pass is a little too dark or light, and scattered dabs near the front come in slightly early. After every stroke the picture is the recorded one again.

### 3.7 The video

Loaded with `loadPart` when *Make video* is first pressed (`src/time-lapse/video/`): nobody else pays for it.

- `VideoEncoder` with, in this order, what `isConfigSupported` takes: `avc1.640028`, `avc1.4D0028`, `avc1.42E028` (all with `avc: { format: 'avc' }`), then `vp09.00.40.08`. H.264 in MP4 is what every player and service takes. Where only VP9 is there, the ready line says "Some apps can't play this video." 8 Mb/s asked for at 1080p, in proportion below, half for films over a minute; `latencyMode: 'quality'`; a key frame every 2 s.
- **Size**: the film's, i.e. the recording size. A page whose sides are at most half of that room (pixel art) is enlarged by the largest whole factor, hard-edged. A side under 240 px is filled up with the background to 240, since encoders in hardware have smallest sizes.
- **Frames** at exactly 30 per second, timestamps counted in 90000ths. Each is a `VideoFrame` of I420 bytes converted by our own BT.709, limited-range arithmetic over the background, only where the picture changed since the last (a still picture costs nothing). So the colours don't depend on what a browser makes of an RGB frame. Measured: `#803020` comes back as 129,48,34, white, grey and black exactly.
- **`mp4.ts`**, our own muxer, about 150 lines: `ftyp`, `moov` before `mdat`, one track, `stts` constant, `stss`, `ctts` only if an encoder reorders, `colr` nclx 1/1/1 limited, `pasp` 1:1, `avcC` or `vpcC` from the encoder's `decoderConfig`, `stco` or `co64`. Encoded chunks go into `Blob`s of 8 MB, so a long film isn't held in memory.
- It works in `Slices` with an `AbortSignal`, and waits for `dequeue` while more than four frames are in the encoder. An encoder that fails at first is followed by the next codec of the list; one that fails on the way (a phone that slept) gives "The video couldn't be finished. Try again."
- No `MediaRecorder`: it records in real time, with uneven timing, in a format we can't choose. No GIF or animated WebP: 30 s at this size would be tens of MB, a GIF has 256 colours, and no browser makes either by itself. No WebM: MP4 holds both codecs.

The prototype made a film of 310 strokes, 30 s at 1080×1080, in 1.14 s with no step over 4 ms (900 frames, 1.8 MB, last frame 37.7 dB against the picture). `ffprobe` and `ffmpeg` read both codecs without a complaint, at a constant 30/1, bt709.

### 3.8 Files

- In `.ketchup`, a project gets `timeLapse: { version: 1, records: [{ …as in the header, blob }] }`, each blob a record's frames one after the other with a `u32` length before each. No `steps`: no history goes along either. With it goes the line `{ feature: 'time-lapse', says: 'the time-lapse', essential: false }` in `needs`, which `KNOWN_FEATURES` gets: older builds ask "Without the update these are missing: the time-lapse" and open the rest. `Packing` collects such lines; a file without a recording is byte for byte what it is now.
- `ProjectParts` gets `timeLapse: Renamed<StoredTimeLapse, Ref> | null` and `mapBlobRefs` its place (`kind: 'time-lapse'`), so that contents, files, backups and `addProject` have it from one place. `storedContents` and `_liveContents` take it only when asked (`{ timeLapse: true }`), making the blobs from the rows a record at a time.
- **Reading is untrusting**: `normalizeTimeLapse` takes at most 4096 records with even sides of 2–1920; `readFrame` checks each length against what is left, a body of at most 16 MB, boxes within the picture, points up to 4096, and runs that add up. `checkContents` looks only at sizes and lengths, not at pixels, so opening isn't held up. A record that turns out damaged when it is played ends where the damage is, and the film goes on with the next one's first picture. The person is told in the viewer: "Part of the recording couldn't be read." A recording whose header makes no sense is left out by `withoutParts` ("The time-lapse can't be read.").
- `tests/version-1.test.ts` and its files stay as they are. A fixture with a recording comes beside them, `version-1-time-lapse.ketchup`, and is as fixed from then on: frames of this version must play for ever, with the same pixels.

### 3.9 What it costs

| | measured |
|---|---|
| recording off | nothing: no recorder, no listener, `trace` null |
| while a stroke is drawn | one `trace.add` per stamp; frames 16.6 ms in the median with and without, 41.6 at the 95th percentile (40.9 without) |
| the release, the next press | 11.2 ms (10.8 without); 16.0 (15.9 without), 40 strokes 60 ms apart, ten layers |
| work after a stroke | 8.6 ms for 3.7 blocks, in slices of 5.3 (longest 6.3); 7.7 ms with one layer, 5.6 with ten and a Multiply. Three of these milliseconds are `partOfLayer`, which drawing the layer would save here and cost on a GPU |
| without any pause between strokes | nothing lost: one frame of 40 strokes, presses up to 5 ms later |
| first picture of a drawing, or a change of everything | about 0.25 s, in slices |
| memory | `last` 4.7–8.3 MB, scratch 2 MB, overwritten values up to 8 MB, frames not stored yet |
| a save | one transaction after it, 0.2 ms per frame |
| a stroke, stored | 0.4–3 KB ink, 5–12 KB brushes of 90–200 px, 30–50 KB at 600 px; its path 0.2 KB (spray 1 KB) |
| 425 strokes of a painting | 2.65 MB; so 1500 an hour ≈ 9 MB, with first pictures ≈ **14 MB** |
| the same at half size | 33% |
| decoding | 0.35 ms per stroke, 150 ms for all 425; bit for bit the recorder's `last` |
| seeking | one record: up to 0.2 s here, some four times that on a phone, in slices |
| reading a record of 300 rows | 16 ms |
| deleting 100 MB | 70 ms; the browser counts it as free at once |

What scales with the document is only what changes all of it. Work after a stroke scales with the stroke; reduction needs its document pixels once.

**The bounds** (`shorten.ts`, pure on headers, then one `write` per record). After a `store` that takes a drawing over 100 MB, when idle: the oldest full record that has none of the 120 marked steps is decoded, averaged 2×2 and encoded again (`half`; about a second in slices for 425 strokes), until it fits. When all but the newest 20 MB are half, the oldest half records lose their frames (`picture`; a range delete) and count 600 ms. Over 1 GB together, drawings lose frames the same way, the one changed longest ago (`updatedAt`) first, never the open one. Records carry their own size, so `Film` needs nothing for any of this.

**No room.** `_save` catching a `StorageQuotaError` asks `_giveRoom()` before it counts the save as failed: the first time it makes `picture` records of all recordings but the open one's newest, the second time it deletes all recordings; each time the run starts again. This only deletes, so it needs no room itself. If nothing is left to give, the banner comes as it does now. A failed `store` alone only means that its frames wait in memory, up to 8 MB; beyond that they are dropped and those steps become one frame once there is room. The viewer then says "Paused: storage is full." beside the size.

### 3.10 What rests on what

Tried here, in Chromium: all of §3.9; the player and the growing strokes; H.264 and VP9 encoding and playing from our MP4 at sizes from 64×64 to 1920×1080; deleting rows lowers the counted usage at once. **Resting on documentation**:

- `VideoEncoder` in Safari 16.4 and later and in Firefox 130 and later on computers, not on Android; H.264 there where the system has it. `isConfigSupported` decides at run time, never the browser's name.
- That those encoders take I420 `VideoFrame`s made from bytes, and keep the colour space in `VideoFrameInit.colorSpace`. The file says bt709 itself in any case.
- That phones share an MP4 through `navigator.share`; `canShareFile` asks.
- With a GPU, reading back the reduced blocks waits for the GPU once per slice. It comes after the frame that showed the stroke and not while a pointer is down; and the blocks per slice go down to one if slices get longer than 4 ms.
- Safari deletes the storage of pages not used for seven days unless they are installed. That holds for drawings as well; the roadmap's persistent storage is the answer for both.

### 3.11 Files that change

| New | |
|---|---|
| `src/time-lapse/picture-codec.ts`, `frame.ts` | patches; a frame to bytes and back, untrusting |
| `src/time-lapse/stroke-path.ts` | `StrokeTrace`, `StrokePath`, `strokePaths` |
| `src/time-lapse/history-place.ts` | `placeOf` |
| `src/time-lapse/recorder.ts`, `capture.ts` | jobs, blocks, `last`, records, `store`; reducing a block |
| `src/time-lapse/film.ts`, `reveal.ts`, `timeline.ts` | playing |
| `src/time-lapse/shorten.ts` | the bounds |
| `src/time-lapse/video/{make-video,i420,mp4}.ts` | loaded on demand |
| `src/storage/indexeddb/indexeddb-time-lapses.ts` | the store; `MemoryBackend`'s in `memory/index.ts` |
| `src/components/time-lapse-dialog.ts` | the viewer |

| Changed | |
|---|---|
| `engine/stamp-stroke.ts` | `StrokeOptions.trace`, one call in `_stampPoints` |
| `components/drawing-canvas.ts`, `stack-view.ts` | `drawCommitted`, `isSettled`, the trace of a stroke; `onWhole` |
| `components/drawing-app.ts` | owns the recorder; `entryKeys`; saves, leaving, loading, notice, command, `_giveRoom`, host API |
| `components/project-commands.ts`, `tool-settings.ts`, `app-toolbar.ts`, `tool-icons.ts`, `export-dialog.ts` | entrances |
| `components/save-file-dialog.ts`, `open-file-dialog.ts` | the boxes; the line for what can't be read |
| `storage/types.ts`, `indexeddb-backend.ts`, `project-service.ts`, `indexeddb-add-project.ts`, `memory/index.ts` | version 12, the optional store, deleting, adding |
| `utils/project-contents.ts`, `files/{ketchup-file,normalize-state,check-contents,backup}.ts` | §3.8 |

`DrawingContextValue` gets one field, `timeLapse: { on: boolean; hasSteps: boolean } | null` (null where there is none to offer), which changes only when one of those does, never per stroke. The setting is localStorage `ketchup-time-lapse`: `{ record, told, seconds, background }`, validated on read.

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

- *Files*: `picture-codec.ts`, `frame.ts`, `stroke-path.ts`, `reveal.ts`, `timeline.ts`, `film.ts`, `history-place.ts`; `storage/types.ts`, `indexeddb-time-lapses.ts`, `indexeddb-backend.ts` (version 12), `memory/index.ts`, `project-service.ts` (deleting).
- *Behaviour*: nothing uses it yet, but storage opens at version 12 and deleting a project deletes its recording. `Film` takes a source (`header`, `frames(n)`) and a last picture, and knows no component.
- *Tests*: random pictures and patches come back within 2 levels, bit for bit as the recorder's `last`, over 500 frames; frames with every field out of range, truncated at every byte and with wrong runs throw and allocate nothing large; `placeOf` against a model of random steps, undos, redos, trims, reloads and lost histories, with every step of the film being a standing step; `timeline` adds up for each length; seeking anywhere gives what playing up to there gives; `write` refuses another revision and is all or nothing; upgrade from 11 (`indexeddb-upgrade.test.ts`).
- *Browser*: `Film` over a recording made by a script; compare growing strokes with §3.6's table.

### 2. The recorder

- *Files*: `recorder.ts`, `capture.ts`; `stamp-stroke.ts`, `drawing-canvas.ts`, `stack-view.ts`, `drawing-app.ts`.
- *Behaviour*: §3.2, §3.4, §3.5 with saves, leaving, loading, gaps, Child Mode, read-only, taking over, `_keepAsNewProject`. It runs only where localStorage `ketchup-time-lapse` has `record: true`, which nothing sets yet: no one is recorded before there is a way to see and stop it.
- *Tests*: a stroke with a trace is byte-identical to one without; every kind of history entry (a table over the type `HistoryEntry['type']` that doesn't compile with one missing) ends with `last` equal to the drawing; `stack-session.test.ts` gets the same check after each of its random steps, undos and reloads; an undone step's key is in no stored frame; a failing `write` fails no save; frames are never ahead of the stored history; hand-over, crash (records dropped) and Child Mode give one frame, a lost history a gap; off makes no canvas and adds no listener.
- *Browser*: strokes with all presets, fill, text, float, group transform, masks, adjustments, crop and turns at 4096² with ten layers, flat and not: `last` within 4 levels of the reduced drawing after each; the timings of §3.9 with and without; a reload in the middle of a stroke.

### 3. Watching

- *Files*: `time-lapse-dialog.ts`, `project-commands.ts`, `tool-icons.ts`, `tool-settings.ts`, `app-toolbar.ts`, `drawing-app.ts`.
- *Behaviour*: §1.1's notice and default (recording is on from here), §1.2, §1.4's section with switch and deleting, §2.1's menu entry, §2.2 without the video.
- *Tests*: the notice's rules (nothing written before it shows, *Don't record*, not in Child Mode, not embedded); states; keys and names; dismissal and focus; lengths offered; On/Off in the menus; the context changes only with the state.
- *Browser*: screenshots of every state at 1280×800, 390×844 and 844×390; playing 1500 strokes; scrubbing; reduced motion; keyboard alone; a read-only tab.

### 4. The video

- *Files*: `video/make-video.ts`, `i420.ts`, `mp4.ts`; `time-lapse-dialog.ts`, `export-dialog.ts`.
- *Behaviour*: §1.3, §3.7, the footer's states, the entrance in the export dialog.
- *Tests*: the muxer's boxes, sizes and offsets read back by a small parser in the test, with and without `ctts`, past 4 GB with a faked size; colours of `i420` against known values; codec order and falling back; cancelling at each stage leaves nothing running; a chunk that can't be loaded gives `NotLoaded`'s buttons.
- *Browser*: `ffprobe` and `ffmpeg -v error` on films of 1920×1080, 1080×1920, 64×64, 1920×96, see-through, with a crop in the middle, 15 s to 10 min; frame count and times exact; the last frame against the drawing; no step over 16 ms; memory over a 10-minute film.

### 5. Bounds and full storage

- *Files*: `shorten.ts`, `recorder.ts`, `drawing-app.ts`, `time-lapse-dialog.ts`.
- *Behaviour*: §1.4 (bounds, *Delete all…*), §3.9's last two paragraphs, recordings without a project.
- *Tests*: with small bounds: order of shortening, marked steps never touched, the film's length and end right after each; a `StorageQuotaError` in state, history, thumbnail and recording; the drawing's save goes through once room is given; two tabs shortening and recording at once (`revision`).
- *Browser*: a recording of 100 MB made by a script: opening the viewer, playing at 15 s, seeking, drawing meanwhile; a drawing with more than 1 GB beside it.

### 6. Files, backup, hosts, and the whole of it

- *Files*: §3.8's; `save-file-dialog.ts`, `open-file-dialog.ts`; host API in `drawing-app.ts`, `index.ts`; `README.md`, `CLAUDE.md`.
- *Behaviour*: §1.5, §1.6. The README says what is recorded, where it stays and how to stop it, and tells hosts that informing people is theirs. CLAUDE.md gets a section *Time-lapse* with the rules: only the picture is recorded and never replayed by the engine; whatever changes the picture must be a step; the frame format is fixed; storing follows the drawing's save and may never fail it.
- *Tests*: a file without the box is byte-identical to one of before and contains nothing of the recording; with it, it plays the same pictures after reading; the new fixture; old fixtures unchanged; damaged and hostile recordings; backup and restore with and without; `addProject` all or nothing with a recording; embedded: nothing recorded or offered by default, each method of §1.6.
- *Browser*: the whole way on both sizes: draw, undo, reload, crop, watch, make, share (stubbed), save with it, open that file, go on drawing, watch again; then the hot paths of §3.9 once more on the finished branch.
