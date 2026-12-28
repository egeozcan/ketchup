import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DrawingApp, shouldUseMobileLayout } from '../src/components/drawing-app.ts';
import { makeAppCanvasStub, makeLayer, makeState } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';

function makeKeyEvent(
  key: string,
  path: EventTarget[],
  options: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; altKey?: boolean } = {},
): KeyboardEvent {
  return {
    key,
    ctrlKey: options.ctrlKey ?? false,
    metaKey: options.metaKey ?? false,
    shiftKey: options.shiftKey ?? false,
    altKey: options.altKey ?? false,
    preventDefault: vi.fn(),
    composedPath: () => path,
  } as unknown as KeyboardEvent;
}

function createAppWithCanvasSpies() {
  const app = new DrawingApp();
  const canvasMock = makeAppCanvasStub();
  Object.defineProperty(app, 'canvas', {
    configurable: true,
    value: canvasMock,
  });
  return app;
}

describe('DrawingApp', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
    vi.useRealTimers();
  });

  it('keeps wide devices on the desktop layout, tablets included', () => {
    expect(shouldUseMobileLayout(1024, false)).toBe(false);
    expect(shouldUseMobileLayout(1366, false)).toBe(false);
  });

  it('preserves the existing mobile width hysteresis', () => {
    expect(shouldUseMobileLayout(767, false)).toBe(true);
    expect(shouldUseMobileLayout(800, true)).toBe(true);
    expect(shouldUseMobileLayout(801, true)).toBe(false);
  });

  it('has the phone\u2019s layout on a phone that is held sideways, whatever its width, but not on a tablet or a low window', () => {
    const layout = (coarse: boolean, screen: [number, number], width: number) => {
      vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(pointer: coarse)' && coarse, addEventListener() {}, removeEventListener() {} }));
      vi.stubGlobal('screen', { width: screen[0], height: screen[1] });
      const app = createAppWithCanvasSpies() as any;
      app._updateMobileLayout(width);
      return app._isMobile;
    };
    expect(layout(true, [390, 844], 844)).toBe(true);
    expect(layout(true, [932, 430], 932)).toBe(true);
    expect(layout(true, [768, 1024], 1024)).toBe(false);
    expect(layout(false, [1920, 1080], 844)).toBe(false);
  });

  it('uses an independent 120px default for stamps', () => {
    const app = createAppWithCanvasSpies();
    const ctx = (app as any)._buildContextValue();

    expect((app as any)._state.stampSize).toBe(120);
    expect((app as any)._state.brush.size).toBe(4);

    ctx.setStampSize(240);

    expect((app as any)._state.stampSize).toBe(240);
    expect((app as any)._state.brush.size).toBe(4);
  });

  it('resizes stamps with bracket shortcuts without changing the brush size', () => {
    const app = createAppWithCanvasSpies();
    (app as any)._state = {
      ...(app as any)._state,
      activeTool: 'stamp',
      stampSize: 120,
      brush: { ...(app as any)._state.brush, size: 4 },
    };

    (app as any)._onKeyDown(makeKeyEvent(']', []));

    expect((app as any)._state.stampSize).toBe(132);
    expect((app as any)._state.brush.size).toBe(4);

    (app as any)._onKeyDown(makeKeyEvent('[', []));

    expect((app as any)._state.stampSize).toBe(120);
    expect((app as any)._state.brush.size).toBe(4);
  });

  it('leaves the brush alone with a tool that shows nothing of it', () => {
    const app = createAppWithCanvasSpies() as any, { brush } = app._state;
    for (const activeTool of ['move', 'crop', 'text', 'eyedropper', 'fill', 'gradient', 'select', 'hand']) {
      app._state = { ...app._state, activeTool };
      for (const key of ['[', ']', '{', '}']) app._onKeyDown(makeKeyEvent(key, []));
    }
    expect(app._state.brush).toBe(brush);
    app._state = { ...app._state, activeTool: 'line' };
    app._onKeyDown(makeKeyEvent(']', []));
    app._onKeyDown(makeKeyEvent('{', []));
    expect([app._state.brush.size, app._state.brush.hardness]).toEqual([brush.size + 1, brush.hardness]);
  });

  it('does not run shortcuts while typing in text inputs', () => {
    const app = createAppWithCanvasSpies();
    const input = document.createElement('input');
    input.type = 'text';
    const event = makeKeyEvent('z', [input], { ctrlKey: true });

    (app as any)._onKeyDown(event);

    expect((app as any).canvas.undo).not.toHaveBeenCalled();
    expect((event.preventDefault as any)).not.toHaveBeenCalled();
  });

  it('still runs shortcuts for non-text inputs like range sliders', () => {
    const app = createAppWithCanvasSpies();
    const input = document.createElement('input');
    input.type = 'range';
    const event = makeKeyEvent('z', [input], { ctrlKey: true });

    (app as any)._onKeyDown(event);

    expect((app as any).canvas.undo).toHaveBeenCalledTimes(1);
    expect((event.preventDefault as any)).toHaveBeenCalledTimes(1);
  });

  it('marks state dirty when toggling the layers panel', () => {
    const app = createAppWithCanvasSpies();
    const ctx = (app as any)._buildContextValue();
    const beforeOpen = (app as any)._state.layersPanelOpen;
    (app as any)._dirty = false;

    ctx.toggleLayersPanel();

    expect((app as any)._state.layersPanelOpen).toBe(!beforeOpen);
    expect((app as any)._dirty).toBe(true);
  });

  it('triggers redo on Ctrl+Shift+Z with uppercase key (browser default)', () => {
    const app = createAppWithCanvasSpies();
    // Browsers produce e.key='Z' (uppercase) when Shift is held
    const event = makeKeyEvent('Z', [], { ctrlKey: true, shiftKey: true });

    (app as any)._onKeyDown(event);

    expect((app as any).canvas.redo).toHaveBeenCalledTimes(1);
    expect((event.preventDefault as any)).toHaveBeenCalledTimes(1);
  });

  it('marks state dirty when switching the active layer', () => {
    const app = createAppWithCanvasSpies();

    // Add a second layer so we have something to switch to
    const layer2 = (app as any)._createLayer(800, 600);
    (app as any)._state = {
      ...(app as any)._state,
      layers: [...(app as any)._state.layers, layer2],
    };

    (app as any)._dirty = false;
    const ctx = (app as any)._buildContextValue();

    ctx.setActiveLayer(layer2.id);

    expect((app as any)._state.activeLayerId).toBe(layer2.id);
    expect((app as any)._dirty).toBe(true);
  });

  it('refreshes when the canvas reports transform state changes', () => {
    const app = createAppWithCanvasSpies();
    const requestUpdateSpy = vi.spyOn(app, 'requestUpdate');

    (app as any)._onTransformChange();

    expect(requestUpdateSpy).toHaveBeenCalledTimes(1);
  });

  it('cancels an external float on Escape before generic transform cancel handling', () => {
    const app = createAppWithCanvasSpies();
    (app as any).canvas.hasExternalFloat = true;
    (app as any).canvas.isTransformActive = vi.fn(() => true);

    const event = makeKeyEvent('Escape', []);

    (app as any)._onKeyDown(event);

    expect((app as any).canvas.cancelExternalFloat).toHaveBeenCalledTimes(1);
    expect((app as any).canvas.cancelTransform).not.toHaveBeenCalled();
    expect((event.preventDefault as any)).toHaveBeenCalledTimes(1);
  });

  it('commits the floating selection before adding a new layer', () => {
    const app = createAppWithCanvasSpies();

    const ctx = (app as any)._buildContextValue();

    // finishWork was not called yet
    expect((app as any).canvas.finishWork).not.toHaveBeenCalled();

    ctx.addLayer();

    // addLayer changes the active layer, so any float from the old layer
    // must be committed first — just like setActiveLayer does.
    expect((app as any).canvas.finishWork).toHaveBeenCalled();
  });

  it('commits the float before flushing the save when switching projects', async () => {
    const app = createAppWithCanvasSpies();

    // Set up a "current project" so switchProject doesn't bail on the guard
    (app as any)._currentProject = { id: 'old', name: 'Old', createdAt: 0, updatedAt: 0, thumbnail: null };
    (app as any)._projectList = [
      { id: 'old', name: 'Old', createdAt: 0, updatedAt: 0, thumbnail: null },
      { id: 'new', name: 'New', createdAt: 0, updatedAt: 0, thumbnail: null },
    ];

    // Track call ordering
    const callOrder: string[] = [];
    (app as any).canvas.finishWork = vi.fn(() => callOrder.push('finishWork'));

    // Stub _flushPendingSaveAndWait to record the call and resolve immediately
    (app as any)._flushPendingSaveAndWait = vi.fn(async () => callOrder.push('flush'));
    // Make the dirty flag true so the flush path is entered
    (app as any)._dirty = true;

    // Stub _loadProject to not do real work
    (app as any)._loadProject = vi.fn(async () => {});

    const ctx = (app as any)._buildContextValue();
    ctx.switchProject('new');

    // switchProject is fire-and-forget async — wait for its internal promise
    await vi.advanceTimersByTimeAsync(0);

    // The float must be committed BEFORE the save flush, so the save
    // captures the layer with the float content (no hole).
    expect(callOrder).toContain('finishWork');
    expect(callOrder).toContain('flush');
    expect(callOrder.indexOf('finishWork')).toBeLessThan(callOrder.indexOf('flush'));
  });

  it('commits the float before flushing the save when creating a new project', async () => {
    const app = createAppWithCanvasSpies();

    (app as any)._currentProject = { id: 'old', name: 'Old', createdAt: 0, updatedAt: 0, thumbnail: null };

    const callOrder: string[] = [];
    (app as any).canvas.finishWork = vi.fn(() => callOrder.push('finishWork'));
    (app as any)._flushPendingSaveAndWait = vi.fn(async () => callOrder.push('flush'));
    (app as any)._dirty = true;

    // Stub _resetToFreshProject so it doesn't do real work
    (app as any)._resetToFreshProject = vi.fn(async () => {});

    // Stub backend
    (app as any)._backend = {
      projects: {
        create: vi.fn(async () => ({ id: 'new', name: 'Untitled', createdAt: 0, updatedAt: 0, thumbnailRef: null })),
        list: vi.fn(async () => []),
      },
    };

    const ctx = (app as any)._buildContextValue();
    ctx.createProject('Untitled', 800, 600);

    await vi.advanceTimersByTimeAsync(0);

    // finishWork must happen BEFORE flush so the save captures the
    // layer with the float committed (no hole).
    expect(callOrder).toContain('finishWork');
    expect(callOrder).toContain('flush');
    expect(callOrder.indexOf('finishWork')).toBeLessThan(callOrder.indexOf('flush'));
  });

  it('makes a new project white, or empty where a transparent background is asked for', async () => {
    const app = createAppWithCanvasSpies() as any;
    app._flushPendingSaveAndWait = vi.fn(async () => {});
    app._hasUnsavedWork = () => false;
    app._enterProject = vi.fn(async (_meta: unknown, load: () => Promise<void>) => load());
    app._backend = { projects: { create: vi.fn(async () => ({ id: 'new', name: 'New' })), list: vi.fn(async () => []) } };
    Object.defineProperty(app, 'updateComplete', { configurable: true, get: () => Promise.resolve(true) });
    const filled = () => app._state.layers[0].canvas.getContext('2d').fillRect.mock.calls;
    const ctx = app._buildContextValue();
    const settle = async () => { for (let i = 0; i < 10; i++) await vi.advanceTimersByTimeAsync(0); };
    ctx.createProject('Clear', 90, 60, 'transparent');
    await settle();
    expect(app._state.documentWidth).toBe(90);
    expect(filled()).toEqual([]);
    ctx.createProject('White', 80, 60);
    await settle();
    expect(app._state.documentWidth).toBe(80);
    expect(filled()).toEqual([[0, 0, 80, 60]]);
  });

  it('brings the whole document into view on entering and leaving Child Mode, and on undoing a crop in it', async () => {
    const app = createAppWithCanvasSpies() as any;
    app.canvas.showWholeDocument = vi.fn();
    app.canvas.frameDocument = vi.fn();
    Object.defineProperty(app, 'updateComplete', { configurable: true, get: () => Promise.resolve(true) });
    const child = async (on: boolean) => { app._buildContextValue().setChildMode(on); await vi.advanceTimersByTimeAsync(0); };
    const uncrop = async (width: number) => {
      app._onLayerUndo(new CustomEvent('layer-undo', { detail: { action: 'crop-restore', layers: [], width, height: 50, keepView: true } }));
      await vi.advanceTimersByTimeAsync(0);
    };
    await uncrop(300);
    expect(app.canvas.frameDocument).not.toHaveBeenCalled();
    await child(true);
    await child(true);
    expect(app.canvas.showWholeDocument).toHaveBeenCalledTimes(1);
    await uncrop(400);
    expect(app.canvas.frameDocument).toHaveBeenCalledTimes(1);
    await child(false);
    expect(app.canvas.showWholeDocument).toHaveBeenCalledTimes(2);
  });

  it('clears the whole drawing to white, or to nothing in one made without paper', () => {
    installPixelCanvas();
    const app = createAppWithCanvasSpies() as any;
    app.canvas.pushLayerOperation = vi.fn();
    const { documentWidth: w, documentHeight: h } = app._state;
    const clear = (alpha: number) => {
      const paper = new ImageData(new Uint8ClampedArray(w * h * 4).fill(alpha), w, h);
      app._state.layers[0].canvas.getContext('2d')!.putImageData(paper, 0, 0);
      app._buildContextValue().clearCanvas(true);
      expect(app._state.layers).toHaveLength(1);
      return [...app._state.layers[0].canvas.getContext('2d')!.getImageData(w - 1, h - 1, 1, 1).data];
    };
    expect(clear(255)).toEqual([255, 255, 255, 255]);
    expect(clear(0)).toEqual([0, 0, 0, 0]);
    vi.restoreAllMocks();
  });

  it('clears the floating selection when resetting to a fresh project', async () => {
    const app = createAppWithCanvasSpies();

    // _resetToFreshProject awaits this.updateComplete, so stub it
    Object.defineProperty(app, 'updateComplete', {
      configurable: true,
      get: () => Promise.resolve(true),
    });

    await (app as any)._resetToFreshProject();

    // finishWork must be called to discard any float from the old project
    expect((app as any).canvas.finishWork).toHaveBeenCalled();
  });

  it('commits the floating selection when switching tools via keyboard shortcut', () => {
    const app = createAppWithCanvasSpies();
    // Start with the select tool active
    (app as any)._state = { ...(app as any)._state, activeTool: 'select' };

    // Press 'b' to switch to pencil
    const event = makeKeyEvent('b', []);
    (app as any)._onKeyDown(event);

    expect((app as any)._state.activeTool).toBe('pencil');
    // The float must be committed before switching away from the select tool
    expect((app as any).canvas.finishWork).toHaveBeenCalled();
  });

  it('suppresses shortcuts when a modal dialog is in the event path', () => {
    const app = createAppWithCanvasSpies();
    (app as any)._state = { ...(app as any)._state, activeTool: 'select' };

    // Simulate a keydown inside an open <dialog> (e.g. resize-dialog)
    const dialog = document.createElement('dialog');
    dialog.setAttribute('open', '');
    const button = document.createElement('button');
    dialog.appendChild(button);

    const event = makeKeyEvent('b', [button, dialog]);
    (app as any)._onKeyDown(event);

    // Tool must NOT switch — the dialog should swallow the shortcut
    expect((app as any)._state.activeTool).toBe('select');
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it('does not skip layer counter numbers when addLayer is called with a custom name', () => {
    const app = createAppWithCanvasSpies();
    // Counter starts at 1 (one initial "Layer 1")
    expect((app as any)._layerCounter).toBe(1);

    const ctx = (app as any)._buildContextValue();

    // Add a layer with a custom name (as external image paste does)
    ctx.addLayer('Pasted Image');
    // The counter should NOT have incremented since the generated name was discarded
    expect((app as any)._layerCounter).toBe(1);

    // Now add a layer without a name — should be "Layer 2", not "Layer 3"
    ctx.addLayer();
    expect((app as any)._layerCounter).toBe(2);
    const layers = (app as any)._state.layers;
    const lastLayer = layers[layers.length - 1];
    expect(lastLayer.name).toBe('Layer 2');
  });

  it('does not switch tools when Shift is held (Shift is for constraining)', () => {
    const app = createAppWithCanvasSpies();
    (app as any)._state = { ...(app as any)._state, activeTool: 'select' };

    // Shift+B should NOT switch to pencil — user is holding Shift to constrain
    const event = makeKeyEvent('B', [], { shiftKey: true });
    (app as any)._onKeyDown(event);

    // Tool must stay on select
    expect((app as any)._state.activeTool).toBe('select');
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it('does not call finishWork when selecting the already-active layer', () => {
    const app = createAppWithCanvasSpies();

    // Add a second layer so we have something to distinguish
    const layer2 = (app as any)._createLayer(800, 600);
    (app as any)._state = {
      ...(app as any)._state,
      layers: [...(app as any)._state.layers, layer2],
    };

    // Set activeLayerId to the first layer
    const layer1Id = (app as any)._state.layers[0].id;
    (app as any)._state = { ...(app as any)._state, activeLayerId: layer1Id };
    (app as any).canvas.finishWork.mockClear();

    const ctx = (app as any)._buildContextValue();

    // Select the already-active layer (e.g. clicking the layer row or opacity slider)
    ctx.setActiveLayer(layer1Id);

    // finishWork must NOT be called — the layer didn't change, so
    // there's no reason to commit a float or finalize a stroke.
    // BUG: currently finishWork IS called, destroying any active float.
    expect((app as any).canvas.finishWork).not.toHaveBeenCalled();
  });

  it('leaves a project whose stored data failed to load as it is, carrying on in a new one', async () => {
    const app = createAppWithCanvasSpies();
    Object.defineProperty(app, 'updateComplete', { configurable: true, get: () => Promise.resolve(true) });
    const broken = { id: 'broken', name: 'Sketch', createdAt: 0, updatedAt: 0, thumbnailRef: null };
    const fresh = { id: 'fresh', name: 'Untitled', createdAt: 1, updatedAt: 1, thumbnailRef: null };
    (app as any)._currentProject = broken;
    (app as any)._backend = {
      state: { get: vi.fn(async () => { throw new Error('Blob not found'); }) },
      projects: { create: vi.fn(async () => fresh), list: vi.fn(async () => [fresh, broken]) },
    };
    vi.spyOn(console, 'error').mockImplementation(() => {});

    await (app as any)._loadProject('broken');

    expect((app as any)._currentProject.id).toBe('fresh');

    // And if not even a new project can be made, nothing is saved over it.
    (app as any)._currentProject = broken;
    (app as any)._backend.projects.create = vi.fn(async () => { throw new Error('QuotaExceededError'); });
    await (app as any)._loadProject('broken');
    expect((app as any)._currentProject.id).toBe('broken');
    (app as any)._dirty = true;
    const put = vi.fn();
    (app as any)._backend.state.save = put;
    await (app as any)._save();
    expect(put).not.toHaveBeenCalled();

    // Once it does load, it is saved again.
    const serMod = await import('../src/utils/storage-serialization.js');
    const deserSpy = vi.spyOn(serMod, 'deserializeLayer').mockResolvedValue({
      id: 'l1', name: 'Layer 1', visible: true, opacity: 1, blendMode: 'normal', alphaLocked: false,
      canvas: document.createElement('canvas'),
    });
    (app as any)._backend.state.get = vi.fn(async () => ({
      toolSettings: { activeTool: 'pencil', strokeColor: '#000000', fillColor: '#ff0000', useFill: false, brushSize: 4 },
      canvasWidth: 100, canvasHeight: 100,
      layers: [{ id: 'l1', name: 'Layer 1', visible: true, opacity: 1, imageBlobRef: 'ref1' }],
      activeLayerId: 'l1', layersPanelOpen: true, historyIndex: -1,
    }));
    (app as any)._backend.history = { getEntries: vi.fn(async () => []) };
    (app as any)._backend.blobs = { get: vi.fn(async () => new Blob([new Uint8Array(4)], { type: 'image/png' })) };
    await (app as any)._loadProject('broken');
    expect((app as any)._unsavableProjectId).toBeNull();
    deserSpy.mockRestore();
  });

  it('falls back to the first layer if saved activeLayerId is invalid on load', async () => {
    const app = createAppWithCanvasSpies();

    // Stub updateComplete
    Object.defineProperty(app, 'updateComplete', {
      configurable: true,
      get: () => Promise.resolve(true),
    });

    // Simulate _loadProject with a record whose activeLayerId doesn't
    // match any layer (e.g. data corruption or partial migration).
    const fakeRecord = {
      toolSettings: {
        activeTool: 'pencil' as const,
        strokeColor: '#000000',
        fillColor: '#ff0000',
        useFill: false,
        brushSize: 4,
      },
      canvasWidth: 100,
      canvasHeight: 100,
      layers: [
        { id: 'real-layer', name: 'Layer 1', visible: true, opacity: 1, imageBlobRef: 'ref1' },
      ],
      activeLayerId: 'deleted-layer-id',
      layersPanelOpen: true,
      historyIndex: -1,
    };

    // Create a small PNG blob for deserialization
    const layerCanvas = document.createElement('canvas');
    layerCanvas.width = 100;
    layerCanvas.height = 100;
    const layerBlob = new Blob([new Uint8Array(4)], { type: 'image/png' });

    // Mock backend
    (app as any)._backend = {
      state: { get: vi.fn(async () => fakeRecord) },
      history: { getEntries: vi.fn(async () => []) },
      blobs: { get: vi.fn(async () => layerBlob) },
    };

    // Mock the deserialization utility to return a real layer object
    const serMod = await import('../src/utils/storage-serialization.js');
    const deserSpy = vi.spyOn(serMod, 'deserializeLayer').mockResolvedValue({
      id: 'real-layer',
      name: 'Layer 1',
      visible: true,
      opacity: 1,
      blendMode: 'normal', alphaLocked: false,
      canvas: document.createElement('canvas'),
    });

    await (app as any)._loadProject('test-project');

    // activeLayerId must fall back to the first layer, not stay on the
    // non-existent 'deleted-layer-id'.
    expect((app as any)._state.activeLayerId).toBe('real-layer');
    expect((app as any)._state.stampSize).toBe(120);

    deserSpy.mockRestore();
  });

  it('resets to fresh project if saved layers array is empty', async () => {
    const app = createAppWithCanvasSpies();

    Object.defineProperty(app, 'updateComplete', {
      configurable: true,
      get: () => Promise.resolve(true),
    });

    const fakeRecord = {
      toolSettings: {
        activeTool: 'pencil' as const,
        strokeColor: '#000000',
        fillColor: '#ff0000',
        useFill: false,
        brushSize: 4,
      },
      canvasWidth: 100,
      canvasHeight: 100,
      layers: [],           // empty — corrupted data
      activeLayerId: 'gone',
      layersPanelOpen: true,
      historyIndex: -1,
    };

    // Mock backend
    (app as any)._backend = {
      state: { get: vi.fn(async () => fakeRecord) },
      history: { getEntries: vi.fn(async () => []) },
      blobs: { get: vi.fn(async () => new Blob()) },
    };

    // Stub _resetToFreshProject so it doesn't do real work
    (app as any)._resetToFreshProject = vi.fn(async () => {
      // Simulate a fresh project with one layer
      const layer = (app as any)._createLayer(100, 100);
      (app as any)._state = { ...(app as any)._state, layers: [layer], activeLayerId: layer.id };
    });

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    // Must not crash — should fall back to a fresh project
    await (app as any)._loadProject('test-project');

    // Should have at least one layer after recovery
    expect((app as any)._state.layers.length).toBeGreaterThanOrEqual(1);
    // The recovery should be clean — no error logged
    expect(errorSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it('does not mark a project dirty when a failed load falls back to a fresh project', async () => {
    const app = createAppWithCanvasSpies();
    Object.defineProperty(app, 'updateComplete', {
      configurable: true,
      get: () => Promise.resolve(true),
    });
    (app as any)._backend = {
      state: { get: vi.fn(async () => { throw new Error('read failed'); }) },
    };
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    await (app as any)._loadProject('test-project');

    // A save now would overwrite the stored project with the blank fallback.
    expect((app as any)._dirty).toBe(false);
    expect((app as any).canvas.resetView).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it('closes the layers panel on mobile and restores the desktop setting afterwards', () => {
    const app = createAppWithCanvasSpies();
    (app as any)._state = { ...(app as any)._state, layersPanelOpen: true };

    (app as any)._updateMobileLayout(400);
    expect((app as any)._state.layersPanelOpen).toBe(false);
    // Saves made while on mobile keep the desktop preference.
    expect((app as any)._desktopLayersPanelOpen).toBe(true);

    (app as any)._updateMobileLayout(1200);
    expect((app as any)._state.layersPanelOpen).toBe(true);
    expect((app as any)._desktopLayersPanelOpen).toBeNull();
  });

  it.each([[undefined], ['bogus'], ['toString']])('loads a stored brush mode of %s as Normal', async (stored) => {
    const app = createAppWithCanvasSpies();
    Object.defineProperty(app, 'updateComplete', { configurable: true, get: () => Promise.resolve(true) });
    (app as any)._backend = {
      state: { get: vi.fn(async () => ({
        toolSettings: { activeTool: 'pencil', strokeColor: '#000000', fillColor: '#ff0000', useFill: false, brushSize: 4, blendMode: stored },
        canvasWidth: 100,
        canvasHeight: 100,
        layers: [{ id: 'real-layer', name: 'Layer 1', visible: true, opacity: 1, imageBlobRef: 'ref1' }],
        activeLayerId: 'real-layer',
        layersPanelOpen: true,
        historyIndex: -1,
      })) },
      history: { getEntries: vi.fn(async () => []) },
      blobs: { get: vi.fn(async () => new Blob([new Uint8Array(4)], { type: 'image/png' })) },
    };
    const serMod = await import('../src/utils/storage-serialization.js');
    vi.spyOn(serMod, 'deserializeLayer').mockResolvedValue(makeLayer(100, 100, { id: 'real-layer', name: 'Layer 1' }));

    await (app as any)._loadProject('test-project');

    expect((app as any)._state.brush.blendMode).toBe('normal');
  });

  it.each([
    [{}, false, 20],
    [{ airbrush: true, airbrushRate: 45 }, true, 45],
    [{ airbrush: 'yes', airbrushRate: 1e9 }, false, 60],
    [{ airbrush: true, airbrushRate: 'fast' }, true, 20],
  ])('loads stored airbrush settings %j as %s at %s a second', async (stored, airbrush, rate) => {
    const app = createAppWithCanvasSpies();
    Object.defineProperty(app, 'updateComplete', { configurable: true, get: () => Promise.resolve(true) });
    (app as any)._backend = {
      state: { get: vi.fn(async () => ({
        toolSettings: { activeTool: 'pencil', strokeColor: '#000000', fillColor: '#ff0000', useFill: false, brushSize: 4, ...stored },
        canvasWidth: 100,
        canvasHeight: 100,
        layers: [{ id: 'real-layer', name: 'Layer 1', visible: true, opacity: 1, imageBlobRef: 'ref1' }],
        activeLayerId: 'real-layer',
        layersPanelOpen: true,
        historyIndex: -1,
      })) },
      history: { getEntries: vi.fn(async () => []) },
      blobs: { get: vi.fn(async () => new Blob([new Uint8Array(4)], { type: 'image/png' })) },
    };
    const serMod = await import('../src/utils/storage-serialization.js');
    vi.spyOn(serMod, 'deserializeLayer').mockResolvedValue(makeLayer(100, 100, { id: 'real-layer', name: 'Layer 1' }));

    await (app as any)._loadProject('test-project');

    expect((app as any)._state.brush.airbrush).toBe(airbrush);
    expect((app as any)._state.brush.airbrushRate).toBe(rate);
  });

  it.each([
    [{}, { sizeLength: 0, sizeUnit: 'distance', taperStart: 0 }],
    [{ fade: { sizeLength: 300, taperStart: 25 } }, { sizeLength: 300, sizeUnit: 'distance', taperStart: 25 }],
    [{ fade: { sizeLength: -4, taperStart: 'x' } }, { sizeLength: 0, sizeUnit: 'distance', taperStart: 0 }],
  ])('loads stored fade settings %j as %j', async (stored, fade) => {
    const app = createAppWithCanvasSpies();
    Object.defineProperty(app, 'updateComplete', { configurable: true, get: () => Promise.resolve(true) });
    (app as any)._backend = {
      state: { get: vi.fn(async () => ({
        toolSettings: { activeTool: 'pencil', strokeColor: '#000000', fillColor: '#ff0000', useFill: false, brushSize: 4, ...stored },
        canvasWidth: 100,
        canvasHeight: 100,
        layers: [{ id: 'real-layer', name: 'Layer 1', visible: true, opacity: 1, imageBlobRef: 'ref1' }],
        activeLayerId: 'real-layer',
        layersPanelOpen: true,
        historyIndex: -1,
      })) },
      history: { getEntries: vi.fn(async () => []) },
      blobs: { get: vi.fn(async () => new Blob([new Uint8Array(4)], { type: 'image/png' })) },
    };
    const serMod = await import('../src/utils/storage-serialization.js');
    vi.spyOn(serMod, 'deserializeLayer').mockResolvedValue(makeLayer(100, 100, { id: 'real-layer', name: 'Layer 1' }));

    await (app as any)._loadProject('test-project');

    expect((app as any)._state.brush.fade).toEqual(fade);
  });

  it.each([
    [{}, { pattern: 'none', scale: 1, depth: 0.8, mode: 'multiply', invert: false, depthPressure: false, perTip: false }],
    [{ texture: { pattern: 'canvas', scale: 2, depth: 0.5, mode: 'subtract', invert: true, depthPressure: true, perTip: true } }, { pattern: 'canvas', scale: 2, depth: 0.5, mode: 'subtract', invert: true, depthPressure: true, perTip: true }],
    [{ texture: { pattern: 4, scale: 50, depth: 'x', mode: 'bogus' } }, { pattern: 'none', scale: 4, depth: 0.8, mode: 'multiply', invert: false, depthPressure: false, perTip: false }],
  ])('loads stored texture settings %j as %j', async (stored, texture) => {
    const app = createAppWithCanvasSpies();
    Object.defineProperty(app, 'updateComplete', { configurable: true, get: () => Promise.resolve(true) });
    (app as any)._backend = {
      state: { get: vi.fn(async () => ({
        toolSettings: { activeTool: 'pencil', strokeColor: '#000000', fillColor: '#ff0000', useFill: false, brushSize: 4, ...stored },
        canvasWidth: 100,
        canvasHeight: 100,
        layers: [{ id: 'real-layer', name: 'Layer 1', visible: true, opacity: 1, imageBlobRef: 'ref1' }],
        activeLayerId: 'real-layer',
        layersPanelOpen: true,
        historyIndex: -1,
      })) },
      history: { getEntries: vi.fn(async () => []) },
      blobs: { get: vi.fn(async () => new Blob([new Uint8Array(4)], { type: 'image/png' })) },
    };
    const serMod = await import('../src/utils/storage-serialization.js');
    vi.spyOn(serMod, 'deserializeLayer').mockResolvedValue(makeLayer(100, 100, { id: 'real-layer', name: 'Layer 1' }));

    await (app as any)._loadProject('test-project');

    expect((app as any)._state.brush.texture).toEqual(texture);
  });

  it('restores advanced brush, crop, and text settings from saved project state', async () => {
    const app = createAppWithCanvasSpies();

    Object.defineProperty(app, 'updateComplete', {
      configurable: true,
      get: () => Promise.resolve(true),
    });

    const fakeRecord = {
      toolSettings: {
        activeTool: 'pencil' as const,
        strokeColor: '#102030',
        fillColor: '#405060',
        useFill: true,
        brushSize: 18,
        stampSize: 320,
        opacity: 0.4,
        flow: 0.6,
        hardness: 0.3,
        spacing: 0.2,
        pressureSize: false,
        pressureOpacity: true,
        pressureCurve: 'heavy' as const,
        tip: { shape: 'flat', aspect: 2, angle: 15, orientation: 'direction' as const },
        ink: { depletion: 0.2, depletionLength: 777, buildup: 0.5, wetness: 0.1 },
        dynamics: { sizeVelocity: -0.5, flowVelocity: 7, minSize: 0.2, tilt: 0.7 },
        jitter: { size: 0.4, angle: 3, roundness: 0.1 },
        scatter: { amount: 9, bothAxes: true, count: 4.4, countJitter: 0.3 },
        color: { hue: 3, saturation: 0.2, purity: -5, fgBgPressure: true, perTip: false },
        blendMode: 'color-burn',
        activePreset: 'flat',
        isPresetModified: true,
        cropAspectRatio: '16:9',
        fontFamily: 'serif',
        fontSize: 48,
        fontBold: true,
        fontItalic: true,
        eyedropperSampleAll: false,
        stabilizer: 35,
      },
      canvasWidth: 100,
      canvasHeight: 100,
      layers: [
        { id: 'real-layer', name: 'Layer 1', visible: true, opacity: 1, imageBlobRef: 'ref1' },
      ],
      activeLayerId: 'real-layer',
      layersPanelOpen: true,
      historyIndex: -1,
    };

    (app as any)._backend = {
      state: { get: vi.fn(async () => fakeRecord) },
      history: { getEntries: vi.fn(async () => []) },
      blobs: { get: vi.fn(async () => new Blob([new Uint8Array(4)], { type: 'image/png' })) },
    };

    const serMod = await import('../src/utils/storage-serialization.js');
    const deserSpy = vi.spyOn(serMod, 'deserializeLayer').mockResolvedValue(makeLayer(100, 100, {
      id: 'real-layer',
      name: 'Layer 1',
    }));

    await (app as any)._loadProject('test-project');

    expect((app as any)._state.brush).toMatchObject({
      size: 18,
      opacity: 0.4,
      flow: 0.6,
      hardness: 0.3,
      spacing: 0.2,
      pressureSize: false,
      pressureOpacity: true,
      pressureCurve: 'heavy',
      tip: { shape: 'flat', aspect: 2, angle: 15, orientation: 'direction' },
      ink: { depletion: 0.2, depletionLength: 777, buildup: 0.5, wetness: 0.1 },
      // Out of range, so clamped.
      dynamics: { sizeVelocity: -0.5, flowVelocity: 1, minSize: 0.2, tilt: 0.7 },
      jitter: { size: 0.4, angle: 1, roundness: 0.1, flow: 0 },
      // Out of range, so clamped.
      scatter: { amount: 5, bothAxes: true, count: 4, countJitter: 0.3 },
      // Out of range or missing, so clamped or defaulted.
      color: { hue: 1, saturation: 0.2, brightness: 0, purity: -1, fgBg: 0, fgBgPressure: true, perTip: false },
      blendMode: 'color-burn',
    });
    expect((app as any)._state.stampSize).toBe(320);
    expect((app as any)._state.activePreset).toBe('flat');
    expect((app as any)._state.isPresetModified).toBe(true);
    expect((app as any)._state.cropAspectRatio).toBe('16:9');
    expect((app as any)._state.fontFamily).toBe('serif');
    expect((app as any)._state.fontSize).toBe(48);
    expect((app as any)._state.fontBold).toBe(true);
    expect((app as any)._state.fontItalic).toBe(true);
    expect((app as any)._state.eyedropperSampleAll).toBe(false);
    expect((app as any)._state.stabilizer).toBe(35);

    deserSpy.mockRestore();
  });

  it('snapshots document dimensions before async serialization in _save', async () => {
    const app = new DrawingApp();

    const layer = makeLayer(200, 150);

    (app as any)._currentProject = { id: 'p1', name: 'P', createdAt: 0, updatedAt: 0, thumbnail: null };
    (app as any)._state = makeState({
      activeTool: 'pencil',
      layers: [layer],
      activeLayerId: layer.id,
      documentWidth: 200,
      documentHeight: 150,
    });
    (app as any)._dirty = true;
    (app as any)._dirtyVersion = 1;

    Object.defineProperty(app, 'canvas', {
      configurable: true,
      value: makeAppCanvasStub(),
    });

    // Intercept backend.state.save to capture the stateRecord
    let savedRecord: any = null;
    const fakeRef = 'blob-ref-1';
    (app as any)._backend = {
      blobs: { put: vi.fn(async () => fakeRef), deleteMany: vi.fn(async () => {}) },
      state: {
        get: vi.fn(async () => null),
        save: vi.fn(async (record: any) => { savedRecord = record; }),
      },
      history: { getEntries: vi.fn(async () => []), replaceAll: vi.fn(async () => {}), putEntries: vi.fn(async () => {}) },
      projects: {
        get: vi.fn(async () => ({ id: 'p1', name: 'P', createdAt: 0, updatedAt: 0, thumbnailRef: null })),
        update: vi.fn(async () => ({ id: 'p1', name: 'P', createdAt: 0, updatedAt: 0, thumbnailRef: null })),
        list: vi.fn(async () => []),
      },
    };

    // Mock serialization to avoid canvas.toBlob hanging in jsdom
    const serMod = await import('../src/utils/storage-serialization.js');
    const serSpy = vi.spyOn(serMod, 'serializeLayerFromImageData').mockResolvedValue(
      { id: 'l1', name: 'Layer 1', visible: true, opacity: 1, imageBlobRef: fakeRef as any },
    );

    // Start the save with flushing=true to skip the 1500ms indicator delay.
    const savePromise = (app as any)._save(true);

    // WHILE the save is in progress, change the document dimensions.
    // This simulates the user resizing the document during async serialization.
    (app as any)._state = {
      ...(app as any)._state,
      documentWidth: 800,
      documentHeight: 600,
    };

    await savePromise;

    // The saved record must use the ORIGINAL dimensions (200×150),
    // not the modified ones (800×600), because the snapshot was taken
    // before the async serialization.
    expect(savedRecord).not.toBeNull();
    expect(savedRecord.canvasWidth).toBe(200);
    expect(savedRecord.canvasHeight).toBe(150);

    serSpy.mockRestore();
  });

  it('persists advanced brush, crop, and text settings during save', async () => {
    const app = new DrawingApp();
    const layer = makeLayer(200, 150);

    (app as any)._currentProject = { id: 'p1', name: 'P', createdAt: 0, updatedAt: 0, thumbnail: null };
    (app as any)._state = makeState({
      activeTool: 'pencil',
      strokeColor: '#102030',
      fillColor: '#405060',
      useFill: true,
      brush: {
        size: 18,
        opacity: 0.4,
        flow: 0.6,
        hardness: 0.3,
        spacing: 0.2,
        pressureSize: false,
        pressureOpacity: true,
        pressureCurve: 'heavy',
        tip: { shape: 'flat', aspect: 2, angle: 15, orientation: 'direction' },
        ink: { depletion: 0.2, depletionLength: 777, buildup: 0.5, wetness: 0.1 },
        dynamics: { sizeVelocity: 0.3, flowVelocity: -0.2, minSize: 0.15, tilt: 0.4 },
        jitter: { size: 0.2, angle: 0.3, roundness: 0.6 },
        blendMode: 'color-burn',
      },
      activePreset: 'flat',
      isPresetModified: true,
      layers: [layer],
      activeLayerId: layer.id,
      documentWidth: 200,
      documentHeight: 150,
      cropAspectRatio: '16:9',
      fontFamily: 'serif',
      fontSize: 48,
      fontBold: true,
      fontItalic: true,
      eyedropperSampleAll: false,
      stabilizer: 35,
    });
    (app as any)._dirty = true;
    (app as any)._dirtyVersion = 1;

    Object.defineProperty(app, 'canvas', {
      configurable: true,
      value: makeAppCanvasStub(),
    });

    let savedRecord: any = null;
    const fakeRef = 'blob-ref-1';
    (app as any)._backend = {
      blobs: { put: vi.fn(async () => fakeRef), deleteMany: vi.fn(async () => {}) },
      state: {
        get: vi.fn(async () => null),
        save: vi.fn(async (record: any) => { savedRecord = record; }),
      },
      history: { getEntries: vi.fn(async () => []), replaceAll: vi.fn(async () => {}), putEntries: vi.fn(async () => {}) },
      projects: {
        get: vi.fn(async () => ({ id: 'p1', name: 'P', createdAt: 0, updatedAt: 0, thumbnailRef: null })),
        update: vi.fn(async () => ({ id: 'p1', name: 'P', createdAt: 0, updatedAt: 0, thumbnailRef: null })),
        list: vi.fn(async () => []),
      },
    };

    const serMod = await import('../src/utils/storage-serialization.js');
    const serSpy = vi.spyOn(serMod, 'serializeLayerFromImageData').mockResolvedValue(
      { id: layer.id, name: layer.name, visible: true, opacity: 1, imageBlobRef: fakeRef as any },
    );

    await (app as any)._save(true);

    expect(savedRecord.toolSettings).toMatchObject({
      activeTool: 'pencil',
      strokeColor: '#102030',
      fillColor: '#405060',
      useFill: true,
      brushSize: 18,
      stampSize: 120,
      opacity: 0.4,
      flow: 0.6,
      hardness: 0.3,
      spacing: 0.2,
      pressureSize: false,
      pressureOpacity: true,
      pressureCurve: 'heavy',
      tip: { shape: 'flat', aspect: 2, angle: 15, orientation: 'direction' },
      ink: { depletion: 0.2, depletionLength: 777, buildup: 0.5, wetness: 0.1 },
      dynamics: { sizeVelocity: 0.3, flowVelocity: -0.2, minSize: 0.15, tilt: 0.4 },
      jitter: { size: 0.2, angle: 0.3, roundness: 0.6 },
      blendMode: 'color-burn',
      activePreset: 'flat',
      isPresetModified: true,
      cropAspectRatio: '16:9',
      fontFamily: 'serif',
      fontSize: 48,
      fontBold: true,
      fontItalic: true,
      eyedropperSampleAll: false,
      stabilizer: 35,
    });

    serSpy.mockRestore();
  });
});
