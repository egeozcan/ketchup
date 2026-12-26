import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { asSeen, toDocument, toView, type View } from '../src/utils/view.ts';
import type { ToolType } from '../src/types.ts';
import { installStreams } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { PAN, ZOOM, press, selectionEditor } from './selection-editor.ts';
import { TimedMessageChannel } from './timed-message-channel.ts';

// Turning the view by two fingers, a drag with Space, and keys, with the real
// app and canvas. The view is 560 × 400, with the page at 400% in its middle.

beforeEach(() => {
  installStreams();
  installPixelCanvas();
  localStorage.clear();
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const MIDDLE = { x: 280, y: 200 };
type Held = { shiftKey?: boolean; altKey?: boolean; id?: number; type?: string };

async function editor(tool: ToolType = 'pencil', options: Parameters<typeof selectionEditor>[0] = {}) {
  const s = await selectionEditor({ tool, ...options });
  /** By points of the view. */
  const send = (what: Parameters<typeof s.send>[0], x: number, y: number, held?: Held) => s.send(what, (x - PAN.x) / ZOOM, (y - PAN.y) / ZOOM, held);
  /** Two fingers so far apart about a point, that go round by some degrees. */
  const fingers = (at: { x: number; y: number }, apart: number, degrees: number, { ids = [1, 2], lift = true, dx = 0 } = {}) => {
    const put = (what: 'Down' | 'Move' | 'Up', by: number, share = 0) => ids.forEach((id, i) => {
      const t = (by + i * 180) * Math.PI / 180;
      send(what, at.x + dx * share + Math.cos(t) * apart / 2, at.y + Math.sin(t) * apart / 2, { id, type: 'touch' });
    });
    put('Down', 0);
    for (let i = 1; i <= 60; i++) put('Move', degrees * i / 60, i / 60);
    if (lift) put('Up', degrees, 1);
  };
  const view = (): View => s.c._view;
  const lies = () => [+view().angle.toFixed(6), view().mirrored];
  return { ...s, sendAt: send, fingers, view, lies };
}

describe('two fingers', () => {
  it('turn the page with what is between them staying there, and leave no step and no paint', async () => {
    const s = await editor(), under = toDocument(s.view(), { x: 200, y: 150 }), before = s.pixels();
    s.fingers({ x: 200, y: 150 }, 200, 60, { dx: 40, lift: false });
    expect(s.view().angle).toBeGreaterThan(40);
    expect(s.view().angle).toBeLessThan(45);
    const now = toView(s.view(), under);
    expect(now.x).toBeCloseTo(240, 6);
    expect(now.y).toBeCloseTo(150, 6);
    expect(s.status()).not.toMatch(/turned/);
    s.sendAt('Up', 0, 0, { id: 1, type: 'touch' });
    // What lies at an angle isn't on whole pixels, and is told once.
    expect(s.status()).toBe(`View turned by ${Math.round(s.view().angle)}°`);
    expect(toView(s.view(), under).x).toBeCloseTo(240, 6);
    s.sendAt('Up', 0, 0, { id: 2, type: 'touch' });
    expect([s.steps(), s.pixels()]).toEqual([0, before]);
  });

  it('have it lie on whole pixels where it is caught at a quarter turn', async () => {
    const s = await editor();
    s.fingers({ x: 201.3, y: 150.7 }, 300, 104, { lift: false });
    expect(s.view().angle).toBe(90);
    expect(Number.isInteger(s.view().panX)).toBe(false);
    s.sendAt('Up', 0, 0, { id: 1, type: 'touch' });
    expect([Number.isInteger(s.view().panX), Number.isInteger(s.view().panY)]).toEqual([true, true]);
  });

  it('only pinch and pan while they go round by less, as they always did', async () => {
    const s = await editor(), t = await editor();
    t.app._gestures = { turn: false };
    for (const e of [s, t]) e.fingers({ x: 200, y: 150 }, 200, 14, { dx: 33 });
    expect(s.view()).toEqual(t.view());
    expect(s.lies()).toEqual([0, false]);
    // Nor is a pan that was there before put on whole pixels by that.
    expect(Number.isInteger(s.view().panX)).toBe(false);
  });

  it('don\'t turn it where that is switched off, or in Child Mode', async () => {
    const s = await editor();
    s.app._buildContextValue().setGestures({ turn: false });
    s.app._state = { ...s.app._state };
    s.fingers(MIDDLE, 200, 90);
    expect(s.lies()).toEqual([0, false]);
    s.app._buildContextValue().setGestures({ turn: true });
    s.app._state = { ...s.app._state };
    s.fingers(MIDDLE, 200, 90);
    expect(s.view().angle).toBeGreaterThan(60);
    s.app._buildContextValue().viewCommand('upright');
    s.app._state = { ...s.app._state, childMode: true };
    s.fingers(MIDDLE, 200, 90);
    expect(s.lies()).toEqual([0, false]);
  });

  it('begin afresh when a third takes over from one of them', async () => {
    const s = await editor();
    s.fingers(MIDDLE, 200, 40, { lift: false });
    const { angle } = s.view();
    expect(angle).toBeGreaterThan(20);
    s.sendAt('Down', 100, 380, { id: 3, type: 'touch' });
    s.sendAt('Up', 0, 0, { id: 1, type: 'touch' });
    // Finger 2 and 3 are at another angle to each other, which means nothing.
    s.sendAt('Move', 101, 380, { id: 3, type: 'touch' });
    expect(s.view().angle).toBe(angle);
    s.sendAt('Move', 102, 380, { id: 3, type: 'touch' });
    expect(s.view().angle).toBe(angle);
    expect(s.status()).not.toMatch(/turned/);
    s.sendAt('Up', 0, 0, { id: 3, type: 'touch' });
    expect(s.status()).toBe(`View turned by ${Math.round(angle)}°`);
    expect(s.steps()).toBe(0);
  });

  it('take back what the first of them had begun, turned or not', async () => {
    const s = await editor('select');
    s.fill(10, 10, 20, 20, [255, 0, 0, 255]);
    s.select(5, 5, 40, 40);
    const before = s.pixels(), steps = s.steps();
    s.send('Down', 20, 20, { type: 'touch' });
    s.send('Move', 30, 20, { type: 'touch' });
    expect(s.box()).not.toBeNull();
    s.sendAt('Down', 400, 200, { id: 2, type: 'touch' });
    s.sendAt('Move', 160, 370, { id: 2, type: 'touch' });
    s.sendAt('Move', 60, 370, { id: 2, type: 'touch' });
    expect(s.view().angle).not.toBe(0);
    s.sendAt('Up', 0, 0, { id: 1, type: 'touch' });
    s.sendAt('Up', 0, 0, { id: 2, type: 'touch' });
    expect([s.box(), s.pixels(), s.steps(), s.bounds()]).toEqual([null, before, steps, [5, 5, 40, 40]]);
  });
});

describe('Space', () => {
  it.each<ToolType>(['pencil', 'eraser', 'fill', 'select', 'move', 'rectangle', 'text', 'eyedropper', 'stamp', 'crop'])('with a drag pans under %s, which does nothing', async tool => {
    const s = await editor(tool), before = s.pixels(), { strokeColor } = s.app._state;
    s.canvas.holdSpace(true);
    s.sendAt('Move', 100, 100);
    s.sendAt('Down', 100, 100);
    s.sendAt('Move', 130, 90);
    // Let go of first, it is still that drag.
    s.canvas.holdSpace(false);
    s.sendAt('Move', 150, 80);
    s.sendAt('Up', 150, 80);
    expect([s.view().panX, s.view().panY]).toEqual([PAN.x + 50, PAN.y - 20]);
    expect([s.steps(), s.pixels(), s.bounds(), s.app._state.strokeColor, s.canvas.isTextEditing(), s.canvas.hasCropRect])
      .toEqual([0, before, null, strokeColor, false, false]);
  });

  it('pans over a float, a selection\'s handles and a crop, which stay as they are', async () => {
    const s = await editor('select');
    s.fill(10, 10, 20, 20, [255, 0, 0, 255]);
    s.select(10, 10, 20, 20);
    s.canvas.holdSpace(true);
    s.sendAt('Down', PAN.x + 80, PAN.y + 80, { altKey: true });
    s.sendAt('Move', PAN.x + 120, PAN.y + 80);
    s.sendAt('Up', PAN.x + 120, PAN.y + 80);
    expect([s.view().panX, s.box(), s.bounds()]).toEqual([PAN.x + 40, null, [10, 10, 20, 20]]);
    s.canvas.holdSpace(false);
    s.c._view = { ...s.view(), panX: PAN.x };
    s.drag(20, 20, 10, 0);
    const box = s.box();
    expect(box).toEqual([20, 10, 20, 20, 0]);
    s.canvas.holdSpace(true);
    s.drag(25, 20, 10, 0);
    expect([s.box(), s.view().panX]).toEqual([box, PAN.x + 40]);
  });

  it('with Shift turns about the middle of the view, whatever the tool, and lands on whole pixels', async () => {
    const s = await editor();
    s.c._panX = 40.5;
    s.canvas.holdSpace(true);
    s.sendAt('Down', 380, 200, { shiftKey: true });
    s.sendAt('Move', 380, 260);
    const { angle } = s.view(), under = toDocument({ ...s.view(), angle: 0, panX: 40.5, panY: 20 }, MIDDLE);
    expect(angle).toBeCloseTo(Math.atan2(60, 100) * 180 / Math.PI);
    expect(toView(s.view(), under).x).toBeCloseTo(MIDDLE.x);
    expect(toView(s.view(), under).y).toBeCloseTo(MIDDLE.y);
    s.sendAt('Move', 281, 300);
    expect(s.view().angle).toBe(90);
    s.sendAt('Up', 281, 300);
    expect(s.lies()).toEqual([90, false]);
    expect([Number.isInteger(s.view().panX), Number.isInteger(s.view().panY), s.steps()]).toEqual([true, true, 0]);
    expect(s.status()).toBe('View turned by 90°');
  });

  it('that goes down within a press leaves that alone, and the next one pans', async () => {
    const s = await editor();
    press(s, [20, 20], [60, 40]);
    s.canvas.holdSpace(true);
    s.send('Move', 70, 40);
    s.send('Up', 70, 40);
    expect([s.steps(), s.view().panX]).toEqual([1, PAN.x]);
    s.drag(20, 20, 10, 0);
    expect([s.steps(), s.view().panX]).toEqual([1, PAN.x + 40]);
  });

  it('shows a hand, with Shift an arrow that turns, and no ring of the brush', async () => {
    const s = await editor(), cursor = () => s.c.mainCanvas.style.cursor, ring = vi.spyOn(s.c, '_renderBrushCursor');
    s.sendAt('Move', 100, 100);
    s.canvas.holdSpace(true);
    expect(cursor()).toBe('grab');
    s.c._onModifierKey(new KeyboardEvent('keydown', { key: 'Shift', shiftKey: true }));
    expect(cursor()).toMatch(/svg.*, grab$/);
    s.c._onModifierKey(new KeyboardEvent('keyup', { key: 'Shift' }));
    expect(cursor()).toBe('grab');
    ring.mockClear();
    s.sendAt('Move', 110, 100);
    s.c._renderPreview();
    expect(ring).not.toHaveBeenCalled();
    s.sendAt('Down', 110, 100);
    expect(cursor()).toBe('grabbing');
    s.sendAt('Up', 110, 100);
    expect(cursor()).toBe('grab');
    s.canvas.holdSpace(false);
    expect(cursor()).toBe('crosshair');
    expect(ring).toHaveBeenCalled();
  });
});

describe('the keys and buttons', () => {
  it('turn by steps of 15° about the middle of the view, mirror what is seen, and go back to the very pixel', async () => {
    const s = await editor('select', { view: { width: 561, height: 400 } }), first = s.view(), under = toDocument(first, { x: 280.5, y: 200 });
    const key = (code: string, key: string) => s.key(key, { code } as never);
    key('Digit6', '6');
    key('Digit6', '6');
    expect(s.lies()).toEqual([30, false]);
    expect(s.status()).toBe('View turned by 30°');
    const at = toView(s.view(), under);
    expect([at.x, at.y].map(v => +v.toFixed(6))).toEqual([280.5, 200]);
    // What leaned right leans left.
    const lean = asSeen(s.view(), { x: 0, y: -1 });
    key('KeyN', 'n');
    expect(s.lies()).toEqual([-30, true]);
    expect(asSeen(s.view(), { x: 0, y: -1 })).toEqual({ x: -lean.x, y: lean.y });
    expect(s.status()).toBe('View mirrored and turned by −30°');
    key('Digit4', '4');
    expect(s.lies()).toEqual([-45, true]);
    key('Digit5', '5');
    expect(s.view()).toEqual(first);
    expect(s.status()).toBe('View upright');
    for (let i = 0; i < 24; i++) key('Digit6', '6');
    expect(s.view()).toEqual(first);
    expect(s.steps()).toBe(0);
  });

  it('do nothing while a press is under way, in Child Mode, and where the project can\'t be edited', async () => {
    const s = await editor(), ctx = () => s.app._buildContextValue();
    const all = () => {
      for (const command of ['turn-left', 'turn-right', 'mirror', 'upright', 'fit'] as const) ctx().viewCommand(command);
      ctx().turnView(33);
      s.key('6', { code: 'Digit6' } as never);
      s.key('n');
      return s.view();
    };
    const before = s.view();
    press(s, [20, 20], [60, 40]);
    expect(all()).toBe(before);
    s.send('Up', 60, 40);
    s.app._state = { ...s.app._state, childMode: true };
    expect(all()).toBe(before);
    s.app._state = { ...s.app._state, childMode: false };
    s.app._readOnly = true;
    expect(all()).toBe(before);
    s.app._readOnly = false;
    expect(all()).not.toBe(before);
  });

  it('turn a float with the page, which stays under way', async () => {
    const s = await editor('select');
    s.fill(10, 10, 20, 20, [255, 0, 0, 255]);
    s.select(10, 10, 20, 20);
    s.drag(20, 20, 10, 0);
    const box = s.box();
    s.app._buildContextValue().viewCommand('turn-right');
    expect([s.box(), s.lies()]).toEqual([box, [15, false]]);
    // Taken hold of where it is seen now.
    const from = toView(s.view(), { x: 30, y: 20 }), to = toView(s.view(), { x: 35, y: 26 });
    s.sendAt('Down', from.x, from.y);
    s.sendAt('Move', to.x, to.y);
    s.sendAt('Up', to.x, to.y);
    expect(s.box()).toEqual([25, 16, 20, 20, 0]);
  });

  it('leave a stroke that waits for a selection where it was pressed', async () => {
    vi.stubGlobal('MessageChannel', TimedMessageChannel);
    const s = await editor(), jobs = s.c._selectionTool.jobs;
    let ready = false;
    jobs.start({ begin: () => ({ steps: (function* () { while (!ready) yield; })() }), done: () => {} });
    s.drag(20, 20, 40, 20);
    const where = vi.spyOn(s.c._engine, 'stroke');
    s.app._buildContextValue().viewCommand('turn-right');
    s.app._buildContextValue().viewCommand('mirror');
    const lies = s.view();
    expect(where).not.toHaveBeenCalled();
    ready = true;
    await jobs.settled();
    expect(where.mock.calls.map(([x, y]) => [x, y])).toEqual([[20, 20], [40, 30], [60, 40]]);
    expect(s.view()).toBe(lies);
  });
});

describe('the badge', () => {
  it('stands at the other end from the chip, goes on along its side to where it covers nothing, and not under a finger', async () => {
    const s = await editor('select');
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(70);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(40);
    const root = s.c.shadowRoot ?? s.canvas.attachShadow({ mode: 'open' });
    const badge = root.appendChild(document.createElement('view-badge')) as HTMLElement & { updateComplete: Promise<unknown> };
    const at = () => { s.c._placeOnView(); return badge.style.translate; };
    // There is none.
    expect(at()).toBe('');
    s.c._view = { zoom: 1, panX: 280, panY: 60, angle: 45, mirrored: false };
    expect(at()).toBe('0 0px');
    // A selection with a handle in the place of the badge, at (45, 27).
    s.select(0, 0, 40, 40);
    const [handle] = s.c._selectionTool.grips();
    s.c._view = { ...s.view(), panX: 280 + 45 - handle.x, panY: 60 + 27 - handle.y };
    const grips = s.c._selectionTool.grips();
    const y = parseFloat(at().split(' ')[1]) + 12;
    expect(y).toBeGreaterThan(12);
    for (const g of grips) expect(g.x + g.r <= 12 || g.x - g.r >= 82 || g.y + g.r <= y || g.y - g.r >= y + 40).toBe(true);
    // Under a press it stays where it was.
    s.sendAt('Down', 300, 300, { type: 'touch' });
    const before = at();
    s.c._view = { ...s.view(), panX: 400 };
    expect(at()).toBe(before);
    s.sendAt('Up', 300, 300, { type: 'touch' });
    expect(at()).toBe('0 0px');

    // On a phone at the bottom, clear of a crop's buttons.
    s.app._isMobile = true;
    s.app._state = { ...s.app._state, activeTool: 'crop' };
    expect(at()).toBe('0 0px');
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockReturnValue(340);
    const buttons = document.createElement('div');
    buttons.className = 'crop-actions';
    root.append(buttons);
    // These are in the middle, from 245 to 315.
    expect(at()).toBe('0 0px');
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(420);
    expect(at()).toBe('0 -49px');
  });
});

it('holds what gestures do for this browser, for other tabs too', async () => {
  const s = await editor();
  s.app._buildContextValue().setGestures({ turn: false });
  expect(JSON.parse(localStorage.getItem('ketchup-gestures')!)).toEqual({ turn: false, snap: true });
  expect((await editor()).app._buildContextValue().gestures).toEqual({ turn: false, snap: true });
  // As stored before there was anything to snap.
  localStorage.setItem('ketchup-gestures', '{"turn":false}');
  s.app._onGestureSettings({ key: 'ketchup-gestures' });
  expect(s.app._buildContextValue().gestures).toEqual({ turn: false, snap: true });
  s.app._buildContextValue().setGestures({ snap: false });
  expect((await editor()).app._buildContextValue().gestures).toEqual({ turn: false, snap: false });
  localStorage.setItem('ketchup-gestures', '{"turn":');
  s.app._onGestureSettings({ key: 'ketchup-gestures' });
  expect(s.app._buildContextValue().gestures).toEqual({ turn: true, snap: true });
});
