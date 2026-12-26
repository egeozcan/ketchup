import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_DOCUMENT_SIDE, allocateLayerCanvas, anchorOffset, canAllocateCanvas, documentSizeError, flipImageData,
  placeImageData, rotateImageData, scaleImageDataPixelated, scaleSteps, sideError, transformPoint, untransformPoint,
  type Anchor, type DocumentTransform,
} from '../src/utils/document-transform.ts';
import { DrawingApp } from '../src/components/drawing-app.ts';
import { DrawingCanvas } from '../src/components/drawing-canvas.ts';
import type { HistoryEntry, PixelLayer } from '../src/types.ts';
import { remakeLayers } from '../src/utils/layer-ops.ts';
import { minZoom } from '../src/utils/zoom.ts';
import { deserializeHistoryEntry, serializeHistoryEntry } from '../src/utils/storage-serialization.ts';
import { attachCanvasElements, makeAppCanvasStub, makeLayer, makeState } from './helpers.ts';
import { uprightView } from '../src/utils/view.ts';

/** An image whose every pixel is its own number (as a 32-bit value, alpha included). */
function numbered(width: number, height: number, from = 1): ImageData {
  const image = new ImageData(width, height);
  words(image).forEach((_, i, all) => { all[i] = from + i; });
  return image;
}
const words = (d: ImageData) => new Uint32Array(d.data.buffer, d.data.byteOffset, d.width * d.height);
const rows = (d: ImageData) => Array.from({ length: d.height }, (_, y) => [...words(d).subarray(y * d.width, (y + 1) * d.width)]);
const WHITE = 0xffffffff;

describe('rotating and flipping pixels', () => {
  it('moves every pixel to its place', () => {
    const image = numbered(3, 2); // 1 2 3 / 4 5 6
    expect(rows(rotateImageData(image, true))).toEqual([[4, 1], [5, 2], [6, 3]]);
    expect(rows(rotateImageData(image, false))).toEqual([[3, 6], [2, 5], [1, 4]]);
    expect(rows(flipImageData(image, 'horizontal'))).toEqual([[3, 2, 1], [6, 5, 4]]);
    expect(rows(flipImageData(image, 'vertical'))).toEqual([[4, 5, 6], [1, 2, 3]]);
  });

  it('comes back to the very same pixels after four turns or two flips, past the block size too', () => {
    const image = numbered(150, 67);
    for (const clockwise of [true, false]) {
      let turned = image;
      for (let i = 0; i < 4; i++) turned = rotateImageData(turned, clockwise);
      expect([turned.width, turned.height]).toEqual([150, 67]);
      expect(turned.data).toEqual(image.data);
    }
    expect(rotateImageData(rotateImageData(image, true), false).data).toEqual(image.data);
    for (const axis of ['horizontal', 'vertical'] as const) {
      expect(flipImageData(flipImageData(image, axis), axis).data).toEqual(image.data);
    }
    // Half a turn is both flips.
    expect(rotateImageData(rotateImageData(image, true), true).data)
      .toEqual(flipImageData(flipImageData(image, 'horizontal'), 'vertical').data);
  });
});

describe('placing the drawing on another canvas', () => {
  it.each([0, 1, 2].flatMap(row => [0, 1, 2].map(col => ({ col, row }) as Anchor)))(
    'keeps to its anchor (col $col, row $row) as the canvas grows and shrinks', anchor => {
      const x = [0, 2, 4][anchor.col], y = [0, 1, 2][anchor.row];
      expect(anchorOffset(anchor, 3, 2, 7, 4)).toEqual({ x, y });
      const grown = placeImageData(numbered(3, 2), 7, 4, x, y, 'transparent');
      expect(rows(grown).map(r => r.slice(x, x + 3)).slice(y, y + 2)).toEqual([[1, 2, 3], [4, 5, 6]]);
      expect(words(grown).reduce((n, v) => n + v, 0)).toBe(21);
      // Back again, exactly.
      const back = anchorOffset(anchor, 7, 4, 3, 2);
      expect(rows(placeImageData(grown, 3, 2, back.x, back.y, 'transparent'))).toEqual([[1, 2, 3], [4, 5, 6]]);
    });

  it('puts an odd pixel right and below either way, so growing and shrinking by one cancel out', () => {
    const center: Anchor = { col: 1, row: 1 };
    expect(anchorOffset(center, 10, 10, 13, 11)).toEqual({ x: 1, y: 0 });
    expect(anchorOffset(center, 13, 11, 10, 10)).toEqual({ x: -1, y: 0 });
  });

  it('fills only what is added with white, leaving transparent pixels of the drawing as they are', () => {
    const image = numbered(2, 1);
    words(image)[1] = 0;
    expect(rows(placeImageData(image, 4, 2, 1, 0, 'white'))).toEqual([[WHITE, 1, 0, WHITE], [WHITE, WHITE, WHITE, WHITE]]);
    // Cut on one side, added on the other.
    expect(rows(placeImageData(numbered(3, 1), 2, 2, -1, 0, 'white'))).toEqual([[2, 3], [WHITE, WHITE]]);
  });
});

describe('scaling', () => {
  it('repeats whole pixels when pixelated, and halving undoes doubling', () => {
    const image = numbered(2, 2);
    const doubled = scaleImageDataPixelated(image, 4, 4);
    expect(rows(doubled)).toEqual([[1, 1, 2, 2], [1, 1, 2, 2], [3, 3, 4, 4], [3, 3, 4, 4]]);
    expect(scaleImageDataPixelated(doubled, 2, 2).data).toEqual(image.data);
    expect(rows(scaleImageDataPixelated(numbered(5, 1), 1, 1))).toEqual([[3]]);
  });

  it('shrinks smoothly by at most half at a time', () => {
    expect(scaleSteps(800, 600, 100, 75)).toEqual([[400, 300], [200, 150], [100, 75]]);
    expect(scaleSteps(800, 600, 300, 600)).toEqual([[400, 600], [300, 600]]);
    expect(scaleSteps(800, 600, 1600, 1200)).toEqual([[1600, 1200]]);
    expect(scaleSteps(1001, 10, 3, 10).at(-1)).toEqual([3, 10]);
  });
});

describe('sizes', () => {
  it('says what is wrong with a typed side', () => {
    expect(sideError('Width', '')).toMatch(/Enter a width/);
    expect(sideError('Width', '0')).toMatch(/at least 1/);
    for (const bad of ['-3', '1.5', 'x']) expect(sideError('Height', bad)).toMatch(/whole number/);
    expect(sideError('Height', '16385')).toBe('Height can be at most 16384 pixels.');
    expect(sideError('Height', '99999999999')).toMatch(/at most/);
    expect(sideError('Width', ' 16384 ')).toBeNull();
  });

  it('refuses growth past what all layers may hold, but not a document already past it shrinking', () => {
    const now = { width: 800, height: 600 };
    expect(documentSizeError(MAX_DOCUMENT_SIDE, MAX_DOCUMENT_SIDE, 1, now)).toBeNull();
    expect(documentSizeError(MAX_DOCUMENT_SIDE, MAX_DOCUMENT_SIDE, 2, now)).toMatch(/2 layers/);
    expect(documentSizeError(10000, 10000, 9, { width: 12000, height: 12000 })).toBeNull();
  });
});

/** Canvases that keep the pixels put on them; `limit` is the largest area that can be had. */
function pixelCanvases(limit = Infinity) {
  const store = new WeakMap<HTMLCanvasElement, ImageData>();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    const canvas = this;
    if (canvas.width * canvas.height > limit) return null;
    const image = () => {
      let held = store.get(canvas);
      if (!held || held.width !== canvas.width || held.height !== canvas.height) {
        held = new ImageData(canvas.width, canvas.height);
        store.set(canvas, held);
      }
      return held;
    };
    return new Proxy({} as any, {
      get: (_, key) => {
        if (key === 'getImageData') return (x: number, y: number, w: number, h: number) => placeImageData(image(), w, h, -x, -y, 'transparent');
        if (key === 'putImageData') return (src: ImageData, x: number, y: number) => {
          const to = image();
          for (let r = 0; r < src.height; r++) words(to).set(words(src).subarray(r * src.width, (r + 1) * src.width), (y + r) * to.width + x);
        };
        if (key === 'clearRect') return (x: number, y: number, w: number, h: number) => {
          for (let r = y; r < y + h; r++) words(image()).fill(0, r * canvas.width + x, r * canvas.width + x + w);
        };
        return () => {};
      },
      set: () => true,
    });
  } as any);
}

describe('changing the whole document', () => {
  beforeEach(() => pixelCanvases());
  afterEach(() => vi.restoreAllMocks());

  function layer(id: string, image: ImageData, more: Partial<PixelLayer> = {}): PixelLayer {
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    canvas.getContext('2d')!.putImageData(image, 0, 0);
    return { id, name: id, visible: true, opacity: 1, blendMode: 'normal', alphaLocked: false, canvas, ...more };
  }
  const read = (l: PixelLayer) => l.canvas.getContext('2d')!.getImageData(0, 0, l.canvas.width, l.canvas.height);

  function appWith(layers: PixelLayer[]) {
    const app = new DrawingApp();
    const entries: HistoryEntry[] = [];
    const stub = makeAppCanvasStub({ pushLayerOperation: vi.fn((e: HistoryEntry) => { entries.push(e); }) });
    Object.defineProperty(app, 'canvas', { configurable: true, value: stub });
    const { width, height } = layers[0].canvas;
    (app as any)._state = makeState({ layers, documentWidth: width, documentHeight: height, activeLayerId: layers.at(-1)!.id });
    return { app: app as any, stub, entries };
  }
  const three = () => [
    layer('bottom', numbered(3, 2)),
    layer('hidden', numbered(3, 2, 100), { visible: false }),
    layer('locked', numbered(3, 2, 200), { alphaLocked: true, opacity: 0.5, blendMode: 'multiply' }),
  ];

  it('turns every layer, hidden and locked ones too, as one undo step that undoes and redoes exactly', () => {
    const { app, stub, entries } = appWith(three());
    app._buildContextValue().imageCommand('rotate-right');
    expect(stub.finishWork).toHaveBeenCalledTimes(1);
    expect([app._state.documentWidth, app._state.documentHeight]).toEqual([2, 3]);
    expect(app._state.layers.map((l: PixelLayer) => rows(read(l)))).toEqual([
      [[4, 1], [5, 2], [6, 3]], [[103, 100], [104, 101], [105, 102]], [[203, 200], [204, 201], [205, 202]],
    ]);
    expect(app._state.layers.map((l: PixelLayer) => [l.visible, l.alphaLocked, l.opacity, l.blendMode]))
      .toEqual([[true, false, 1, 'normal'], [false, false, 1, 'normal'], [true, true, 0.5, 'multiply']]);
    expect(entries).toHaveLength(1);
    const entry = entries[0] as Extract<HistoryEntry, { type: 'crop' }>;
    expect([entry.type, entry.beforeWidth, entry.beforeHeight, entry.afterWidth, entry.afterHeight]).toEqual(['crop', 3, 2, 2, 3]);

    const restore = (side: 'before' | 'after', width: number, height: number) => app._onLayerUndo(new CustomEvent('layer-undo', {
      detail: { action: 'crop-restore', layers: remakeLayers([entry], side, app._state.layers).get(entry), width, height },
    }));
    restore('before', 3, 2);
    expect(app._state.documentWidth).toBe(3);
    expect(app._state.layers.map((l: PixelLayer) => read(l).data)).toEqual(three().map(l => read(l).data));
    restore('after', 2, 3);
    expect(rows(read(app._state.layers[0]))).toEqual([[4, 1], [5, 2], [6, 3]]);
  });

  it.each<[string, DocumentTransform, { x: number; y: number }]>([
    ['rotate right', { type: 'rotate', clockwise: true }, { x: 0.5, y: 1 }],
    ['rotate left', { type: 'rotate', clockwise: false }, { x: 1.5, y: 2 }],
    ['flip horizontally', { type: 'flip', axis: 'horizontal' }, { x: 2, y: 1.5 }],
    ['flip vertically', { type: 'flip', axis: 'vertical' }, { x: 1, y: 0.5 }],
    ['resize canvas', { type: 'canvas', width: 9, height: 9, x: 4, y: 2, fill: 'white' }, { x: 5, y: 3.5 }],
    ['resize image', { type: 'scale', width: 6, height: 8, smooth: false }, { x: 2, y: 6 }],
  ])('takes a moved symmetry centre along: %s, its undo and its redo', (_, change, moved) => {
    const { app, entries } = appWith(three());
    const centre = { x: 1, y: 1.5 };
    app._state = { ...app._state, symmetry: { mode: 'four', slices: 6, mirrorSlices: true, centre } };
    expect(app._transformDocument(change)).toBeNull();
    expect(app._state.symmetry.centre).toEqual(moved);
    const entry = entries[0] as Extract<HistoryEntry, { type: 'crop' }>;
    const replay = (detail: object) => app._onLayerUndo(
      new CustomEvent('layer-undo', { detail: { action: 'crop-restore', layers: [], change: entry.change, ...detail } }));
    replay({ width: entry.beforeWidth, height: entry.beforeHeight, undone: true });
    expect(app._state.symmetry.centre).toEqual(centre);
    replay({ width: entry.afterWidth, height: entry.afterHeight });
    expect(app._state.symmetry.centre).toEqual(moved);
    expect(untransformPoint(transformPoint(centre, 3, 2, change), 3, 2, change)).toEqual(centre);
  });

  it('adds white to the bottom layer only', () => {
    const { app } = appWith(three());
    expect(app._transformDocument({ type: 'canvas', width: 4, height: 2, x: 1, y: 0, fill: 'white' })).toBeNull();
    expect(app._state.layers.map((l: PixelLayer) => rows(read(l)))).toEqual([
      [[WHITE, 1, 2, 3], [WHITE, 4, 5, 6]], [[0, 100, 101, 102], [0, 103, 104, 105]], [[0, 200, 201, 202], [0, 203, 204, 205]],
    ]);
  });

  it('refuses a size the browser cannot hold, changing nothing and saying so', () => {
    vi.restoreAllMocks();
    pixelCanvases(100);
    const { app, stub, entries } = appWith(three());
    const before = app._state;
    expect(canAllocateCanvas(10, 10)).toBe(true);
    expect(() => allocateLayerCanvas(20, 20)).toThrow(RangeError);
    const problem = app._transformDocument({ type: 'scale', width: 20, height: 20, smooth: false });
    expect(problem).toMatch(/20 \u00d7 20.*Nothing was changed/);
    expect(app._state).toBe(before);
    expect(stub.finishWork).not.toHaveBeenCalled();
    expect(entries).toEqual([]);
  });

  it.each(['_readOnly', '_handingOver', '_switching', '_replacing'])('does nothing while %s', flag => {
    const { app, entries } = appWith(three());
    app[flag] = true;
    const ctx = app._buildContextValue();
    expect(ctx.imageEditable).toBe(false);
    ctx.imageCommand('flip-vertical');
    expect(app._transformDocument({ type: 'rotate', clockwise: true })).not.toBeNull();
    expect(entries).toEqual([]);
  });

  it('frames the document as its size changes, on undo too, but not for a crop or a flip', async () => {
    const { app, stub } = appWith(three());
    const settled = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
    app._buildContextValue().imageCommand('flip-horizontal');
    await settled();
    expect(stub.frameDocument).not.toHaveBeenCalled();
    const undo = (keepView: boolean) => app._onLayerUndo(new CustomEvent('layer-undo', {
      detail: { action: 'crop-restore', layers: [], width: app._state.documentHeight, height: app._state.documentWidth, keepView },
    }));
    const frame = vi.spyOn(app, '_frameDocument').mockResolvedValue(undefined);
    undo(true);
    expect(frame).not.toHaveBeenCalled();
    undo(false);
    expect(frame).toHaveBeenCalledTimes(1);
  });
});

describe('the crop tool', () => {
  it('leaves the view where it is on undo and redo, also of a crop stored and loaded again', async () => {
    const layer = makeLayer(100, 80);
    const canvas = new DrawingCanvas() as any;
    canvas._ctx = { value: { state: makeState({ layers: [layer], activeLayerId: layer.id, documentWidth: 100, documentHeight: 80 }) } };
    attachCanvasElements(canvas, 100, 80);
    canvas.composite = canvas.requestUpdate = vi.fn();
    canvas._cropRect = { x: 10, y: 10, w: 50, h: 40 };
    canvas.commitCrop();
    const [entry] = canvas.getHistory();
    expect(entry).toMatchObject({ type: 'crop', keepView: true });

    const bare = { ...entry, beforeLayers: [], afterLayers: [] };
    const stored = await serializeHistoryEntry(bare, vi.fn() as any);
    const loaded = await deserializeHistoryEntry(stored as any, vi.fn() as any);
    const { keepView: _, ...resize } = bare;
    expect(await serializeHistoryEntry(resize, vi.fn() as any)).not.toHaveProperty('keepView');

    canvas.setHistory([loaded, resize], 1);
    const kept: unknown[] = [];
    canvas.addEventListener('layer-undo', (e: CustomEvent) => kept.push(e.detail.keepView));
    canvas.undo(); canvas.undo(); canvas.redo(); canvas.redo();
    expect(kept).toEqual([false, true, true, false]);
  });
});

describe('minZoom', () => {
  it('is 10%, or as low as showing the whole document takes', () => {
    expect(minZoom(1000, 800, 800, 600)).toBe(0.1);
    expect(minZoom(1000, 800, 8000, 100)).toBe(0.1);
    expect(minZoom(1000, 800, 10000, 9000)).toBeCloseTo(0.08);
    // A view not laid out yet.
    expect(minZoom(0, 0, 800, 600)).toBe(0.1);
  });

  it('never makes zooming out zoom in, in a view that was already lower', () => {
    const canvas = new DrawingCanvas() as any;
    attachCanvasElements(canvas, 1000, 800);
    Object.defineProperty(canvas, '_ctx', { value: { value: { state: makeState({ documentWidth: 8192, documentHeight: 8192 }) } } });
    Object.defineProperties(canvas, { _vw: { value: 1000 }, _vh: { value: 800 } });
    Object.assign(canvas, { _zoom: 0.05, composite() {}, scheduleComposite() {} });
    canvas.zoomOut();
    expect(canvas.getViewport().zoom).toBe(0.05);
    canvas.zoomIn();
    expect(canvas.getViewport().zoom).toBeGreaterThan(0.05);
    // A stored view lower than is allowed here keeps its middle.
    canvas._zoom = 1;
    canvas.setViewport({ zoom: 0.05, panX: 500 - 4096 * 0.05, panY: 400 - 4096 * 0.05 });
    const { zoom, panX, panY } = canvas.getViewport();
    expect([(500 - panX) / zoom, (400 - panY) / zoom].map(Math.round)).toEqual([4096, 4096]);
  });
});

describe('DrawingCanvas.frameDocument', () => {
  function framed(zoom: number, docW: number, docH: number) {
    const canvas = new DrawingCanvas() as any;
    attachCanvasElements(canvas, 1000, 1000);
    Object.defineProperty(canvas, '_ctx', { value: { value: { state: makeState({ documentWidth: docW, documentHeight: docH }) } } });
    Object.defineProperty(canvas, '_vw', { value: 1000 });
    Object.defineProperty(canvas, '_vh', { value: 1000 });
    canvas.composite = () => {};
    canvas._zoom = zoom;
    canvas._panX = canvas._panY = -500;
    canvas.frameDocument();
    return canvas.getViewport();
  }

  it('keeps the zoom where the document fits, and shows the whole of it otherwise', () => {
    expect(framed(1, 600, 800)).toEqual(uprightView(1, 200, 100));
    // Grown past the view; shrunk from a size that had to be zoomed out for.
    expect(framed(1, 2000, 1000).zoom).toBeCloseTo(0.45);
    expect(framed(0.2, 500, 500).zoom).toBe(1);
    // Pixel art stays enlarged.
    expect(framed(8, 64, 32).zoom).toBe(8);
    expect(framed(8, 180, 180).zoom).toBeCloseTo(5);
    // Below the usual lowest zoom of 10%, where the whole of it takes that.
    expect(framed(1, 16000, 9000).zoom).toBeCloseTo(0.05625);
  });
});
