# Project files, and PSD import and export: plan

Today a project lives in one browser on one device, and what leaves it is a flat picture. This plan gives a project a file of its own (`.ketchup`), which holds everything the project is and opens as it was, a backup of all projects in one such file, and Photoshop's PSD both ways, with layers, as the way to and from other programs. All of it goes through one description of a project (`ProjectContents`, §3.1): a stored project, the open one, a Ketchup file, a PSD and a picture can each be turned into it, and it can be stored as a new project or written to a file. Nothing of this runs, loads or takes memory until it is used, and nothing in the paths that paint or draw changes.

Numbers were measured with small Playwright scripts in headless Chromium without a GPU, on a 4096×4096 drawing of eight painted layers unless said otherwise. Photoshop itself wasn't available. What is said of it was tried against 648 files that Photoshop made, each with the picture Photoshop saved in it (the test files of `psd-tools` 1.28, MIT), or rests on documentation or on what `ag-psd` and `psd-tools` know; §3.12 says which.

## 1. What people can do

### 1.1 Save a copy to a file

- **Save a copy to a file…** (`Ctrl/Cmd+Shift+S`; the project menu; the phone's More menu) makes a file of the open project. Every other project in the desktop list has a button for the same in its row, and needn't be opened for it.
- A small dialog (§2.2) shows the picture, a name to change and the size, says what goes along, and has *Download*, and *Share…* on touch devices that can share such a file. The size is there at once, since nothing has to be encoded: the file is made of the very pieces storage holds (§3.2).
- **What goes along**: all layers, hidden ones too, with groups, clipping, masks, adjustments (also of kinds this build doesn't know), opacity, modes and locks; the selection; symmetry; the brush, colours and tool settings; the view; whether it is in Child Mode; the thumbnail; the recent stamps; and, where the brush in use has a tip or texture of the user's own, that brush. It and the stamps are named in the dialog, since they may be pictures the person doesn't expect to send.
- **What doesn't: the undo history**, and the dialog says so ("Undo steps stay on this device"). Reasons: it would send what was painted over or deleted to whoever gets the file; it can be many times larger than the drawing (its budget is 512 MB of pixels and more); it is by far the largest part of the stored format, so also the largest surface for damaged files and the hardest to keep readable; and Photoshop, Procreate and Krita leave it out too.
- It is a *copy*: the project stays in the list and goes on saving itself. There is no link between file and project, and `Ctrl/Cmd+S` stays what it is (Export). The menu says "Save a copy" so that nobody takes the file for the project.
- A transform waiting for its ✓ or a pasted picture goes in as an autosave stores it, merged into its layer, and stays on screen as it is. Typed text is committed first, as for Export.

### 1.2 Open a file

- **Open a file…** (`Ctrl/Cmd+O`; the project menu; the More menu), **dropping** one anywhere on the window, or **double-clicking** it in the system's file manager where the app is installed from Chrome or Edge on a computer (§2.5).
- What a file is is told from its bytes, not from its name or type, since Chrome calls a PSD `image/vnd.adobe.photoshop`, a `.ketchup` nothing at all, and phones rename both. Only where the bytes say nothing is the type asked, and then only whether to try it as a picture, as any `image/*` that is dropped is tried today (§3.10, `sniff.ts`).

| File | by Open or double-click | dropped |
|---|---|---|
| Ketchup project | opens as a new project | same |
| Ketchup backup | the list to restore from (§1.3) | same |
| PSD, PSB | opens as a new project (§1.4) | same |
| picture | new project of its size, one layer named after the file | as today: a layer of the open drawing, now wherever on the window it lands |
| `.abr` | notice: "Import brushes from the brush menu" | same |
| anything else | notice: "Ketchup can't open this kind of file" | same |

- **Opening always makes a new project**, even if one with that name, or the very one it was saved from, is in the list: nothing is ever replaced. It is called as in the file, or "Dragon 2" if there is a "Dragon". It opens with the view, tool and mode it was saved with, no undo steps, and becomes the open project, at the top of the list; the one before is saved first, as on any switch. A picture or PSD, which has none of these, opens like a new project: its tools and colours, the whole of the page in view, and the topmost layer that shows and can be painted on active.
- **Everything in a file is read and decoded once before anything is stored**, so what is damaged is known, and asked about, while the open project is still untouched. If anything fails then or later, or the person cancels, that project is open as it was, no half-made one is left in the list, and a message says why (§3.8).
- What takes longer than 400 ms shows a dialog with progress and *Cancel* until the new project is on the canvas; Escape cancels too.
- A brush that comes with a project and isn't among one's own is added to them, and a notice that stays until it is dismissed says so: "Opened 'Dragon'. Its brush 'Dry ink' was added to your brushes." It is a custom brush like any other and is deleted like one.
- **A project that ended the tab isn't opened by itself again.** Without enough memory a browser may kill the page in the middle of opening one, on phones as a rule. The next start then opens another project (or a new one) and says: "'Dragon' didn't finish opening last time, so it was left closed. *Try again*". It stays in the list, to be opened or deleted. This holds for every project, not only for those from files.
- Several files at once: the first is opened, and a notice says so. For several projects there is the backup.
- **Child Mode**: the menus aren't there, and `Ctrl/Cmd+O`, `Ctrl/Cmd+Shift+S` and dropped projects and PSDs do nothing (nor does the browser with them). A double-click in the file manager does open, as nobody does that by accident from inside the app. While a project is being switched, replaced or handed over (§2.1 says what counts) a file is refused with "Try again in a moment". In a tab that is read-only because another tab has the project, opening a file works, as choosing another project does (on a phone from the screen that says so, §2.1); on the screen that keeps stranded work it doesn't ("First keep or discard the changes on screen").

### 1.3 Back up all projects, and restore

- **Back up all projects…** makes one file, "Ketchup backup 2026-12-25.ketchup", of every project as last stored (the open one is saved first; one open in another tab goes in as that tab last stored it) and of the whole brush library. The dialog lists how many projects and brushes and the size. A project that can't be read is named and left out; the others go in.
- Opening a backup shows its projects with thumbnail, name, size and date, each with a box. Ticked are those that aren't in the list here (by id); one that is here too says "Here too, changed 20 December" and is unticked. "Your brushes (24)" is a row of its own, ticked if some aren't here. The button says "Restore 7 projects".
- A project comes back with its id and dates, so restoring the same backup again finds it. One whose id is taken comes in beside it as a copy with a free name. Nothing here is replaced or removed.
- Each project is checked like an opened one and stored whole or not at all, one after another, with progress and *Cancel*. If storage fills up: "4 of 7 projects restored. Storage is full." What is there stays. Afterwards the dialog lists what was restored, each with *Open*, and what of it couldn't be read ("'Dragon': the layer 'Ink' is damaged and empty"); the open project doesn't change by itself.
- Opening one project of a backup is ticking it alone.

### 1.4 Open a PSD

It opens as a project with its layers: names, order, groups (open or closed, pass through or not), clipping, opacity, blend modes, masks and the adjustments the app has (§3.5 has every detail and what happens to the rest). The person hears of any loss **before** the project is made:

- **Everything that shows is kept, as what it is**, and the layers put together look like the picture that is saved in the file, if it has one: it opens straight away, with a notice "Opened poster.psd", and, if something that doesn't show was left out, "Guides and paths weren't kept".
- **Otherwise** a dialog (§2.4), which doesn't wait for the layers to be read, shows two small pictures, "As saved in the file" and "As it opens here", then what will differ in words with the layers' names ("Drop shadow on 'Title' is missing", "3 text layers become pixels: you can paint on them but not edit the words"), and lets the person choose: **With its layers**, or **As one picture**, exactly as the program that made it saved it. *Cancel* leaves everything as it was. The notice after opening with a loss stays until it is dismissed and has *What differs*, which shows the report again, for whoever wonders later what became of a shadow.
- **More pixels than the app holds** (each layer here is as large as the page): the same dialog offers its layers at half, a third… of the size, the largest that fits, or one picture at full size, and says so with both sizes. Where the app would hold it but this device has little memory (§3.2), full size is offered beside that, "may not open on this device".
- What can't be read at all (Lab, multichannel, a damaged header) is refused with the reason, and with "As one picture" if that part can be read.

### 1.5 Export a PSD

**PSD** is a fourth format in the Export dialog: "With layers, for Photoshop, Krita and others". It has no size, quality or background to choose: the file has the drawing's own size, layers and transparency. Under the format stands, only where it applies, what the other program may show differently (§3.6), and always: "To go on in Ketchup, *save a copy to a file*: that keeps everything", which leads there. Preview, name, size, *Download* and *Share…* work as for the other formats, *Copy image* copies the picture as PNG as always. The size shown is the finished file's here too: 200 ms after the dialog opens or something is changed the file is begun, in slices that leave the dialog free, and *Download* takes that very one. That this happens at each opening once PSD is the remembered format is accepted: it is the work *Download* would have to wait for, as with a large PNG today, and closing the dialog or choosing another format ends it.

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

**Phone**, More menu, "Projects": below the list, in two columns as the "Whole image" group has them, *New project*, *Open a file…*, *Save a copy…*, *Back up all…*. That adds one row (46 px) to a menu that is 578 px high with one project; as now it scrolls where it doesn't fit. Each project's row gets a trash button (40 px, "Delete Dragon"), which asks as the desktop's does: a phone can't delete a project at all today, and opening files only ever adds some. Copies of projects that aren't open are for the desktop list and the backup.

In a read-only tab all of it works too (a copy is what is stored). On a phone the More menu is out of reach there (the toolbar is inert), so the screen that covers the drawing has *New project*, *Open a file…* and *Save a copy…* itself (`_renderOverlayProjects`), whether another tab has the project or is still saving it, or there isn't memory for it (§3.1); but not in Child Mode, nor embedded. They are outlined buttons, 40 px high, below *Use here* or *Try again* and *Open another project* (if there is one). The screen scrolls from now on, as 30 projects run off it today. Tried with one project at 390 × 844 and seven at 667 × 375 and 320 × 568: all of it fits, and *New project* leads to one that can be edited.

While the project is switched, replaced or handed over the commands are `aria-disabled`, their keys do nothing and a file is refused: one getter, `_betweenProjects`, says so for all of them. Waiting for another tab's save doesn't count (`_opening`, with `_switching` on too after a click): as the desktop's bar does then already, all three commands work, there and on the phone's screen. *New project* and a file replace the opening under way, as another project chosen there does today, and lead back to the project that was waited for if they fail; a copy is of what that save leaves. If the project comes in while one of their dialogs is up or a file is read, that goes on. Two places would close the dialog, as they do the new-project one today: `_markSaved`, which will spare one that was shown while this very opening was waited for (it notes `_enterGeneration` if `_opening`), and `updated()`, which acts on `_readOnly` going *off* while `_switching` is still on, and will act only on either coming on. Tried with both changed, on desktop and phone: the dialog stays and makes its project, and one that was open before a switch still closes.

Icons are 24-unit line icons in `tool-icons.ts` like the others. Shortcut names are shown for the platform (`⌘` on a Mac).

### 2.2 The save dialog

`save-file-dialog`, an `EditorDialog` (bottom sheet on upright phones): heading "Save a copy to a file" or "Back up all projects"; thumbnail; "File name" with `.ketchup` behind it, made and checked like the export dialog's (`exportFileBaseName`); size (`formatFileSize`); one line of what is in it ("8 layers, 3 recent stamps, brush 'Dry ink'"; "7 projects, 24 brushes"); "Undo steps stay on this device."; *Cancel*, *Share…* (coarse pointer and `navigator.canShare` for that very file), *Download* (the first focus; Enter). States: "Saving the project…" while the open one is flushed (a spinner after 400 ms, buttons `aria-disabled`); "Part of this project can't be read: the layer 'Ink'" with *Save what can be read* in place of Download; "Couldn't make the file" with the reason. After a download it closes and a passing notice says "Dragon.ketchup downloaded". Share that comes too late for the browser asks for a second press, as in the export dialog.

### 2.3 The open dialog

`open-file-dialog`, one `EditorDialog` with these faces:

- *Working*: "Opening poster.psd", one progress bar for all of it (`role="progressbar"`, with "Checking layer 5 of 8", then "Opening layer 5 of 8" below it, spoken at most every 5 s), *Cancel*. Only after 400 ms, and until the project is open.
- *The PSD's report* (§2.4).
- *A question*: "This file was made by a newer Ketchup. Without the update these are missing: *live filters on 2 layers*." *Cancel* / *Open without them*. "Part of this file is damaged. The layers 'Ink' and 'Shade' will be empty, a part of the mask of 'Head' and what was selected are missing." *Cancel* / *Open anyway* (it names layers, masks, the selection, stamps and the brush). "This project is very large (14 layers of 8000 × 8000). It may be slow or not open at all on this device." *Cancel* / *Open anyway*. The first and the last are known at once and asked together, before the longer work; damage is known after the check. What comes from a file is cut where it is shown: a name at 60 characters, a list at 20 with "… and 9 more".
- *Backup*: the list (§1.3), then what was restored.
- *Failure*: one sentence and *Close*, e.g. "This file is incomplete: 12 MB of it are missing. Copy or download it again."

It takes the focus, gives it back to the editor, keeps its keys, and is in `_dismissForms` and `_reloadIfIdle` like every other dialog, but not dismissed by the opening it is there for, nor by one it was opened during (§2.1); dismissing it cancels its own. A second file while one is being read is ignored.

### 2.4 The PSD report

Heading with the file's name, below it "3508 × 4961 · 24 layers". The two pictures side by side (on a phone each half the sheet's width, at least 150 px), with captions; pressing one shows it over the body's full width until pressed again. The dialog doesn't wait for the layers to be read (§3.5): until they are, the second picture's place says "Reading layer 12 of 30". Two lines are kept for its caption, which becomes "As it opens here. A little different in places" if the pictures differ and nothing in the lists says why, so nothing moves. Then the lists, each only if it has something, at most six lines before "… and 9 more" unfolds the rest (200 at most):

1. **Looks different**: what is missing or only near.
2. **Becomes pixels**: text, shapes, smart objects; they look the same but can't be edited as such.
3. **Also not kept** (folded): what doesn't show, such as guides, paths and layer comps.

Then the choice as two radio cards, "With its layers" (chosen; "at half size, 1754 × 2480" where needed) and "As one picture" ("exactly as saved in the file"; missing, with the reason, if the file has no real picture in it), and *Cancel* / *Open*. Focus starts on *Open*, which can be pressed before all is read: the dialog then turns to *Working* and the project opens when it is done, unless the reading finds what the report hadn't said, which brings it back, now with both pictures: a damaged layer, on top of the lists, or pictures that differ without a reason in them (the caption, which is spoken). *What differs* in the notice (§1.4) shows the report as it was in the end, pictures and captions too, with *Close* alone; it is kept, under 1 MB, until the notice goes or another project opens.

### 2.5 Dropping, picking, double-click

- **Drop**: `drawing-app` listens on the window (embedded: on itself, so that the host's page keeps its own drops). Files dragged over it show the frame the canvas shows today around the main area, with "Drop to open" once `dataTransfer.items` shows a file that isn't a picture (types are all a browser tells before the drop). `preventDefault` for every file drag, so that no drop makes the browser leave the page, as one on a panel does today (`_ignoreDrop` goes). Drops into text fields, of text, and of layers in the panel aren't files and are left alone.
- **Pick**: a hidden file input. `accept=".ketchup,.psd,.psb,image/*"` only with a fine pointer; on touch devices none, since iOS greys out files whose type it doesn't know.
- **Double-click**: the manifest's `file_handlers` for `.ketchup`, `.psd` and `.psb`, with `launch_handler: { client_mode: ['focus-existing', 'auto'] }`, so that a file opens in the window that is there without a reload. Chromium on computers only; elsewhere the entries are ignored.

### 2.6 Shortcuts

| Key | Does | Was |
|---|---|---|
| `Ctrl/Cmd+O` | Open a file… | the browser's own "Open file", which would replace the app |
| `Ctrl/Cmd+Shift+S` | Save a copy to a file… | nothing in the app (`isSaveKey` wants no Shift); some browsers take a screenshot |

Neither is used in `SELECTION_COMMANDS`, `LAYER_COMMANDS`, `IMAGE_COMMANDS` or `_onKeyDown`. `isFileKey(e)`, by the letter or the key as `isSaveKey` goes, stands beside that wherever it keeps `Ctrl/Cmd+S` from the browser (`_onKeyDownCapture`, `_onKeyDown`, `_onStrayKeyDown`), so standalone the browser never gets these two either, also where nothing comes of them: in Child Mode, in a dialog, while a project is switched or replaced. In a read-only tab they work as the menu does. A held key opens one dialog. Both work from a text field (its value applies first, as for Export). Embedded neither is touched: `Ctrl/Cmd+Shift+S` goes on being ignored and gives no `save-request`.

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
  brushes: StoredBrushes;           // of a project at most one tip, pattern and preset (§3.2)
}
```

It holds the *stored* form of layers, not canvases: pixels stay compressed blobs, which the browser keeps on disk. So a copy is exact by construction, works for projects that aren't open, and costs no memory. `mapBlobRefs(contents, fn)` is the only place that walks its refs (built on `stateBlobRefs`, which it must agree with; a test compares them).

**Where contents come from**

| From | How |
|---|---|
| a stored project | `storedContents(backend, id)`: state, project, stamps and blobs, read holding `ketchup-save:<id>`, so a save can't take blobs away in between. For the open project after `_flushPendingSaveAndWait`. A `Blob` got from IndexedDB stays readable after its record is deleted (tried in Chromium; the File API says so for all) |
| the open project where storage can't have it | `DrawingApp._liveContents()`: embedded (`MemoryBackend` never autosaves), a failing save, stranded work |
| a Ketchup file | `readKetchupFile(file)` (§3.2) |
| a PSD | `readPsd(file)`, then its `layers()` or `flat()` (§3.5) |
| a picture | `contentsOfPicture(file)`: its size from its header (`pictureSize` in `sniff.ts`: PNG, GIF, WebP, BMP, JPEG by its markers, AVIF by its `ispe` box) and refused over 16384 a side **before it is decoded** (a PNG of 96 KB with 23,000² pixels took 1.1 s and 1.5 GB to decode), then one layer. `openImage` asks the same first. What has none (SVG) is decoded first, as today |

What has no state of its own (PSD, picture) gets `newProjectState(layers, width, height)`: the tool settings of a new document, taken from the one place that `_resetToFreshProject` then reads them from too, the topmost shown pixel layer active, the layers panel open, no view, for which the loader already shows the whole document (`resetView`), and a thumbnail from the small picture made on the way, since no save makes one before the first change.

`_liveContents` reuses for each layer the stored blob if `_savedLayerBlobs` says that the revision and canvas are the ones stored (and the blob can still be read), else encodes it, one layer after another, so that only one page of pixels is in memory. Layers are asked from the canvas by a new `DrawingCanvas.committedLayers()`: for each layer a `read(rect)` and a mask as committing the work in progress would leave them (`previewFloatCommit`, `previewFloatMask`), and a `stamp()` of revision, canvas and float key. If a layer not read yet has changed meanwhile (a host may ask while someone draws), it starts again; the second time it reads all that is left in one go. It makes the thumbnail itself, as in an embedded editor no save ever does: `renderFlattened('#ffffff', undefined, 256)`, the whole page with what is in the works (172 ms for the eight layers), and not `_renderThumbnail`, which takes the view, zoomed or hidden as a host may have it. If that fails, the file has none. The tool settings of a save come out of `_save` as `_toolSettingsRecord()`, which both use.

**Where they go**

- **`writeKetchupFile(list, extras)`** gives a `Blob`.
- **Storage**: `StorageBackend` gets an optional `addProject(contents, signal?): Promise<ProjectMeta>`. IndexedDB does it in **one** transaction over `blobs`, `projects`, `project-state` and `project-stamps`: all or nothing, whatever happens to the page; quota errors abort it whole, and so does the signal. Refs in contents are new UUIDs from the start, so nothing is renamed. It keeps a given id if that is free, and the dates it is given: a restored backup gives those of the file; opening gives the present as `updatedAt`, as the list and a new tab, which opens what was changed last, go by that. A backend without it (a host's own) gets `addProjectInSteps`: `blobs.putMany`, refs mapped, `projects.create`, `state.save`, `stamps`, with everything deleted again if a step fails.
- **Opening**: `DrawingApp._storeAndEnter(contents, { signal, onProgress })`, for contents that `checkContents` (§3.2) has gone through, or that were made just now (PSD, picture): `addProject`, `_enterOrReturn`, `_announceProjects`. What comes before it differs. Standalone (`_openContents`) it is `_beginSwitch`, which saves the open project and may ask, as on any switch. For a host (`openProject`, §3.9) it is what `_replaceDocumentBlocked` begins with, which asks nothing and keeps the document's state for the way back. That beginning and `_enterOrReturn` (enter the new project; on a throw or a cancel enter the previous one again and delete the new one) are taken out of `_replaceDocumentBlocked`, which goes on using both.
- **A strict load**: `_loadProject` today falls back to a blank "Untitled" when a project can't be read, and goes on without a part of a mask or the selection. `_loadStored(id, { strict: true, signal, onProgress })` throws for each of these, hands `strict` on to `deserializeLayers` and to the reading of the selection, tells of each layer that is in, and looks at the signal before each.
- **Brushes** go into the library only once the project is open, so an opening that fails leaves none behind: `BrushLibrary.addMissing(brushes)`, one `putBatch` of the tip and the pattern whose ids aren't there, and the preset if one of them was missing; that registers them, and the brush in use, round until then, has its tip. If it fails, the notice says that the brush couldn't be added.

**Loading is bounded**, for every project. `deserializeLayers` decodes everything at once today, all blocks of all masks included. Every decode (a layer's image, a batch of its patches, a block of a mask) then waits for its share of 256 MB under way at a time (at least one), in the same order and with the same result, so that a project of twenty large layers no longer needs all of them inflated beside their canvases. `inflate` reads its blob in pieces of 256 KB, as `deflate` does: a layer of 16 MB is one task of 106 to 156 ms today, and in pieces none over 8 ms, for 155 to 220 ms in all. And an image that several layers name (§3.5: the blank page of small layers of a PSD) is decoded once, and where it is all see-through not drawn at all: 16 small layers of 4096² load in 0.36 s instead of 1.27, and their canvases stay untouched memory.

**One project's canvases at a time.** A browser's limit is for all canvases of a page, also those nobody uses any more until they are collected, and today the next project is decoded, or the next page made, beside the canvases of the last. Tried with a `getContext` that refuses beyond 384 MB, as Safari does on an iPad by its documentation: going from one project of six A4 layers (200 MB) to another ended in a blank "Untitled"; so did the second switch in a row between projects of four (133 MB); and beside eight (306 MB) a new project of 4961 × 7016, which fits alone, became a blank one of 800 × 600 with "Couldn't make a canvas that large." Hence three rules, for stored projects (`_loadStored`, which every opening of one goes through) and new pages (`_resetToFreshProject`) alike:

- **What is replaced is freed, always.** Both set the canvases of the layers that were there to size 0 (`_freeLayers`) once their own are in place, or a later opening has taken over. Nothing needs them then: history holds pixels, and a save reads only layers of the state. The one exception is what `_replaceDocumentBlocked` keeps for the way back, which goes when the replacement has succeeded.
- **Room is made first where both don't fit.** If the layers of the open drawing and of the next, by its record or its size, come to more than `openingBudget()` (§3.2) together, the open one is let go of before anything is decoded or made (`_letGoOfDocument`): a page of one pixel, not in Child Mode, takes its place in the state, `setHistory([], -1)` frees what the canvas keeps for it, and its layers are freed. No save runs during a load, and the workspace is empty behind the overlay meanwhile. What was open is in storage by then, but for changes that couldn't be saved and that the person agreed to discard.
- **The budget is only a guess.** Where a canvas is refused while the open drawing still has its own, the opening frees what it made, lets go of that drawing and begins again, once. So "too large for this device" and "Couldn't make a canvas that large." are only said of what doesn't fit alone.

In the same trial making room took 17 ms and left 5 MB of 306, and the new page was there in 0.1 s; ten switches in a row between five projects of 133 MB were refused nothing and left the same 174 MB each time; with 100 MB more that the collector never got to, the second start had its canvases.

**The way back** (`_enterOrReturn`, which *New project* uses from now on too, so that a page that can't be made leaves the project before open and none of its own in the list) lets go of what is open too and then loads the previous project like any other, so it needs no more than was there before the attempt. (Also where the failed load hadn't replaced it yet: its lock was let go of for the other's, so another tab may have changed it since.) Tried: five openings in a row, cancelled after one to three of four layers, and one of 400 MB that failed at its last, each brought the project before back with the same pixels and undo steps, in 0.5 to 0.6 s.

- *Embedded*, where nothing is stored, the kept state goes back as it does now if it was never let go of. Where it has to be, `_letGoOfDocument` makes blobs of the layers first, as `_liveContents` does (1.3 s for the six), history, selection and marks are kept as now, and the way back decodes the blobs. Tried: same pixels, undo, redo and `modified`. So a host's document opens at full size whatever was open before, one of `newDocument` and `openImage` too: the canvas that `_replaceDocument` tries out beforehand goes, as beside a large drawing it is refused what fits alone (`checkDocumentSize` and the wording of the error stay).
- A load that fails or is cancelled waits for the decodes under way and sets the canvases it has made to size 0 before its error goes on. A canvas that gets no context in a load is a `RangeError` (`blobToCanvas` ends in a `TypeError` today).
- **If even the way back fails**, or any stored project can't be loaded for want of memory, no blank "Untitled" is made in its place any more. The project stays the open one, read-only and never saved, under the screen there is for `_noCanvas`: "There isn't enough memory to open 'Dragon' just now. It is stored and safe." with *Try again* (`_retryOpen`, a function: the load once more, or embedded the blobs, which are kept for it). That is no dead end, not even with a single project: with the project menu, on a phone with the commands on the screen itself (§2.1), it can be copied to a file and left for a new one, from where it can be deleted. Damaged records go on in a new project as today.

**The mark of an opening under way.** `_enterProject`, standalone and for a stored project, writes `ketchup-opening:<id>` to localStorage when it has the lock, and takes it away when the project is on the screen or its opening has failed or been replaced. On the screen means that the canvas has drawn it, with nothing left to make, and two more frames have passed (`DrawingCanvas.whenShown()`): a drawing that isn't flat gets its document-size picture only after the load (eight layers of 4096², one in Multiply: loaded after 1.0 s, picture whole 1.3 s later), and the upload to the screen comes with the frames. It is also gone from `pagehide` on and while the page is hidden, since phones end pages in the background for reasons of their own. So one is found afterwards only if the page died of it (tried: it outlives a killed renderer, whose lock is free at once; a reload takes it away). `_bootstrapProjects` passes over a project that has one and whose lock nobody holds (`navigator.locks.query`; a tab that is loading it holds it), takes the next in the list or makes a new project, and says so (§1.2); what opens the next project after one was deleted (`deleteProject`, `_openAfterGone`) passes over it likewise. Opened by choice, such a project is loaded like any other. `_notice` gets an optional button for this and for *What differs*.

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
  "brushes": {                         // the library of a backup, or the brush in use
    "tips": [{ "id", "name", "spacing", "createdAt", "group"?, "mask": MASK }],
    "patterns": [{ "id", "name", "createdAt", "heights": MASK }],
    "presets": [{ "id", "name", "createdAt", "group"?, "tipId"?, "descriptor": { … } }] }
}
```

- **`MASK` is the record that selections and layers' masks have in the state** (`SerializedMask`: `id`, `width`, `height`, `bytes`, and either `rect` or `blobRef`, here an index), and its blob the `KTCM` one of `mask-codec.ts`: magic, version 1, tile side, width, height, number of tiles, whether deflated, then the table and the tiles. A tip's coverage and a pattern's heights are what a `Mask` is, 8 bits a pixel, so there is no other format for them, and one reader checks all. `greyMask(bytes, width, height)` in `engine/mask.ts` cuts the bytes into tiles, `mask.read(0, 0, width, height)` gives them back exactly. Sizes are the mask's; a tip's `thumb` isn't in the file and is made anew (`thumbnailMask`). How IndexedDB packs its own copies (`alpha-codec.ts`) doesn't matter here.
- **The brush of a project** is there only if the brush in use has a sampled tip or a pattern that isn't built in: that tip, that pattern and one preset, namely the active one if it is the user's own and names these two, else one made of the settings in use, under the active one's name and a new id. (It is added only along with a missing tip or pattern, so opening copies again adds nothing.) Everything else about the brush is in the tool settings anyway.
- **Why not a ZIP**: a ZIP needs a CRC-32 of every file in it, so all pixels would have to be read (in JavaScript 250 MB/s: 1.7 s for a 419 MB project) to put a checksum on data that carries its own (zlib's Adler-32, PNG's CRCs). Made as above, `new Blob([header, manifest, …blobs])` took **0.5 ms** for ten layers of 40 MB, with no growth of memory, and the browser copies the stored pieces to the download itself (1.2 s). Opening passes slices of the file straight to IndexedDB: 106 ms for the 419 MB.
- **Every file is checked before it is handed over**: steps 1 to 5 below are run on the finished `Blob`, so a file that couldn't be opened isn't given out. (0.13 ms for the first bytes of a blob: a few ms for a project, 2.5 s in slices for a backup with 20,000 blobs.) Pixels aren't decoded for that. A layer that is damaged in storage goes along as it is, and is named where the file is opened.
- **Growth.** The state record is the stored one, whose rule is already that readers tolerate missing fields and keep unknown ones; a file goes through the same `_loadStored` as storage, so whatever a later build can load from an old database it can load from an old file. A build that adds a thing which older ones would drop or show wrongly adds a line to `needs`, with words for people. A reader that finds a feature it doesn't know asks as in §2.3, or refuses if it is `essential`. The version rises only if the container itself changes; a higher one is refused: "This file was made by a newer Ketchup. Reload Ketchup to update it, then open the file again." In version 1 `needs` is empty for all that exists now. Time-lapse recordings (planned next) will be further blobs of a project, with a line that isn't essential.
- Whoever raises the IndexedDB version for a new kind of data has to say there what `needs` line it gives; a comment at the version constant and a test that lists the known fields of a state record (it fails when one is added) see to it.

**Reading** (`src/files/ketchup-file.ts`), steps 1 to 5 before anything large is allocated or decoded:

1. header and version; `20 + manifest + sum of sizes` against `file.size`: less is "incomplete", with how much is missing; more is ignored.
2. The manifest's CRC, and in the same pass over its bytes, in slices (0.13 s for 64 MB), a count: more than 2 million values (commas and opening brackets outside strings), or brackets more than 64 deep, are damage, before `JSON.parse` makes anything of them. 200 projects of 20 layers, each with a mask in 16 blocks, have half a million, 9 deep. Two million empty objects take 0.08 s and 35 MB, 64 MB of them 3 to 4.4 s and 750 MB; and IndexedDB answers data nested 5000 deep with a `RangeError`, which would be taken for want of memory. Then `JSON.parse` and a **rebuilt** record, not the parsed one: `normalizeState` takes known fields by type and range (unknown fields of layers and adjustments are kept as data, 1 MB each at most). At most 1000 projects, 1000 layers in one, 64 patches in a layer (`MAX_LAYER_PATCHES`, which every save keeps to), 20 stamps and 100 lines in `needs`, with a `feature` of up to 64 characters and `says` cut at 200 (more lines are damage, not cut: one left unread might be essential), as many blocks in a mask as the page has, sides 1 to 16384, indices within `blobs` and each used in a role that fits. The id of a project, layer or preset is a string of 1 to 64 characters, there once, else a new one is made. That of a tip or pattern, by which brushes name it, is as long as the app allows (`MAX_TIP_ID_LENGTH`, 128; `MAX_PATTERN_ID_LENGTH`, 100, which imports do fill), else it is left out and named. Dates, also of stamps and brushes, are whole numbers from 0 to now, else the file's `saved`, or now: without a number a project would take room and never be listed (the list is the index `updatedAt`), 1e300 makes the date's formatter throw, and one of 2099 would stay first in the list and open in every new tab. Names are kept as they are up to 4096 characters, which both rename fields get as their `maxlength` (they have none today); a longer one, which nobody types, is cut as a file is written or a PSD read. Tool settings go through the normalisers there are (`normalizeBrushDescriptor`, below, `normalizeSelectOptions`, `normalizeSymmetry`), other numbers into the range of their control; colours must be colours (they end up in styles, where a made-up one could load an address), a tool and a font one of the app's.
3. The first 28 bytes of each blob, of a backup only for the projects that are ticked: a layer's or patch's must be `KTCH` or PNG, sides at most 16384. A patch has exactly the size its record says; a layer's image may have another than the page, as some old projects do, and the loader cuts or pads it as ever. A mask's is `KTCM` of the size in its record, **with tiles no larger than the mask or 256, whichever is more**, a rule that goes into `mask-codec.ts` itself and so holds for storage too. Until now a tile may be 4096 a side whatever the mask, so that a blob of 16 KB named by 192 blocks took a tab to 4 GB. Stamps are pictures of at most 10 MB and 4096 a side, as `tool-settings.ts` takes them, the thumbnail of at most 1024.
4. **What it takes**, from those headers: *what stays*, that is the canvases (layers with pixels × width × height × 4) and the tiles of all masks and the selection, each as often as it is named; and *what is decoded* on the way, images, patches and tiles, likewise. A project of the app decodes at most 1¼ pages for each layer, so more than four times what stays, and 256 MB on top, is refused as damaged. What stays asks from `openingBudget()` on and is refused over 4 GB. The budget stands beside `historyByteBudget`: 1 GB (`MAX_DOCUMENT_PIXELS`, which people can pass by adding layers), less in proportion where `navigator.deviceMemory` says less than 8 GB; and where that says nothing on a touch device (iPhone and iPad, whose Safari names a limit of 384 MB for all canvases of a page), 384 MB less three pages, which drawing takes besides the layers (nine canvases of a page were held for six layers), but at least half of it. The open project isn't counted, as it makes room (§3.1).
5. **Brushes**, since the library is the user's for good, and all its patterns are in memory from every start: of a project at most one each of tip, pattern and preset; of a backup 10,000 tips and presets and 2000 patterns. Tips and patterns are at most 1024 a side, as every import leaves them (`MAX_TIP_SIZE`, `MAX_PATTERN_SIDE`), a pattern's id is one `registerTexturePattern` takes, and the library's patterns come to at most 256 MB with those there. What doesn't fit is left out and named.
   **`normalizeBrushDescriptor` and `normalizeTip` get a type and a range for every field**, for presets, tool settings, storage and `.abr` alike. Today only the newer blocks have them: a splatter tip with 300 million bristles passes and hangs the brush picker each time it opens, which is also where one would delete it, and a hardness of −5 throws at every press. Size 1 to 150; opacity, flow, hardness, depletion, buildup, wetness 0 to 1; spacing 0.05 to 1; depletion length 1 to 5000; aspect 1 to 10; angle −360 to 360; bristles a whole number from 1 to 20; spread 0 to 200 for a fan, else 0 to 2; pressure curve and orientation one of those there are; switches `true` or `false`; anything else is the default. No control or import goes beyond that, so no brush there is changes. Tried with those ranges: brushes with huge, tiny, negative and non-numeric values open the picker within 0.3 s and paint a stroke in 0.15 s.
6. **`checkContents(contents, { signal, onProgress })` decodes every blob once and keeps nothing**: layers and patches through `inflate`'s stream without collecting it (its checksum and length are the test; PNGs by `createImageBitmap`), masks, tips and patterns by `decodeMask`, stamps as the tray does, one after another, in slices (§3.4). That is 0.16 to 0.22 s for a layer of 4096², beside 0.18 for loading it afterwards, so that a file of eight takes about 3 s to open instead of 1.5. That buys that nothing is asked or taken back once the open project has been left, that a restored project is known to be whole, and that the longer part can be cancelled for nothing.

It returns the parts that are damaged (`{ kind: 'layer' | 'mask' | 'selection' | 'stamp' | 'brush', name }`), for the question of §2.3, and `withoutParts(contents, parts)` makes contents without them. A layer stays in its place, with its name, flags and mask, and is blank, so that what is clipped to it doesn't fall to the next one below; of a mask only the damaged blocks go, and are as `outside` says; selection, stamp and brush go. A damaged thumbnail goes unsaid, since the next save makes one. Without one readable layer that has pixels the file is refused. *Save what can be read* uses the same two functions the other way round, which also rescues a project that no longer opens.

### 3.3 Backup and restore

`writeKetchupFile` with all projects (`storedContents` one by one, each under its own save lock; between two the lock is free) and the library (`brushes.list`, masks, patterns). Memory is that of the manifest: 200 projects of 20 layers are 3 to 6 MB of JSON. What goes beyond a file's limits (1000 projects, 2 million values) is left out, those changed longest ago first, and named like a project that can't be read. Restoring runs steps 3 to 6 and `addProject` for each ticked project with slices of the file as blobs. Brushes go first, those whose ids aren't there, in batches of at most 64 MB of masks and patterns, each a `putBatch` and each preset with what it names, so that a brush is there whole or not at all. A project that is large for this device isn't asked about, as it isn't opened here. Before it starts, `navigator.storage.estimate()`, where there is one, is compared with what is ticked, and if there isn't room the dialog says so ("These need 2.1 GB; about 800 MB are free") and still lets the person go on, as estimates are rough. Ids are kept, so locks, stamps and other tabs work as for any project; `_announceProjects` once at the end.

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

`src/engine/psd/` (`index.ts`, `read.ts`, `write.ts`, `layers.ts`, `channels.ts`, `adjustments.ts`, `effects.ts`, `outline.ts`, `colour.ts`, `icc.ts`, `limits.ts`), loaded by `import()` at the first PSD, so a chunk of its own in the app. `abr/reader.ts`, `packbits.ts` and `descriptor.ts` move to `src/engine/adobe/`, used by both. In the library build it is part of the one file: 12 to 15 KB more on 277 is a fair price for hosts that get PSDs from their users, and one file is what that build is for.

**PSD runs on the main thread in slices**, not in a worker. Reading, storing and writing the eight layers again took 6.6 to 6.9 s either way, with a longest gap of **24 ms** in slices of 8 ms on the main thread; a worker would bring trouble with hosts' content security policies and a second build, and `mask-ops`, `renderStack` and canvases would have to work there. `src/utils/slices.ts`: `Slices` with `await slices.pause()` (does nothing until 8 ms are up, then goes on by a `MessageChannel` message, which hidden tabs don't slow down), an `AbortSignal` checked there, and `progress(done)`; `selection-jobs.ts` takes its message pump from it. Compression streams must be fed at most 256 KB at a time with a real pause in between, or the browser compresses all in one go (530 ms, tried); `deflate` in `canvas-helpers.ts` does so already.

### 3.5 Reading a PSD

`readPsd(file, signal)` reads only structure (header, resources, layer records and their extra blocks, by slices of the file; a few milliseconds and no pixels) and returns a `PsdPlan`: size, scale, notes, and `certain`, whether these alone call for the report (something for its first two lists, or a smaller size). The plan has three functions:

- `saved()`: the file's own picture on white, reduced to 320 px a side.
- `layers({ signal, onProgress, scale? })`, the second pass. It decodes channel by channel: one compressed channel (in pieces of at most 4 MB) and one layer of RGBA in memory at a time, encoded (`KTCH`) and let go of before the next, which leaves a copy of at most 320 px a side, averaged with alpha. It gives the finished `ProjectContents`, the small layers, and notes that only pixels give. `scale` is what the person chose instead of the one it would take.
- `flat({ signal, onProgress })`: that picture at full size, with its transparency, as contents, only if that is chosen.

**The file's own picture** is stored over white where the document is see-through, with the transparency in the first channel after the colours. Taken as they are, soft edges and shadows would come out too light, in Photoshop's files by 40 levels on average and up to 63.

- *Is that channel transparency?* Yes if a layer count is negative (in the layer section, or in `Lr16` or `Lr32`, where 16 and 32 bit files have their layers), with a merged-transparency block (`Mtrn`, `Mt16`, `Mt32`), if the first alpha identifier (resource 1053) is 0, or if there are more such channels than names for them. Otherwise, and for all further ones, it is a saved selection, "also not kept", or a spot colour (kind 2 in resource 1077), which shows in Photoshop: "Spot colour 'light teal' is missing". Right for all 175 of the 648 files that have such channels, 172 with transparency and three without.
- *Is it over white?* Krita and ImageMagick write the same channels with the colours as they are. Over white no colour is below 255 − a, and in Photoshop's 118 files with soft pixels none is. `saved()`, which goes over every row anyway and always comes first, counts: with more than one soft pixel in a thousand more than 2 below, the colours are taken as they are.
- *Taking the white out*: c = (stored − (255 − a)) · 255 / a, nothing where a is 0, in the file's own depth and before a profile or ink is converted (in CMYK 255 is no ink, so it holds there too). Laid on white the result is the stored picture again, exactly (tried on a canvas for every pair of values).

**The report doesn't wait for the second pass.** Reading and compressing thirty layers of 4096² takes about 19 s (§3.11). If the plan is `certain`, the dialog is up as soon as `saved()` is there, which is about as long as one layer takes to read, and `layers()` runs on behind it, in slices, while the person reads. *As one picture* and *Cancel* end it, so no more is thrown away than was done meanwhile, and *Open* finds part or all of the work done. (To make only the small copies first and compress after the choice would read every layer twice, for those who keep them, who are the most.) Otherwise *Working* shows, and the comparison decides at the end, when the layers are ready to be stored.

A layer that covers less than a quarter of the page, up to which saves too use them, is stored as a blank page and one patch (`SerializedLayer.patches`, which layers already have): the blank page is one blob that all layers of the file share, so a hundred small layers take the room in storage that they hold, not that of a hundred pages, and a load inflates it once (§3.1). Saves already keep a blob that any layer of the new state still names; a test covers sharing.

**Pictures and comparison.** The small layers go through `renderStack` as a small document and are laid on white, as `saved()` is. The two count as the same if the mean difference is at most 1.5 levels and 99.5% of pixels differ by at most 12. If they are the same and neither of the report's first two lists has anything, there is no dialog. If they differ and the first list gives no reason, the caption says so, whenever that is found (§2.4), and a host gets it as a note. A file saved without its picture ("Maximise compatibility" off: resource 1057 says there is no real one; 19 of the 648) has nothing to compare, so the lists alone decide: with nothing in the first two it opens straight away, else the report shows ours alone and doesn't offer one picture. A PSD without layers is its picture and opens as that without a question.

**Mapping** (← is reading, → is writing, §3.6; without an arrow it is the same both ways)

| PSD | Ketchup |
|---|---|
| page, layer rectangle | document; layers are as large as the page, so ← what lies beyond it is cut off and named ("'Sky' reaches beyond the page; that part isn't kept"), → `contentBox`, an empty layer 0 × 0 |
| opacity 0–255 | ← percent, whole where that gives the same byte back; → the byte |
| fill opacity (`iOpa`) | ← multiplied into the opacity. The same for a layer without effects, but for the eight modes in which Photoshop treats fill apart (Colour and Linear burn and dodge, Vivid and Linear light, Hard mix, Difference): named there |
| our sixteen modes | the same sixteen, by the same formulas: compared with `psd-tools`' as pinned to Photoshop, all agree, soft light too |
| modes we lack | ← the nearest, named (below) |
| groups (`lsct`, `lsdk`) | groups, open or closed; `pass` ↔ Pass through, any other mode isolated. ← More than ten deep: opened into the tenth, named if that group was isolated, faded or masked. → A passed-through group with something shown clipped to it is written as Normal, which is how it looks here (it is made on its own then): `psd-tools` draws it at most 1 level off so, and up to 234 with Pass through |
| clipping byte | `clipped`, after `repairStack`. ← "Blend clipped layers as group" off, knockout, blend-if and channel restrictions: named. The flag on a group, which Clip Studio Paint writes, counts here too. → Never on a group: see §3.6 |
| mask (channel −2) | layer mask: rectangle on its default colour, which is also `outside`; disabled ↔ `enabled`; unlinked ↔ `linked` (flag bit 0). → The rectangle that differs from `outside`; for an unlinked mask the layer is written from 0,0, so that a program that reads its place as relative finds it too |
| vector mask | ← becomes part of the layer's mask, "becomes pixels": the rendered combination where the file has one (channel −3, or −2 marked "from rendering other data"), else its outline, drawn (below), intersected with the mask. One that is turned off: "also not kept". A shape's own isn't applied to its pixels, which have it already, or its edge would count twice |
| mask density, feather | ← worked into the mask (`255 − (255 − v)·density`; `soften`), "also not kept" as settings |
| transparency lock | `alphaLocked` (flag bit 0 and `lspf`). ← Other locks: "also not kept" |
| Background | ← an ordinary opaque layer "Background", not locked; → our paper layer is written as an ordinary layer too, since Photoshop's Background can't be moved, hidden or cleared |
| name | `luni`; ← else the short name as MacRoman; → both |
| visibility | `visible`; Photoshop's clipping, grouping and hiding mean what ours do |
| shape: a fill whose vector mask has paths | ← its pixels where the file has them. Else, in one plain colour, drawn from its outline (below), its stroke named as missing; either way "becomes pixels". Without pixels and of a gradient or pattern, or a stroke alone: left out and named, so that none ever covers the page |
| text, smart object, 3D, video | ← its pixels, "becomes pixels", by name; without pixels in the file, left out and named |
| fill layer: a fill without paths | ← plain colour: a page of it, with its mask, exact; gradient and pattern: their pixels if stored, else left out and named |
| layer effects (`lfx2`, `lrFX`) | ← not drawn; each that is on is named: "Drop shadow and stroke on 'Title'". Baking them would need Photoshop's renderer; "As one picture" has them |
| artboards | ← groups with a mask of their rectangle, over a layer in their background colour |
| other adjustment layers | ← §3.7 |
| guides, grid, paths, saved selections, layer comps, colour labels, print resolution, metadata, history log, animation | ← "also not kept"; → 72 ppi, nothing else |

**Shapes without pixels.** Photoshop stores what a shape or fill looks like only in 8 bit with "Maximise compatibility" on (all 518 shapes in 119 files). In 32 bit, and with that off, there is only colour and outline (all 35 in 16 files; for fills in 16 bit too), and with it off no picture to fall back on. So plain ones are drawn:

- *Outline* (`outline.ts`): curves are flattened to 0.02 px; paths that belong together (operation −1) are one area by the even-odd rule, which cuts the holes; areas are added, subtracted and intersected by `combine`, or excluded (added, less what they share), and where the first is subtracted or intersected it is from the whole page. `rasterise` takes a single line by the nonzero rule, so its sweep becomes a generator for several lines by either rule, pausing after each row of tiles, which `rasterise` runs to its end with the result it has now.
- *Colour*: a pixel of the file, converted like one. In 32 bit that makes it linear light: 172 in the file is 214 on the screen. RGB, HSB, grey (percent of ink), CMYK and Lab are read; a colour of another kind counts as a gradient does.

Tried with that code: the 241 plain shapes without a stroke whose pixels Photoshop stored come out 0.09 levels from those on average, with 0.1% of the pixels more than 12 off, and the files made for each way of combining 0 to 2. All eleven 32 bit files with shapes then match their own pictures to 0 to 1 level on average, where nine are 34 to 61 off without what was drawn, and up to 212 with pages of colour. An ellipse across 4096² takes 16 to 46 ms. Where something is missing for want of pixels, the report adds once: "Saved from Photoshop in 8 bit, with Maximise compatibility on, the file has them."

**Modes we lack**, mean error in levels on random pairs of colours (in brackets if it were Normal): Linear burn → Multiply 21 (85), Linear dodge (Add) → Screen 21 (85), Vivid light → Hard light 29 (58), Linear light → Hard light 21 (42), Pin light → Hard light 21 (42), Hard mix → Hard light 58 (85), Subtract → Difference 43 (128), Divide → Colour dodge 64 (128), Darker colour → Darken 22 (42), Lighter colour → Lighten 22 (43), Dissolve → Normal. So the nearest halves the error at best and is always named: "'Glow' uses Linear dodge (Add), shown as Screen". Teaching the app these modes is left out (§4).

**Colour and depth.** 16 bit: rounded to 8 (`v / 257`), named under "also not kept". 32 bit: linear light to sRGB, clipped at white, named. Greyscale and duotone (as its grey): as grey; bitmap: black and white; indexed: its table, with its see-through entry. CMYK: by the polynomial `ag-psd` uses (MIT, credited in the file), always named "Colours are approximate: this is a file for print". Lab and multichannel: refused, or one picture where the file has an RGB one, which it hasn't in practice. Profiles: RGB profiles made of a matrix and curves (Display P3, Adobe RGB, ProPhoto, an sRGB that says so) are converted to sRGB; one made of tables is left as if it were sRGB and named; none counts as sRGB, silently. Adjustments then work on converted colours and can differ a little; the comparison shows whether it matters.

**PSB** (Photoshop's large format, up to 300,000 a side) is read by the same code with wider lengths; what is larger than 16384 a side is reduced like any other. It isn't written.

**Size.** With more to keep (canvases and masks, as in step 4 of §3.2) than `openingBudget()`, or a side over 16384, the plan gives the smallest n for which 1/n fits; what is only over this device's share of the 1 GB can be had in full too, which reads the file again. Rows are averaged n × n as they are decoded, colours weighed by alpha (a layer's channels are read side by side for that, row by row), masks likewise, so no buffer of the full size exists. If a canvas can't be had while such a project is opened, everything is taken back and the dialog offers the next n (for a host it is taken without asking).

**Limits** (`PSD_LIMITS`): 8000 layer records (and at most 1000 layers that come of them, else only one picture is offered), 100 channels a layer, 64 MB of extra data a layer (skipped, not refused, for blocks we don't read), sides as the format allows, every channel length within its section; 1000 areas, 100,000 sides and 10 million pixels of line on the page in an outline (half a second in slices; no layer in the 648 files has more than 48 paths or 329 knots), else it is left out and named. Of a layer only the part on the page is ever allocated, however large its rectangle says it is. A layer whose rows are damaged is kept as far as it was decoded and named, which the second pass finds (§2.4); a damaged record ends the list, and the file opens with what came before, named, or as one picture.

### 3.6 Writing a PSD

`writePsd(layers, { width, height, signal, onProgress })` gives a `Blob` from `DrawingCanvas.committedLayers()`, one layer read at a time in strips and packed with PackBits (what Photoshop itself writes by default), each piece a `Blob` part. 8 bit RGB; the composite (`renderStack`, over white with the alpha as fourth channel and a negative layer count where anything shows through, as Photoshop writes it) so that viewers and file managers have a picture; a JPEG thumbnail of 160 px (resource 1036); 72 ppi; an sRGB profile made in code (`icc.ts`; LittleCMS finds it within 1 level of its own). The prototype's file with everything in the table above was read back right by `psd-tools`, by `ag-psd` with its strict setting and by ImageMagick.

**Clipped groups.** Ours can be clipped to a layer; Photoshop's can't, by the account of `psd-tools`, and people have asked Adobe for it since CS6. It ignores the flag, so what was cut to the base would cover the page, where Clip Studio Paint heeds it. So a clipped group is written as something that looks the same everywhere, in one of two ways, both tried in `psd-tools` against our formula with layers of random alpha (at most 1 level off; with the flag, 31 on average and up to 246):

- Passed through or Normal, at 100%, without a mask that is on, and nothing but pixel layers in Normal shown in it, none clipped (groups in it likewise): **its layers clipped one by one**, in their order and with their names, the hidden ones too (a hidden group in it by these same two rules), and all hidden if the group is. That is how it is done in Photoshop, and is what comes of grouping clipped layers.
- Any other: **one clipped layer** of the group's picture (`renderStack` of `insideOf`), with its name, mode, opacity and mask.

It comes back as what was written. Clipped layers and what they are clipped to are otherwise written as they are.

What a drawing of ours can't take along, shown in the export dialog only when it applies, worked out from the layers alone (`psdNotes(layers)`, no pixels):

- A clipped group: "Photoshop has no clipped groups. The 3 layers of 'Shading' are clipped to 'Head' one by one, which looks the same." or "… 'Hair' becomes one layer, clipped to 'Head', which looks the same." What goes with it is said in the same place: "Its mask, which is off, isn't kept." or "All three are hidden, as the group is." for the first, "Its hidden layers 'Sketch' and 'Notes' aren't kept." for the second.
- A passed-through group with something clipped to it: "'Head' becomes a Normal group, which looks the same."
- Colour balance: "Colour balance in 'Warm' may look different in Photoshop." (By how much isn't known, §3.12.)
- Hue and saturation of the old order, with lightness and with saturation or a tint, which is 13 levels off on average and more in places (§3.7): "'Warm' looks different in Photoshop. *Reset* it in Ketchup and set it again to have it match."
- Anything clipped, or any adjustment: "Some programs, Krita among them, show clipped layers unclipped and leave out adjustment layers." with only the half that applies. In the source of Krita's reader and writer (master, December 2026) clipping isn't looked at, nor any adjustment layer; GIMP's reader makes a group for clipped layers and knows all six of our adjustments. The picture in the file is right everywhere.
- An adjustment of a kind unknown to this build that didn't come from a PSD: "left out".
- A file over 2 GB, which a PSD can't be: "This drawing is too large for a PSD" and no Download.

Going out and back in gives the same layers, order, names, groups but for the two cases above, clipping, opacity in percent, modes, locks, masks, visibility and pixels (colour of pixels that are fully see-through aside, which the canvas doesn't keep either), and the same settings of all six adjustments. Lost are: the selection, symmetry, stamps, brush and view.

### 3.7 Adjustments

Do the same numbers mean the same in Photoshop? Tried on Photoshop's own files with our formulas, in levels of 255 (mean; most that 99% of pixels differ; where nothing was adjusted the difference would be 20 to 105):

| | in Photoshop's files | what is done |
|---|---|---|
| Levels, Curves (Invert is `255 − v` in both) | 0.0 to 0.4; 0 to 4 | the same numbers, both ways; more than 16 points or a drawn curve ← fitted with 16 |
| Hue and saturation | **13; 94** where lightness is set too, **3 to 12; 17 to 110** for Colourise with lightness. Photoshop changes the lightness *first*, we last; done first, it is 1.2; 16 and 0.4 to 0.6; 1 to 2 | see below |
| ditto, one colour range | – | ← the ranges are dropped and named ("Hue and saturation for reds only"); master is kept |
| Brightness and contrast | ours is a line; Photoshop's older kind is a line too, its newer one a curve | ← older kind as Levels: 0.3; at most 1. Newer kind as a curve of 16 points by `psd-tools`' model: 2.0 to 4.7; 5 to 13, named as "near". → as Levels, at most 1 level from ours up to contrast ±50, mean 0.2 over all |
| Exposure | | ← as a curve of 16 points: 0.1 to 0.3; 1 |
| Colour balance | Photoshop's formula isn't published, `psd-tools` doesn't draw it, and no file at hand shows it alone | the same numbers both ways, named as "may look different" |

- **Hue and saturation** gets a setting `lightnessFirst`. `normalize` reads it as false where it is absent, so drawings made until now stay as they look; `shiftHsl` and `colorize` take the lightness before or after accordingly. The kind's `neutral` is `normalize({ lightnessFirst: true })` instead of `normalize(null)`, and that is where every new one gets it: `addAdjustment` starts with it and *Reset* sets it, so that an old one, reset, is as a new one (nothing shows of the order while all is at zero, and Undo brings the old back). One read from a PSD has it too. Moving an old one's sliders keeps the old order, also through zero. `sameAdjustment` leaves the order out where the lightness that applies (the tint's with Colourise) is 0 in both, by an optional `seen(settings)` of the kind, so an untouched old one still counts as neutral for the Reset button and `unseen-step.ts`. It has no control: people don't think of an order, and new ones simply match Photoshop. An old one with both lightness and saturation set (or tinted) is named on export; without lightness there is no difference.
- **Our brightness and contrast coming back.** Written as Levels it would return as Levels. The numbers go along as the preset name of the block `CgEd` ("Ketchup brightness 20, contrast 30"), a field Photoshop has for Levels and `ag-psd` reads and writes. On reading they count only if `brightnessAsLevels(20, 30)` gives exactly the Levels in the file, so a layer changed in Photoshop stays what it became.
- **Kinds we lack** (vibrance, black and white, photo filter, channel mixer, colour lookup, posterise, threshold, gradient map, selective colour) come in as an adjustment of an unknown type, `psd:blwh` and so on, with the settings `{ block }`, the raw block as a **base64 string**, so that IndexedDB, history and the JSON of a Ketchup file hold it alike. Over 64 KB (a colour lookup with its table inside) it isn't kept, and named. The app already keeps and saves such a layer, shows "Unknown adjustment" and does nothing with it. `adjustmentLabel` gives it its name instead ("Black and white, from Photoshop"), the report names it as missing, and an export writes the very block back. So a PSD that passes through Ketchup doesn't lose them.

### 3.8 What can go wrong

Every failure is a `FileProblem` with a sentence for people and leaves the open project, the list, the brushes and storage as they were.

| | |
|---|---|
| not a file we know, empty file | "Ketchup can't open this kind of file" |
| cut short | "This file is incomplete: 12 MB of it are missing. Copy or download it again." |
| manifest damaged | "This file is damaged and can't be opened." |
| layers, masks, the selection, stamps or the brush damaged | the question of §2.3, before anything is stored |
| newer version | §3.2 |
| too large | §3.2, §3.5 |
| the file changes, moves or its disk goes away while read (`NotReadableError`) | "The file couldn't be read to the end. Is it still there?" |
| storage full | the transaction aborts whole: "There isn't enough room in this browser for this project (412 MB). Delete a project you no longer need and try again." |
| a browser without `DecompressionStream` (Safari before 16.4) and a file that needs it | "This browser is too old to open this file." |
| storage closed by an update | the Reload screen there is; nothing begun is left |
| no memory for a canvas (`RangeError`, a blank probe) | the open project makes room, and if that isn't enough it is opened again, alone and so with the room it had (§3.1): "This project is too large for this device"; a PSD offers the next smaller size. If the way back fails too: the screen with *Try again* and the ways out of it, and no blank project |
| the browser ends the page instead, for want of memory | a whole project in the list, which isn't opened by itself again (§1.2, the mark of §3.1) |
| the page goes away otherwise in the middle | before the transaction ends: nothing. After: a whole project in the list |
| the brush can't be added to the library | the project is open; the notice says that its brush couldn't be added and paints round |
| another tab deletes or takes the open project while a file is read | the dialog is dismissed as others are, reading ends |
| download fails (full disk) | the browser's own message; the project is unchanged, the dialog's name is remembered as the export dialog's is |

Cancelling is an `AbortSignal` that every `pause()` and every slice read checks; blobs made so far are garbage, since nothing is in storage before `addProject`. During that it aborts the transaction, and while the project loads it lets go of what is made and takes the way back of a failure, without a message.

### 3.9 For hosts

```ts
exportProject(): Promise<Blob>
openProject(source: Blob, options?: { name?: string; psd?: 'layers' | 'flat'; signal?: AbortSignal }): Promise<{ notes: string[] }>
exportImage({ type: 'image/vnd.adobe.photoshop' })
```

- All run in the queue of `openImage`/`newDocument`/`exportImage` (`_replaceDocumentInTurn`). `exportProject` commits work in progress as `exportImage` does and leaves the same mark, so `markSaved(blob)`, `modified` and `modified-change` work with it.
- `openProject` takes a Ketchup file of one project (a backup is refused) or a PSD, replaces the document as `openImage` does (§3.1) and shows the whole of it, since the view in the file is that of the place it was saved in, starts with no history and `modified` false, and rejects **with the document unchanged** where the app would show a failure, with an `Error` whose `message` is that sentence and whose `name` is `FileProblem`. Nothing is asked: damaged parts and essential unknown features reject, a project over 4 GB rejects and one that would be asked about for its size opens, unknown inessential features, everything a PSD loses and a difference without a reason are in `notes`, a PSD that is too large is reduced and says so there, and `'flat'` for one without a picture of its own rejects ("This file was saved without its picture"). Recent stamps are those of the file if it has any, else they carry over as with `openImage`. Child Mode in the file is ignored, as the host decides that by its own means.
- Files work both ways between the standalone app and embedded editors.
- README: the two members, `application/x-ketchup`, and that a host should store the file as it is and may read `projects[0].thumbnail` by the table of §3.2 (a PNG of at most 256 px a side, or null): in a file from `exportProject` it shows the whole page, in one saved in the standalone app what the project list shows, the view as it was at the last save. For the whole page of such a file a host opens it and calls `exportImage`.

### 3.10 Files that change

| | |
|---|---|
| new `src/files/` | `ketchup-file.ts` (read, write), `normalize-state.ts`, `sniff.ts` (what a file is, and a picture's size, below), `open-file.ts` (from a `File` to contents or a `FileProblem`), `file-problem.ts` |
| new `src/utils/` | `project-contents.ts`, `slices.ts`, `download.ts` (out of `export-dialog.ts`: anchor, share, "press again") |
| new `src/engine/` | `psd/`, `adobe/` (moved from `abr/`) |
| new `src/components/` | `save-file-dialog.ts`, `open-file-dialog.ts` |
| `engine/brush-library.ts`, `engine/brush-presets.ts`, `engine/mask.ts` | `addMissing`; a range for every field; `greyMask` |
| `engine/mask-ops.ts` | the sweep of `rasterise` for several lines, by either rule and in slices |
| `utils/mask-codec.ts`, `utils/canvas-helpers.ts`, `utils/history-size.ts` | the limit on tiles; `inflate` in pieces, and one that only checks, a `RangeError` for a canvas without context; `openingBudget` |
| `drawing-app.ts` | `openFile(file)` (public: `main.ts` and drops use it), `_openContents`, `_storeAndEnter`, `_enterOrReturn`, `_freeLayers`, `_letGoOfDocument`, `_retryOpen`, `_betweenProjects`, `_liveContents`, `_toolSettingsRecord`, `newProjectState`, strict load with signal and progress, the mark of an opening, a button in notices, keys, drop, banner, the read-only screens, host API |
| `drawing-canvas.ts` | `committedLayers()`, `whenShown()`; `_onDrop` becomes `dropPicture(file)`, called by the app |
| `drawing-context.ts` | `openFile()`, `saveProjectFile(id?)`, `backUpProjects()` |
| `tool-settings.ts`, `app-toolbar.ts`, `tool-icons.ts`, `export-dialog.ts`, `utils/export-image.ts` | menus, the format card |
| `layers-panel.ts`, `layer-row.ts` | `maxlength` of a name, the label of `psd:` kinds |
| `storage/types.ts`, `indexeddb-backend.ts`, `memory/index.ts` | `addProject` |
| `storage-serialization.ts` | bounded and strict decoding, an image shared by several layers |
| `engine/adjustments.ts` | `lightnessFirst`, names of `psd:` kinds |
| `vite.config.ts`, `main.ts` | `file_handlers`, `launch_handler`, `launchQueue` |

`files/` and `engine/psd/` load on demand: `drawing-app` imports only `sniff.ts` (for drops) and types.

`sniff.ts` looks at the first 4 KB: our magic; `8BPS` with version 1 or 2; PNG, JPEG (`FF D8 FF`), GIF, WebP (`RIFF…WEBP`), BMP (`BM`), and AVIF or HEIC (`ftyp` with their brands) at their places; `<svg` anywhere in what reads as text, as Inkscape puts a declaration and a comment before it; and for `.abr` a version of 1, 2, or 6 to 10 with `8BIM` behind it. For what is none of these a `type` of `image/…`, or a name that ends in `.svg`, means that it is tried as a picture, and nothing else ever does.

### 3.11 What it costs

- **Unused**: about 3 KB of the main bundle for menu entries and `sniff.ts`; the dialogs and both formats are chunks. No new work per frame, stroke or save. A drag over the window calls one listener; opening a project writes one entry to localStorage and takes it away.
- **IndexedDB version stays 11**: no new stores, and `addProject` writes records like those of a save. Projects of the live app need no change; projects made here can be opened by the build that is live now. An unknown `lightnessFirst` is dropped by an older build's normaliser when it saves, which then shows the old order; harmless, as only a stale tab could.
- Times for the eight layers (98 MB as PSD): saving a copy, instantly after the autosave; opening it, about 1.5 s to check it, 0.1 s to store it, and then the 1.5 s that opening that project takes anyway; reading a PSD 0.19 s a layer and 0.45 s to compress it, behind the report where there is one; writing 0.3 s a layer. The check and all PSD work go in slices, longest gap 24 ms.

### 3.12 What rests on what

**Tried**: everything measured above, in Chromium (outlines in Node); that the mark of an opening outlives a killed page; making room for a project, switches in a row, the way back and the ranges of brushes, with a limit on canvases of our own making (§3.1, §3.2); the phone's read-only screen with its commands, and a dialog that outlasts the wait (§2.1); a manifest of millions of values or levels (§3.2); how files hold their own picture, and one written by ImageMagick (§3.5); shapes drawn from their outlines, against the pixels and pictures Photoshop stored (§3.5); clipped groups and passed-through bases in `psd-tools` (§3.5, §3.6); our adjustments against Photoshop's own pictures (§3.7); which kinds of layers, masks and compression Photoshop's 648 files hold (6930 channels in PackBits, 3885 raw, 382 ZIP with prediction; 27 masks with density or feather; two unlinked ones, whose positions are absolute); the prototype's file in `psd-tools`, `ag-psd` and ImageMagick.
**Tried by `psd-tools`' authors against Photoshop, by us only against `psd-tools`**: the sixteen blend modes.
**To be tried in package 5** on the same files, and only decided here: colours of CMYK and 16 bit, indexed colour, profiles, plain colours of shapes in HSB and Lab, artboards.
**Rests on Adobe's description of the format, `ag-psd` and `psd-tools`**: that Photoshop opens our files without a message; that flag bit 0 of a mask means unlinked; that Photoshop ignores clipping on a group, which we never write; `CgEd` on Levels being kept when Photoshop saves; how a negative layer count is read.
**Read in their source, not tried**: what Krita and GIMP do with clipping and adjustment layers, and that Krita doesn't lay a file's picture over white.
**Rests on documentation of browsers**: `file_handlers` and `launch_handler` (Chromium on computers); that iOS greys out unknown types in `accept`, and allows a page 384 MB of canvases, refusing the next (when it collects those nobody uses isn't known, so nothing relies on it); that Chrome on Android shares only certain kinds of files, so *Share…* will mostly be missing there and *Download* is the way.
**Not known**: Photoshop's colour balance and its newer brightness curve to the last level.
Once somebody opens one of our files in Photoshop, "Rests on Adobe's description" is what to look at; `tests/fixtures/psd/everything.psd` (package 7) is made for that.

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

### 1. Openings that fit, and come back
*Files*: `storage-serialization.ts` (bounded and strict decoding, shared images, nothing left of a failed load), `canvas-helpers.ts` (`inflate`, `RangeError`), `mask-codec.ts` (the limit on tiles), `history-size.ts` (`openingBudget`), `engine/brush-presets.ts` (the ranges), `drawing-canvas.ts` (`whenShown`), `drawing-app.ts` (`_loadStored` with signal and progress, `_resetToFreshProject`, `createProject`, `_enterOrReturn`, `_freeLayers`, `_letGoOfDocument`, `_retryOpen` and its screen, with *New project* on the phone, the mark of an opening, a button in notices).
§3.1 from "Loading is bounded" on, but for the embedded case; of §3.2 the ranges of brushes and the limit on tiles. Nothing of files yet: this is for every project there is, and what the rest relies on.
*Tests*: Bounded decoding: never more than 256 MB under way, with masks of 16384² too; equal layers either way; the shared blank page inflated once, and not taken for one that has a pixel. A strict load throws for a layer without image, a lost block of a mask and a selection of another size, the ordinary one goes on as today. A mask of 1024² in tiles of 4096 is refused by the codec. With a limit on live canvases (a `getContext` that refuses, and counts every canvas until its size is 0, as if none were ever collected): two projects that fit only one at a time are switched between with their pixels and undo steps; ten switches in a row between projects that fit two at a time are refused nothing, with a new document and a picture opened in between; an opening cancelled after such a switch has the project of that switch back; a canvas refused although the budget had room for both, and the second start succeeds; a new page likewise by both rules, at the size asked for, and one that doesn't fit alone has the project before back, none new in the list and the notice (so the test of `project-tab-lock` that has it carry on blank changes); a load that fails or is cancelled at the decoder, at a canvas or between two layers leaves none of its canvases, and `_enterOrReturn` has the previous project back, which saves on; no save sees the page of one pixel; what fits beside each other isn't let go of; with no room for the way back either there is the screen with *Try again*, which then works, the list as it was and no new project; on a phone with that single project *New project* leads out of it, to one that saves. (So the `RangeError` line of `tests/history-load-drop.test.ts` changes, its stored history untouched as before, and CLAUDE.md's "work carries on in a new project" is then for other failures.) The mark: there until the picture of a drawing that isn't flat is whole, taken away by each way an opening ends, by `pagehide` and while the page is hidden; with it a start opens the next project, or a new one where there is no other, and not if another tab holds the lock; a deletion passes over it too. Brushes: a preset and a project's brush with a huge, a tiny, a negative and a non-numeric value in every field, each within its range afterwards; every preset there is, what the `.abr` tests import and the ends of every control are unchanged.
*Browser*: the trials of §3.1 with 384 MB; the renderer killed while a project opens, and while its picture is made, then a new start; opening and switching between projects of eight layers of 4096²: not slower than before, and the longest task.

### 2. The Ketchup file and the host's API
*Files*: `utils/project-contents.ts`, `utils/slices.ts`, `files/ketchup-file.ts`, `files/normalize-state.ts`, `files/file-problem.ts`, `files/sniff.ts` (`pictureSize`, for stamps and `openImage`), `storage/types.ts` and the two backends (`addProject`), `engine/mask.ts` (`greyMask`), `engine/brush-library.ts` (`addMissing`), `drawing-canvas.ts` (`committedLayers`), `drawing-app.ts` (`_storeAndEnter`, `_liveContents`, blobs for the way back when embedded, `newProjectState`, `exportProject`, `openProject`), `index.ts`.
The rest of §3.1, §3.2 with the brush of a project, §3.9 but for PSD. No controls yet; the API is how it is used and tried.
*Tests*: a project with everything (groups, clipped runs, masks on a layer, a group and an adjustment, each adjustment, an unknown one, a `psd:` one with its block, every mode, locks, a selection with soft edges, symmetry, stamps, a brush with a sampled tip and an imported pattern, patches, old PNG layers, one of another size than the page, layers sharing a blob, names of 4000 characters and with control characters) written, opened and written again: equal records and equal bytes of every blob; `mapBlobRefs` and `stateBlobRefs` name the same; a new field of the state record fails a test; a file with a float, an open slider step and typed text in the works; a layer changed while `_liveContents` runs. Reading: cut at every boundary and at 200 random places, 2000 files with random bytes changed, each opens or ends in a `FileProblem`, never in another error, with nothing allocated beyond the limits (count what `inflate` and `createCanvas` are asked for); sizes that disagree between record and blob; one blob named by thousands of blocks, 100,000 patches of a whole page, adjustments alone whose masks go over the budget; a tip of 8192, two tips in a project, a built-in pattern's id; a colour that is an address; version 2; `needs` unknown, essential or not, with a million lines and with a megabyte in one; 64 MB of empty objects, and an unknown field nested 5000 deep, refused without a call of `JSON.parse`, while brackets, commas and quotes in names count for nothing. Damage to each kind of part (a layer, a patch, a block of a mask, the selection, a stamp, the tip) is found by `checkContents` with nothing stored, named, and gone after `withoutParts`, with a clipped run still on its blank base. `addProject`: quota at the nth blob, a transaction aborted, by the signal too, a backend without it failing at each step: nothing is left. An opening that fails or is cancelled leaves list and brush library as before; one that succeeds is first in the list by date; a brush is added once, and not again by the same file. Ids that are numbers, empty, a megabyte long or on two layers, while a pattern's of 100 characters, as an import makes it, and a tip's of 128 stay; dates that are text, negative, 1e300 or of 2099: the project is listed, formatted and in its place afterwards. Embedded with a limit on live canvases: a document that fits only alone by `openProject`, `newDocument` and `openImage`, several in a row, and the way back with pixels, undo, redo and marks. `exportProject` has a thumbnail of the whole page, with a float in it, whatever the view, and none is no failure. Host API: order in the queue, `modified`, `markSaved`, stamps, the whole page in view, nothing asked, rejects without a change. Two tabs (`project-tab-lock`): a stored copy of a project another tab holds.
*Browser*: from the console, a 4096² project of ten layers out and in; memory of the tab while writing (no growth), the time of both, and no task over 50 ms in the check; the same project between the app and an embedded page of the library build.

### 3. Saving a copy, opening, dropping
*Files*: `save-file-dialog.ts`, `open-file-dialog.ts` (reading, question, failure), `files/sniff.ts` (kinds), `files/open-file.ts`, `utils/download.ts` (out of `export-dialog.ts`), `tool-settings.ts`, `layers-panel.ts`, `app-toolbar.ts`, `tool-icons.ts`, `drawing-context.ts`, `drawing-app.ts` (keys, window drop, banner, stranded screen, the phone's commands on the read-only screens), `drawing-canvas.ts` (`dropPicture`), `vite.config.ts`, `main.ts`.
§1.1, §1.2 without PSD (a PSD says "can't open this kind of file" until package 6), §1.6, §2.1 to §2.3, §2.5, §2.6; *Save what can be read*; deleting on the phone; `maxlength` on both rename fields.
*Tests*: names that are free; each row of §1.2's table by picking and by dropping on the canvas, a panel and the toolbar; a PSD named `.png` and typed as a picture isn't taken for one; an SVG as Inkscape writes it, and a picture of a kind `sniff.ts` doesn't know, open and drop as pictures; a PNG, a JPEG with 60 KB of EXIF before its size, a GIF and an AVIF of 23,000 a side are refused with `createImageBitmap` never called; a drop in Child Mode, read-only, switching, embedded; while another tab's save is waited for, on desktop and phone: a new project, a file and a copy, the dialog and the reading going on when the project comes in meanwhile (the dialog closing with a switch begun later, as one does that was open before), and a file that fails leading back to it; both keys from a text field, held, in a read-only tab, and kept from the browser with nothing coming of them in a dialog, in Child Mode and while switching (the line of `tests/export-dialog.test.ts` that has `Ctrl+Shift+S` left alone changes; the one of `tests/embedded-host-api.test.ts` that has it ignored stays); the dialogs dismissed by a hand-over, a switch, a deleted project; the dialog staying through its own opening; cancel at each stage, in the load too, leaves list and storage alone; on a phone with a single project: the one there isn't memory for copied to a file, and a file opened, from that screen and in a tab that is read-only for another, but neither in Child Mode; a project deleted from the phone's list, the open one too; the notice for a brush that was added; the menu's commands stay in view with 40 projects; a copy from the banner while every save fails holds the last stroke; the launch queue before and after storage is ready.
*Browser*: at 1280 × 800, 1024 × 768, 390 × 844 and 844 × 390, by mouse, keyboard alone and touch; the row's three buttons and a long name; the phone's read-only screen with 1 and 40 projects; a 400 MB file opened and cancelled; the installed app's manifest accepted by Chromium (`Page.getAppManifest` without errors).

### 4. Backup and restore
*Files*: `ketchup-file.ts` (several projects, the library), `save-file-dialog.ts`, `open-file-dialog.ts` (the list, what was restored), `engine/brush-library.ts` (`addMissing` in batches, all masks for a backup), menus.
§1.3, §3.3, the library's limits of §3.2.
*Tests*: 12 projects and a library out and into an empty browser: equal records, ids, dates, brushes that paint the same, masks and patterns byte for byte, thumbnails made anew equal to the old; a damaged project among them, restored without the part and named; patterns beyond 256 MB left out and named; into one that has them all; into one with some changed; the same file twice; storage full after the third; a project unreadable at backup; 1001 projects, and fewer with more than 2 million values, of which the oldest are left out and named; a brush whose tip or pattern is missing; a tab that has a project of the backup open.
*Browser*: 100 projects, 1 GB: time until the size shows (under 2 s), memory, the list scrolling with thumbnails; restore and cancel in the middle; the list with a keyboard and a screen reader's names (accessibility tree).

### 5. Reading PSD
*Files*: `engine/adobe/` (moved), `engine/psd/` but for writing, `engine/mask-ops.ts` (the sweep), `engine/adjustments.ts` (`lightnessFirst`, `psd:` names), `layers-panel.ts`/`layer-row.ts` (its label), `tests/psd-writer.ts` (a writer that can make every oddity), `ag-psd` as `devDependency`, about eight files of Photoshop's (each under 200 KB, from `psd-tools`, MIT, with its licence) in `tests/fixtures/psd/`.
§3.5, §3.7 as a function from file to `PsdPlan`; nothing in the app calls it yet but the new order of lightness.
*Tests*: every row of the mapping by a file made for it, checked on layers and notes; the files of `ag-psd`'s own writer; each compression, depth and colour kind; PSB lengths; every adjustment kind and its numbers; old drawings with hue and saturation look as before, also after their sliders are moved, new ones and reset ones have the new order, an untouched old one is neutral; reduction by 2 and 3 with soft edges and masks; sharing the blank page through saves, an edit, a deletion of the project; the fixtures' pictures against their composites within the thresholds; the flag on a group taken as clipped; shapes: one with pixels keeps them; without, a plain one, one with a hole, each way of combining, first and later, one in 32 bit in its right colour, one with a stroke, a stroke alone, a gradient, one without paths as a fill, a vector mask with nothing rendered, an outline over the limits; `rasterise` gives what it gave; the file's own picture by `flat()`: an opaque one equal byte for byte; a see-through one with a black shadow at half opacity, laid on white equal within 1 level, its shadow black and `saved()` the same picture; one that isn't over white as it is; one with a saved selection opaque; a spot colour named; each mark of transparency, in 16 and 32 bit too; masks counted in the size; `certain` from the structure alone for each reason; cut and changed files as in package 2; an endless PackBits run, a million records, a rectangle of 2³¹, a ZIP that grows; cancelling.
*Browser*: a script outside the repository runs the whole corpus (path as an argument): none throws, how many match their composite, and every one that doesn't has a note; 4096² of eight layers: time, longest task under 50 ms, memory under 300 MB.

### 6. Opening a PSD
*Files*: `open-file-dialog.ts` (the report), `files/open-file.ts`, `drawing-app.ts` (`openProject` with a PSD), `sniff.ts`.
§1.4, §2.4, the choice, reduced sizes and the way back to a smaller one, the notice, the host's `notes`.
*Tests*: a file without loss opens with no dialog; each reason brings it, and one that the structure gives before any layer is read; *Open* before, during and after the reading, *As one picture* and *Cancel* ending it; a damaged layer, and pictures that differ without a reason, found after *Open* was pressed, each bringing the report back, and the project opening when it is pressed again; the caption; the lists' order, folding and wording for one and many layers; *As one picture* of a see-through file keeps its transparency; a file without a picture opens at once if nothing is lost, else with ours alone in the report, and `'flat'` rejects; too large by layers, by masks and by a side, and only for this device; a canvas that can't be had offers the next size; *What differs* after opening, with the pictures and the caption, until the notice goes; dismissing; focus and radio keys.
*Browser*: ten of the corpus on desktop and phone, pictures beside each other; the report at 390 × 844 and 844 × 390 with 30 notes, and how soon it is there for thirty layers of 4096²; painting, saving, reloading an imported file; double-click of a PSD through the launch queue.

### 7. Writing PSD, and the whole of it
*Files*: `engine/psd/write.ts`, `icc.ts`, `psdNotes`; `utils/export-image.ts` (`EXPORT_FORMATS`, a job that isn't `encodeImage`), `export-dialog.ts` (the card below the other three over the full width, what is hidden, notes, the link), `drawing-app.ts` (`ExportSource.psd(signal)`, `exportImage`); `README.md` (sections "Files", "Exporting", "Install", "Embedding") and `CLAUDE.md` gone through as a whole, `docs/performance/profile.js` (a group `files`), and the results as §3.13 of this document.
§1.5, §3.6, the way back of §3.7. Two passes over a layer's rows are to be avoided: the prototype's 0.3 s a layer should come down to 0.2.
*Tests*: random stacks (seeded, as `tests/stack-session.test.ts` makes them) written and read by our reader: equal layers, structure (but for §3.6's clipped groups and §3.5's passed-through bases), masks and settings, equal pixels where alpha isn't 0, and the picture of what is read equal to the drawing's within 2; read by `ag-psd`: equal structure; its composite equals `exportImage` over white, and `flat()` gives the see-through one within 1; clipped groups of both kinds, hidden, nested and empty, with a mask that is off and with hidden layers in them, with their notes, and no group with the flag in any file; a `psd:` block comes back byte for byte; brightness and contrast come back as numbers, and as Levels once the Levels are changed; names in Greek, Japanese and emoji; an empty layer, an empty group, a blank document; a float and an open slider; the remembered format, Enter, Child Mode's button still a PNG, embedded; the size shown is the file's; closing in the middle, or another format, ends the job.
*Browser*: `everything.psd`, with clipped groups of both kinds, through `psd-tools` (in its Photoshop mode) and ImageMagick against our export (within 2 where they draw all that is in it); the dialog at 1280 × 800, 390 × 844 and 667 × 375; 4096² of eight layers: size, time, no task over 50 ms.
*The whole of it, last*: a drawing made by hand with everything, taken from desktop to phone and back as a file, to a PSD and back, embedded, restored from a backup in an empty browser; Firefox and WebKit by Playwright where they run here (reading a file, IndexedDB with slices of a file, the picker without `accept`); `tests/fixtures/version-1.ketchup`, a stored file which every later build must open. Sizes of the bundles against §3.4; plain drawings' profile against the build before.
