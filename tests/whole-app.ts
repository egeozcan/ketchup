import { afterEach, beforeEach, expect, vi } from 'vitest';
import { DrawingApp } from '../src/components/drawing-app.ts';
import { MockBackend } from '../src/storage/testing/mock-backend.ts';
import type { ProjectMeta as StorageProjectMeta } from '../src/storage/types.ts';
import { isPixelLayer, type Layer, type PixelLayer } from '../src/types.ts';
import * as historySize from '../src/utils/history-size.ts';
import { installStreams, polyfillModalDialogs } from './helpers.ts';
import { installPixelCanvas, limitCanvases } from './pixel-canvas.ts';

// The whole app in a page, on contexts that keep their pixels, as a person or
// a host has it.

export const SIDE = 100, PAGE = SIDE * SIDE * 4;
let apps: DrawingApp[] = [];

/** For the top of a test file. */
export function installWholeApp() {
  beforeEach(() => {
    installStreams();
    installPixelCanvas();
    polyfillModalDialogs();
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    localStorage.clear();
    sessionStorage.clear();
    // Someone who has been told of it: drawings are recorded, as they are unless that is switched off.
    localStorage.setItem('ketchup-time-lapse', JSON.stringify({ told: true }));
  });
  afterEach(async () => {
    for (const app of apps) app.remove();
    // Whatever leaving starts, on the backend it has. (What is still to be recorded is taken from the layers, which another test may count.)
    await settle();
    for (let i = 0; i < 100 && apps.some(app => (app as any)._recorder); i++) await settle(1);
    // One that takes longer would go on once the page of these tests is gone.
    for (const app of apps) (app as any)._endRecorder();
    apps = [];
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
}

export const settle = async (n = 10) => { for (let i = 0; i < n; i++) await new Promise(resolve => setTimeout(resolve, 0)); };

/** The whole app, with what its tests ask of it; without a backend it is embedded, and in memory. It has a document, unless something is to be done before it is `ready`. */
export async function start(backend?: MockBackend, { ready = true } = {}) {
  const app = new DrawingApp() as any;
  if (backend) app.storageBackend = backend;
  else app.embedded = true;
  apps.push(app);
  document.body.append(app);
  if (ready) await app.whenReady();
  const opened = async () => {
    // Looked at often, as an opening takes a few milliseconds here, and for as long as the test may take.
    await vi.waitFor(() => expect(app._switching).toBe(false), { interval: 5, timeout: 5000 });
    await app.updateComplete;
  };
  const says = {
    app, opened,
    context: () => app._buildContextValue(),
    name: (): string => app._currentProject.name,
    names: async () => (await app._backend.projects.list() as StorageProjectMeta[]).map(p => p.name).sort(),
    layers: (): Layer[] => app._state.layers,
    async open(project: StorageProjectMeta) {
      says.context().switchProject(project.id);
      await opened();
    },
    async create(name: string, width = SIDE, height = SIDE) {
      says.context().createProject(name, width, height);
      await opened();
    },
    /** Paints a pixel on the active layer, as a step to undo. */
    draw(n: number) {
      app.canvas._captureBeforeDraw();
      const { canvas } = app._state.layers.find((l: Layer) => l.id === app._state.activeLayerId) as PixelLayer;
      canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray([n, 0, 255, 200]), 1, 1), n % canvas.width, Math.floor(n / canvas.width));
      app.canvas._pushDrawHistory();
    },
    save: () => app._flushPendingSaveAndWait(),
    /** What there is of the open drawing: all pixels, a number to each, and where the undo stack stands. */
    looks: () => [
      app._state.layers.map((l: Layer) => (isPixelLayer(l)
        ? new Uint32Array(l.canvas.getContext('2d')!.getImageData(0, 0, l.canvas.width, l.canvas.height).data.buffer).join() : l.id)).join('|'),
      app.canvas.getHistory().map((e: { type: string }) => e.type).join(), app.canvas.getHistoryIndex(),
    ].join('#'),
    screen: () => app.shadowRoot.querySelector('.read-only'),
    buttons: () => [...app.shadowRoot.querySelectorAll('.read-only button')] as HTMLButtonElement[],
    notice: () => app.shadowRoot.querySelector('.notice:not(.update)') as HTMLElement | null,
  };
  return says;
}

/** Pages that the canvases of a drawing's size may take, and as many as the app takes the budget for. `s` has a drawing open already. */
export function room(limit: number, budget?: number, s?: Awaited<ReturnType<typeof start>>) {
  // (Not those of the view, nor the app's small ones: they are always the same few.)
  const canvases = limitCanvases(limit * PAGE, canvas => canvas.height === SIDE && canvas.dataset.picture === undefined);
  // One counts from when its context is asked for, and these have theirs.
  for (const layer of s?.layers() ?? []) if (isPixelLayer(layer)) layer.canvas.getContext('2d');
  if (budget !== undefined) vi.spyOn(historySize, 'openingBudget').mockReturnValue(budget * PAGE);
  return canvases;
}

export async function backendOf() {
  const backend = new MockBackend();
  await backend.init();
  return backend;
}
