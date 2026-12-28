import { expect, onTestFinished, vi } from 'vitest';
import { DrawingApp } from '../src/components/drawing-app.ts';
import { DrawingCanvas } from '../src/components/drawing-canvas.ts';
import type { Mask } from '../src/engine/mask.ts';
import { MockBackend } from '../src/storage/testing/mock-backend.ts';
import type { StorageBackend } from '../src/storage/types.ts';
import { isPixelLayer, type Layer, type PixelLayer } from '../src/types.ts';
import { attachCanvasElements, makeState } from './helpers.ts';

// The real app and the real canvas, saving to and loading from a real backend,
// neither attached to a page: for tests on 2D contexts that keep their pixels
// (installPixelCanvas).

/** All of a mask's size and coverage, as something to compare. */
export const covers = (mask: Mask | null) => mask && [mask.width, mask.height, ...mask.read(0, 0, mask.width, mask.height)].join();

/** An editor with nothing open but these layers, on `backend`. Its view is as large as they are unless `view` says otherwise. */
export function openEditor(backend: StorageBackend, layers: Layer[], view?: { width: number; height: number }) {
  const { width, height } = layers.find(isPixelLayer)!.canvas;
  const app = new DrawingApp() as any;
  const canvas = new DrawingCanvas();
  app._state = makeState({ layers, activeLayerId: layers[0].id, documentWidth: width, documentHeight: height });
  app._backend = backend;
  Object.defineProperty(app, 'canvas', { configurable: true, value: canvas });
  Object.defineProperty(app, 'updateComplete', { configurable: true, get: () => Promise.resolve(true) });
  let context: any, contextOf: unknown, replaced: unknown;
  Object.defineProperty(canvas, '_ctx', { value: {
    get value() {
      if (contextOf !== app._state) {
        contextOf = app._state;
        context = app._buildContextValue();
      }
      return replaced ?? context;
    },
    // As a press being played back does for as long as that takes.
    set value(value) { replaced = value === context ? undefined : value; },
  } });
  Object.defineProperties(canvas, { _vw: { value: view?.width ?? width }, _vh: { value: view?.height ?? height } });
  attachCanvasElements(canvas, view?.width ?? width, view?.height ?? height);
  canvas.longWork = app._longWork;
  (canvas as any).requestUpdate = vi.fn();
  canvas.addEventListener('history-change', e => app._onHistoryChange(e));
  canvas.addEventListener('open-step', () => app._markDirty());
  canvas.addEventListener('selection-change', () => app._onSelectionChange());
  canvas.addEventListener('layer-undo', e => app._onLayerUndo(e));
  canvas.addEventListener('crop-commit', e => app._onCropCommit(e));
  canvas.addEventListener('painted', e => app._onPainted(e as CustomEvent));
  canvas.addEventListener('change-failed', e => app._onChangeFailed((e as CustomEvent).detail));
  // What records its drawing goes on by timers, which would find no page any more.
  onTestFinished(() => app._endRecorder());

  const layer = (): PixelLayer => app._state.layers.find((l: Layer) => l.id === app._state.activeLayerId);
  return {
    app, canvas, layer,
    /** The bottom layer's. */
    pixels: () => {
      const bottom: HTMLCanvasElement = app._state.layers[0].canvas;
      return [...bottom.getContext('2d')!.getImageData(0, 0, bottom.width, bottom.height).data].join();
    },
    types: () => canvas.getHistory().map(e => e.type),
    selected: () => covers(canvas.selection),
    /** Paints a pixel as a stroke would: an undoable patch. (Not opaque: those are stored as PNG where that is smaller, which nothing here can encode.) */
    draw(n: number) {
      (canvas as any)._captureBeforeDraw();
      layer().canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray([n, 0, 255, 200]), 1, 1), n % width, Math.floor(n / width));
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

/** An editor with a project of its own open, made of what `layers` gives, that can be saved and opened again as a reload would. */
export async function storedEditor(layers: () => Layer[], backend: StorageBackend = new MockBackend(), view?: { width: number; height: number }) {
  await backend.init();
  const project = await backend.projects.create({ name: 'P', thumbnailRef: null });
  const first = openEditor(backend, layers(), view);
  first.app._currentProject = project;
  /** Opens what is stored as a reload would. */
  const reload = async () => {
    const next = openEditor(backend, layers(), view);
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
