import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DrawingApp } from '../src/components/drawing-app.ts';
import { DrawingCanvas } from '../src/components/drawing-canvas.ts';
import { MockBackend } from '../src/storage/testing/mock-backend.ts';
import type { BlobStore, SerializedHistoryEntry, SerializedImageData } from '../src/storage/types.ts';
import type { HistoryEntry, PixelLayer } from '../src/types.ts';
import { TransformManager } from '../src/transform/transform-manager.ts';
import * as serialization from '../src/utils/storage-serialization.ts';
import { attachCanvasElements, makeLayer, makeState } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { uprightView } from '../src/utils/view.ts';

// A save with a live float stores it as its commit would leave things: merged
// into its layer, with the entry that commit pushes on top of history. These
// run the real canvas and save on a 2D context that keeps pixels (the canvas
// mock keeps none), for integer moves, which is all a moved float needs.

const W = 40;
const H = 20;

function rect(color: [number, number, number], w: number, h: number) {
  const img = new ImageData(w, h);
  for (let i = 0; i < w * h; i++) img.data.set([...color, 255], i * 4);
  return img;
}

/** Where on the layer the colour is: the opaque pixels' bounding box, and how many. */
function painted(layer: PixelLayer) {
  const { data } = layer.canvas.getContext('2d')!.getImageData(0, 0, W, H);
  let count = 0, minX = W, minY = H;
  for (let i = 0; i < W * H; i++) {
    if (!data[i * 4 + 3]) continue;
    count++;
    minX = Math.min(minX, i % W);
    minY = Math.min(minY, Math.floor(i / W));
  }
  return count ? { count, x: minX, y: minY } : { count: 0 };
}

function setupCanvas(layers: PixelLayer[]) {
  const canvas = new DrawingCanvas();
  const state = makeState({ layers, activeLayerId: layers[0].id, documentWidth: W, documentHeight: H });
  (canvas as any)._ctx = { value: { state } };
  attachCanvasElements(canvas, W, H);
  (canvas as any).composite = vi.fn();
  (canvas as any)._composite = vi.fn();
  (canvas as any).requestUpdate = vi.fn();
  return { canvas, state };
}

/** Records pixels in memory by blob ref, since jsdom can't encode them. */
function fakePixelStorage() {
  const pixels = new Map<string, ImageData>();
  const copy = (d: ImageData) => new ImageData(new Uint8ClampedArray(d.data), d.width, d.height);
  const put = async (d: ImageData, blobs: BlobStore): Promise<SerializedImageData> => {
    const blobRef = await blobs.put(new Blob(['px']));
    pixels.set(blobRef, copy(d));
    return { width: d.width, height: d.height, blobRef };
  };
  vi.spyOn(serialization, 'serializeLayerFromImageData').mockImplementation(async (meta, imageData, blobs) => {
    const { blobRef } = await put(imageData, blobs);
    return { id: meta.id, name: meta.name, visible: meta.visible, opacity: meta.opacity, blendMode: meta.blendMode ?? 'normal', imageBlobRef: blobRef };
  });
  const serializeHistory = vi.spyOn(serialization, 'serializeHistoryEntry').mockImplementation(async (entry, blobs) => {
    if (entry.type === 'patch') {
      return { ...entry, before: await put(entry.before, blobs), after: await put(entry.after, blobs) } as SerializedHistoryEntry;
    }
    if (entry.type === 'add-layer') {
      const { canvas: _c, imageData, ...meta } = entry.layer as any;
      return { ...entry, layer: { ...meta, imageData: await put(imageData, blobs) } } as SerializedHistoryEntry;
    }
    throw new Error(`not handled here: ${entry.type}`);
  });
  const read = (s: SerializedImageData) => copy(pixels.get(s.blobRef)!);
  const deserialize = (s: SerializedHistoryEntry): HistoryEntry => {
    if (s.type === 'patch') return { ...s, before: read(s.before), after: read(s.after) } as HistoryEntry;
    if (s.type === 'add-layer') return { ...s, layer: { ...s.layer, imageData: read(s.layer.imageData!) } } as HistoryEntry;
    throw new Error(`not handled here: ${s.type}`);
  };
  return { pixels, read, deserialize, serializeHistory };
}

async function setup() {
  installPixelCanvas();
  const storage = fakePixelStorage();
  const backend = new MockBackend();
  await backend.init();
  const project = await backend.projects.create({ name: 'P', thumbnailRef: null });
  const layer = makeLayer(W, H, { id: 'l1' });
  const { canvas, state } = setupCanvas([layer]);
  const app = new DrawingApp();
  (app as any)._state = state;
  (app as any)._currentProject = project;
  (app as any)._backend = backend;
  Object.defineProperty(app, 'canvas', { configurable: true, value: canvas });
  canvas.addEventListener('history-change', e => (app as any)._onHistoryChange(e));
  const save = async () => {
    if ((app as any)._saveTimer) clearTimeout((app as any)._saveTimer);
    (app as any)._saveTimer = null;
    (app as any)._dirty = true;
    (app as any)._dirtyVersion++;
    await (app as any)._save(true);
  };
  /** Opens what is stored on a fresh canvas, as a reload would. */
  const load = async () => {
    const stored = (await backend.state.get(project.id))!;
    const records = (await backend.history.getEntries(project.id)).sort((a, b) => a.index - b.index);
    const layers = stored.layers.map(sl => {
      const l = makeLayer(W, H, { id: sl.id, name: sl.name });
      l.canvas.getContext('2d')!.putImageData(storage.read({ width: W, height: H, blobRef: sl.imageBlobRef! }), 0, 0);
      return l;
    });
    const loaded = setupCanvas(layers);
    const history = records.map(r => storage.deserialize(r.entry));
    loaded.canvas.setHistory(history, stored.historyIndex);
    return { ...loaded, layers, history, historyIndex: stored.historyIndex };
  };
  /** Paints a block as a stroke would: an undoable patch. */
  const draw = (x: number, y: number, color: [number, number, number] = [255, 0, 0]) => {
    (canvas as any)._captureBeforeDraw();
    layer.canvas.getContext('2d')!.putImageData(rect(color, 4, 4), x, y);
    (canvas as any)._pushDrawHistory();
    (app as any)._markDirty();
  };
  return { app, backend, project, canvas, state, layer, storage, save, load, draw };
}

describe('saving a live float', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('stores a moved lifted float with the entry its commit pushes, so undo and redo after a reload are right', async () => {
    const { canvas, layer, save, load, draw } = await setup();
    draw(2, 2);
    canvas.enterTransformMode();
    canvas.setTransformValue('x', 20);
    await save();
    // Still floating here, untouched by the save.
    expect(painted(layer).count).toBe(0);

    const reloaded = await load();
    const l = reloaded.layers[0];
    expect(reloaded.history).toHaveLength(2);
    expect(reloaded.historyIndex).toBe(1);
    expect(painted(l)).toEqual({ count: 16, x: 20, y: 2 });
    reloaded.canvas.undo();
    expect(painted(l)).toEqual({ count: 16, x: 2, y: 2 });
    reloaded.canvas.undo();
    expect(painted(l)).toEqual({ count: 0 });
    reloaded.canvas.redo();
    reloaded.canvas.redo();
    // One copy, where it was moved to.
    expect(painted(l)).toEqual({ count: 16, x: 20, y: 2 });
  });

  it('stores an unmoved lift as no step at all', async () => {
    const { canvas, save, load, draw } = await setup();
    draw(2, 2);
    canvas.enterTransformMode();
    await save();
    const reloaded = await load();
    expect(reloaded.history).toHaveLength(1);
    expect(painted(reloaded.layers[0])).toEqual({ count: 16, x: 2, y: 2 });
  });

  it('stores a pasted float as its patch, dropping the redo entries its commit would end', async () => {
    const { canvas, save, load, draw } = await setup();
    draw(2, 2);
    draw(10, 10, [0, 0, 255]);
    canvas.undo();
    (canvas as any)._clipboard = rect([0, 255, 0], 4, 4);
    (canvas as any)._clipboardOrigin = { x: 30, y: 5 };
    canvas.pasteSelection();
    await save();

    const reloaded = await load();
    const l = reloaded.layers[0];
    expect(reloaded.history).toHaveLength(2);
    expect(painted(l).count).toBe(32);
    reloaded.canvas.undo();
    expect(painted(l)).toEqual({ count: 16, x: 2, y: 2 });
    reloaded.canvas.redo();
    expect(painted(l).count).toBe(32);
  });

  it('stores an image pasted onto a new layer after the add-layer entry', async () => {
    const { app, canvas, state, save, load, draw } = await setup();
    draw(2, 2);
    // As _handleExternalImage: a new layer (its add-layer entry), then the image floats on it.
    const added = makeLayer(W, H, { id: 'l2', name: 'Pasted' });
    state.layers.push(added);
    state.activeLayerId = 'l2';
    canvas.pushLayerOperation({
      type: 'add-layer', index: 1,
      layer: { id: 'l2', name: 'Pasted', visible: true, opacity: 1, blendMode: 'normal', alphaLocked: false, imageData: new ImageData(W, H) },
    });
    (canvas as any)._captureBeforeDraw();
    (canvas as any)._floatIsExternalImage = true;
    (canvas as any)._transformContentMode = 'inserted';
    (canvas as any)._transformManager = new TransformManager(
      rect([0, 255, 0], 6, 6), { x: 8, y: 8, w: 6, h: 6 }, (canvas as any).previewCanvas, uprightView(1, 0, 0),
    );
    (app as any)._markDirty();
    await save();

    const reloaded = await load();
    expect(reloaded.history.map(e => e.type)).toEqual(['patch', 'add-layer', 'patch']);
    expect(reloaded.historyIndex).toBe(2);
    const pasted = reloaded.layers.find(l => l.id === 'l2')!;
    expect(painted(pasted)).toEqual({ count: 36, x: 8, y: 8 });
    reloaded.state.activeLayerId = 'l2';
    reloaded.canvas.undo();
    expect(painted(pasted)).toEqual({ count: 0 });
  });

  it('commits a saved float as the stored entry: nothing more to store, and leaving needn\'t ask', async () => {
    const { app, canvas, layer, storage, save, load, draw } = await setup();
    draw(2, 2);
    canvas.enterTransformMode();
    canvas.setTransformValue('x', 20);
    await save();
    const storedTop = (app as any)._storedHistoryTop;

    canvas.commitTransform();
    expect(canvas.getHistory()[canvas.getHistoryIndex()]).toBe(storedTop);
    expect((app as any)._hasUnsavedWork()).toBe(false);
    expect(painted(layer)).toEqual({ count: 16, x: 20, y: 2 });

    storage.serializeHistory.mockClear();
    await save();
    expect(storage.serializeHistory).not.toHaveBeenCalled();
    const reloaded = await load();
    expect(reloaded.history).toHaveLength(2);
    reloaded.canvas.undo();
    expect(painted(reloaded.layers[0])).toEqual({ count: 16, x: 2, y: 2 });
  });

  it.each(['lifted', 'pasted'])('has the layer as it was stored, though this canvas would smooth what floats otherwise (%s)', async how => {
    const { canvas, layer, save, load, draw } = await setup(), pixels = (l: PixelLayer) => l.canvas.getContext('2d')!.getImageData(0, 0, W, H).data.join();
    draw(2, 2);
    if (how === 'lifted') canvas.enterTransformMode();
    else {
      (canvas as any)._clipboard = rect([0, 255, 0], 4, 4);
      (canvas as any)._clipboardOrigin = { x: 2, y: 5 };
      canvas.pasteSelection();
    }
    canvas.setTransformValue('x', 5);
    await save();
    const stored = pixels((await load()).layers[0]);
    // As a layer that was read often is drawn on by the processor, and a copy of it by the graphics card.
    const commit = TransformManager.prototype.commit;
    vi.spyOn(TransformManager.prototype, 'commit').mockImplementation(function (this: TransformManager, on: HTMLCanvasElement) {
      commit.call(this, on);
      on.getContext('2d')!.putImageData(rect([1, 2, 3], 1, 1), 6, 3);
    });
    canvas.commitTransform();
    expect(pixels(layer)).toBe(stored);
    canvas.undo();
    expect(painted(layer)).toEqual({ count: 16, x: 2, y: 2 });
    canvas.redo();
    expect(pixels(layer)).toBe(stored);
  });

  it('replaces the stored entry when the float is moved again before it is committed', async () => {
    const { app, canvas, save, load, draw } = await setup();
    draw(2, 2);
    canvas.enterTransformMode();
    canvas.setTransformValue('x', 20);
    await save();
    canvas.setTransformValue('x', 30);
    canvas.commitTransform();
    expect((app as any)._hasUnsavedWork()).toBe(true);
    await save();

    const reloaded = await load();
    const l = reloaded.layers[0];
    expect(reloaded.history).toHaveLength(2);
    expect(painted(l)).toEqual({ count: 16, x: 30, y: 2 });
    reloaded.canvas.undo();
    expect(painted(l)).toEqual({ count: 16, x: 2, y: 2 });
    reloaded.canvas.redo();
    expect(painted(l)).toEqual({ count: 16, x: 30, y: 2 });
  });

  it('drops the stored entry, and brings back the redo entries, when the float is cancelled after the save', async () => {
    const { canvas, save, load, draw } = await setup();
    draw(2, 2);
    draw(10, 10, [0, 0, 255]);
    canvas.undo();
    // Lift what is left (the red block) and move it; the blue block can still be redone.
    canvas.enterTransformMode();
    canvas.setTransformValue('x', 20);
    await save();
    let reloaded = await load();
    expect(reloaded.history).toHaveLength(2);
    expect(painted(reloaded.layers[0])).toEqual({ count: 16, x: 20, y: 2 });

    canvas.cancelTransform();
    await save();
    reloaded = await load();
    const l = reloaded.layers[0];
    expect(reloaded.history).toHaveLength(2);
    expect(reloaded.historyIndex).toBe(0);
    expect(painted(l)).toEqual({ count: 16, x: 2, y: 2 });
    reloaded.canvas.redo();
    expect(painted(l).count).toBe(32);
    reloaded.canvas.undo();
    reloaded.canvas.undo();
    expect(painted(l)).toEqual({ count: 0 });
  });
});
