import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ContextProvider } from '@lit/context';
import { DrawingCanvas } from '../src/components/drawing-canvas.ts';
import { ToolSettings } from '../src/components/tool-settings.ts';
import '../src/components/image-menu.ts';
import type { ImageMenu } from '../src/components/image-menu.ts';
import { drawingContext } from '../src/contexts/drawing-context.ts';
import { NO_SYMMETRY } from '../src/engine/symmetry.ts';
import type { ToolType } from '../src/types.ts';
import { makeBrush, makeCanvas, makeLayer, makeState } from './helpers.ts';

beforeEach(() => vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} }));
afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

/** The settings bar, the image menu and the canvas, side by side as in the app. */
async function editor(activeTool: ToolType, state: object = {}) {
  const layer = makeLayer(400, 300);
  const host = document.createElement('div');
  const setStrokeColor = vi.fn();
  new ContextProvider(host, {
    context: drawingContext,
    initialValue: {
      state: makeState({
        activeTool, layers: [layer], activeLayerId: layer.id, documentWidth: 400, documentHeight: 300,
        symmetry: { ...NO_SYMMETRY }, stampImage: makeCanvas(20, 20) as unknown as HTMLImageElement, ...state,
      }),
      isMobile: false, gestures: { turn: true, snap: true }, projectList: [], imageCommand: vi.fn(), setStrokeColor, getTransformValues: () => null,
    } as any,
  });
  const settings = new ToolSettings() as any, canvas = new DrawingCanvas() as any;
  const menu = document.createElement('image-menu') as ImageMenu;
  host.append(settings, menu, canvas);
  document.body.append(host);
  await Promise.all([settings.updateComplete, menu.updateComplete, canvas.updateComplete]);
  Object.assign(canvas, { _zoom: 1, _panX: 0, _panY: 0 });
  canvas._invalidateCanvasRect();
  const main = canvas.mainCanvas;
  for (const name of ['setPointerCapture', 'releasePointerCapture']) Object.defineProperty(main, name, { configurable: true, value: vi.fn() });
  const started = vi.spyOn(canvas._engine, 'begin'), stamped = vi.spyOn(canvas, '_createStampAsTransform').mockImplementation(() => {});
  const send = (type: string, x: number, y: number, pointerType = 'mouse') => {
    const e = new MouseEvent(type, { clientX: x, clientY: y, button: 0, buttons: type === 'pointerup' ? 0 : 1, bubbles: true, composed: true, cancelable: true });
    for (const [k, value] of Object.entries({ pointerId: 1, pointerType, pressure: 0.5, isPrimary: true })) Object.defineProperty(e, k, { value });
    main.dispatchEvent(e);
  };
  return { settings, menu, canvas, send, started, stamped, setStrokeColor, history: () => canvas._history.length as number };
}

const OPEN: Record<string, (e: Awaited<ReturnType<typeof editor>>) => void> = {
  'the symmetry panel': ({ settings }) => settings._togglePanel('symmetry'),
  'the brush settings': ({ settings }) => settings._togglePanel('brush'),
  'the colours': ({ settings }) => settings._togglePanel('color'),
  'the brush picker': ({ settings }) => settings._toggleBrushDropdown(),
  'the projects': ({ settings }) => settings._toggleProjectDropdown(),
  'the image menu': ({ menu }) => (menu as any)._show(),
};

describe('the press that closes a popover', () => {
  it.each(Object.keys(OPEN))('draws nothing when it only closes %s', async name => {
    const e = await editor('pencil');
    OPEN[name](e);
    await Promise.all([e.settings.updateComplete, e.menu.updateComplete]);
    e.send('pointerdown', 100, 100);
    e.send('pointermove', 102, 101);
    e.send('pointerup', 102, 101);
    expect(e.started).not.toHaveBeenCalled();
    expect(e.canvas.isGestureActive()).toBe(false);
    expect(e.history()).toBe(0);
    if (e.settings._openPanel === null && !(e.menu as any)._open && !e.settings._brushDropdownOpen && !e.settings._projectDropdownOpen) {
      // Closed: the next one draws.
      e.send('pointerdown', 100, 100);
      expect(e.started).toHaveBeenCalledTimes(1);
    }
  });

  it('draws from where it landed once it is a drag', async () => {
    const e = await editor('pencil', { brush: makeBrush({ airbrush: true }) });
    e.settings._togglePanel('symmetry');
    await e.settings.updateComplete;
    const stroke = vi.spyOn(e.canvas._engine, 'stroke');
    e.send('pointerdown', 100, 100);
    e.send('pointermove', 103, 100);
    expect(e.started).not.toHaveBeenCalled();
    e.send('pointermove', 120, 100);
    expect(e.started).toHaveBeenCalledTimes(1);
    expect(stroke.mock.calls.map(c => c[0])).toEqual([100, 103, 120]);
    e.send('pointermove', 100, 100);
    e.send('pointerup', 100, 100);
    expect(e.canvas._drawing).toBe(false);
  });

  it.each(['fill', 'stamp', 'text', 'eyedropper', 'rectangle'] as const)('does nothing with %s, which acts at the next', async tool => {
    const e = await editor(tool);
    const filled = vi.spyOn(e.canvas, '_advanceFill') as any;
    const acted = () => filled.mock.calls.some(([flush]: [boolean]) => !flush) || e.stamped.mock.calls.length > 0 || e.canvas._textEditing
      || e.setStrokeColor.mock.calls.length > 0 || e.canvas._drawing;
    vi.spyOn(e.canvas, '_sampleColor').mockReturnValue('#123456');
    e.settings._togglePanel('color');
    if (e.settings._openPanel === null || !e.settings._panelAvailable('color')) (e.menu as any)._show();
    await Promise.all([e.settings.updateComplete, e.menu.updateComplete]);
    e.send('pointerdown', 100, 100);
    expect(acted()).toBe(false);
    e.send('pointerup', 100, 100);
    expect(acted()).toBe(false);
    e.send('pointerdown', 100, 100);
    expect(acted()).toBe(true);
  });

  it('gives way to a pinch', async () => {
    const e = await editor('pencil');
    e.settings._togglePanel('symmetry');
    await e.settings.updateComplete;
    e.send('pointerdown', 100, 100, 'touch');
    e.canvas.cancelGesture();
    e.send('pointermove', 160, 100, 'touch');
    expect(e.started).not.toHaveBeenCalled();
  });

  it('forgets it when the canvas leaves the page or a stroke is asked to finish', async () => {
    const e = await editor('pencil');
    const hover = () => {
      const move = new MouseEvent('pointermove', { clientX: 90, clientY: 90, buttons: 0, bubbles: true });
      for (const [k, value] of Object.entries({ pointerId: 1, pointerType: 'mouse', pressure: 0 })) Object.defineProperty(move, k, { value });
      e.canvas.mainCanvas.dispatchEvent(move);
    };
    OPEN['the symmetry panel'](e);
    e.send('pointerdown', 40, 40);
    const host = e.canvas.parentElement!;
    e.canvas.remove();
    host.append(e.canvas);
    hover();
    expect(e.started).not.toHaveBeenCalled();

    OPEN['the symmetry panel'](e);
    e.send('pointerdown', 40, 40);
    e.canvas.finishStroke();
    e.send('pointermove', 90, 90);
    expect(e.started).not.toHaveBeenCalled();
    e.send('pointerup', 90, 90);
    expect(e.history()).toBe(0);
  });
});
