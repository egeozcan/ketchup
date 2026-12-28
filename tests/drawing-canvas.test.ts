import { render } from 'lit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DrawingCanvas } from '../src/components/drawing-canvas.ts';
import {
  attachCanvasElements,
  makeCanvas,
  makeLayer,
  makeState,
  makeTransformManagerStub,
} from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';

function setupCanvas({
  width = 100,
  height = 100,
  stateOverrides = {},
}:
  {
    width?: number;
    height?: number;
    stateOverrides?: Record<string, unknown>;
  } = {}) {
  const canvas = new DrawingCanvas();
  const layers = ((stateOverrides.layers as ReturnType<typeof makeLayer>[]) ?? [makeLayer(width, height)]);
  const state = makeState({
    layers,
    activeLayerId: (stateOverrides.activeLayerId as string | undefined) ?? layers[0].id,
    documentWidth: width,
    documentHeight: height,
    ...(stateOverrides as object),
  });
  (canvas as any)._ctx = { value: { state } };
  attachCanvasElements(canvas, width, height);
  (canvas as any).composite = vi.fn();
  (canvas as any).requestUpdate = vi.fn();
  return { canvas, state, layers, activeLayer: layers.find(layer => layer.id === state.activeLayerId)! };
}

describe('DrawingCanvas', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('finishes a stroke or shape still under way where it is, and leaves a float alone', () => {
    const { canvas, state } = setupCanvas({ stateOverrides: { activeTool: 'pencil' } });
    const c = canvas as any;
    const history = () => canvas.getHistory().length;
    const press = (type: string, x: number, y: number) => c[type]({
      pointerId: 7, pointerType: 'touch', isPrimary: true, button: 0, buttons: 1, clientX: x, clientY: y, pressure: 0.5,
      tiltX: 0, tiltY: 0, twist: 0, timeStamp: x, preventDefault() {}, getCoalescedEvents: () => [],
    });
    c._pushDrawHistory = vi.fn(() => { c._beforeDrawCanvas = null; });
    const commit = vi.spyOn(c, '_commitStroke');
    canvas.finishStroke();
    expect(c._pushDrawHistory).not.toHaveBeenCalled();

    press('_onPointerDown', 10, 10);
    press('_onPointerMove', 40, 40);
    canvas.finishStroke();
    expect(commit).toHaveBeenCalledTimes(1);
    expect(c._pushDrawHistory).toHaveBeenCalledTimes(1);
    expect(canvas.isGestureActive()).toBe(false);
    // The finger still down, and its release, do nothing more.
    press('_onPointerMove', 60, 60);
    press('_onPointerUp', 60, 60);
    expect(c._pushDrawHistory).toHaveBeenCalledTimes(1);

    state.activeTool = 'rectangle';
    const shape = vi.spyOn(c, '_drawShape');
    press('_onPointerDown', 10, 10);
    press('_onPointerMove', 50, 30);
    canvas.finishStroke();
    expect(shape.mock.calls.at(-1)).toEqual([expect.anything(), { tool: 'rectangle', end: expect.objectContaining({ x: 50, y: 30 }), quad: null }]);
    expect(c._pushDrawHistory).toHaveBeenCalledTimes(2);

    const float = c._transformManager = makeTransformManagerStub();
    c._pointers.set(7, { x: 1, y: 1, type: 'touch' });
    canvas.finishStroke();
    expect(float.commit).not.toHaveBeenCalled();
    expect(float.onPointerUp).not.toHaveBeenCalled();
    expect(history()).toBe(0);
  });

  /** Drags with the mouse from one point of the view to another. */
  const drag = (canvas: DrawingCanvas, from: [number, number], to: [number, number]) => {
    const send = (type: string, [clientX, clientY]: [number, number], buttons: number) => (canvas as any)[type]({
      pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons, clientX, clientY, preventDefault() {},
    });
    send('_onPointerDown', from, 1);
    send('_onPointerMove', to, 1);
    send('_onPointerUp', to, 0);
  };
  /** Has every read of a context's pixels find them opaque. */
  const paint = (ctx: CanvasRenderingContext2D) => vi.spyOn(ctx, 'getImageData').mockImplementation(((_x, _y, w, h) => {
    const image = new ImageData(w, h);
    image.data.fill(255);
    return image;
  }) as typeof ctx.getImageData);

  it('clamps selection bounds to the document, and lifts just those', () => {
    const { canvas, activeLayer } = setupCanvas({ width: 800, height: 600 });
    const layerCtx = activeLayer.canvas.getContext('2d')!;
    paint(layerCtx);

    drag(canvas, [-10, -20], [900, 700]);
    expect(canvas.selection!.bounds).toEqual({ x: 0, y: 0, w: 800, h: 600 });
    canvas.enterTransformMode();

    expect((canvas as any).getTransformValues()).toMatchObject({ x: 0, y: 0, width: 800, height: 600 });
  });

  it('rounds selection endpoints before deriving width and height', () => {
    const { canvas } = setupCanvas();
    (canvas as any)._zoom = 10;

    drag(canvas, [104, 204], [126, 226]);

    expect(canvas.selection!.bounds).toEqual({ x: 10, y: 20, w: 3, h: 3 });
  });

  it('lifts what is selected once it is dragged, off just that area, and dispatches transform-change', () => {
    const { canvas, activeLayer } = setupCanvas();
    const handler = vi.fn();
    canvas.addEventListener('transform-change', handler);
    const erase = vi.spyOn(activeLayer.canvas.getContext('2d')!, 'clearRect');

    drag(canvas, [10, 10], [40, 50]);
    // Selecting takes nothing off the layer.
    expect(canvas.selection!.bounds).toEqual({ x: 10, y: 10, w: 30, h: 40 });
    expect(handler).not.toHaveBeenCalled();
    expect(erase).not.toHaveBeenCalled();

    vi.spyOn(canvas as any, '_takeSelected').mockReturnValue(new ImageData(30, 40));
    drag(canvas, [25, 30], [35, 32]);

    expect(erase.mock.calls).toEqual([[10, 10, 30, 40]]);
    expect((handler.mock.calls[0][0] as CustomEvent).detail.active).toBe(true);
    expect(canvas.getTransformValues()).toMatchObject({ x: 20, y: 12, width: 30, height: 40 });
  });

  it('exports the active transform at the owning layer z-position', () => {
    const canvas = new DrawingCanvas();
    const l1 = makeLayer(100, 100, { id: 'l1' });
    const l2 = makeLayer(100, 100, { id: 'l2', name: 'Layer 2' });
    (canvas as any)._ctx = {
      value: {
        state: makeState({
          layers: [l1, l2],
          activeLayerId: 'l1',
          documentWidth: 100,
          documentHeight: 100,
        }),
      },
    };
    attachCanvasElements(canvas, 100, 100);

    const floatCanvas = document.createElement('canvas');
    floatCanvas.width = 50;
    floatCanvas.height = 50;
    (canvas as any)._transformManager = makeTransformManagerStub({
      renderTransformed: vi.fn((ctx: CanvasRenderingContext2D) => {
        ctx.drawImage(floatCanvas, 10, 10);
      }),
    });

    const drawOrder: string[] = [];
    const realCreate = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      const el = realCreate(tag);
      if (tag === 'canvas') {
        const ctx = (el as HTMLCanvasElement).getContext('2d')!;
        const original = ctx.drawImage.bind(ctx);
        ctx.drawImage = vi.fn((...args: any[]) => {
          const source = args[0] as HTMLCanvasElement;
          if (source === l1.canvas) drawOrder.push('l1');
          if (source === l2.canvas) drawOrder.push('l2');
          if (source === floatCanvas) drawOrder.push('float');
          original(...(args as Parameters<typeof ctx.drawImage>));
        }) as typeof ctx.drawImage;
      }
      if (tag === 'a') {
        Object.defineProperty(el, 'click', { configurable: true, value: vi.fn() });
      }
      return el;
    }) as typeof document.createElement);

    canvas.saveCanvas();

    expect(drawOrder).toEqual(['l1', 'float', 'l2']);
  });

  it('clamps paste origins into the resized document bounds', () => {
    const { canvas } = setupCanvas({ width: 200, height: 200 });

    (canvas as any)._clipboard = new ImageData(50, 50);
    (canvas as any)._clipboardOrigin = { x: 500, y: 400 };

    canvas.pasteSelection();

    expect((canvas as any).getTransformValues()).toMatchObject({
      x: expect.any(Number),
      y: expect.any(Number),
      width: 50,
      height: 50,
    });
    expect((canvas as any).getTransformValues().x).toBeLessThan(200);
    expect((canvas as any).getTransformValues().y).toBeLessThan(200);
  });

  it('does not crash when creating a stamp transform from a narrow image', () => {
    const { canvas } = setupCanvas({ width: 800, height: 600 });
    const img = new Image();
    Object.defineProperty(img, 'naturalWidth', { value: 1 });
    Object.defineProperty(img, 'naturalHeight', { value: 100 });

    expect(() => {
      (canvas as any)._createStampAsTransform(img, 400, 300, 40);
    }).not.toThrow();

    const values = (canvas as any).getTransformValues();
    expect(values).not.toBeNull();
    expect(values.width).toBeGreaterThanOrEqual(1);
    expect(values.height).toBeGreaterThanOrEqual(1);
  });

  it('places stamps using stamp size instead of the active brush size', () => {
    const img = new Image();
    const { canvas } = setupCanvas({
      stateOverrides: {
        activeTool: 'stamp',
        stampImage: img,
        stampSize: 120,
        brush: { size: 4 },
      },
    });
    const createStamp = vi.spyOn(canvas as any, '_createStampAsTransform');

    (canvas as any)._onPointerDown({
      button: 0,
      pointerId: 1,
      pointerType: 'mouse',
      clientX: 50,
      clientY: 50,
      shiftKey: false,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
    } as PointerEvent);

    expect(createStamp).toHaveBeenCalledWith(img, expect.any(Number), expect.any(Number), 120);
  });

  it('previews a stamp at the configured stamp size', () => {
    const img = new Image();
    Object.defineProperty(img, 'naturalWidth', { value: 20 });
    Object.defineProperty(img, 'naturalHeight', { value: 10 });
    const { canvas } = setupCanvas({
      stateOverrides: {
        activeTool: 'stamp',
        stampImage: img,
        stampSize: 120,
        brush: { size: 4 },
      },
    });
    const previewCtx = canvas.previewCanvas.getContext('2d')!;
    const drawImage = vi.spyOn(previewCtx, 'drawImage');
    (canvas as any)._pointerOnCanvas = true;
    (canvas as any)._lastPointerScreenX = 100;
    (canvas as any)._lastPointerScreenY = 80;
    (canvas as any)._zoom = 1;

    (canvas as any)._renderStampCursor();

    expect(drawImage).toHaveBeenCalledWith(img, 40, 50, 120, 60);
  });

  it('records a newly inserted stamp as a patch of only the pixels it changed', () => {
    const { canvas, activeLayer } = setupCanvas({ width: 100, height: 100 });
    const layerCtx = activeLayer.canvas.getContext('2d')!;
    const before = new ImageData(20, 10);
    const after = new ImageData(20, 10);
    after.data[3] = 255;
    vi.spyOn(layerCtx, 'getImageData')
      .mockReturnValueOnce(before)
      .mockReturnValueOnce(after);
    (canvas as any)._transformContentMode = 'inserted';
    (canvas as any)._transformManager = makeTransformManagerStub({
      hasChanged: vi.fn(() => false),
      getBounds: vi.fn(() => ({ x: 10, y: 15, w: 20, h: 10 })),
    });

    canvas.commitTransform();

    const history = (canvas as any)._history;
    expect(history).toEqual([
      expect.objectContaining({ type: 'patch', layerId: activeLayer.id, x: 10, y: 15 }),
    ]);
    // Only pixel (0,0) of the 20x10 box changed, so only it is stored.
    expect([history[0].before.width, history[0].before.height]).toEqual([1, 1]);
    expect(Array.from(history[0].before.data)).toEqual([0, 0, 0, 0]);
    expect(Array.from(history[0].after.data)).toEqual([0, 0, 0, 255]);
    expect(layerCtx.getImageData).toHaveBeenNthCalledWith(1, 10, 15, 20, 10);
    expect(layerCtx.getImageData).toHaveBeenNthCalledWith(2, 10, 15, 20, 10);
  });

  it('undoes and redoes a stamp patch at its document position', () => {
    const { canvas, activeLayer } = setupCanvas({ width: 100, height: 100 });
    const layerCtx = activeLayer.canvas.getContext('2d')!;
    const before = new ImageData(8, 6);
    const after = new ImageData(8, 6);
    (canvas as any)._history = [{
      type: 'patch', layerId: activeLayer.id, x: 12, y: 14, before, after,
    }];
    (canvas as any)._historyIndex = 0;
    const putSpy = vi.spyOn(layerCtx, 'putImageData');

    canvas.undo();
    canvas.redo();

    expect(putSpy).toHaveBeenNthCalledWith(1, before, 12, 14);
    expect(putSpy).toHaveBeenNthCalledWith(2, after, 12, 14);
  });

  it('cancels an inserted stamp without writing it to the layer', () => {
    const { canvas, activeLayer } = setupCanvas();
    const layerCtx = activeLayer.canvas.getContext('2d')!;
    const manager = makeTransformManagerStub();
    (canvas as any)._transformContentMode = 'inserted';
    (canvas as any)._transformManager = manager;
    const putSpy = vi.spyOn(layerCtx, 'putImageData');

    canvas.cancelTransform();

    expect(manager.cancel).toHaveBeenCalledTimes(1);
    expect(putSpy).not.toHaveBeenCalled();
    expect((canvas as any)._history).toHaveLength(0);
  });

  it('preserves transform handles when the stamp cursor preview refreshes', () => {
    const { canvas } = setupCanvas({ stateOverrides: { activeTool: 'stamp' } });
    const previewCtx = canvas.previewCanvas.getContext('2d')!;
    const clearSpy = vi.spyOn(previewCtx, 'clearRect');
    const img = new Image();
    Object.defineProperty(img, 'naturalWidth', { value: 20 });
    Object.defineProperty(img, 'naturalHeight', { value: 10 });

    (canvas as any)._createStampAsTransform(img, 50, 50, 40);
    expect((canvas as any)._transformManager).not.toBeNull();
    const renderHandles = vi.spyOn((canvas as any)._transformManager, 'renderPreview');

    (canvas as any)._renderPreview();

    expect(renderHandles).toHaveBeenCalledTimes(1);
    expect(clearSpy).toHaveBeenCalled();
  });

  it('keeps Duplicate then Delete as its own undo step', () => {
    const { canvas } = setupCanvas();
    const snapshotCanvas = document.createElement('canvas');
    snapshotCanvas.width = 10;
    snapshotCanvas.height = 10;
    (canvas as any)._transformContentMode = 'inserted';
    (canvas as any)._transformManager = makeTransformManagerStub({
      snapshot: vi.fn(() => ({ canvas: snapshotCanvas, x: 10, y: 12, w: 10, h: 10 })),
      getBounds: vi.fn(() => ({ x: 10, y: 12, w: 10, h: 10 })),
    });
    (canvas as any)._writeToSystemClipboard = vi.fn();

    canvas.duplicateInPlace();
    expect((canvas as any)._beforeDrawCanvas).not.toBeNull();

    const historyBeforeDelete = (canvas as any)._history.length;
    canvas.deleteSelection();

    expect((canvas as any)._transformManager).toBeNull();
    expect((canvas as any)._history).toHaveLength(historyBeforeDelete + 1);
  });

  it('captures an undo barrier for a newly imported external-image float', async () => {
    const { canvas } = setupCanvas();
    const img = new Image();
    Object.defineProperty(img, 'naturalWidth', { value: 10 });
    Object.defineProperty(img, 'naturalHeight', { value: 10 });
    Object.defineProperty(canvas, 'updateComplete', { value: Promise.resolve(true) });
    (canvas as any)._ctx.value.addLayer = vi.fn();
    const captureBeforeDraw = vi.spyOn(canvas as any, '_captureBeforeDraw');

    await (canvas as any)._handleExternalImage(img, 'Imported Image');

    expect(captureBeforeDraw).toHaveBeenCalledTimes(1);
    expect((canvas as any)._beforeDrawCanvas).not.toBeNull();
  });

  it('places a dropped image on the part of the document in view, but inside the document', async () => {
    const { canvas } = setupCanvas({ width: 200, height: 200 });
    const img = new Image();
    Object.defineProperty(img, 'naturalWidth', { value: 40 });
    Object.defineProperty(img, 'naturalHeight', { value: 30 });
    Object.defineProperty(canvas, 'updateComplete', { value: Promise.resolve(true) });
    (canvas as any)._ctx.value.addLayer = vi.fn();
    // At 200%, only the document's last 5 columns and top half are on screen.
    (canvas as any)._zoom = 2;
    (canvas as any)._panX = -390;
    (canvas as any)._panY = 0;

    await (canvas as any)._handleExternalImage(img, 'Dropped Image');

    const tm = (canvas as any)._transformManager;
    expect([tm.x, tm.y]).toEqual([160, 35]);
  });

  it('drops an image still asking how to fit when another document is opened', async () => {
    const { canvas } = setupCanvas();
    const img = new Image();
    Object.defineProperty(img, 'naturalWidth', { value: 300 });
    Object.defineProperty(img, 'naturalHeight', { value: 300 });
    Object.defineProperty(canvas, 'updateComplete', { value: Promise.resolve(true) });
    const addLayer = vi.fn();
    (canvas as any)._ctx.value.addLayer = addLayer;
    let answer!: (scale: boolean) => void;
    const dismiss = vi.fn(() => answer(false));
    Object.defineProperty(canvas, '_resizeDialog', { value: { show: () => new Promise<boolean>(r => { answer = r; }), dismiss } });

    const dropping = (canvas as any)._handleExternalImage(img, 'Dropped Image');
    canvas.setHistory([], -1);
    await dropping;

    expect(dismiss).toHaveBeenCalled();
    expect(addLayer).not.toHaveBeenCalled();
    expect((canvas as any)._transformManager).toBeNull();
  });

  it('holds Redo while text is typed, rather than committing it and losing what could be redone', () => {
    const { canvas } = setupCanvas();
    const entry = { type: 'rename', layerId: 'x', before: 'a', after: 'b' };
    (canvas as any)._history = [entry];
    (canvas as any)._historyIndex = -1;
    (canvas as any)._textEditing = true;
    (canvas as any)._textAreaEl = Object.assign(document.createElement('textarea'), { value: 'Hi' });
    let detail: { canRedo: boolean } | null = null;
    canvas.addEventListener('history-change', (e: Event) => { detail = (e as CustomEvent).detail; });
    const commitText = vi.spyOn(canvas as any, '_commitText').mockImplementation(() => {});

    canvas.redo();
    (canvas as any)._notifyHistory();

    expect(commitText).not.toHaveBeenCalled();
    expect((canvas as any)._historyIndex).toBe(-1);
    expect(detail!.canRedo).toBe(false);
  });

  it('crops only within the document, which may have changed size under the rectangle', () => {
    installPixelCanvas();
    const { canvas, layers } = setupCanvas({ width: 100, height: 80 });
    (canvas as any)._cropRectValue = { x: 50, y: 40, w: 300, h: 200 };
    const crop = vi.fn();
    canvas.addEventListener('crop-commit', (e: Event) => crop((e as CustomEvent).detail));

    canvas.commitCrop();

    expect([layers[0].canvas.width, layers[0].canvas.height]).toEqual([50, 40]);
  });

  it('picks the colour where a held mouse is let go, as a finger does', () => {
    const { canvas } = setupCanvas({ stateOverrides: { activeTool: 'eyedropper' } });
    const setStrokeColor = vi.fn();
    (canvas as any)._ctx.value.setStrokeColor = setStrokeColor;
    vi.spyOn(canvas as any, '_sampleColor').mockImplementation(((x: number) => (x < 50 ? '#ffffff' : '#00ff00')) as any);
    vi.spyOn(canvas as any, '_renderEyedropperPreview').mockImplementation(() => {});
    const mouse = (buttons: number, clientX: number) =>
      ({ button: 0, buttons, pointerId: 1, clientX, clientY: 10, pointerType: 'mouse', isPrimary: true, preventDefault() {} }) as unknown as PointerEvent;

    (canvas as any)._onPointerDown(mouse(1, 10));
    (canvas as any)._onPointerMove(mouse(1, 80));

    expect(setStrokeColor).toHaveBeenLastCalledWith('#00ff00');
  });

  it('places nothing when the editor is taken away while it asks how to fit an image', async () => {
    const { canvas } = setupCanvas();
    const img = new Image();
    Object.defineProperty(img, 'naturalWidth', { value: 300 });
    Object.defineProperty(img, 'naturalHeight', { value: 300 });
    const addLayer = vi.fn();
    (canvas as any)._ctx.value.addLayer = addLayer;
    // Not connected, as after the host removed it; the question was answered as it went.
    Object.defineProperty(canvas, '_resizeDialog', { value: { show: async () => false, dismiss: vi.fn() } });

    await (canvas as any)._handleExternalImage(img, 'Dropped Image');

    expect(addLayer).not.toHaveBeenCalled();
  });

  it('reports canUndo when a transform is active with empty history', () => {
    const { canvas } = setupCanvas();
    (canvas as any)._history = [];
    (canvas as any)._historyIndex = -1;
    (canvas as any)._transformManager = makeTransformManagerStub();

    let detail: { canUndo: boolean; canRedo: boolean } | null = null;
    canvas.addEventListener('history-change', (event: Event) => {
      detail = (event as CustomEvent).detail;
    });

    (canvas as any)._notifyHistory();

    expect(detail).not.toBeNull();
    expect(detail!.canUndo).toBe(true);
  });

  it('undo commits the active transform and undoes that step, so redo restores it', () => {
    const { canvas } = setupCanvas();
    (canvas as any)._history = [];
    (canvas as any)._historyIndex = -1;
    (canvas as any)._beforeDrawCanvas = makeCanvas(100, 100);
    (canvas as any)._transformManager = makeTransformManagerStub({
      getSourceRect: vi.fn(() => ({ x: 10, y: 10, w: 20, h: 20 })),
    });

    canvas.undo();

    expect((canvas as any)._transformManager).toBeNull();
    // The float became a step, which was then undone: Redo can bring it back.
    expect((canvas as any)._history).toHaveLength(1);
    expect((canvas as any)._historyIndex).toBe(-1);
  });

  function canvasWithRedoAndFloat(floatOptions: { hasChanged: boolean; inserted?: boolean }) {
    const setup = setupCanvas();
    const { canvas, activeLayer } = setup;
    const image = () => new ImageData(100, 100);
    (canvas as any)._history = [
      { type: 'draw', layerId: activeLayer.id, before: image(), after: image() },
      { type: 'draw', layerId: activeLayer.id, before: image(), after: image() },
      { type: 'draw', layerId: activeLayer.id, before: image(), after: image() },
    ];
    (canvas as any)._historyIndex = 1;
    (canvas as any)._beforeDrawCanvas = makeCanvas(100, 100);
    (canvas as any)._transformManager = makeTransformManagerStub({
      getSourceRect: vi.fn(() => ({ x: 10, y: 10, w: 20, h: 20 })),
      hasChanged: vi.fn(() => floatOptions.hasChanged),
    });
    if (floatOptions.inserted) (canvas as any)._transformContentMode = 'inserted';
    return setup;
  }

  it('redo ends a float that changed nothing before replaying the next entry', () => {
    const { canvas } = canvasWithRedoAndFloat({ hasChanged: false });

    expect(() => canvas.redo()).not.toThrow();
    expect((canvas as any)._transformManager).toBeNull();
    expect((canvas as any)._historyIndex).toBe(2);
  });

  it.each([
    ['a moved lifted float', { hasChanged: true }],
    ['a pasted float', { hasChanged: false, inserted: true }],
  ])('redo waits while %s is live, and says so', (_label, options) => {
    const { canvas } = canvasWithRedoAndFloat(options);
    const events: { canRedo: boolean }[] = [];
    canvas.addEventListener('history-change', (e) => events.push((e as CustomEvent).detail));

    canvas.redo();

    // Neither dropped (the paste or move would be lost) nor committed (a new
    // step would end the redo stack).
    expect((canvas as any)._transformManager).not.toBeNull();
    expect((canvas as any)._historyIndex).toBe(1);
    (canvas as any)._notifyHistory(false);
    expect(events.at(-1)!.canRedo).toBe(false);

    // Once the float is done with, Redo is offered again.
    canvas.cancelTransform();
    expect(events.at(-1)!.canRedo).toBe(true);
  });

  it('preserves the pre-lift image data when clearCanvas commits an active transform', () => {
    const { canvas, activeLayer } = setupCanvas();
    const preLift = makeCanvas(100, 100);
    const preLiftPixels = new ImageData(100, 100);
    preLiftPixels.data[(20 * 100 + 30) * 4 + 3] = 255;
    // Read as far as the float, lifted from and lying on the whole layer, can have changed it.
    vi.spyOn(preLift.getContext('2d')!, 'getImageData').mockReturnValueOnce(preLiftPixels);
    (canvas as any)._beforeDrawCanvas = preLift;
    (canvas as any)._transformManager = makeTransformManagerStub({
      hasChanged: vi.fn(() => true),
      getSourceRect: vi.fn(() => ({ x: 0, y: 0, w: 100, h: 100 })),
    });

    canvas.clearCanvas();

    const history = (canvas as any)._history;
    expect(history[0]).toMatchObject({ type: 'patch', layerId: activeLayer.id, x: 30, y: 20 });
    expect(history[0].before.width).toBe(1);
    expect(history[0].before.data[3]).toBe(255);
  });

  it('records a brush stroke as a patch covering only the pixels it changed', () => {
    const { canvas, activeLayer } = setupCanvas({ width: 200, height: 150, stateOverrides: { activeTool: 'pencil' } });
    const layerCtx = activeLayer.canvas.getContext('2d')!;
    (canvas as any)._panX = 0;
    (canvas as any)._panY = 0;
    (canvas as any)._zoom = 1;

    (canvas as any)._onPointerDown({ button: 0, clientX: 40, clientY: 50, pointerId: 1 } as PointerEvent);
    (canvas as any)._onPointerMove({ clientX: 60, clientY: 55, pointerId: 1 } as PointerEvent);
    const bounds = { x: 30, y: 40, w: 40, h: 25 };
    vi.spyOn((canvas as any)._engine, 'getDirtyBounds').mockReturnValue(bounds);
    const snapshotRead = vi.spyOn((canvas as any)._beforeDrawCanvas.getContext('2d'), 'getImageData');
    const layerRead = vi.spyOn(layerCtx, 'getImageData').mockImplementation(((x: number, y: number, w: number, h: number) => {
      const img = new ImageData(w, h);
      // Pixel (45, 52) in document space is the only one the stroke changed.
      img.data[((52 - y) * w + (45 - x)) * 4 + 3] = 255;
      return img;
    }) as typeof layerCtx.getImageData);

    (canvas as any)._onPointerUp({ clientX: 60, clientY: 55, pointerId: 1 } as PointerEvent);

    // Only the stroke's padded footprint is read back, never the whole document.
    expect(snapshotRead).toHaveBeenCalledWith(28, 38, 44, 29);
    expect(layerRead).toHaveBeenCalledWith(28, 38, 44, 29);
    expect((canvas as any)._history).toHaveLength(1);
    expect((canvas as any)._history[0]).toMatchObject({ type: 'patch', layerId: activeLayer.id, x: 45, y: 52 });
    expect((canvas as any)._history[0].after.width).toBe(1);
    expect((canvas as any)._history[0].after.height).toBe(1);
    expect((canvas as any)._beforeDrawCanvas).toBeNull();
  });

  it('does not record a stroke that left the layer unchanged', () => {
    const { canvas } = setupCanvas({ stateOverrides: { activeTool: 'pencil' } });
    (canvas as any)._panX = 0;
    (canvas as any)._panY = 0;
    (canvas as any)._zoom = 1;

    (canvas as any)._onPointerDown({ button: 0, clientX: 40, clientY: 50, pointerId: 1 } as PointerEvent);
    (canvas as any)._onPointerUp({ clientX: 40, clientY: 50, pointerId: 1 } as PointerEvent);

    expect((canvas as any)._history).toHaveLength(0);
  });

  it('restores the before snapshot when a stroke is cancelled', () => {
    const { canvas, activeLayer } = setupCanvas({ stateOverrides: { activeTool: 'pencil' } });
    const layerCtx = activeLayer.canvas.getContext('2d')!;
    (canvas as any)._panX = 0;
    (canvas as any)._panY = 0;
    (canvas as any)._zoom = 1;

    (canvas as any)._onPointerDown({ button: 0, clientX: 40, clientY: 50, pointerId: 1 } as PointerEvent);
    const snapshot = (canvas as any)._beforeDrawCanvas;
    const drawImage = vi.spyOn(layerCtx, 'drawImage');
    (canvas as any)._onPointerCancel({ pointerId: 1 } as PointerEvent);

    expect(drawImage).toHaveBeenCalledWith(snapshot, 0, 0);
    expect((canvas as any)._beforeDrawCanvas).toBeNull();
    expect((canvas as any)._history).toHaveLength(0);
  });

  it('cancelExternalFloat removes the pasted layer history without orphaning entries', () => {
    const canvas = new DrawingCanvas();
    const baseLayer = makeLayer(800, 600, { id: 'l1' });
    const pastedLayer = makeLayer(800, 600, { id: 'l2', name: 'Pasted Image' });
    (canvas as any)._ctx = {
      value: {
        state: makeState({
          layers: [baseLayer, pastedLayer],
          activeLayerId: pastedLayer.id,
          documentWidth: 800,
          documentHeight: 600,
        }),
      },
    };
    attachCanvasElements(canvas, 800, 600);
    (canvas as any)._transformManager = makeTransformManagerStub();
    (canvas as any)._floatIsExternalImage = true;
    (canvas as any).composite = vi.fn();

    (canvas as any)._pushHistoryEntry({
      type: 'add-layer',
      layer: {
        id: pastedLayer.id,
        name: pastedLayer.name,
        visible: true,
        opacity: 1,
        blendMode: 'normal',
        imageData: new ImageData(800, 600),
      },
      index: 1,
    });
    const historyLenAfterAdd = (canvas as any)._history.length;

    canvas.cancelExternalFloat();

    expect((canvas as any)._history.length).toBeLessThan(historyLenAfterAdd);
    expect((canvas as any)._history.some((entry: any) => entry.type === 'add-layer')).toBe(false);
  });

  it('does not push a no-op history entry when clicking move without dragging', () => {
    const { canvas } = setupCanvas({ stateOverrides: { activeTool: 'move' } });

    (canvas as any)._panX = 0;
    (canvas as any)._panY = 0;
    (canvas as any)._zoom = 1;

    (canvas as any)._onPointerDown({ button: 0, clientX: 50, clientY: 50, pointerId: 1 } as PointerEvent);
    (canvas as any)._onPointerUp({ clientX: 50, clientY: 50, pointerId: 1 } as PointerEvent);

    expect((canvas as any)._history).toHaveLength(0);
  });

  it('cleans up move state when the tool changes mid-drag', () => {
    const { canvas } = setupCanvas({ stateOverrides: { activeTool: 'move' } });

    (canvas as any)._panX = 0;
    (canvas as any)._panY = 0;
    (canvas as any)._zoom = 1;

    (canvas as any)._onPointerDown({ button: 0, clientX: 50, clientY: 50, pointerId: 1 } as PointerEvent);
    (canvas as any)._ctx.value.state.activeTool = 'pencil';
    (canvas as any)._onPointerUp({ clientX: 60, clientY: 60, pointerId: 1 } as PointerEvent);

    expect((canvas as any)._move).toBeNull();
    expect((canvas as any)._beforeDrawCanvas).toBeNull();
    expect((canvas as any)._history.length).toBeGreaterThan(0);
  });

  it('cleans up brush state when the tool changes mid-stroke', () => {
    const { canvas } = setupCanvas({ stateOverrides: { activeTool: 'pencil' } });

    (canvas as any)._panX = 0;
    (canvas as any)._panY = 0;
    (canvas as any)._zoom = 1;

    (canvas as any)._onPointerDown({ button: 0, clientX: 10, clientY: 10, pointerId: 1 } as PointerEvent);
    (canvas as any)._ctx.value.state.activeTool = 'select';
    (canvas as any)._onPointerUp({ clientX: 50, clientY: 50, pointerId: 1 } as PointerEvent);

    expect((canvas as any)._drawing).toBe(false);
    expect((canvas as any)._beforeDrawCanvas).toBeNull();
  });

  it('finishWork clears _drawing so stale strokes do not leak across tools', () => {
    const { canvas } = setupCanvas({ stateOverrides: { activeTool: 'pencil' } });

    (canvas as any)._panX = 0;
    (canvas as any)._panY = 0;
    (canvas as any)._zoom = 1;

    (canvas as any)._onPointerDown({ button: 0, clientX: 10, clientY: 10, pointerId: 1 } as PointerEvent);
    canvas.finishWork();

    expect((canvas as any)._drawing).toBe(false);
  });

  it('clearCanvas finalizes an in-progress brush stroke before clearing', () => {
    const { canvas } = setupCanvas({ stateOverrides: { activeTool: 'pencil' } });

    (canvas as any)._panX = 0;
    (canvas as any)._panY = 0;
    (canvas as any)._zoom = 1;

    (canvas as any)._onPointerDown({ button: 0, clientX: 10, clientY: 10, pointerId: 1 } as PointerEvent);
    // Pre-stroke snapshot with pixel (10,10) opaque, read back over whatever
    // region the stroke covers.
    const snapshotCtx: CanvasRenderingContext2D = (canvas as any)._beforeDrawCanvas.getContext('2d');
    vi.spyOn(snapshotCtx, 'getImageData')
      .mockImplementationOnce((x: number, y: number, w: number, h: number) => {
        const img = new ImageData(w, h);
        const px = 10 - x;
        const py = 10 - y;
        if (px >= 0 && py >= 0 && px < w && py < h) img.data[(py * w + px) * 4 + 3] = 255;
        return img;
      });
    const commit = vi.spyOn((canvas as any)._engine, 'commit');

    canvas.clearCanvas();

    // The stroke is committed to the layer rather than left in the engine.
    expect(commit).toHaveBeenCalledTimes(1);
    expect((canvas as any)._drawing).toBe(false);
    expect((canvas as any)._history.length).toBe(2);
    // The stroke's entry was recorded against the pre-stroke snapshot.
    expect((canvas as any)._history[0]).toMatchObject({ type: 'patch', x: 10, y: 10 });
    expect((canvas as any)._history[0].before.data[3]).toBe(255);
  });

  it('finishWork commits an in-progress brush stroke as its own entry', () => {
    const { canvas, activeLayer } = setupCanvas({ stateOverrides: { activeTool: 'pencil' } });
    (canvas as any)._panX = 0;
    (canvas as any)._panY = 0;
    (canvas as any)._zoom = 1;

    (canvas as any)._onPointerDown({ button: 0, clientX: 10, clientY: 10, pointerId: 1 } as PointerEvent);
    const snapshotCtx: CanvasRenderingContext2D = (canvas as any)._beforeDrawCanvas.getContext('2d');
    vi.spyOn(snapshotCtx, 'getImageData')
      .mockImplementationOnce((x: number, y: number, w: number, h: number) => {
        const img = new ImageData(w, h);
        const px = 10 - x;
        const py = 10 - y;
        if (px >= 0 && py >= 0 && px < w && py < h) img.data[(py * w + px) * 4 + 3] = 255;
        return img;
      });

    canvas.finishWork();

    expect((canvas as any)._drawing).toBe(false);
    expect((canvas as any)._history).toEqual([expect.objectContaining({ type: 'patch', x: 10, y: 10 })]);
    // Nothing is left in the engine to land on the layer, unrecorded, later.
    expect((canvas as any)._engine.commit(activeLayer.canvas.getContext('2d'))).toBe(false);
  });

  it('undo and redo skip a forced no-op patch but apply a real single-pixel one', () => {
    const { canvas, activeLayer } = setupCanvas({ width: 100, height: 100 });
    const changedBefore = new ImageData(1, 1);
    const changedAfter = new ImageData(1, 1);
    changedAfter.data[3] = 255;
    (canvas as any)._history = [
      { type: 'patch', layerId: activeLayer.id, x: 5, y: 5, before: changedBefore, after: changedAfter },
      { type: 'patch', layerId: activeLayer.id, x: 0, y: 0, before: new ImageData(1, 1), after: new ImageData(1, 1) },
    ];
    (canvas as any)._historyIndex = 1;
    const putSpy = vi.spyOn(activeLayer.canvas.getContext('2d')!, 'putImageData');

    canvas.undo();
    canvas.undo();
    canvas.redo();
    canvas.redo();

    expect(putSpy.mock.calls).toEqual([[changedBefore, 5, 5], [changedAfter, 5, 5]]);
    expect((canvas as any)._historyIndex).toBe(1);
  });

  it('undo finalizes an in-progress brush stroke before undoing history', () => {
    const { canvas, activeLayer } = setupCanvas({ stateOverrides: { activeTool: 'pencil' } });
    const before = new ImageData(100, 100);
    const after = new ImageData(100, 100);
    (canvas as any)._history = [{ type: 'draw', layerId: activeLayer.id, before, after }];
    (canvas as any)._historyIndex = 0;

    (canvas as any)._panX = 0;
    (canvas as any)._panY = 0;
    (canvas as any)._zoom = 1;

    (canvas as any)._onPointerDown({ button: 0, clientX: 10, clientY: 10, pointerId: 1 } as PointerEvent);
    const snapshotCtx: CanvasRenderingContext2D = (canvas as any)._beforeDrawCanvas.getContext('2d');
    vi.spyOn(snapshotCtx, 'getImageData').mockImplementationOnce((_x: number, _y: number, w: number, h: number) => {
      const img = new ImageData(w, h);
      img.data[3] = 255;
      return img;
    });
    canvas.undo();

    // The stroke is a step of its own, and the one that is taken back.
    expect((canvas as any)._drawing).toBe(false);
    expect((canvas as any)._history.map((e: { type: string }) => e.type)).toEqual(['draw', 'patch']);
    expect((canvas as any)._historyIndex).toBe(0);
  });

  it('pasteSelection does not overwrite the stroke-owned beforeDrawData', () => {
    const { canvas } = setupCanvas({ stateOverrides: { activeTool: 'pencil' } });

    (canvas as any)._panX = 0;
    (canvas as any)._panY = 0;
    (canvas as any)._zoom = 1;

    (canvas as any)._onPointerDown({ button: 0, clientX: 10, clientY: 10, pointerId: 1 } as PointerEvent);
    const preBrushSnapshot = (canvas as any)._beforeDrawCanvas;
    const capture = vi.spyOn(canvas as any, '_captureBeforeDraw');
    (canvas as any)._clipboard = new ImageData(20, 20);
    (canvas as any)._clipboardOrigin = { x: 50, y: 50 };

    canvas.pasteSelection();

    expect(capture).not.toHaveBeenCalled();
    expect((canvas as any)._beforeDrawCanvas).toBe(preBrushSnapshot);
  });

  it('does not zoom when Ctrl+wheel has deltaY === 0', () => {
    const { canvas } = setupCanvas({ width: 800, height: 600 });
    const zoomBefore = (canvas as any)._zoom;

    (canvas as any)._onWheel({
      ctrlKey: true,
      metaKey: false,
      deltaX: 50,
      deltaY: 0,
      clientX: 400,
      clientY: 300,
      preventDefault: vi.fn(),
    } as unknown as WheelEvent);

    expect((canvas as any)._zoom).toBe(zoomBefore);
  });

  it('zooms a little for a notch of the wheel, in and out by as much, and by the pinch on a trackpad', () => {
    const { canvas } = setupCanvas({ width: 800, height: 600 }), zoom = () => (canvas as any)._zoom as number;
    const turn = (deltaY: number, deltaMode = 0) => {
      const before = zoom();
      (canvas as any)._onWheel({ ctrlKey: true, metaKey: false, deltaX: 0, deltaY, deltaMode, clientX: 400, clientY: 300, preventDefault: vi.fn() } as unknown as WheelEvent);
      return zoom() / before;
    };
    for (const [notch, mode] of [[100, 0], [120, 0], [3, 1], [1000, 0]]) {
      const before = zoom(), out = turn(notch, mode);
      expect(out).toBeGreaterThan(0.75);
      expect(out).toBeLessThan(0.9);
      expect(turn(-notch, mode)).toBeCloseTo(1 / out, 10);
      expect(zoom()).toBeCloseTo(before, 10);
    }
    // Small steps are as large as the fingers make them.
    expect(turn(-2)).toBeCloseTo(1.02, 3);
    expect(turn(5)).toBeCloseTo(0.95, 2);
  });

  it('shows the brush\'s ring for a pointer that is there, not for a mouse that a phone makes up in the corner', () => {
    const { canvas } = setupCanvas({ width: 800, height: 600, stateOverrides: { activeTool: 'pencil', brush: { size: 40 } } }), c = canvas as any;
    const div = document.createElement('div'), rings = vi.spyOn(canvas.previewCanvas.getContext('2d')!, 'arc');
    render(c.render(), div, { host: c });
    document.body.append(div);
    c._heldPointers.connect();
    const send = (type: string, clientX: number, clientY: number, pointerType: string) => {
      rings.mockClear();
      const e = Object.assign(new MouseEvent(type, { bubbles: true, clientX, clientY }), { pointerId: 1, pointerType, getCoalescedEvents: () => [] });
      div.querySelector('#main')!.dispatchEvent(e);
      return rings.mock.calls.map(([x, y]) => [x, y])[0];
    };
    try {
      expect(send('pointerenter', 0, 0, 'mouse')).toBeUndefined();
      c._renderPreview();
      expect(rings).not.toHaveBeenCalled();
      // One that comes in moves next, and one that rests where a panel closes has moved before.
      expect(send('pointermove', 30, 40, 'mouse')).toEqual([30, 40]);
      expect(send('pointerleave', 30, 40, 'mouse')).toBeUndefined();
      expect(send('pointerenter', 50, 60, 'mouse')).toEqual([50, 60]);
      send('pointerleave', 50, 60, 'mouse');
      expect(send('pointerenter', 70, 80, 'pen')).toEqual([70, 80]);
    } finally {
      c._heldPointers.disconnect();
      div.remove();
    }
  });

  it('clamps history indices passed to setHistory', () => {
    const { canvas, activeLayer } = setupCanvas();
    const image = () => new ImageData(100, 100);

    canvas.setHistory([
      { type: 'draw', layerId: activeLayer.id, before: image(), after: image() },
      { type: 'draw', layerId: activeLayer.id, before: image(), after: image() },
    ], 5);

    expect(canvas.getHistoryIndex()).toBe(1);
    expect(() => canvas.undo()).not.toThrow();
  });

  it('clears the preview canvas when abandoning a shape draw via finishWork', () => {
    const { canvas } = setupCanvas({ stateOverrides: { activeTool: 'rectangle' } });
    const previewCtx = canvas.previewCanvas.getContext('2d')!;
    const clearRectSpy = vi.spyOn(previewCtx, 'clearRect');

    (canvas as any)._panX = 0;
    (canvas as any)._panY = 0;
    (canvas as any)._zoom = 1;

    (canvas as any)._onPointerDown({ button: 0, clientX: 10, clientY: 10, pointerId: 1 } as PointerEvent);
    previewCtx.fillRect(10, 10, 50, 50);

    canvas.finishWork();

    expect((canvas as any)._drawing).toBe(false);
    expect(clearRectSpy).toHaveBeenCalled();
  });

  it('feeds the brush every coalesced sample of a move, each with its own pressure and time', () => {
    const { canvas } = setupCanvas({ stateOverrides: { activeTool: 'pencil' } });
    const stroke = vi.spyOn((canvas as any)._engine, 'stroke');
    const pen = (clientX: number, pressure: number, timeStamp: number, coalesced?: PointerEvent[]) =>
      ({
        button: 0, buttons: 1, pointerId: 1, clientX, clientY: 10, pointerType: 'pen', isPrimary: true,
        pressure, timeStamp, preventDefault() {},
        ...(coalesced ? { getCoalescedEvents: () => coalesced } : {}),
      }) as unknown as PointerEvent;

    (canvas as any)._onPointerDown(pen(10, 0.5, 0));
    stroke.mockClear();
    // The last sample stands still; its time still matters to the stabilizer.
    const samples = [pen(20, 0.6, 4), pen(30, 0.7, 8), pen(40, 0.8, 12), pen(40, 0.8, 13)];
    (canvas as any)._onPointerMove(pen(40, 0.8, 13, samples));

    const doc = (x: number) => (canvas as any)._getDocPoint(pen(x, 0, 0));
    expect(stroke.mock.calls.map(c => [c[0], c[2], c[4]])).toEqual([
      [doc(20).x, 0.6, 4],
      [doc(30).x, 0.7, 8],
      [doc(40).x, 0.8, 12],
      [doc(40).x, 0.8, 13],
    ]);
    expect((canvas as any)._lastPoint).toEqual(doc(40));
  });

  it('passes on a pressure drop in place, so a pen lift still breaks the stroke', () => {
    const { canvas } = setupCanvas({ stateOverrides: { activeTool: 'pencil' } });
    const stroke = vi.spyOn((canvas as any)._engine, 'stroke');
    const pen = (clientX: number, pressure: number, timeStamp: number, coalesced?: PointerEvent[]) =>
      ({
        button: 0, buttons: 1, pointerId: 1, clientX, clientY: 10, pointerType: 'pen', isPrimary: true,
        pressure, timeStamp, preventDefault() {},
        ...(coalesced ? { getCoalescedEvents: () => coalesced } : {}),
      }) as unknown as PointerEvent;

    (canvas as any)._onPointerDown(pen(10, 0.5, 0));
    stroke.mockClear();
    (canvas as any)._onPointerMove(pen(20, 0, 8, [pen(20, 0.5, 4), pen(20, 0.005, 6), pen(20, 0, 8)]));

    expect(stroke.mock.calls.map(c => c[2])).toEqual([0.5, 0.005, 0]);
  });

  it('passes the pen tilt and twist of each sample to the brush', () => {
    const { canvas } = setupCanvas({ stateOverrides: { activeTool: 'pencil' } });
    const stroke = vi.spyOn((canvas as any)._engine, 'stroke');
    const pen = (clientX: number, tiltX: number, timeStamp: number, coalesced?: PointerEvent[]) =>
      ({
        button: 0, buttons: 1, pointerId: 1, clientX, clientY: 10, pointerType: 'pen', isPrimary: true,
        pressure: 0.5, tiltX, tiltY: -5, twist: tiltX * 2, timeStamp, preventDefault() {},
        ...(coalesced ? { getCoalescedEvents: () => coalesced } : {}),
      }) as unknown as PointerEvent;

    (canvas as any)._onPointerDown(pen(10, 20, 0));
    (canvas as any)._onPointerMove(pen(30, 40, 8, [pen(20, 30, 4), pen(30, 40, 8)]));

    expect(stroke.mock.calls.map(c => c[5])).toEqual([
      { tiltX: 20, tiltY: -5, twist: 40 }, { tiltX: 30, tiltY: -5, twist: 60 }, { tiltX: 40, tiltY: -5, twist: 80 },
    ]);
  });

  it('measures brush speed in screen pixels, through zoom and a host CSS zoom', () => {
    const { canvas } = setupCanvas({ stateOverrides: { activeTool: 'pencil' } });
    const begin = vi.spyOn((canvas as any)._engine, 'begin');
    (canvas as any)._zoom = 2;
    // Shown at 1.5 times its CSS size, as under a host's `zoom: 1.5`.
    const vw = (canvas as any)._vw, vh = (canvas as any)._vh;
    vi.spyOn(canvas as any, '_getCanvasRect').mockReturnValue(new DOMRect(0, 0, vw * 1.5, vh * 1.5));

    (canvas as any)._onPointerDown({
      button: 0, buttons: 1, pointerId: 1, clientX: 10, clientY: 10, pointerType: 'pen', isPrimary: true,
      pressure: 0.5, timeStamp: 0, preventDefault() {},
    } as unknown as PointerEvent);

    expect((begin.mock.lastCall![5] as { viewScale: number }).viewScale).toBeCloseTo(3);
  });

  it('starts each stroke with the stabilizer setting as a time constant', () => {
    const { canvas } = setupCanvas({ stateOverrides: { activeTool: 'pencil', stabilizer: 50 } });
    const begin = vi.spyOn((canvas as any)._engine, 'begin');

    (canvas as any)._onPointerDown({
      button: 0, buttons: 1, pointerId: 1, clientX: 10, clientY: 10, pointerType: 'pen', isPrimary: true,
      pressure: 0.5, timeStamp: 0, preventDefault() {},
    } as unknown as PointerEvent);

    expect(begin.mock.lastCall![5]).toMatchObject({ stabilizerMs: 60 });
  });

  it('strokes the move itself when the browser reports no coalesced samples', () => {
    const { canvas } = setupCanvas({ stateOverrides: { activeTool: 'pencil' } });
    const stroke = vi.spyOn((canvas as any)._engine, 'stroke');
    const pen = (clientX: number, timeStamp: number) =>
      ({
        button: 0, buttons: 1, pointerId: 1, clientX, clientY: 10, pointerType: 'pen', isPrimary: true,
        pressure: 0.5, timeStamp, preventDefault() {}, getCoalescedEvents: () => [],
      }) as unknown as PointerEvent;

    (canvas as any)._onPointerDown(pen(10, 0));
    stroke.mockClear();
    (canvas as any)._onPointerMove(pen(30, 8));

    expect(stroke).toHaveBeenCalledTimes(1);
    expect(stroke.mock.calls[0][4]).toBe(8);
  });
});
