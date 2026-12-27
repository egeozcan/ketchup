import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ContextProvider } from '@lit/context';
import { AppToolbar } from '../src/components/app-toolbar.ts';
import { GuideOverlay } from '../src/components/guide-overlay.ts';
import type { SymmetryPreview } from '../src/components/symmetry-preview.ts';
import { ToolSettings } from '../src/components/tool-settings.ts';
import { drawingContext, type DrawingContextValue } from '../src/contexts/drawing-context.ts';
import { firstPlacement, NO_GUIDES, normalizeGuides, type GuideKind, type GuideSettings } from '../src/engine/guides.ts';
import { NO_SYMMETRY } from '../src/engine/symmetry.ts';
import type { ToolType } from '../src/types.ts';
import { makeState } from './helpers.ts';
import { installWholeApp, settle, start } from './whole-app.ts';

// Setting up guides: the panel of the bar, the phone's sheet, and the keys.

const W = 800, H = 600;

/** One of the app's parts, with the guides as the app would keep them. */
async function mount(Element: typeof ToolSettings | typeof AppToolbar, guides: Partial<GuideSettings> = {}, { tool = 'pencil' as ToolType, isMobile = false, childMode = false, symmetry = {} } = {}) {
  const host = document.createElement('div');
  const state = (s: GuideSettings) => makeState({ activeTool: tool, childMode, documentWidth: W, documentHeight: H, guides: s, symmetry: { ...NO_SYMMETRY, ...symmetry } });
  const ctx = {
    state: state(normalizeGuides({ ...NO_GUIDES, ...guides }, W, H)), isMobile, gestures: { turn: true, snap: true }, projectList: [], saving: false,
    setSymmetry: vi.fn(), toggleSymmetry: vi.fn(), placeSymmetryCentre: vi.fn(), setTool: vi.fn(), toggleGuides: vi.fn(), editGuidePoints: vi.fn(), drawSmall: vi.fn(() => null),
  } as unknown as DrawingContextValue;
  const provider = new ContextProvider(host, { context: drawingContext, initialValue: ctx });
  const now = { ctx };
  (ctx as any).setGuides = vi.fn((change: Partial<GuideSettings>) => {
    now.ctx = { ...now.ctx, state: state(normalizeGuides({ ...now.ctx.state.guides, ...change }, W, H)) };
    provider.setValue(now.ctx);
  });
  const el = new Element();
  host.append(el);
  document.body.append(host);
  await el.updateComplete;
  const root = el.shadowRoot!;
  const find = <T extends HTMLElement = HTMLElement>(selector: string) => root.querySelector<T>(selector);
  const click = async (node: HTMLElement) => { node.click(); await el.updateComplete; };
  const field = async (label: string, value: string, type = 'change') => {
    const input = find<HTMLInputElement>(`input[aria-label="${label}"]`)!;
    input.value = value;
    input.dispatchEvent(new Event(type, { bubbles: true }));
    await el.updateComplete;
    return input;
  };
  const open = async () => { if (!isMobile) await click(find('.symmetry-trigger')!); };
  const guidesNow = () => now.ctx.state.guides;
  return { root, el, ctx, find, click, field, open, guides: guidesNow, tiles: () => [...root.querySelectorAll<HTMLButtonElement>('.symmetry-tile[data-guide]')] };
}
const tile = (at: Awaited<ReturnType<typeof mount>>, kind: string) => at.tiles().find(t => t.dataset.guide === kind)!;
const labels = (at: Awaited<ReturnType<typeof mount>>, selector: string) => [...at.root.querySelectorAll<HTMLElement>(selector)].map(el => el.getAttribute('aria-label') ?? el.textContent!.trim());

describe('the panel', () => {
  afterEach(() => document.body.replaceChildren());

  it.each([false, true])('has a tile for each kind and one for none, which say what is on (phone: %s)', async isMobile => {
    const at = await mount(ToolSettings, {}, { isMobile });
    await at.open();
    expect(at.tiles().map(t => [t.dataset.guide, t.getAttribute('aria-label'), t.getAttribute('aria-pressed')])).toEqual([
      ['off', 'Off', 'true'], ['one', '1-point perspective', 'false'], ['two', '2-point perspective', 'false'], ['three', '3-point perspective', 'false'], ['grid', 'Grid', 'false'], ['isometric', 'Isometric grid', 'false'],
    ]);
    // Nothing to set while there are none.
    expect([at.find('#guide-spacing'), at.find('.guide-point'), at.find('.guide-hint')]).toEqual([null, null, null]);
    await at.click(tile(at, 'two'));
    expect(at.guides()).toMatchObject({ on: true, kind: 'two', placed: { two: firstPlacement('two', W, H) } });
    expect(at.tiles().filter(t => t.getAttribute('aria-pressed') === 'true').map(t => t.dataset.guide)).toEqual(['two']);
    // It keeps its kind while it is off.
    await at.click(tile(at, 'off'));
    expect([at.guides().on, at.guides().kind, at.guides().placed.two]).toEqual([false, 'two', firstPlacement('two', W, H)]);
  });

  it('has fields for where the points are, which take what is typed as they are left', async () => {
    const at = await mount(ToolSettings, { on: true, kind: 'three' });
    await at.open();
    expect(labels(at, '.guide-number')).toEqual(['Point 1, X', 'Point 1, Y', 'Point 2, X', 'Point 2, Y', 'Point 3, X', 'Point 3, Y']);
    expect(at.find<HTMLInputElement>('.guide-number')!.value).toBe('-400');
    const [p1, p2, p3] = at.guides().placed.three!.points;
    await at.field('Point 2, X', '5400.25');
    expect(at.guides().placed.three!.points).toEqual([p1, { x: 5400.25, y: p2.y }, p3]);
    // Two of them are never the same.
    await at.field('Point 1, X', '5400.25');
    expect(at.guides().placed.three!.points[1]).toEqual({ x: 5401.25, y: p2.y });
    const calls = vi.mocked(at.ctx.setGuides).mock.calls.length;
    expect((await at.field('Point 3, Y', '')).value).toBe(String(p3.y));
    expect((await at.field('Point 3, Y', String(p3.y))).value).toBe(String(p3.y));
    expect(at.ctx.setGuides).toHaveBeenCalledTimes(calls);
    await at.field('Point 3, Y', '9e9');
    expect(at.guides().placed.three!.points[2].y).toBe(1e6);
  });

  it('on the phone gives the numbers of the points the width of the sheet, and has only what is short beside the picture', async () => {
    const beside = (at: Awaited<ReturnType<typeof mount>>) => [...at.find('symmetry-preview')!.parentElement!.querySelectorAll('button, input')].map(e => e.id || e.getAttribute('aria-label') || (e.closest('label') ?? e).textContent!.trim());
    expect(beside(await mount(ToolSettings, { on: true, kind: 'three' }, { isMobile: true }))).toEqual(['Edit points', 'Show lines', 'Follow']);
    // (Those of a grid are short.)
    expect(beside(await mount(ToolSettings, { on: true, kind: 'grid' }, { isMobile: true }))).toEqual(['guide-spacing', 'Spacing', 'guide-angle', 'Reset the angle of the lines']);
  });

  it.each([false, true])('keeps the keyboard in a field after Enter, as the panel would close without it, but not on the phone (phone: %s)', async isMobile => {
    const at = await mount(ToolSettings, { on: true, kind: 'two' }, { isMobile });
    await at.open();
    const input = at.find<HTMLInputElement>('input[aria-label="Point 2, X"]')!;
    input.focus();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, composed: true, cancelable: true }));
    await at.el.updateComplete;
    expect(at.root.activeElement === input).toBe(!isMobile);
    expect(at.find('input[aria-label="Point 2, X"]')).toBe(input);
  });

  it('has the lean of the horizon with one point, and no number for one', async () => {
    const at = await mount(ToolSettings, { on: true, kind: 'one' });
    await at.open();
    expect(labels(at, '.guide-number')).toEqual(['Point, X', 'Point, Y', 'Lean of the horizon']);
    await at.field('Lean of the horizon', '7.5');
    expect(at.guides().placed.one!.angle).toBe(7.5);
    expect(at.find('.guide-hint')!.textContent).toContain('across it for the wall in front');
  });

  it('has Spacing and Angle for grids, which catches at none when it is dragged', async () => {
    const at = await mount(ToolSettings, { on: true, kind: 'isometric' });
    await at.open();
    expect(at.find('button.symmetry-btn[title*=beside]')).toBeNull();
    const spacing = at.find<HTMLInputElement>('#guide-spacing')!, angle = at.find<HTMLInputElement>('#guide-angle')!;
    const drag = async (input: HTMLInputElement, value: number, how: 'pointerdown' | 'keydown' = 'pointerdown') => {
      input.dispatchEvent(new Event(how));
      input.value = String(value);
      input.dispatchEvent(new Event('input'));
      await at.el.updateComplete;
    };
    expect([angle.min, angle.max, spacing.getAttribute('aria-valuetext')]).toEqual(['-30', '30', '50 pixels']);
    await drag(spacing, 0);
    expect(at.guides().placed.isometric!.spacing).toBe(4);
    await drag(spacing, Number(spacing.max));
    expect(at.guides().placed.isometric!.spacing).toBe(1024);
    await at.field('Spacing', '32.5');
    expect(at.guides().placed.isometric!.spacing).toBe(32.5);
    await drag(angle, 14);
    expect(at.guides().placed.isometric!.angle).toBe(14);
    const reset = at.find<HTMLButtonElement>('button[aria-label="Reset the angle of the lines"]')!;
    expect(reset.disabled).toBe(false);
    await drag(angle, 2);
    expect([at.guides().placed.isometric!.angle, reset.disabled]).toEqual([0, true]);
    await drag(angle, 2, 'keydown');
    expect(at.guides().placed.isometric!.angle).toBe(2);
    await at.click(reset);
    expect(at.guides().placed.isometric!.angle).toBe(0);
    await at.click(tile(at, 'grid'));
    expect(at.find<HTMLInputElement>('#guide-angle')!.max).toBe('45');
    expect(at.find('.guide-hint')).toBeNull();
  });

  it('turns the lines and following on and off, and says how rectangles lie while they follow', async () => {
    const at = await mount(ToolSettings, { on: true, kind: 'two' });
    await at.open();
    const box = (text: string) => [...at.root.querySelectorAll('label')].find(l => l.textContent!.trim() === text)!.querySelector('input')!;
    expect(at.find('.guide-hint')!.textContent).toBe('Rectangles: drag level for the floor, slanted for a wall.');
    for (const [text, key] of [['Show lines', 'lines'], ['Follow', 'follow']] as const) {
      expect(box(text).checked).toBe(true);
      await at.click(box(text));
      expect([at.guides()[key], box(text).checked]).toEqual([false, false]);
    }
    expect(at.find('.guide-hint')).toBeNull();
  });

  it.each([false, true])('gives way to the canvas for "Edit points" (phone: %s)', async isMobile => {
    const at = await mount(ToolSettings, { on: true, kind: 'one' }, { isMobile });
    await at.open();
    const closed = vi.fn();
    at.el.addEventListener('close-popover', closed);
    await at.click([...at.root.querySelectorAll<HTMLButtonElement>('.symmetry-btn')].find(b => b.textContent!.trim() === 'Edit points')!);
    expect(at.ctx.editGuidePoints).toHaveBeenCalledTimes(1);
    expect(isMobile ? closed.mock.calls.length : at.find('#symmetry-panel')).toBe(isMobile ? 1 : null);
  });

  it('is under one button with symmetry, whose lines have a switch of their own', async () => {
    const button = async (guides: Partial<GuideSettings>, symmetry = {}) => {
      const at = await mount(ToolSettings, guides, { symmetry }), b = at.find('.symmetry-trigger')!;
      return { on: b.classList.contains('on'), label: b.getAttribute('aria-label')!, title: b.title, icon: b.querySelector('svg')!.innerHTML, says: b.querySelector('.symmetry-trigger-label')!.textContent };
    };
    const off = await button({}), guided = await button({ on: true, kind: 'two' }), mirrored = await button({}, { mode: 'four' }), both = await button({ on: true, kind: 'grid' }, { mode: 'four' });
    expect([off.on, off.label, off.says]).toEqual([false, 'Symmetry and guides', 'Guides']);
    expect(off.title).toBe('Symmetry (Y turns it on) and guides (Shift+Y turns them on)');
    expect([guided.on, guided.label]).toEqual([true, 'Symmetry (Y turns it on) and guides: 2-point perspective (Shift+Y turns them off)']);
    expect([both.on, both.label]).toEqual([true, 'Symmetry: Four-way (Y turns it off) and guides: Grid (Shift+Y turns them on)'.replace('them on', 'them off')]);
    // Symmetry's icon, as before, where that is on.
    expect(mirrored.icon).toBe(both.icon);
    expect(guided.icon).not.toBe(off.icon);
    const at = await mount(ToolSettings, { on: true, kind: 'grid' }, { symmetry: { mode: 'four' } });
    await at.open();
    expect(labels(at, '.panel-heading')).toEqual(['Symmetry', 'Perspective and grids']);
    expect(at.root.querySelector('#symmetry-panel')!.textContent).toMatch(/Show symmetry lines[\s\S]*Show lines/);
    for (const tool of ['stamp', 'select', 'text', 'crop'] as const) expect((await mount(ToolSettings, { on: true }, { tool })).find('.symmetry-trigger')).toBeNull();
  });

  it('has the phone show the drawing with the lines, also where they are turned off, and with symmetry on in both pictures', async () => {
    const at = await mount(ToolSettings, { on: true, kind: 'grid', lines: false }, { isMobile: true, symmetry: { mode: 'horizontal' } });
    const pictures = [...at.root.querySelectorAll<SymmetryPreview>('symmetry-preview')];
    expect(pictures).toHaveLength(2);
    for (const picture of pictures) expect([picture.guides, picture.symmetry.mode, picture.docWidth]).toEqual([at.guides(), 'horizontal', W]);
    expect((await mount(ToolSettings, { on: true }, {})).find('symmetry-preview')).toBeNull();
  });
});

describe('the tool in the bar', () => {
  afterEach(() => document.body.replaceChildren());

  it('has a badge while there are guides that it goes by, and says so', async () => {
    const at = await mount(AppToolbar, { on: true, kind: 'isometric' }, { isMobile: true }), button = at.find('.guide-badge')!.closest('button')!;
    expect(button.getAttribute('aria-label') ?? button.title).toContain(', Isometric grid on');
    const both = await mount(AppToolbar, { on: true, kind: 'isometric' }, { isMobile: true, symmetry: { mode: 'four' } });
    expect(both.root.querySelectorAll('.symmetry-badge')).toHaveLength(2);
    expect((await mount(AppToolbar, { on: true }, { isMobile: true, tool: 'select' })).find('.guide-badge')).toBeNull();
    expect((await mount(AppToolbar, { on: true }, { childMode: true, isMobile: true })).find('.guide-badge')).toBeNull();
    expect((await mount(AppToolbar, {}, { isMobile: true })).find('.guide-badge')).toBeNull();
  });
});

describe('in the app', () => {
  installWholeApp();
  beforeEach(() => { vi.spyOn(GuideOverlay.prototype, 'update').mockImplementation(() => {}); });

  const press = (app: any, key: string, held: KeyboardEventInit = {}) => {
    const e = new KeyboardEvent('keydown', { key, bubbles: true, composed: true, cancelable: true, ...held });
    app.dispatchEvent(e);
    return e.defaultPrevented;
  };

  it('go on and off with Shift+Y, before any kind was chosen too, and stay with their project', async () => {
    const backend = new (await import('../src/storage/testing/mock-backend.ts')).MockBackend(), s = await start(backend);
    expect(s.app._state.guides).toEqual(NO_GUIDES);
    expect(press(s.app, 'Y', { shiftKey: true })).toBe(true);
    expect(s.app._state.guides).toMatchObject({ on: true, kind: 'one' });
    expect(s.app._state.symmetry.mode).toBe('off');
    s.context().setGuides({ kind: 'grid', placed: { grid: { points: [{ x: 5, y: 6 }], angle: 10, spacing: 20 } } });
    press(s.app, 'Y', { shiftKey: true });
    const off = s.app._state.guides;
    expect([off.on, off.kind]).toEqual([false, 'grid']);
    // Under a tool that has nothing to do with them, nothing would say so.
    s.context().setTool('select');
    expect(press(s.app, 'Y', { shiftKey: true })).toBe(false);
    s.context().setTool('pencil');
    s.draw(3);
    await s.save();
    const first = s.app._currentProject;
    await s.create('Another');
    expect(s.app._state.guides).toEqual(NO_GUIDES);
    await s.open(first);
    expect(s.app._state.guides).toEqual(off);
    await s.save();
    s.app.remove();
    await settle();
    const again = await start(backend);
    if (again.name() !== first.name) await again.open(first);
    expect(again.app._state.guides).toEqual(off);
    press(again.app, 'Y', { shiftKey: true });
    expect(again.app._state.guides).toMatchObject({ on: true, kind: 'grid', placed: { grid: { points: [{ x: 5, y: 6 }], angle: 10, spacing: 20 } } });
  });

  it('are nothing for a child, and come back after', async () => {
    const s = await start();
    s.context().setGuides({ on: true, kind: 'two' as GuideKind });
    const chosen = s.app._state.guides;
    s.context().setChildMode(true);
    await s.app.updateComplete;
    expect([s.app.canvas._guide, press(s.app, 'Y', { shiftKey: true })]).toEqual([null, false]);
    s.context().setChildMode(false);
    await s.app.updateComplete;
    expect([s.app._state.guides, s.app.canvas._guide.kind]).toEqual([chosen, 'two']);
  });

  it('have a canvas only while there are lines to show', async () => {
    const s = await start(), has = async () => { await s.app.updateComplete; await s.app.canvas.updateComplete; return s.app.canvas.renderRoot.querySelector('#guides') !== null; };
    expect(await has()).toBe(false);
    s.context().setGuides({ on: true });
    expect(await has()).toBe(true);
    s.context().setGuides({ lines: false });
    expect(await has()).toBe(false);
    // While its points are edited they show all the same, with the buttons that end that.
    s.context().editGuidePoints();
    s.app.canvas.requestUpdate();
    expect(await has()).toBe(true);
    const buttons = [...s.app.canvas.renderRoot.querySelectorAll('.crop-actions button')] as HTMLButtonElement[];
    expect(buttons.map(b => b.textContent!.trim())).toEqual(['Done', 'Cancel', 'Reset']);
    press(s.app, 'ArrowRight');
    await has();
    expect(s.app.canvas.renderRoot.querySelector('.crop-actions [role=status]').textContent).toBe('Point at 401, 270');
    buttons[1].click();
    expect(await has()).toBe(false);
    expect(s.app._state.guides.placed.one.points).toEqual([{ x: 400, y: 270 }]);
  });
});
