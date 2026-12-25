# Project files, and PSD import and export: plan

Today a project lives in one browser on one device, and what leaves it is a flat picture. This plan gives a project a file of its own (`.ketchup`), which holds everything the project is and opens as it was, a backup of all projects in one such file, and Photoshop's PSD both ways, with layers, as the way to and from other programs. All of it goes through one description of a project (`ProjectContents`, §3.1): a stored project, the open one, a Ketchup file, a PSD and a picture can each be turned into it, and it can be stored as a new project or written to a file. Nothing of this runs, loads or takes memory until it is used, and nothing in the paths that paint or draw changes.

Numbers were measured with small Playwright scripts in headless Chromium without a GPU, on a 4096×4096 drawing of eight painted layers unless said otherwise. Photoshop itself wasn't available. What is said of it was tried against 648 files that Photoshop made, each with the picture Photoshop saved in it (the test files of `psd-tools` 1.28, MIT), or rests on documentation or on what `ag-psd` and `psd-tools` know; §3.12 says which.

## 1. What people can do

### 1.1 Save a copy to a file

- **Save a copy to a file…** (`Ctrl/Cmd+Shift+S`; the project menu; the phone's More menu) makes a file of the open project. Every other project in the desktop list has a button for the same in its row, and needn't be opened for it.
- A small dialog (§2.2) shows the picture, a name to change and the size, says what goes along, and has *Download*, and *Share…* on touch devices that can share such a file. The size is there at once, since nothing has to be encoded: the file is made of the very pieces storage holds (§3.2).
- **What goes along**: all layers, hidden ones too, with groups, clipping, masks, adjustments (also of kinds this build doesn't know), opacity, modes and locks; the selection; symmetry; the brush, colours and tool settings; the view; whether it is in Child Mode; the thumbnail; the recent stamps; and, of the user's own brushes, the one in use, with its tip and texture. The brush and the stamps are named in the dialog, since they may be pictures the person doesn't expect to send.
- **What doesn't: the undo history**, and the dialog says so ("Undo steps stay on this device"). Reasons: it would send what was painted over or deleted to whoever gets the file; it can be many times larger than the drawing (its budget is 512 MB of pixels and more); it is by far the largest part of the stored format, so also the largest surface for damaged files and the hardest to keep readable; and Photoshop, Procreate and Krita leave it out too.
- It is a *copy*: the project stays in the list and goes on saving itself. There is no link between file and project, and `Ctrl/Cmd+S` stays what it is (Export). The menu says "Save a copy" so that nobody takes the file for the project.
- A transform waiting for its ✓ or a pasted picture goes in as an autosave stores it, merged into its layer, and stays on screen as it is. Typed text is committed first, as for Export.

### 1.2 Open a file

- **Open a file…** (`Ctrl/Cmd+O`; the project menu; the More menu), **dropping** one anywhere on the window, or **double-clicking** it in the system's file manager where the app is installed from Chrome or Edge on a computer (§2.5).
- What a file is is told from its first bytes, never from its name or type, since Chrome calls a PSD `image/vnd.adobe.photoshop`, a `.ketchup` nothing at all, and phones rename both.

| File | by Open or double-click | dropped |
|---|---|---|
| Ketchup project | opens as a new project | same |
| Ketchup backup | the list to restore from (§1.3) | same |
| PSD, PSB | opens as a new project (§1.4) | same |
| picture | new project of its size, one layer named after the file | as today: a layer of the open drawing, now wherever on the window it lands |
| `.abr` | notice: "Import brushes from the brush menu" | same |
| anything else | notice: "Ketchup can't open this kind of file" | same |

- **Opening always makes a new project**, even if one with that name, or the very one it was saved from, is in the list: nothing is ever replaced. It is called as in the file, or "Dragon 2" if there is a "Dragon". It opens with the view, tool and mode it was saved with, no undo steps, and becomes the open project; the one before is saved first, as on any switch.
- Until the file has been read, checked and stored, the open project stays as it is. If anything fails, that is still so, no half-made project is left in the list, and a message says why (§3.8).
- Reading that takes longer than 400 ms shows a dialog with progress and *Cancel*; Escape cancels too.
- Several files at once: the first is opened, and a notice says so. For several projects there is the backup.
- **Child Mode**: the menus aren't there, and `Ctrl/Cmd+O`, `Ctrl/Cmd+Shift+S` and dropped projects and PSDs do nothing. A double-click in the file manager does open, as nobody does that by accident from inside the app. While a project is being switched, replaced or handed over a file waits for nothing and is refused with "Try again in a moment". In a tab that is read-only because another tab has the project, opening a file works, as choosing another project does; on the screen that keeps stranded work it doesn't ("First keep or discard the changes on screen").

### 1.3 Back up all projects, and restore

- **Back up all projects…** makes one file, "Ketchup backup 2026-12-25.ketchup", of every project as last stored (the open one is saved first; one open in another tab goes in as that tab last stored it) and of the whole brush library. The dialog lists how many projects and brushes and the size. A project that can't be read is named and left out; the others go in.
- Opening a backup shows its projects with thumbnail, name, size and date, each with a box. Ticked are those that aren't in the list here (by id); one that is here too says "Here too, changed 20 December" and is unticked. "Your brushes (24)" is a row of its own, ticked if some aren't here. The button says "Restore 7 projects".
- A project comes back with its id and dates, so restoring the same backup again finds it. One whose id is taken comes in beside it as a copy with a free name. Nothing here is replaced or removed.
- Each project is stored whole or not at all, one after another. If storage fills up: "4 of 7 projects restored. Storage is full." What is there stays. Afterwards the dialog lists what was restored, each with *Open*; the open project doesn't change by itself.
- Opening one project of a backup is ticking it alone.

### 1.4 Open a PSD

It opens as a project with its layers: names, order, groups (open or closed, pass through or not), clipping, opacity, blend modes, masks and the adjustments the app has (§3.5 has every detail and what happens to the rest). The person hears of any loss **before** the project is made:

- **Everything that shows is kept, as what it is**, and the layers put together look like the picture that is saved in the file: it opens straight away, with a notice "Opened poster.psd", and, if something that doesn't show was left out, "Guides and paths weren't kept".
- **Otherwise** a dialog (§2.4) shows two small pictures, "As saved in the file" and "As it opens here", then what will differ in words with the layers' names ("Drop shadow on 'Title' is missing", "3 text layers become pixels: you can paint on them but not edit the words"), and lets the person choose: **With its layers**, or **As one picture**, exactly as the program that made it saved it. *Cancel* leaves everything as it was.
- **More pixels than the app holds** (each layer here is as large as the page): the same dialog offers its layers at half, a third… of the size, the largest that fits, or one picture at full size, and says so with both sizes.
- What can't be read at all (Lab, multichannel, a damaged header) is refused with the reason, and with "As one picture" if that part can be read.

### 1.5 Export a PSD

**PSD** is a fourth format in the Export dialog: "With layers, for Photoshop, Krita and others". It has no size, quality or background to choose: the file has the drawing's own size, layers and transparency. Under the format stands, only where it applies, what the other program may show differently (§3.6), and always: "To go on in Ketchup, *save a copy to a file*: that keeps everything", which leads there. Preview, name, size, *Download* and *Share…* work as for the other formats, *Copy image* copies the picture as PNG as always.

### 1.6 When saving fails

"Couldn't save" (the banner) and the screen that keeps work of a project taken over by another tab or deleted get *Save a copy to a file*. This is where a file matters most: full storage no longer means that work is stuck in a tab. It writes what is on screen, not what is stored (§3.1).

### 1.7 For hosts of the embedded editor

`exportProject()` gives the document as a Ketchup file, `openProject(blob)` opens one or a PSD, `exportImage({ type: 'image/vnd.adobe.photoshop' })` gives a PSD. A host can so keep a drawing with its layers, not only a flat picture. The embedded editor itself shows no new controls, since the host owns its documents; a project or PSD dropped on it gives the notice "This page opens and saves the drawing". §3.9 has the API.

## 2. Where it is

### 2.1 Menus

**Desktop**, the project menu at the top left: the list scrolls, and below it, always in view (today "+ New Project" scrolls away with the list), stand

- *New project* (plus)
- *Open a file…* `Ctrl+O` (folder with an arrow out)
- *Save a copy to a file…* `Ctrl+Shift+S` (sheet with an arrow down)
- *Back up all projects…* (box)

Each project's row gets the sheet button before rename and delete ("Save a copy of Dragon to a file"); the menu grows from 14 to 17 rem so that names keep their room. On a tablet with the desktop layout it is the same menu.

**Phone**, More menu, "Projects": below the list, in two columns as the "Whole image" group has them, *New project*, *Open a file…*, *Save a copy…*, *Back up all…*. That adds one row (46 px) to a menu that is 578 px high with one project; as now it scrolls where it doesn't fit. Copies of projects that aren't open are for the desktop list and the backup.

In a read-only tab all four work (a copy is what is stored). While the project is switched or replaced they are `aria-disabled`. Icons are 24-unit line icons in `tool-icons.ts` like the others. Shortcut names are shown for the platform (`⌘` on a Mac).

### 2.2 The save dialog

`save-file-dialog`, an `EditorDialog` (bottom sheet on upright phones): heading "Save a copy to a file" or "Back up all projects"; thumbnail; "File name" with `.ketchup` behind it, made and checked like the export dialog's (`exportFileBaseName`); size (`formatFileSize`); one line of what is in it ("8 layers, 3 recent stamps, brush 'Dry ink'"; "7 projects, 24 brushes"); "Undo steps stay on this device."; *Cancel*, *Share…* (coarse pointer and `navigator.canShare` for that very file), *Download* (the first focus; Enter). States: "Saving the project…" while the open one is flushed (a spinner after 400 ms, buttons `aria-disabled`); "Part of this project can't be read: the layer 'Ink'" with *Save what can be read* in place of Download; "Couldn't make the file" with the reason. After a download it closes and a passing notice says "Dragon.ketchup downloaded". Share that comes too late for the browser asks for a second press, as in the export dialog.

### 2.3 The open dialog

`open-file-dialog`, one `EditorDialog` with these faces, of which a person sees at most two:

- *Reading*: "Opening poster.psd", a progress bar (`role="progressbar"`, "Layer 12 of 24" spoken at most every 5 s), *Cancel*. Only after 400 ms.
- *The PSD's report* (§2.4).
- *A question*: "This file was made by a newer Ketchup. Without the update these are missing: *live filters on 2 layers*." *Cancel* / *Open without them*. "Part of this file is damaged: the layers 'Ink' and 'Shade' can't be read." *Cancel* / *Open without them*. "This project is very large (14 layers of 8000 × 8000). It may be slow or not open at all on this device." *Cancel* / *Open anyway*.
- *Backup*: the list (§1.3), then what was restored.
- *Failure*: one sentence and *Close*, e.g. "This file is incomplete: 12 MB of it are missing. Copy or download it again."

It takes the focus, gives it back to the editor, keeps its keys, and is in `_dismissForms` and `_reloadIfIdle` like every other dialog; dismissing it cancels what it reads. A second file while one is being read is ignored.

### 2.4 The PSD report

Heading with the file's name, below it "3508 × 4961 · 24 layers". The two pictures side by side (on a phone each half the sheet's width, at least 150 px), with captions; pressing one shows it over the body's full width until pressed again. Then the lists, each only if it has something, at most six lines before "… and 9 more" unfolds the rest:

1. **Looks different**: what is missing or only near.
2. **Becomes pixels**: text, shapes, smart objects; they look the same but can't be edited as such.
3. **Also not kept** (folded): what doesn't show, such as guides, paths and layer comps.

Then the choice as two radio cards, "With its layers" (chosen; "at half size, 1754 × 2480" where needed) and "As one picture" ("exactly as saved in the file"; missing, with the reason, if the file has no real picture in it), and *Cancel* / *Open*. Focus starts on *Open*.

### 2.5 Dropping, picking, double-click

- **Drop**: `drawing-app` listens on the window (embedded: on itself, so that the host's page keeps its own drops). Files dragged over it show the frame the canvas shows today around the main area, with "Drop to open" once `dataTransfer.items` shows a file that isn't a picture (types are all a browser tells before the drop). `preventDefault` for every file drag, so that no drop makes the browser leave the page, as one on a panel does today (`_ignoreDrop` goes). Drops into text fields, of text, and of layers in the panel aren't files and are left alone.
- **Pick**: a hidden file input. `accept=".ketchup,.psd,.psb,image/*"` only with a fine pointer; on touch devices none, since iOS greys out files whose type it doesn't know.
- **Double-click**: the manifest's `file_handlers` for `.ketchup`, `.psd` and `.psb`, with `launch_handler: { client_mode: ['focus-existing', 'auto'] }`, so that a file opens in the window that is there without a reload. Chromium on computers only; elsewhere the entries are ignored.

### 2.6 Shortcuts

| Key | Does | Was |
|---|---|---|
| `Ctrl/Cmd+O` | Open a file… | the browser's own "Open file", which would replace the app |
| `Ctrl/Cmd+Shift+S` | Save a copy to a file… | the same as `Ctrl/Cmd+S` (Shift was ignored) |

Neither is used in `SELECTION_COMMANDS`, `LAYER_COMMANDS`, `IMAGE_COMMANDS` or `_onKeyDown`. A held key opens one dialog. Both work from a text field (its value applies first, as for Export) and do nothing in a dialog. Embedded, `Ctrl/Cmd+Shift+S` stays the `save-request` it is and `Ctrl/Cmd+O` isn't touched.

## 3. Design

### 3.1 One description of a project

New `src/utils/project-contents.ts`:

```ts
interface ProjectContents {
  meta: { id?: string; name: string; createdAt?: number; updatedAt?: number };
  state: Omit<ProjectStateRecord, 'projectId' | 'historyIndex' | 'historyKeys'>;  // as stored
  stamps: { blobRef: BlobRef; createdAt: number }[];
  thumbnailRef: BlobRef | null;
  blobs: Map<BlobRef, Blob>;        // everything the above names, no more
  brushes: { tips; masks; patterns; presets };   // of the brush in use
}
```

It holds the *stored* form of layers, not canvases: pixels stay compressed blobs, which the browser keeps on disk. So a copy is exact by construction, works for projects that aren't open, and costs no memory. `mapBlobRefs(contents, fn)` is the only place that walks its refs (built on `stateBlobRefs`, which it must agree with; a test compares them).

**Where contents come from**

| From | How |
|---|---|
| a stored project | `storedContents(backend, id)`: state, project, stamps and blobs, read holding `ketchup-save:<id>`, so a save can't take blobs away in between. For the open project after `_flushPendingSaveAndWait`. A `Blob` got from IndexedDB stays readable after its record is deleted (tried in Chromium; the File API says so for all) |
| the open project where storage can't have it | `DrawingApp._liveContents()`: embedded (`MemoryBackend` never autosaves), a failing save, stranded work |
| a Ketchup file | `readKetchupFile(file)` (§3.2) |
| a PSD | `importPsd(file)` (§3.5) |
| a picture | `contentsOfPicture(file)`: decoded, size checked, one layer |

`_liveContents` reuses for each layer the stored blob if `_savedLayerBlobs` says that the revision and canvas are the ones stored (and the blob can still be read), else encodes it, one layer after another, so that only one page of pixels is in memory. Layers are asked from the canvas by a new `DrawingCanvas.committedLayers()`: for each layer a `read(rect)` and a mask as committing the work in progress would leave them (`previewFloatCommit`, `previewFloatMask`), and a `stamp()` of revision, canvas and float key. If a layer not read yet has changed meanwhile (a host may ask while someone draws), it starts again; the second time it reads all that is left in one go. The tool settings of a save come out of `_save` as `_toolSettingsRecord()`, which both use.

**Where they go**

- **`writeKetchupFile(list, extras)`** gives a `Blob`.
- **Storage**: `StorageBackend` gets an optional `addProject(contents): Promise<ProjectMeta>`. IndexedDB does it in **one** transaction over `blobs`, `projects`, `project-state` and `project-stamps`: all or nothing, whatever happens to the page, and quota errors abort it whole. Refs in contents are new UUIDs from the start, so nothing is renamed. It keeps a given id and dates if the id is free. A backend without it (a host's own) gets `addProjectInSteps`: `blobs.putMany`, refs mapped, `projects.create`, `state.save`, `stamps`, with everything deleted again if a step fails.
- **Opening**: `DrawingApp._openContents(contents)`: `_beginSwitch` (saves the open project, may ask), `addProject`, `_enterProject` with a **strict** load, `_announceProjects`. `_loadProject` today falls back to a blank "Untitled" when a project can't be read; `_loadStored(id, { strict: true })` throws instead. On a throw the previous project is entered again and the new one deleted, as `_replaceDocumentBlocked` does it now; that way back is taken out of it as `_enterOrReturn` and used by both. Brushes in the contents are added to the library in one `putBatch` first, and only those whose ids aren't there; a failure there costs the brush (it falls back to round, as a missing tip does), never the project.

`deserializeLayers` decodes all layers at once today. It gets a limit of 64 megapixels under way at a time (at least one layer), in the same order and with the same result, so that a project of twenty large layers no longer needs all of them inflated beside their canvases.

### 3.2 The Ketchup file

Extension `.ketchup`, type `application/x-ketchup`. All numbers big-endian.

| Bytes | |
|---|---|
| 0–7 | `89 4B 54 43 0D 0A 1A 0A` (as PNG's: not text, and shows a transfer that changed line ends) |
| 8–11 | format version, 1 |
| 12–15 | length of the manifest, at most 64 MB |
| 16–19 | CRC-32 of the manifest |
| 20… | the manifest, UTF-8 JSON |
| then | the blobs, end to end, in the order of `blobs` |

```jsonc
{
  "app": "Ketchup", "saved": "2026-12-25T10:12:00Z",
  "kind": "project",                    // or "backup"
  "needs": [],                          // { "feature": "live-filters", "says": "live filters on 2 layers", "essential": false }
  "blobs": [[1048712, ""], [20311, "image/png"]],   // size, type
  "projects": [{ "id", "name", "createdAt", "updatedAt",
                 "state": { … },        // the stored record, blob refs replaced by indices into blobs
                 "stamps": [{ "blob": 7, "createdAt" }], "thumbnail": 1 }],
  "brushes": { "tips": [{ …, "mask": 9 }], "patterns": […], "presets": […] }
}
```

- **Why not a ZIP**: a ZIP needs a CRC-32 of every file in it, so all pixels would have to be read (in JavaScript 250 MB/s: 1.7 s for a 419 MB project) to put a checksum on data that carries its own (zlib's Adler-32, PNG's CRCs). Made as above, `new Blob([header, manifest, …blobs])` took **0.5 ms** for ten layers of 40 MB, with no growth of memory, and the browser copies the stored pieces to the download itself (1.2 s). Opening passes slices of the file straight to IndexedDB: 106 ms for the 419 MB.
- **Every file is checked before it is handed over**: `readKetchupFile` is run on the finished `Blob` (header, manifest, first 16 bytes of each blob; 7 ms), so a file that couldn't be opened isn't given out.
- **Growth.** The state record is the stored one, whose rule is already that readers tolerate missing fields and keep unknown ones; a file goes through the same `_loadStored` as storage, so whatever a later build can load from an old database it can load from an old file. A build that adds a thing which older ones would drop or show wrongly adds a line to `needs`, with words for people. A reader that finds a feature it doesn't know asks as in §2.3, or refuses if it is `essential`. The version rises only if the container itself changes; a higher one is refused: "This file was made by a newer Ketchup. Reload Ketchup to update it, then open the file again." In version 1 `needs` is empty for all that exists now. Time-lapse recordings (planned next) will be further blobs of a project, with a line that isn't essential.
- Whoever raises the IndexedDB version for a new kind of data has to say there what `needs` line it gives; a comment at the version constant and a test that lists the known fields of a state record (it fails when one is added) see to it.

**Reading** (`src/files/ketchup-file.ts`), before anything large is allocated or decoded:

1. header and version; `20 + manifest + sum of sizes` against `file.size`: less is "incomplete", with how much is missing; more is ignored.
2. CRC of the manifest, `JSON.parse`, then a **rebuilt** record, not the parsed one: `normalizeState` takes known fields by type and range (unknown fields of layers and adjustments are kept as data, 1 MB each at most). At most 1000 layers and 1000 projects, sides 1 to 16384, indices within `blobs` and each used in a role that fits. Names lose control characters and are cut at 200. Tool settings go through the normalisers there are (`normalizeBrushDescriptor`, `normalizeSelectOptions`, `normalizeSymmetry`); colours must be colours (they end up in styles, where a made-up one could load an address), a font one of the app's.
3. The first bytes of each blob: a layer's or patch's must be `KTCH` or PNG with exactly the size its record says, a mask's `KTCM` likewise; stamps and thumbnail must be a raster type or SVG of at most 16 MB and are only ever shown as images. `inflate` is already bounded by the expected length, so a small blob can't grow into a large one.
4. The canvases needed: layers × width × height. Over `MAX_DOCUMENT_PIXELS` (2²⁸, which people can already pass by adding layers) it asks; over 2³⁰ it refuses.

Only if the strict load then fails with a corrupt record (`isCorruptRecord`) are all parts decoded one by one to name the damaged ones, and the question of §2.3 comes; `withoutParts(contents, parts)` leaves them out (a layer; a mask becomes none; a stamp). The normal case pays nothing for this. *Save what can be read* uses the same two functions the other way round, which also rescues a project that no longer opens.

### 3.3 Backup and restore

`writeKetchupFile` with all projects (`storedContents` one by one, each under its own save lock; between two the lock is free) and the library (`brushes.list`, masks, patterns). Memory is that of the manifest: 200 projects of 20 layers are about 3 MB of JSON. Restoring runs `addProject` for each ticked project with slices of the file as blobs; brushes go first, in one `putBatch`. Before it starts, `navigator.storage.estimate()`, where there is one, is compared with what is ticked, and if there isn't room the dialog says so ("These need 2.1 GB; about 800 MB are free") and still lets the person go on, as estimates are rough. Ids are kept, so locks, stamps and other tabs work as for any project; `_announceProjects` once at the end.

### 3.4 PSD in code of our own

`ag-psd` is a good library, and it isn't used:

| | ag-psd 34.2.8 | own code |
|---|---|---|
| size, minified and gzipped | 111 KB (its reader alone 106; it doesn't shake) | prototype 3.2 KB, expected 12 to 15 |
| read 98 MB | 1.64 s; memory 254 → 594 MB, as it needs the whole file in one buffer | 1.5 to 1.7 s; 106 → 265 MB, reads the `File` in slices |
| write | 1.85 s | 2.7 s, not optimised yet |
| hostile files | throws, or allocates what the header says | our limits, before each allocation |
| cancel, progress, no long tasks | only by a worker, which the single-file build would have to carry as text | anywhere |

The app is 270 KB gzipped and the library 277. What the app can use of a PSD is a small part of what `ag-psd` reads, and `src/engine/abr/` already has a bounds-checked reader, PackBits and Photoshop's descriptors. So `ag-psd` becomes a `devDependency`: tests read our files with it and give us files it wrote.

`src/engine/psd/` (`index.ts`, `read.ts`, `write.ts`, `layers.ts`, `channels.ts`, `adjustments.ts`, `effects.ts`, `colour.ts`, `icc.ts`, `limits.ts`), loaded by `import()` at the first PSD, so a chunk of its own in the app. `abr/reader.ts`, `packbits.ts` and `descriptor.ts` move to `src/engine/adobe/`, used by both. In the library build it is part of the one file: 12 to 15 KB more on 277 is a fair price for hosts that get PSDs from their users, and one file is what that build is for.

**PSD runs on the main thread in slices**, not in a worker. Reading, storing and writing the eight layers again took 6.6 to 6.9 s either way, with a longest gap of **24 ms** in slices of 8 ms on the main thread; a worker would bring trouble with hosts' content security policies and a second build, and `mask-ops`, `renderStack` and canvases would have to work there. `src/utils/slices.ts`: `Slices` with `await slices.pause()` (does nothing until 8 ms are up, then goes on by a `MessageChannel` message, which hidden tabs don't slow down), an `AbortSignal` checked there, and `progress(done)`; `selection-jobs.ts` takes its message pump from it. Compression streams must be fed at most 256 KB at a time with a real pause in between, or the browser compresses all in one go (530 ms, tried); `deflate` in `canvas-helpers.ts` does so already.

### 3.5 Reading a PSD

`importPsd(file, { signal, onProgress, scale? })` returns a `PsdPlan`: size, scale, notes, the two small pictures, the finished `ProjectContents`, and `flat()`, which decodes the composite into contents only if that is chosen. It reads in two passes. The first reads only structure (header, resources, layer records and their extra blocks, by slices of the file; a few milliseconds and no pixels), from which notes, sizes and the pixel budget follow. The second decodes channel by channel: one compressed channel (in pieces of at most 4 MB) and one layer of RGBA in memory at a time, encoded (`KTCH`) and let go of before the next. That happens before the report, whose pictures need the layers anyway, so *Open* has only to store them. For the pictures each layer also leaves a copy of at most 320 px a side, averaged with alpha.

A layer that covers less than half the page is stored as a blank page and one patch (`SerializedLayer.patches`, which layers already have): the blank page is one blob that all layers of the file share, so a hundred small layers take the room in storage that they hold, not that of a hundred pages. Saves already keep a blob that any layer of the new state still names; a test covers sharing.

**Pictures and comparison.** The small layers go through `renderStack` as a small document, and the file's composite is reduced likewise. They count as the same if the mean difference is at most 1.5 levels and 99.5% of pixels differ by at most 12. If they are the same and neither of the report's first two lists has anything, there is no dialog. If they differ without a known reason, the report says "It looks a little different in places". A file saved without its picture ("Maximise compatibility" off: resource 1057 says there is no real one) has nothing to compare; the report shows ours alone and doesn't offer one picture. A PSD without layers opens as one picture without a question.

**Mapping** (← is reading, → is writing, §3.6; without an arrow it is the same both ways)

| PSD | Ketchup |
|---|---|
| page, layer rectangle | document; layers are as large as the page, so ← what lies beyond it is cut off and named ("'Sky' reaches beyond the page; that part isn't kept"), → `contentBox`, an empty layer 0 × 0 |
| opacity 0–255 | ← percent, whole where that gives the same byte back; → the byte |
| fill opacity (`iOpa`) | ← multiplied into the opacity. The same for a layer without effects, but for the eight modes in which Photoshop treats fill apart (Colour and Linear burn and dodge, Vivid and Linear light, Hard mix, Difference): named there |
| our sixteen modes | the same sixteen, by the same formulas: compared with `psd-tools`' as pinned to Photoshop, all agree, soft light too |
| modes we lack | ← the nearest, named (below) |
| groups (`lsct`, `lsdk`) | groups, open or closed; `pass` ↔ Pass through, any other mode isolated. ← More than ten deep: opened into the tenth, named if that group was isolated, faded or masked |
| clipping byte | `clipped`, after `repairStack`. ← "Blend clipped layers as group" off, knockout, blend-if and channel restrictions: named |
| mask (channel −2) | layer mask: rectangle on its default colour, which is also `outside`; disabled ↔ `enabled`; unlinked ↔ `linked` (flag bit 0). → The rectangle that differs from `outside`; for an unlinked mask the layer is written from 0,0, so that a program that reads its place as relative finds it too |
| vector mask | ← with a rendered combination (channel −3, or −2 marked "from rendering other data") that one is taken, "becomes pixels"; without one it is left out and named. A shape's or fill layer's own outline, which its pixels already have, is ignored, or its edge would be applied twice |
| mask density, feather | ← worked into the mask (`255 − (255 − v)·density`; `soften`), "also not kept" as settings |
| transparency lock | `alphaLocked` (flag bit 0 and `lspf`). ← Other locks: "also not kept" |
| Background | ← an ordinary opaque layer "Background", not locked; → our paper layer is written as an ordinary layer too, since Photoshop's Background can't be moved, hidden or cleared |
| name | `luni`; ← else the short name as MacRoman; → both |
| visibility | `visible`; Photoshop's clipping, grouping and hiding mean what ours do |
| text, shape, smart object, 3D, video | ← its pixels, "becomes pixels", by name; without pixels in the file, left out and named |
| fill layers | ← plain colour: a filled layer of its colour, with its mask, exact; gradient and pattern: their pixels if stored, else left out and named |
| layer effects (`lfx2`, `lrFX`) | ← not drawn; each that is on is named: "Drop shadow and stroke on 'Title'". Baking them would need Photoshop's renderer; "As one picture" has them |
| artboards | ← groups with a mask of their rectangle, over a layer in their background colour |
| other adjustment layers | ← §3.7 |
| guides, grid, paths, extra channels, layer comps, colour labels, print resolution, metadata, history log, animation | ← "also not kept"; → 72 ppi, nothing else |

**Modes we lack**, mean error in levels on random pairs of colours (in brackets if it were Normal): Linear burn → Multiply 21 (85), Linear dodge (Add) → Screen 21 (85), Vivid light → Hard light 29 (58), Linear light → Hard light 21 (42), Pin light → Hard light 21 (42), Hard mix → Hard light 58 (85), Subtract → Difference 43 (128), Divide → Colour dodge 64 (128), Darker colour → Darken 22 (42), Lighter colour → Lighten 22 (43), Dissolve → Normal. So the nearest halves the error at best and is always named: "'Glow' uses Linear dodge (Add), shown as Screen". Teaching the app these modes is left out (§4).

**Colour and depth.** 16 bit: rounded to 8 (`v / 257`), named under "also not kept". 32 bit: linear light to sRGB, clipped at white, named. Greyscale and duotone (as its grey): as grey; bitmap: black and white; indexed: its table, with its see-through entry. CMYK: by the polynomial `ag-psd` uses (MIT, credited in the file), always named "Colours are approximate: this is a file for print". Lab and multichannel: refused, or one picture where the file has an RGB one, which it hasn't in practice. Profiles: RGB profiles made of a matrix and curves (Display P3, Adobe RGB, ProPhoto, an sRGB that says so) are converted to sRGB; one made of tables is left as if it were sRGB and named; none counts as sRGB, silently. Adjustments then work on converted colours and can differ a little; the comparison shows whether it matters.

**PSB** (Photoshop's large format, up to 300,000 a side) is read by the same code with wider lengths; what is larger than 16384 a side is reduced like any other. It isn't written.

**Size.** With W × H × layers over `MAX_DOCUMENT_PIXELS`, or a side over 16384, the plan gives the smallest n for which 1/n fits. Rows are averaged n × n as they are decoded, colours weighed by alpha (a layer's channels are read side by side for that, row by row), masks likewise, so no buffer of the full size exists. If a canvas can't be had while such a project is opened, everything is taken back and the dialog offers the next n.

**Limits** (`PSD_LIMITS`): 8000 layer records (and at most 1000 layers that come of them, else only one picture is offered), 100 channels a layer, 64 MB of extra data a layer (skipped, not refused, for blocks we don't read), sides as the format allows, every channel length within its section. Of a layer only the part on the page is ever allocated, however large its rectangle says it is. A layer whose rows are damaged is kept as far as it was decoded and named; a damaged record ends the list, and the file opens with what came before, named, or as one picture.

### 3.6 Writing a PSD

`writePsd(layers, { width, height, signal, onProgress })` gives a `Blob` from `DrawingCanvas.committedLayers()`, one layer read at a time in strips and packed with PackBits (what Photoshop itself writes by default), each piece a `Blob` part. 8 bit RGB; the composite (`renderStack`, over white with the alpha as fourth channel and a negative layer count where anything shows through, as Photoshop writes it) so that viewers and file managers have a picture; a JPEG thumbnail of 160 px (resource 1036); 72 ppi; an sRGB profile made in code (`icc.ts`; LittleCMS finds it within 1 level of its own). The prototype's file with everything in the table above was read back right by `psd-tools`, by `ag-psd` with its strict setting and by ImageMagick.

What a drawing of ours can't take along, shown in the export dialog only when it applies, worked out from the layers alone (`psdNotes(layers)`, no pixels):

- Colour balance: "Colour balance in 'Warm' may look slightly different."
- Hue and saturation of the old order with lightness (§3.7): the same line.
- Adjustments at all: "Many programs other than Photoshop leave out adjustment layers." (Krita's manual says it reads layers, modes, groups and masks, but has no adjustment layers.)
- An adjustment of a kind unknown to this build that didn't come from a PSD: "left out".
- A file over 2 GB, which a PSD can't be: "This drawing is too large for a PSD" and no Download.

Going out and back in gives the same layers, order, names, groups, clipping, opacity in percent, modes, locks, masks, visibility and pixels (colour of pixels that are fully see-through aside, which the canvas doesn't keep either), and the same settings of all six adjustments. Lost are: the selection, symmetry, stamps, brush and view.

### 3.7 Adjustments

Do the same numbers mean the same in Photoshop? Tried on Photoshop's own files with our formulas, in levels of 255 (mean; most that 99% of pixels differ; where nothing was adjusted the difference would be 20 to 105):

| | in Photoshop's files | what is done |
|---|---|---|
| Levels, Curves (Invert is `255 − v` in both) | 0.0 to 0.4; 0 to 4 | the same numbers, both ways; more than 16 points or a drawn curve ← fitted with 16 |
| Hue and saturation | **13; 94** where lightness is set too, **3 to 12; 17 to 110** for Colourise with lightness. Photoshop changes the lightness *first*, we last; done first, it is 1.2; 16 and 0.4 to 0.6; 1 to 2 | see below |
| ditto, one colour range | – | ← the ranges are dropped and named ("Hue and saturation for reds only"); master is kept |
| Brightness and contrast | ours is a line; Photoshop's older kind is a line too, its newer one a curve | ← older kind as Levels: 0.3; at most 1. Newer kind as a curve of 16 points by `psd-tools`' model: 2.0 to 4.7; 5 to 13, named as "near". → as Levels, at most 1 level from ours up to contrast ±50, mean 0.2 over all |
| Exposure | | ← as a curve of 16 points: 0.1 to 0.3; 1 |
| Colour balance | Photoshop's formula isn't published, `psd-tools` doesn't draw it, and no file at hand shows it alone | the same numbers both ways, named as "may look slightly different" |

- **Hue and saturation** gets a setting `lightnessFirst`. Absent means false, so drawings made until now stay as they look; every one added from now on, and every one read from a PSD, has it true. `shiftHsl` and `colorize` take the lightness before or after accordingly. It has no control: people don't think of an order, and new ones simply match Photoshop. An old one with both lightness and saturation set (or tinted) is named on export; without lightness there is no difference.
- **Our brightness and contrast coming back.** Written as Levels it would return as Levels. The numbers go along as the preset name of the block `CgEd` ("Ketchup brightness 20, contrast 30"), a field Photoshop has for Levels and `ag-psd` reads and writes. On reading they count only if `brightnessAsLevels(20, 30)` gives exactly the Levels in the file, so a layer changed in Photoshop stays what it became.
- **Kinds we lack** (vibrance, black and white, photo filter, channel mixer, colour lookup, posterise, threshold, gradient map, selective colour) come in as an adjustment of an unknown type, `psd:blwh` and so on, which holds the raw block (up to 64 KB) in its settings. The app already keeps and saves such a layer, shows "Unknown adjustment" and does nothing with it. `adjustmentLabel` gives it its name instead ("Black and white, from Photoshop"), the report names it as missing, and an export writes the very block back. So a PSD that passes through Ketchup doesn't lose them.

### 3.8 What can go wrong

Every failure is a `FileProblem` with a sentence for people and leaves the open project, the list and storage as they were.

| | |
|---|---|
| not a file we know, empty file | "Ketchup can't open this kind of file" |
| cut short | "This file is incomplete: 12 MB of it are missing. Copy or download it again." |
| manifest damaged | "This file is damaged and can't be opened." |
| one layer damaged | the question of §2.3 |
| newer version | §3.2 |
| too large | §3.2, §3.5 |
| the file changes, moves or its disk goes away while read (`NotReadableError`) | "The file couldn't be read to the end. Is it still there?" |
| storage full | the transaction aborts whole: "There isn't enough room in this browser for this project (412 MB). Delete a project you no longer need and try again." |
| a browser without `DecompressionStream` (Safari before 16.4) and a file that needs it | "This browser is too old to open this file." |
| storage closed by an update | the Reload screen there is; nothing begun is left |
| no memory for a canvas (`RangeError`, a blank probe) | back to the previous project, "This project is too large for this device"; a PSD offers the next smaller size |
| the page goes away in the middle | before the transaction ends: nothing. After: a whole project in the list |
| another tab deletes or takes the open project while a file is read | the dialog is dismissed as others are, reading ends |
| download fails (full disk) | the browser's own message; the project is unchanged, the dialog's name is remembered as the export dialog's is |

Cancelling is an `AbortSignal` that every `pause()` and every slice read checks; blobs made so far are garbage, since nothing is in storage before `addProject`.

### 3.9 For hosts

```ts
exportProject(): Promise<Blob>
openProject(source: Blob, options?: { name?: string; psd?: 'layers' | 'flat' }): Promise<{ notes: string[] }>
exportImage({ type: 'image/vnd.adobe.photoshop' })
```

- All run in the queue of `openImage`/`newDocument`/`exportImage` (`_replaceDocumentInTurn`). `exportProject` commits work in progress as `exportImage` does and leaves the same mark, so `markSaved(blob)`, `modified` and `modified-change` work with it.
- `openProject` takes a Ketchup file of one project (a backup is refused) or a PSD, replaces the document, starts with no history and `modified` false, and rejects **with the document unchanged** where the app would show a failure, with an `Error` whose `message` is that sentence and whose `name` is `FileProblem`. Nothing is asked: damaged parts and essential unknown features reject, unknown inessential ones and everything a PSD loses are in `notes`, a PSD that is too large is reduced and says so there. Recent stamps are those of the file if it has any, else they carry over as with `openImage`. Child Mode in the file is ignored, as the host decides that by its own means.
- Files work both ways between the standalone app and embedded editors.
- README: the two members, `application/x-ketchup`, and that a host should store the file as it is and may read `projects[0].thumbnail` by the table of §3.2.

### 3.10 Files that change

| | |
|---|---|
| new `src/files/` | `ketchup-file.ts` (read, write), `normalize-state.ts`, `sniff.ts` (what a file is, from 32 bytes), `open-file.ts` (from a `File` to contents or a `FileProblem`), `file-problem.ts` |
| new `src/utils/` | `project-contents.ts`, `slices.ts`, `download.ts` (out of `export-dialog.ts`: anchor, share, "press again") |
| new `src/engine/` | `psd/`, `adobe/` (moved from `abr/`) |
| new `src/components/` | `save-file-dialog.ts`, `open-file-dialog.ts` |
| `drawing-app.ts` | `openFile(file)` (public: `main.ts` and drops use it), `_openContents`, `_enterOrReturn`, `_liveContents`, `_toolSettingsRecord`, strict load, keys, drop, banner and stranded screen, host API |
| `drawing-canvas.ts` | `committedLayers()`; `_onDrop` becomes `dropPicture(file)`, called by the app |
| `drawing-context.ts` | `openFile()`, `saveProjectFile(id?)`, `backUpProjects()` |
| `tool-settings.ts`, `app-toolbar.ts`, `tool-icons.ts`, `export-dialog.ts`, `utils/export-image.ts` | menus, the format card |
| `storage/types.ts`, `indexeddb-backend.ts`, `memory/index.ts` | `addProject` |
| `storage-serialization.ts` | bounded decoding |
| `engine/adjustments.ts` | `lightnessFirst`, names of `psd:` kinds |
| `vite.config.ts`, `main.ts` | `file_handlers`, `launch_handler`, `launchQueue` |

`files/` and `engine/psd/` load on demand: `drawing-app` imports only `sniff.ts` (for drops) and types.

### 3.11 What it costs

- **Unused**: about 3 KB of the main bundle for menu entries and `sniff.ts`; the dialogs and both formats are chunks. No new work per frame, stroke or save. A drag over the window calls one listener.
- **IndexedDB version stays 11**: no new stores, and `addProject` writes records like those of a save. Projects of the live app need no change; projects made here can be opened by the build that is live now. An unknown `lightnessFirst` is dropped by an older build's normaliser when it saves, which then shows the old order; harmless, as only a stale tab could.
- Times for the eight layers (98 MB as PSD): saving a copy, instantly after the autosave; opening it, 0.1 s and then as long as opening that project takes anyway; reading a PSD 0.19 s a layer and 0.45 s to compress it; writing 0.3 s a layer. All in slices, longest gap 24 ms.

### 3.12 What rests on what

**Tried**: everything measured above, in Chromium; our adjustments against Photoshop's own pictures (§3.7); which kinds of layers, masks and compression Photoshop's 648 files hold (6930 channels in PackBits, 3885 raw, 382 ZIP with prediction; 27 masks with density or feather; two unlinked ones, whose positions are absolute); the prototype's file in `psd-tools`, `ag-psd` and ImageMagick.
**Tried by `psd-tools`' authors against Photoshop, by us only against `psd-tools`**: the sixteen blend modes.
**To be tried in package 4** on the same files, and only decided here: CMYK, 16 and 32 bit, indexed colour, profiles, vector masks, artboards.
**Rests on Adobe's description of the format, `ag-psd` and `psd-tools`**: that Photoshop opens our files without a message; that flag bit 0 of a mask means unlinked; a clipped group; `CgEd` on Levels being kept when Photoshop saves; how a negative layer count is read.
**Rests on documentation of browsers**: `file_handlers` and `launch_handler` (Chromium on computers); that iOS greys out unknown types in `accept`; that Chrome on Android shares only certain kinds of files, so *Share…* will mostly be missing there and *Download* is the way.
**Not known**: Photoshop's colour balance and its newer brightness curve to the last level.
Once somebody opens one of our files in Photoshop, the fourth paragraph is what to look at; `tests/fixtures/psd/everything.psd` (package 6) is made for that.

## 4. Left out, and why

- **Undo history in files**: §1.1.
- **Saving back into an opened file, a list of recent files, choosing the place** (`showSaveFilePicker`): Chromium only, and two kinds of saving side by side confuse. The browser's list and its autosave are where a project lives; the file is a copy.
- **Automatic backups, reminders, cloud**: not wanted, or `navigator.storage.persist`'s part of the series.
- **More blend modes in the app**: canvases lack them, so each layer that used one would go through pixel loops in every tile of the picture and every frame of a stroke; that is the hot path. The nearest mode, named and shown beside the original, serves the few files that need them.
- **Layer effects, live text and shapes, smart objects, gradient fills as such**: each a feature of its own. Keeping their raw blocks to write back would be wrong as soon as the pixels are painted on.
- **Private blocks of ours in a PSD** so that everything came back: Photoshop warns of unknown data, and the Ketchup file does it.
- **Putting a PSD into the open drawing as layers or as a picture**: open it, copy, paste. A dropped PSD that sometimes opens and sometimes lands on the drawing would surprise.
- **Writing PSB, 16 bit or CMYK; Krita's, Procreate's, OpenRaster and ABR files**: PSD is what they all read.
- **The share target of Android and iOS** (choosing Ketchup in another app's share sheet): needs the service worker to take a POST and hold files, for Android alone.
- **A password or encryption**: the browser's storage has none either.

## 5. Work packages

Each leaves the app working, keeps `plain-stack`, `stack-storage` and `raw-layer-format` green unchanged, and adds what it does to `README.md` and `CLAUDE.md` (a section "Files" under Persistence). Tests build their files in code, as `tests/abr-writer.ts` does.

### 1. The Ketchup file and the host's API
*Files*: `utils/project-contents.ts`, `utils/slices.ts`, `files/ketchup-file.ts`, `files/normalize-state.ts`, `files/file-problem.ts`, `storage/types.ts` and the two backends (`addProject`), `storage-serialization.ts` (bounded decoding), `drawing-canvas.ts` (`committedLayers`), `drawing-app.ts` (`_openContents`, `_enterOrReturn`, `_liveContents`, strict load, `exportProject`, `openProject`), `index.ts`.
§3.1, §3.2, §3.9 but for PSD. No controls yet; the API is how it is used and tried.
*Tests*: a project with everything (groups, clipped runs, masks on a layer, a group and an adjustment, each adjustment, an unknown one, every mode, locks, a selection with soft edges, symmetry, stamps, an image-tip brush, patches, old PNG layers, layers sharing a blob) written, opened and written again: equal records and equal bytes of every blob; `mapBlobRefs` and `stateBlobRefs` name the same; a new field of the state record fails a test; a file with a float, an open slider step and typed text in the works; a layer changed while `_liveContents` runs. Reading: cut at every boundary and at 200 random places, 2000 files with random bytes changed, each opens or ends in a `FileProblem`, never in another error, with nothing allocated beyond the limits (count what `inflate` and `createCanvas` are asked for); sizes that disagree between record and blob; a colour that is an address; version 2; `needs` unknown, essential or not. `addProject`: quota at the nth blob, a transaction aborted, a backend without it failing at each step: nothing is left. Opening fails at the decoder and at a canvas: the previous project is there with its undo steps, saves on, and the list is as before. Host API: order in the queue, `modified`, `markSaved`, stamps, rejects without a change. Two tabs (`project-tab-lock`): a stored copy of a project another tab holds.
*Browser*: from the console, a 4096² project of ten layers out and in; memory of the tab while writing (no growth) and the time of both; the same between the app and an embedded page of the library build.

### 2. Saving a copy, opening, dropping
*Files*: `save-file-dialog.ts`, `open-file-dialog.ts` (reading, question, failure), `files/sniff.ts`, `files/open-file.ts`, `utils/download.ts` (out of `export-dialog.ts`), `tool-settings.ts`, `app-toolbar.ts`, `tool-icons.ts`, `drawing-context.ts`, `drawing-app.ts` (keys, window drop, banner, stranded screen), `drawing-canvas.ts` (`dropPicture`), `vite.config.ts`, `main.ts`.
§1.1, §1.2 without PSD (a PSD says "can't open this kind of file" until package 5), §1.6, §2.1 to §2.3, §2.5, §2.6; damaged parts left out both ways.
*Tests*: names that are free; each row of §1.2's table by picking and by dropping on the canvas, a panel and the toolbar; a PSD named `.png` and typed as a picture isn't taken for one; a drop in Child Mode, read-only, switching, embedded; keys from a text field, held, in a dialog, in Child Mode, embedded; the dialogs dismissed by a hand-over, a switch, a deleted project; cancel at each stage leaves list and storage alone; the menu's commands stay in view with 40 projects; a copy from the banner while every save fails holds the last stroke; the launch queue before and after storage is ready.
*Browser*: at 1280 × 800, 1024 × 768, 390 × 844 and 844 × 390, by mouse, keyboard alone and touch; the row's three buttons and a long name; a 400 MB file opened and cancelled; the installed app's manifest accepted by Chromium (`Page.getAppManifest` without errors).

### 3. Backup and restore
*Files*: `ketchup-file.ts` (several projects, the library), `save-file-dialog.ts`, `open-file-dialog.ts` (the list, what was restored), `engine/brush-library.ts` and the brush stores (`addMissing`, all masks), menus.
§1.3, §3.3, brushes of a single file, *Save what can be read*.
*Tests*: 12 projects and a library out and into an empty browser: equal records, ids, dates, brushes that paint the same; into one that has them all; into one with some changed; the same file twice; storage full after the third; a project unreadable at backup; a brush whose tip or pattern is missing; a tab that has a project of the backup open; a brush in use whose preset was deleted.
*Browser*: 100 projects, 1 GB: time until the size shows (under 2 s), memory, the list scrolling with thumbnails; restore and cancel in the middle; the list with a keyboard and a screen reader's names (accessibility tree).

### 4. Reading PSD
*Files*: `engine/adobe/` (moved), `engine/psd/` but for writing, `engine/adjustments.ts` (`lightnessFirst`, `psd:` names), `layers-panel.ts`/`layer-row.ts` (its label), `tests/psd-writer.ts` (a writer that can make every oddity), `ag-psd` as `devDependency`, about eight files of Photoshop's (each under 200 KB, from `psd-tools`, MIT, with its licence) in `tests/fixtures/psd/`.
§3.5, §3.7 as a function from file to `PsdPlan`; nothing in the app calls it yet but the new order of lightness.
*Tests*: every row of the mapping by a file made for it, checked on layers and notes; the files of `ag-psd`'s own writer; each compression, depth and colour kind; PSB lengths; every adjustment kind and its numbers; old drawings with hue and saturation look as before, new ones have the new order; reduction by 2 and 3 with soft edges and masks; sharing the blank page through saves, an edit, a deletion of the project; the fixtures' pictures against their composites within the thresholds; cut and changed files as in package 1; an endless PackBits run, a million records, a rectangle of 2³¹, a ZIP that grows; cancelling.
*Browser*: a script outside the repository runs the whole corpus (path as an argument): none throws, how many match their composite, and every one that doesn't has a note; 4096² of eight layers: time, longest task under 50 ms, memory under 300 MB.

### 5. Opening a PSD
*Files*: `open-file-dialog.ts` (the report), `files/open-file.ts`, `drawing-app.ts` (`openProject` with a PSD), `sniff.ts`.
§1.4, §2.4, the choice, reduced sizes and the way back to a smaller one, the notice, the host's `notes`.
*Tests*: a file without loss opens with no dialog; each reason brings it; the lists' order, folding and wording for one and many layers; flat equals the composite byte for byte; no composite; too large by layers and by a side; a canvas that can't be had offers the next size; dismissing; focus and radio keys.
*Browser*: ten of the corpus on desktop and phone, pictures beside each other; the report at 390 × 844 and 844 × 390 with 30 notes; painting, saving, reloading an imported file; double-click of a PSD through the launch queue.

### 6. Writing PSD
*Files*: `engine/psd/write.ts`, `icc.ts`, `psdNotes`; `utils/export-image.ts` (`EXPORT_FORMATS`, a job that isn't `encodeImage`), `export-dialog.ts` (the card below the other three over the full width, what is hidden, notes, the link), `drawing-app.ts` (`ExportSource.psd(signal)`, `exportImage`).
§1.5, §3.6, the way back of §3.7. Two passes over a layer's rows are to be avoided: the prototype's 0.3 s a layer should come down to 0.2.
*Tests*: random stacks (seeded, as `tests/stack-session.test.ts` makes them) written and read by our reader: equal layers, structure, masks and settings, equal pixels where alpha isn't 0; read by `ag-psd`: equal structure; its composite equals `exportImage` over white; a `psd:` block comes back byte for byte; brightness and contrast come back as numbers, and as Levels once the Levels are changed; names in Greek, Japanese and emoji; an empty layer, an empty group, a blank document; a float and an open slider; the remembered format, Enter, Child Mode's button still a PNG, embedded; the size shown is the file's; closing in the middle ends the job.
*Browser*: `everything.psd` through `psd-tools` and ImageMagick against our export (within 2 where they draw all that is in it); the dialog at 1280 × 800, 390 × 844 and 667 × 375; 4096² of eight layers: size, time, no task over 50 ms.

### 7. The whole of it
*Files*: `README.md` (a section "Files", "Exporting", "Install", "Embedding"), `CLAUDE.md`, `docs/performance/profile.js` (a group `files`), fixes where they fall; the results put into this document as §3.13.
A drawing made by hand with everything, taken from desktop to phone and back as a file, to a PSD and back, embedded, restored from a backup in an empty browser; Firefox and WebKit by Playwright where they run here (reading a file, IndexedDB with slices of a file, the picker without `accept`); an older build's project file format is fixed by a stored fixture, `tests/fixtures/version-1.ketchup`, which every later build must open. Sizes of the bundles against §3.4; plain drawings' profile against the build before.
