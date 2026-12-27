import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ContextProvider } from '@lit/context';
import { ToolSettings } from '../src/components/tool-settings.ts';
import { AppToolbar } from '../src/components/app-toolbar.ts';
import { drawingContext, type DrawingContextValue } from '../src/contexts/drawing-context.ts';
import { NO_SYMMETRY, type SymmetrySettings } from '../src/engine/symmetry.ts';
import type { ToolType } from '../src/types.ts';
import { DrawingApp } from '../src/components/drawing-app.ts';
import { DrawingCanvas } from '../src/components/drawing-canvas.ts';
import { makeLayer, makeState } from './helpers.ts';

afterEach(() => document.body.replaceChildren());

async function mount(Element: typeof ToolSettings | typeof AppToolbar, activeTool: ToolType, symmetry: Partial<SymmetrySettings> = {}, { isMobile = false, childMode = false } = {}) {
  const host = document.createElement('div');
  const ctx = {
    state: makeState({ activeTool, childMode, symmetry: { ...NO_SYMMETRY, ...symmetry } }),
    isMobile, gestures: { turn: true, snap: true }, projectList: [], saving: false,
    setSymmetry: vi.fn(), toggleSymmetry: vi.fn(), placeSymmetryCentre: vi.fn(), setTool: vi.fn(),
  } as unknown as DrawingContextValue;
  new ContextProvider(host, { context: drawingContext, initialValue: ctx });
  const el = new Element();
  host.append(el);
  document.body.append(host);
  await el.updateComplete;
  const root = el.shadowRoot!;
  const click = async (node: HTMLElement) => { node.click(); await el.updateComplete; };
  return { root, ctx, click, el, trigger: () => root.querySelector<HTMLButtonElement>('.symmetry-trigger') };
}

const tile = (root: ShadowRoot, mode: string) => root.querySelector<HTMLButtonElement>(`.symmetry-tile[data-mode=${mode}]`)!;

describe('symmetry settings', () => {
  it('has a button for the brush, eraser, shapes and fill only', async () => {
    for (const tool of ['pencil', 'eraser', 'star', 'fill'] as const) expect((await mount(ToolSettings, tool)).trigger()).not.toBeNull();
    for (const tool of ['stamp', 'select', 'text', 'crop'] as const) expect((await mount(ToolSettings, tool)).trigger()).toBeNull();
  });

  it('opens a group of labelled tiles that say which is on', async () => {
    const { root, ctx, click, trigger } = await mount(ToolSettings, 'pencil', { mode: 'four' });
    await click(trigger()!);
    const group = root.querySelector('#symmetry-panel [role=group][aria-label=Symmetry]')!;
    const tiles = [...group.querySelectorAll('button')];
    expect(tiles.map(t => t.getAttribute('aria-label'))).toEqual(['Off', 'Left/Right', 'Up/Down', 'Four-way', 'Kaleidoscope']);
    expect(tiles.map(t => t.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'false', 'true', 'false']);
    await click(tile(root, 'vertical'));
    expect(ctx.setSymmetry).toHaveBeenCalledWith({ mode: 'vertical' });
  });

  it('highlights the button and names the mode while on', async () => {
    const off = (await mount(ToolSettings, 'pencil')).trigger()!;
    expect(off.classList.contains('on')).toBe(false);
    expect(off.title).toContain('(Y');
    const on = (await mount(ToolSettings, 'pencil', { mode: 'kaleidoscope' })).trigger()!;
    expect(on.classList.contains('on')).toBe(true);
    expect(on.getAttribute('aria-label')).toContain('Kaleidoscope');
  });

  it('offers slices for the kaleidoscope, and Reset centre once it was moved', async () => {
    const four = await mount(ToolSettings, 'pencil', { mode: 'four' });
    await four.click(four.trigger()!);
    expect(four.root.querySelector('#symmetry-slices')).toBeNull();
    expect(four.root.querySelector('#symmetry-panel')!.textContent).not.toContain('Reset centre');

    const { root, ctx, click, trigger } = await mount(ToolSettings, 'pencil', { mode: 'kaleidoscope', centre: { x: 3, y: 4 } });
    await click(trigger()!);
    const slices = root.querySelector<HTMLInputElement>('#symmetry-slices')!;
    expect([slices.min, slices.max, slices.value]).toEqual(['3', '16', '6']);
    slices.value = '9';
    slices.dispatchEvent(new Event('input'));
    expect(ctx.setSymmetry).toHaveBeenLastCalledWith({ slices: 9 });
    const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>('.symmetry-btn')].find(b => b.textContent === text)!;
    await click(button('Reset centre'));
    expect(ctx.setSymmetry).toHaveBeenLastCalledWith({ centre: null });
    await click(button('Move centre'));
    expect(ctx.placeSymmetryCentre).toHaveBeenCalled();
    expect(root.querySelector('#symmetry-panel')).toBeNull();
  });

  it('tilts by a slider that catches at 45 degrees when dragged, not by key', async () => {
    const { root, ctx, click, trigger } = await mount(ToolSettings, 'pencil', { mode: 'horizontal', angle: 10, guides: false });
    await click(trigger()!);
    const slider = root.querySelector<HTMLInputElement>('#symmetry-angle')!;
    expect(slider.value).toBe('10');
    const input = (value: string) => { slider.value = value; slider.dispatchEvent(new Event('input')); };
    input('47');
    expect(ctx.setSymmetry).toHaveBeenLastCalledWith({ angle: 47 });
    slider.dispatchEvent(new Event('pointerdown'));
    input('47');
    expect(ctx.setSymmetry).toHaveBeenLastCalledWith({ angle: 45 });
    await click(root.querySelector<HTMLButtonElement>('.symmetry-reset')!);
    expect(ctx.setSymmetry).toHaveBeenLastCalledWith({ angle: 0 });
    const guides = [...root.querySelectorAll('label')].find(l => l.textContent!.includes('Show symmetry lines'))!.querySelector('input')!;
    expect(guides.checked).toBe(false);
    guides.click();
    expect(ctx.setSymmetry).toHaveBeenLastCalledWith({ guides: true });
    // The button says symmetry is on all the same.
    expect(trigger()!.classList.contains('on')).toBe(true);
  });

  it('tolerates a context without the setting', async () => {
    const { el, ctx, root } = await mount(ToolSettings, 'pencil');
    delete (ctx.state as any).symmetry;
    (el as any).requestUpdate();
    await el.updateComplete;
    expect(root.querySelector('.symmetry-trigger')).not.toBeNull();
  });
});

describe('symmetry on the phone and in Child Mode', () => {
  it('puts the tiles in the tool sheet, below the brush size', async () => {
    const { root } = await mount(ToolSettings, 'pencil', {}, { isMobile: true });
    expect(root.querySelectorAll('.symmetry-tile[data-mode]')).toHaveLength(5);
    const size = root.querySelector('input[aria-label="Brush size"]')!;
    expect(tile(root, 'off').compareDocumentPosition(size) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
  });

  it('shows the drawing with its lines beside the sliders, which cover the canvas', async () => {
    const { root } = await mount(ToolSettings, 'pencil', { mode: 'kaleidoscope' }, { isMobile: true });
    expect(root.querySelector('symmetry-preview')!.symmetry).toMatchObject({ mode: 'kaleidoscope' });
    const desktop = await mount(ToolSettings, 'pencil', { mode: 'kaleidoscope' });
    await desktop.click(desktop.trigger()!);
    expect(desktop.root.querySelector('symmetry-preview')).toBeNull();
  });

  it('marks the tool on the bar while its strokes are repeated', async () => {
    const badge = async (tool: ToolType, mode: SymmetrySettings['mode']) => (await mount(AppToolbar, tool, { mode }, { isMobile: true })).root.querySelector('.symmetry-badge');
    expect(await badge('pencil', 'off')).toBeNull();
    expect(await badge('select', 'four')).toBeNull();
    expect(await badge('fill', 'four')).not.toBeNull();
    const on = await badge('pencil', 'four');
    expect(on!.closest('button')!.getAttribute('aria-label')).toBe('Pencil, Four-way symmetry on');
  });

  it('gives children one butterfly button, mirrored about the middle', async () => {
    const off = await mount(AppToolbar, 'pencil', {}, { isMobile: true, childMode: true });
    const b = off.root.querySelector<HTMLButtonElement>('button[aria-label="Butterfly mirror"]')!;
    expect(b.getAttribute('aria-pressed')).toBe('false');
    b.click();
    expect(off.ctx.toggleSymmetry).toHaveBeenCalled();
    const on = await mount(AppToolbar, 'pencil', { mode: 'horizontal' }, { isMobile: true, childMode: true });
    on.root.querySelector<HTMLButtonElement>('button[aria-label="Butterfly mirror"][aria-pressed=true]')!.click();
    expect(on.ctx.toggleSymmetry).toHaveBeenCalled();
  });

  it('turns back on what was turned off, a kaleidoscope included', () => {
    const app = new DrawingApp() as any;
    app._markDirty = vi.fn();
    app._toggleSymmetry();
    expect(app._state.symmetry.mode).toBe('horizontal');
    app._setSymmetry({ mode: 'kaleidoscope', slices: 8, angle: 15, centre: { x: 30, y: 40 } });
    const chosen = app._state.symmetry;
    app._toggleSymmetry();
    expect(app._state.symmetry.mode).toBe('off');
    app._toggleSymmetry();
    expect(app._state.symmetry).toEqual(chosen);
  });

  it('is the plain butterfly in Child Mode whatever was set up, which comes back after', () => {
    const app = new DrawingApp() as any;
    app._markDirty = vi.fn();
    app._setSymmetry({ mode: 'kaleidoscope', slices: 8, angle: 15, centre: { x: 30, y: 40 } });
    const chosen = app._state.symmetry, plain = { ...NO_SYMMETRY, mode: 'horizontal' };
    const childMode = (on: boolean) => app._buildContextValue().setChildMode(on);
    childMode(true);
    expect(app._state.symmetry).toEqual(plain);
    app._toggleSymmetry();
    app._toggleSymmetry();
    expect(app._state.symmetry).toEqual(plain);
    childMode(false);
    expect(app._state.symmetry).toEqual(chosen);
    // Off stays off, and Y still knows the kaleidoscope.
    app._toggleSymmetry();
    childMode(true);
    expect(app._state.symmetry.mode).toBe('off');
    app._toggleSymmetry();
    childMode(false);
    expect(app._state.symmetry.mode).toBe('off');
    app._toggleSymmetry();
    expect(app._state.symmetry).toEqual(chosen);
  });

  it('keeps the panel open when its own words are pressed', async () => {
    const { root, el, click, trigger } = await mount(ToolSettings, 'pencil', { mode: 'kaleidoscope' });
    await click(trigger()!);
    const panel = root.querySelector<HTMLElement>('#symmetry-panel')!;
    // What a press on text focuses is the nearest thing that can be: the panel, not the app around it.
    expect(panel.tabIndex).toBe(-1);
    expect(panel.hasAttribute('tabindex')).toBe(true);
    root.querySelector<HTMLElement>('.symmetry-tile')!.focus();
    panel.focus();
    await el.updateComplete;
    expect(root.querySelector('#symmetry-panel')).not.toBeNull();
  });
});

describe('moving the centre on the canvas', () => {
  beforeEach(() => vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} }));
  afterEach(() => vi.unstubAllGlobals());

  async function canvasWith(activeTool: ToolType, symmetry: object) {
    const layer = makeLayer(400, 300);
    const state = makeState({
      activeTool, layers: [layer], activeLayerId: layer.id, documentWidth: 400, documentHeight: 300,
      symmetry: { ...NO_SYMMETRY, mode: 'four', ...symmetry },
    });
    const host = document.createElement('div');
    const setSymmetry = vi.fn();
    new ContextProvider(host, { context: drawingContext, initialValue: { state, isMobile: true, projectList: [], setSymmetry } as any });
    const canvas = new DrawingCanvas() as any;
    host.append(canvas);
    document.body.append(host);
    await canvas.updateComplete;
    Object.assign(canvas, { _zoom: 1, _panX: 0, _panY: 0 });
    canvas._invalidateCanvasRect();
    const main = canvas.mainCanvas;
    Object.defineProperty(main, 'setPointerCapture', { configurable: true, value: vi.fn() });
    Object.defineProperty(main, 'releasePointerCapture', { configurable: true, value: vi.fn() });
    const touch = (type: string, x: number, y: number) => {
      const e = new MouseEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true });
      for (const [k, value] of Object.entries({ pointerId: 1, pointerType: 'touch', pressure: 0.5 })) Object.defineProperty(e, k, { value });
      main.dispatchEvent(e);
    };
    return { canvas, setSymmetry, touch };
  }

  it.each(['fill', 'pencil'] as const)('places it with a tap under %s, whose own taps act as the finger lifts', async tool => {
    const { canvas, setSymmetry, touch } = await canvasWith(tool, {});
    canvas.placeSymmetryCentre();
    touch('pointerdown', 100, 80);
    touch('pointerup', 100, 80);
    expect(setSymmetry).toHaveBeenCalledWith({ centre: { x: 100, y: 80 } });
    expect(canvas.isMovingSymmetryCentre).toBe(false);
  });

  it('is not ended by the Enter still held from starting it', async () => {
    const { canvas } = await canvasWith('pencil', {});
    canvas.placeSymmetryCentre();
    canvas.onSymmetryCentreKey(new KeyboardEvent('keydown', { key: 'Enter', repeat: true }));
    expect(canvas.isMovingSymmetryCentre).toBe(true);
    canvas.onSymmetryCentreKey(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(canvas.isMovingSymmetryCentre).toBe(false);
  });
});
