import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DrawingApp } from '../src/components/drawing-app.ts';
import { DrawingCanvas } from '../src/components/drawing-canvas.ts';
import { MASK_TILE_BYTES, Mask } from '../src/engine/mask.ts';
import { ellipsePoints, rasterise, transformMask } from '../src/engine/mask-ops.ts';
import { StorageNetworkError } from '../src/storage/errors.ts';
import { MemoryBackend } from '../src/storage/memory/index.ts';
import { ProjectService } from '../src/storage/project-service.ts';
import { MockBackend } from '../src/storage/testing/mock-backend.ts';
import { stateBlobRefs, type BlobRef, type ProjectHistoryRecord, type ProjectStateRecord, type StorageBackend } from '../src/storage/types.ts';
import type { HistoryEntry, Layer } from '../src/types.ts';
import type { DocumentTransform } from '../src/utils/document-transform.ts';
import * as historySize from '../src/utils/history-size.ts';
import { attachCanvasElements, installStreams, makeLayer, makeState } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';

// The real app and the real canvas on 2D contexts that keep their pixels,
// saving to and loading from a real backend, neither attached to a page.

const W = 40, H = 20;

/** A soft-edged mask, so one with data of its own. */
const oval = (x: number, w = 10, width = W, height = H) => rasterise(width, height, ellipsePoints({ x, y: 2, w, h: 12 }), true);
const box = (x: number) => Mask.rect(W, H, { x, y: 2, w: 5, h: 5 });
const covers = (mask: Mask | null) => mask && [mask.width, mask.height, ...mask.read(0, 0, mask.width, mask.height)].join();

/** An editor with nothing open, on `backend`. */
function openEditor(backend: StorageBackend, layers = [makeLayer(W, H, { id: 'l1' })]) {
  const app = new DrawingApp() as any;
  const canvas = new DrawingCanvas();
  app._state = makeState({ layers, activeLayerId: layers[0].id, documentWidth: W, documentHeight: H });
  app._backend = backend;
  Object.defineProperty(app, 'canvas', { configurable: true, value: canvas });
  Object.defineProperty(app, 'updateComplete', { configurable: true, get: () => Promise.resolve(true) });
  Object.defineProperty(canvas, '_ctx', { value: { get value() { return { state: app._state }; } } });
  Object.defineProperties(canvas, { _vw: { value: W }, _vh: { value: H } });
  attachCanvasElements(canvas, W, H);
  (canvas as any).requestUpdate = vi.fn();
  canvas.addEventListener('history-change', e => app._onHistoryChange(e));
  canvas.addEventListener('selection-change', () => app._onSelectionChange());
  canvas.addEventListener('layer-undo', e => app._onLayerUndo(e));
  canvas.addEventListener('crop-commit', e => app._onCropCommit(e));

  const layer = (): Layer => app._state.layers[0];
  return {
    app, canvas,
    pixels: () => [...layer().canvas.getContext('2d')!.getImageData(0, 0, layer().canvas.width, layer().canvas.height).data].join(),
    types: () => canvas.getHistory().map(e => e.type),
    selected: () => covers(canvas.selection),
    /** Paints a pixel as a stroke would: an undoable patch. (Not opaque: those are stored as PNG where that is smaller, which nothing here can encode.) */
    draw(n: number) {
      (canvas as any)._captureBeforeDraw();
      layer().canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray([n, 0, 255, 200]), 1, 1), n % W, Math.floor(n / W));
      (canvas as any)._pushDrawHistory();
    },
    /** Saves as the autosave would; nothing if nothing is to be saved. */
    async save() {
      if (app._saveTimer) clearTimeout(app._saveTimer);
      app._saveTimer = null;
      await app._save(true);
      expect(app._saveFailed).toBe(false);
    },
  };
}

async function editor(backend: StorageBackend = new MockBackend()) {
  await backend.init();
  const project = await backend.projects.create({ name: 'P', thumbnailRef: null });
  const first = openEditor(backend);
  first.app._currentProject = project;
  /** Opens what is stored as a reload would. */
  const reload = async () => {
    const next = openEditor(backend);
    next.app._currentProject = project;
    const loaded = vi.spyOn(next.canvas, 'setHistory');
    await next.app._loadProject(project.id);
    expect(loaded).toHaveBeenCalledTimes(1);
    return next;
  };
  const state = async () => (await backend.state.get(project.id))!;
  const records = async () => (await backend.history.getEntries(project.id)).sort((a, b) => a.index - b.index);
  return { ...first, backend, project, reload, state, records };
}

const has = (backend: StorageBackend, ref: BlobRef) => backend.blobs.get(ref).then(() => true, () => false);
const blobCount = (backend: MockBackend) => (backend.blobs as any)._blobs.size as number;

beforeEach(() => {
  installStreams();
  installPixelCanvas();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('selecting as an undo step', () => {
  it('is undone and redone, and tells the app what is selected', async () => {
    const { app, canvas, selected } = await editor();
    const [a, b] = [oval(2), box(20)];
    canvas.setSelection(a);
    canvas.setSelection(b);
    expect(canvas.selection).toBe(b);
    expect(app._selection).toEqual({ bounds: { x: 20, y: 2, w: 5, h: 5 }, everything: false });
    canvas.undo();
    expect(canvas.selection).toBe(a);
    canvas.undo();
    expect(canvas.selection).toBeNull();
    expect(app._selection).toBeNull();
    expect(app._canUndo).toBe(false);
    canvas.redo();
    canvas.redo();
    expect(canvas.selection).toBe(b);
    canvas.setSelection(null);
    expect(selected()).toBeNull();
    canvas.undo();
    expect(canvas.selection).toBe(b);
    canvas.setSelection(Mask.rect(W, H, { x: 0, y: 0, w: W, h: H }));
    expect(app._selection).toEqual({ bounds: { x: 0, y: 0, w: W, h: H }, everything: true });
  });

  it('is none where nothing changes, and an empty mask is no selection', async () => {
    const { canvas, types } = await editor();
    const empty = Mask.tiles(W, H, [0]);
    canvas.setSelection(null);
    canvas.setSelection(empty);
    expect(types()).toEqual([]);
    const a = oval(2);
    canvas.setSelection(a);
    canvas.setSelection(a);
    expect(types()).toEqual(['selection']);
    canvas.setSelection(empty);
    expect(canvas.selection).toBeNull();
    expect(canvas.lastSelection).toBe(a);
    expect(types()).toEqual(['selection', 'selection']);
  });

  it('comes along with a step that changes the drawing too', async () => {
    const { canvas, draw, pixels } = await editor();
    const [a, b] = [oval(2), oval(20)];
    canvas.setSelection(a);
    draw(1);
    const [, patch] = canvas.getHistory();
    canvas.undo();
    const before = pixels();
    canvas.pushLayerOperation({ ...patch, selection: { before: a, after: b } });
    expect(canvas.selection).toBe(b);
    canvas.undo();
    expect(canvas.selection).toBe(a);
    expect(pixels()).toBe(before);
    canvas.redo();
    expect(canvas.selection).toBe(b);
    expect(pixels()).not.toBe(before);
    // A step without a part of its own leaves what is selected alone.
    draw(2);
    canvas.undo();
    expect(canvas.selection).toBe(b);
  });

  it('touches no layer: nothing is composited, and the save reads no layer and writes none', async () => {
    const { app, canvas, draw, save, state, records, backend } = await editor();
    draw(1);
    await save();
    const before = await state();
    const rev = canvas.getLayerRevision('l1');
    const composited = vi.fn();
    canvas.addEventListener('composited', composited);
    const [a, b] = [oval(2), oval(20)];
    canvas.setSelection(a);
    canvas.setSelection(b);
    canvas.undo();
    canvas.redo();
    canvas.undo();
    expect(composited).not.toHaveBeenCalled();
    expect(canvas.getLayerRevision('l1')).toBe(rev);
    // Not work that leaving the project would ask about, but saved all the same.
    expect(app._hasUnsavedWork()).toBe(false);
    expect(app._dirty).toBe(true);

    const read = vi.spyOn(app._state.layers[0].canvas.getContext('2d'), 'getImageData');
    const put = vi.spyOn(backend.blobs, 'put');
    await save();
    expect(read).not.toHaveBeenCalled();
    const after = await state();
    expect(after.layers).toEqual(before.layers);
    expect(await records()).toHaveLength(3);
    // The selection, and both sides of a step from one to another and of one from nothing.
    expect(put).toHaveBeenCalledTimes(1 + 2 + 1);

    // Nothing selected since: the next save keeps the stored one.
    put.mockClear();
    app._markDirty('setting');
    await save();
    expect(put).not.toHaveBeenCalled();
    expect((await state()).selection).toEqual(after.selection);
    expect(await has(backend, after.selection!.blobRef!)).toBe(true);
  });

  it('does not make the document modified, nor do its undo and its being trimmed', async () => {
    const { app, canvas, draw } = await editor();
    draw(1);
    app.markSaved();
    for (let i = 0; i < 60; i++) canvas.setSelection(i % 2 ? oval(2) : box(3));
    expect(app.modified).toBe(false);
    canvas.undo();
    expect(app.modified).toBe(false);
    for (let i = 0; i < 49; i++) canvas.undo();
    expect(app.modified).toBe(false);
    canvas.undo();
    expect(app.modified).toBe(true);
  });

  it('is modified no more once undone to a document saved before anything was drawn, whatever was selected since', async () => {
    const { app, canvas, draw } = await editor();
    app.markSaved();
    for (let i = 0; i < 60; i++) canvas.setSelection(i % 2 ? oval(2) : box(3));
    expect(canvas.getHistoryTrimmedCount()).toBe(0);
    draw(1);
    expect(app.modified).toBe(true);
    canvas.undo();
    expect(app.modified).toBe(false);
  });
});

describe('the limits of the undo stack', () => {
  it('holds 50 steps that change the drawing and 50 more that select, each making room among its own', async () => {
    const { app, canvas, draw, types, pixels } = await editor();
    const drawn = [pixels()];
    for (let i = 0; i < 50; i++) { draw(i); drawn.push(pixels()); }
    for (let i = 0; i < 60; i++) canvas.setSelection(i % 2 ? oval(2) : box(3));
    expect(types().filter(t => t === 'selection')).toHaveLength(50);
    expect(types().filter(t => t === 'patch')).toHaveLength(50);
    expect(canvas.getHistoryTrimmedCount()).toBe(0);
    // Every pixel is as it was, down to the very first and back.
    while (canvas.getHistoryIndex() >= 0) canvas.undo();
    expect(pixels()).toBe(drawn[0]);
    while (app._canRedo) canvas.redo();
    expect(pixels()).toBe(drawn[50]);
  });

  it('lets go of what was selected before the oldest step that changed the drawing', async () => {
    const { canvas, draw, types } = await editor();
    for (let i = 0; i < 50; i++) canvas.setSelection(i % 2 ? oval(2) : box(3));
    for (let i = 0; i < 60; i++) draw(i);
    expect(types()).toEqual(Array(50).fill('patch'));
    expect(canvas.getHistoryTrimmedCount()).toBe(10);
  });

  it('gives masks a quarter of the memory, and drops only steps that select for it, wherever they are', async () => {
    const { canvas, draw, types, pixels, selected } = await editor();
    vi.spyOn(historySize, 'historyByteBudget').mockReturnValue(4 * 3 * MASK_TILE_BYTES);
    const masks = [0, 4, 8, 12, 16, 20].map(x => oval(x));
    const drawn: string[] = [];
    for (let i = 0; i < 6; i++) {
      canvas.setSelection(masks[i]);
      draw(i);
      drawn.push(pixels());
    }
    // Two steps from one mask to the next hold three masks between them.
    expect(types()).toEqual(['patch', 'patch', 'patch', 'patch', 'selection', 'patch', 'selection', 'patch']);
    expect(canvas.getHistoryTrimmedCount()).toBe(0);
    // Across the gap: the pixels are exact, and each step kept knows what was selected.
    const undone: (string | null)[] = [];
    for (let i = 5; i >= 0; i--) {
      expect(pixels()).toBe(drawn[i]);
      while (canvas.getHistory()[canvas.getHistoryIndex()].type === 'selection') { canvas.undo(); undone.push(selected()); }
      canvas.undo();
    }
    expect(undone).toEqual([covers(masks[4]), covers(masks[3])]);
    for (let i = 0; i < 6; i++) {
      while (canvas.getHistory()[canvas.getHistoryIndex() + 1].type === 'selection') canvas.redo();
      canvas.redo();
      expect(pixels()).toBe(drawn[i]);
    }
    expect(canvas.selection).toBe(masks[5]);
  });

  it('counts the masks a step that changes the drawing carries among its pixels', async () => {
    const { canvas, draw, types } = await editor();
    vi.spyOn(historySize, 'historyByteBudget').mockReturnValue(2 * MASK_TILE_BYTES + 20);
    draw(1);
    const [patch] = canvas.getHistory();
    canvas.pushLayerOperation({ ...patch, selection: { before: null, after: oval(2) } });
    canvas.pushLayerOperation({ ...patch, selection: { before: oval(2), after: null } });
    expect(types()).toEqual(['patch', 'patch']);
    expect(canvas.getHistoryTrimmedCount()).toBe(1);
  });

  it('always keeps the newest step of either kind, too large for its limit or not', async () => {
    const { canvas, draw, types } = await editor();
    vi.spyOn(historySize, 'historyByteBudget').mockReturnValue(1);
    canvas.setSelection(oval(2));
    draw(1);
    canvas.setSelection(oval(9));
    expect(types()).toEqual(['patch', 'selection']);
    draw(2);
    expect(types()).toEqual(['selection', 'patch']);
  });
});

describe('Child Mode', () => {
  const setChild = (app: any, on: boolean) => { app._state = { ...app._state, childMode: on }; };

  it('steps past what only changed the selection, and redo leaves all as undo found it', async () => {
    const { app, canvas, draw, pixels } = await editor();
    const blank = pixels();
    const a = oval(2);
    canvas.setSelection(oval(5));
    draw(1);
    const one = pixels();
    canvas.setSelection(a);
    canvas.setSelection(null);
    canvas.setSelection(a);
    setChild(app, true);
    canvas.undo();
    expect(pixels()).toBe(blank);
    expect(canvas.getHistoryIndex()).toBe(0);
    // Only a selection left to undo: there is nothing to see in that.
    expect(app._canUndo).toBe(false);
    canvas.undo();
    expect(canvas.getHistoryIndex()).toBe(0);
    canvas.redo();
    expect(pixels()).toBe(one);
    expect(canvas.selection).toBe(a);
    expect(app._canRedo).toBe(false);
    setChild(app, false);
    canvas.undo();
    expect(canvas.selection).toBeNull();
  });

  it('says anew what Undo has to do on entering and leaving it', async () => {
    const { app, canvas } = await editor();
    canvas.setSelection(oval(5));
    expect(app._canUndo).toBe(true);
    const dirty = app._dirtyVersion;
    setChild(app, true);
    (canvas as any).willUpdate(new Map());
    expect(app._canUndo).toBe(false);
    setChild(app, false);
    (canvas as any).willUpdate(new Map());
    expect(app._canUndo).toBe(true);
    expect(app._dirtyVersion).toBe(dirty);
  });
});

describe('changing the whole image', () => {
  it.each<[string, DocumentTransform]>([
    ['turning', { type: 'rotate', clockwise: true }],
    ['flipping', { type: 'flip', axis: 'horizontal' }],
    ['resizing the canvas', { type: 'canvas', width: 30, height: 30, x: -5, y: 4, fill: 'white' }],
    ['scaling', { type: 'scale', width: 80, height: 40, smooth: false }],
  ])('takes the selection along: %s, its undo and its redo', async (_, change) => {
    const { app, canvas, selected } = await editor();
    const mask = oval(2);
    canvas.setSelection(mask);
    expect(app._transformDocument(change)).toBeNull();
    const moved = covers(transformMask(mask, change));
    expect(selected()).toBe(moved);
    expect(app._selection.bounds).toEqual(canvas.selection!.bounds);
    canvas.undo();
    expect(canvas.selection).toBe(mask);
    canvas.redo();
    expect(selected()).toBe(moved);
  });

  it('ends a selection nothing is left of, and undo brings it back', async () => {
    const { app, canvas } = await editor();
    const mask = oval(2);
    canvas.setSelection(mask);
    app._transformDocument({ type: 'canvas', width: 20, height: 20, x: -20, y: 0, fill: 'white' });
    expect(canvas.selection).toBeNull();
    canvas.undo();
    expect(canvas.selection).toBe(mask);
  });

  it('leaves the selection alone where the change fails', async () => {
    const { app, canvas, types } = await editor();
    const mask = oval(2);
    canvas.setSelection(mask);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(app, '_snapshotAllLayers').mockImplementation(() => { throw new RangeError('no memory'); });
    expect(app._transformDocument({ type: 'rotate', clockwise: true })).toMatch(/Nothing was changed/);
    expect(canvas.selection).toBe(mask);
    expect(types()).toEqual(['selection']);
  });

  it('is cut by the crop tool, and undo and redo of the crop take it along', async () => {
    const { app, canvas, selected } = await editor();
    const mask = oval(2, 20);
    canvas.setSelection(mask);
    (canvas as any)._cropRect = { x: 8, y: 0, w: 20, h: 10 };
    canvas.commitCrop();
    expect(app._state.documentWidth).toBe(20);
    const cut = covers(transformMask(mask, { type: 'canvas', width: 20, height: 10, x: -8, y: 0, fill: 'transparent' }));
    expect(selected()).toBe(cut);
    canvas.undo();
    expect(canvas.selection).toBe(mask);
    canvas.redo();
    expect(selected()).toBe(cut);
  });

  it('leaves none of another size after a crop that says nothing of the selection', async () => {
    const { canvas } = await editor();
    const small = oval(1, 10, 20, 20);
    // As stored by a build before selections, among steps of this one.
    const crop: HistoryEntry = {
      type: 'crop', beforeLayers: [], afterLayers: [], beforeWidth: W, beforeHeight: H, afterWidth: 20, afterHeight: 20,
    };
    const large = oval(2);
    canvas.setSelection(large);
    canvas.pushLayerOperation(crop);
    canvas.setHistory([
      { type: 'selection', selection: { before: null, after: large } }, crop,
      { type: 'selection', selection: { before: null, after: small } },
    ], 2, small);
    canvas.undo();
    expect(canvas.selection).toBeNull();
    canvas.redo();
    expect(canvas.selection).toBe(small);
    // Straight past it, as with the step after it gone.
    canvas.setHistory([{ type: 'selection', selection: { before: null, after: large } }, crop], 1, small);
    canvas.undo();
    expect(canvas.selection).toBeNull();
    canvas.undo();
    canvas.redo();
    expect(canvas.selection).toBe(large);
    canvas.redo();
    expect(canvas.selection).toBeNull();
  });
});

describe('storing selections', () => {
  it('come back with a reload, with both directions of history, shared masks one object again', async () => {
    const { app, canvas, draw, save, reload, records, state, pixels, types } = await editor();
    draw(1);
    const [a, b, c] = [oval(2), box(20), oval(25)];
    canvas.setSelection(a);
    canvas.setSelection(b);
    draw(2);
    canvas.setSelection(c);
    canvas.setSelection(a);
    canvas.undo();
    await save();
    const loaded = await reload();
    const now = loaded.canvas;
    expect(loaded.types()).toEqual(types());
    expect(now.getHistoryIndex()).toBe(canvas.getHistoryIndex());
    expect(loaded.selected()).toBe(covers(c));
    expect(loaded.app._selection).toEqual(app._selection);
    const masks = now.getHistory().flatMap(e => (e.selection ? [e.selection.before, e.selection.after] : []));
    // null-a, a-b, b-c, c-a: three masks, as before.
    expect(new Set(masks.filter(Boolean)).size).toBe(3);
    expect(masks[1]).toBe(masks[7]);
    expect(now.selection).toBe(masks[5]);

    const both = [canvas, now];
    const same = () => {
      expect(covers(now.selection)).toBe(covers(canvas.selection));
      expect(loaded.pixels()).toBe(pixels());
    };
    both.forEach(e => e.redo()); same();
    for (let i = 0; i < 6; i++) { both.forEach(e => e.undo()); same(); }
    for (let i = 0; i < 6; i++) { both.forEach(e => e.redo()); same(); }

    // The save after it finds everything stored.
    const kept = await records();
    const before = await state();
    while (loaded.canvas.selection !== masks[5]) loaded.canvas.undo();
    await loaded.save();
    expect(await records()).toEqual(kept);
    expect((await state()).selection).toEqual(before.selection);
  });

  it('keep exactly the steps the canvas held, and let go of the blobs of those that are gone', async () => {
    const backend = new MockBackend();
    const { canvas, draw, save, reload, records, state, types } = await editor(backend);
    vi.spyOn(historySize, 'historyByteBudget').mockReturnValue(4 * 3 * MASK_TILE_BYTES);
    const deleted = vi.spyOn(backend.blobs, 'deleteMany');
    for (let i = 0; i < 6; i++) { canvas.setSelection(oval(i * 4)); draw(i); await save(); }
    canvas.undo();
    canvas.undo();
    await save();
    const loaded = await reload();
    expect(loaded.types()).toEqual(types());
    expect(loaded.types()).toContain('selection');
    expect(loaded.canvas.getHistoryIndex()).toBe(canvas.getHistoryIndex());
    expect(loaded.app._savedHistory.size).toBe(canvas.getHistory().length);
    // Nothing is stored but what is still pointed at.
    expect(deleted).toHaveBeenCalled();
    expect(await new ProjectService(backend).collectGarbage()).toBe(0);
    // Nothing is stored but what is still pointed at.
    expect(deleted).toHaveBeenCalled();
    const service = new ProjectService(backend);
    const before = blobCount(backend);
    expect(await service.collectGarbage()).toBe(0);
    for (const ref of stateBlobRefs(await state())) expect(await has(backend, ref)).toBe(true);
    // And history is appended to, not rewritten.
    const kept = await records();
    loaded.draw(9);
    await loaded.save();
    expect((await records()).slice(0, -1)).toEqual(kept.slice(0, loaded.canvas.getHistoryIndex()));
  });

  it('are deleted with the project, and survive the sweep of unused blobs', async () => {
    const backend = new MockBackend();
    const { canvas, draw, save, state, records, project, reload } = await editor(backend);
    draw(1);
    canvas.setSelection(oval(2));
    canvas.setSelection(oval(9));
    const [patch] = canvas.getHistory();
    canvas.pushLayerOperation({ ...patch, selection: { before: canvas.selection, after: oval(20) } });
    await save();
    // Stored, each takes of the limits what it does here, so a reload drops none.
    const costs = (await records()).map(r => historySize.serializedHistoryCost(r.entry));
    canvas.getHistory().map(historySize.historyCost).forEach((live, i) => {
      expect({ ...costs[i], masks: [...costs[i].masks.values()] }).toEqual({ ...live, masks: [...live.masks.values()] });
    });
    const service = new ProjectService(backend);
    expect(await service.collectGarbage()).toBe(0);
    const loaded = await reload();
    expect(loaded.selected()).toBe(covers(canvas.selection));
    expect(loaded.types()).toEqual(['patch', 'selection', 'selection', 'patch']);
    expect(loaded.canvas.getHistory().at(-1)!.selection).toBeTruthy();
    const ref = (await state()).selection!.blobRef!;
    await service.deleteProject(project.id);
    expect(await has(backend, ref)).toBe(false);
    expect(blobCount(backend)).toBe(0);
  });

  it('a rectangle needs no blob', async () => {
    const { canvas, save, state, reload } = await editor();
    canvas.setSelection(box(7));
    await save();
    expect((await state()).selection).toEqual({ id: expect.any(String), width: W, height: H, bytes: MASK_TILE_BYTES, rect: { x: 7, y: 2, w: 5, h: 5 } });
    const loaded = await reload();
    expect(loaded.selected()).toBe(covers(box(7)));
    canvas.setSelection(null);
    await save();
    expect(await state()).not.toHaveProperty('selection');
    expect((await reload()).canvas.selection).toBeNull();
  });

  it('a project stored before selections loads, with nothing selected', async () => {
    const { app, canvas, draw, save, reload, state, records } = await editor();
    draw(1);
    app._transformDocument({ type: 'rotate', clockwise: true });
    draw(2);
    await save();
    expect(await state()).not.toHaveProperty('selection');
    // Version 9 knew no selection part of a crop.
    const old = (await records()).map(r => { const { selection: _, ...entry } = r.entry; return { ...r, entry } as ProjectHistoryRecord; });
    await (app._backend as StorageBackend).history.replaceAll(app._currentProject.id, old);
    const loaded = await reload();
    expect(loaded.types()).toEqual(['patch', 'crop', 'patch']);
    expect(loaded.canvas.selection).toBeNull();
    loaded.canvas.setSelection(Mask.rect(H, W, { x: 1, y: 1, w: 4, h: 4 }));
    for (let i = 0; i < 4; i++) { loaded.canvas.undo(); canvas.undo(); }
    expect(loaded.pixels()).toBe((canvas as any)._ctx.value.state.layers[0].canvas.getContext('2d').getImageData(0, 0, W, H).data.join());
    expect(loaded.canvas.selection).toBeNull();
  });

  it.each<[string, (stored: any) => unknown]>([
    ['not one at all', () => 7],
    ['without an id', s => ({ ...s, id: undefined })],
    ['without its blob', s => ({ ...s, blobRef: 'gone' })],
    ['of an impossible size', s => ({ ...s, width: -1 })],
    ['without data', ({ blobRef: _, ...s }) => s],
    ['of a size its blob is not', s => ({ ...s, width: W + 1 })],
  ])('a mask that is %s costs only itself', async (_, spoil) => {
    const { app, canvas, draw, save, reload, state, records, backend, pixels } = await editor();
    draw(1);
    const [patch] = canvas.getHistory();
    canvas.setSelection(oval(2));
    canvas.pushLayerOperation({ ...patch, x: 5, selection: { before: canvas.selection, after: oval(9) } } as HistoryEntry);
    draw(3);
    await save();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const damaged = (await records()).map(r => {
      const entry = structuredClone(r.entry);
      if (entry.selection) entry.selection.after = spoil(entry.selection.after) as any;
      return { ...r, entry };
    });
    await backend.history.replaceAll(app._currentProject.id, damaged);
    await backend.state.save({ ...await state(), selection: spoil((await state()).selection) } as ProjectStateRecord);
    const loaded = await reload();
    // The step that only selected is gone; the others are all there and undo exactly.
    expect(loaded.types()).toEqual(['patch', 'patch', 'patch']);
    expect(loaded.canvas.getHistoryIndex()).toBe(2);
    expect(loaded.canvas.getHistory()[1].selection).toBeUndefined();
    expect(loaded.canvas.selection).toBeNull();
    for (let i = 0; i < 3; i++) loaded.canvas.undo();
    for (let i = 0; i < 4; i++) canvas.undo();
    expect(loaded.pixels()).toBe(pixels());
    // The next save tidies up.
    loaded.app._markDirty('setting');
    await loaded.save();
    expect(await records()).toHaveLength(3);
    expect(await state()).not.toHaveProperty('selection');
  });

  it('a selection of another size than the document is dropped', async () => {
    const { canvas, save, reload, state, backend } = await editor();
    canvas.setSelection(box(7));
    await save();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await backend.state.save({ ...await state(), canvasWidth: W + 4 });
    expect((await reload()).canvas.selection).toBeNull();
  });

  it('a hiccup reading a mask of history fails the load rather than losing steps', async () => {
    const { canvas, draw, save, records, backend, project } = await editor();
    draw(1);
    canvas.setSelection(oval(2));
    await save();
    const { blobRef } = (await records())[1].entry.selection!.after!;
    const get = backend.blobs.get.bind(backend.blobs);
    vi.spyOn(backend.blobs, 'get').mockImplementation(ref => (
      ref === blobRef ? Promise.reject(new StorageNetworkError('offline')) : get(ref)));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const next = openEditor(backend);
    next.app._currentProject = project;
    const setHistory = vi.spyOn(next.canvas, 'setHistory');
    vi.spyOn(next.app, '_resetToFreshProject').mockResolvedValue(undefined);
    await next.app._loadProject(project.id);
    expect(setHistory).not.toHaveBeenCalled();
    expect(await records()).toHaveLength(2);
  });

  it('are kept in memory as in a database, and a backend that drops the field loses only them', async () => {
    const memory = await editor(new MemoryBackend());
    memory.app.embedded = false;
    const a = oval(2);
    memory.canvas.setSelection(a);
    memory.app._markDirty();
    await memory.save();
    expect((await memory.reload()).selected()).toBe(covers(a));

    const backend = new MockBackend();
    const save = backend.state.save.bind(backend.state);
    backend.state.save = ({ selection: _, ...state }: ProjectStateRecord) => save(state as ProjectStateRecord);
    const { app, canvas, draw, reload, save: saveNow } = await editor(backend);
    draw(1);
    canvas.setSelection(a);
    await saveNow();
    const blobs = blobCount(backend);
    // Its blob is replaced, not left behind by each save.
    app._markDirty('setting');
    await saveNow();
    expect(blobCount(backend)).toBe(blobs);
    const loaded = await reload();
    expect(loaded.canvas.selection).toBeNull();
    expect(loaded.types()).toEqual(['patch', 'selection']);
    loaded.canvas.undo();
    loaded.canvas.redo();
    expect(loaded.selected()).toBe(covers(a));
  });

  it('opening another document forgets the last selection', async () => {
    const { canvas, save, app, project } = await editor();
    canvas.setSelection(oval(2));
    canvas.setSelection(null);
    await save();
    expect(canvas.lastSelection).not.toBeNull();
    await app._loadProject(project.id);
    expect(canvas.lastSelection).toBeNull();
    expect(canvas.selection).toBeNull();
  });
});
