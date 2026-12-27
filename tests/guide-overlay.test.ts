import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DrawingCanvas } from '../src/components/drawing-canvas.ts';
import { drawGuideLines, GuideOverlay } from '../src/components/guide-overlay.ts';
import { GUIDE_KINDS, firstPlacement, type Guide, type GuideKind, type GuideLine } from '../src/engine/guides.ts';
import { clearTipMasks, registerTipMask } from '../src/engine/tip-images.ts';
import { sizeViewCanvas } from '../src/utils/view-canvas.ts';
import { placed, toView, uprightView, type View } from '../src/utils/view.ts';
import { installStreams } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { selectionEditor } from './selection-editor.ts';

// The guides' lines on a canvas of their own: when they are drawn, and that
// they are where the page is in between.

beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'] }); });
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const wait = (ms: number) => vi.advanceTimersByTime(ms);

/** What is drawn on a canvas: every line of its strokes, and how it is stroked. */
function watch(canvas: HTMLCanvasElement) {
  const strokes: { lines: [number, number, number, number][]; width: number; style: unknown }[] = [];
  let lines: [number, number, number, number][] = [], at = [0, 0];
  const ctx: any = {
    canvas, lineWidth: 1, strokeStyle: '', save() {}, restore() {}, setTransform() {}, clearRect: vi.fn(() => { strokes.length = 0; }),
    beginPath() { lines = []; },
    moveTo(x: number, y: number) { at = [x, y]; },
    lineTo(x: number, y: number) { lines.push([at[0], at[1], x, y]); },
    stroke() { strokes.push({ lines, width: ctx.lineWidth, style: ctx.strokeStyle }); },
  };
  canvas.getContext = (() => ctx) as never;
  return { ctx, strokes, lines: () => strokes.at(-1)?.lines ?? [] };
}

const guide = (kind: GuideKind, w = 400, h = 300): Guide => ({ kind, ...firstPlacement(kind, w, h) });

function setup(kind: GuideKind | null = 'two') {
  const canvas = document.createElement('canvas'), drawn = watch(canvas);
  const host = {
    shown: canvas as HTMLCanvasElement | null, guide: kind && guide(kind), at: { width: 800, height: 600, docWidth: 400, docHeight: 300, ...uprightView(1, 100, 50) },
    pixels: 1, may: true, far: false,
  };
  const overlay = new GuideOverlay({ canvas: () => host.shown, guide: () => host.guide, view: () => host.at, density: () => host.pixels, available: () => host.may, beyond: () => host.far });
  const see = (view: Partial<View>) => { host.at = { ...host.at, ...view }; overlay.update(); };
  /** Where something of the page that was drawn at `p` is now, by the CSS transform. */
  const moved = (p: { x: number; y: number }) => {
    const css = canvas.style.transform, numbers = (css.match(/-?[\d.]+(e-?\d+)?/g) ?? []).map(Number);
    const m = css.startsWith('matrix') ? numbers : css ? [numbers[2], 0, 0, numbers[2], numbers[0], numbers[1]] : [1, 0, 0, 1, 0, 0];
    return { x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] };
  };
  return { ...drawn, canvas, host, overlay, see, moved };
}

describe('the lines of the guides', () => {
  it('are drawn once, and again for other guides, another size, density or page, at most once a frame', () => {
    const { host, overlay, canvas, lines } = setup();
    for (let i = 0; i < 5; i++) overlay.update();
    expect([overlay.drawings, canvas.width, canvas.style.width, lines().length > 8]).toEqual([1, 800, '800px', true]);
    wait(20);
    for (const change of [{ guide: guide('three') }, { pixels: 2 }, { far: true }, { at: { ...host.at, docWidth: 380 } }, { at: { ...host.at, width: 700 } }]) {
      const before = overlay.drawings;
      Object.assign(host, change);
      overlay.update();
      overlay.update();
      expect(overlay.drawings).toBe(before + 1);
      wait(20);
      expect(overlay.drawings).toBe(before + 1);
    }
    // A point that is dragged: every move is a change.
    const before = overlay.drawings;
    for (let x = 0; x < 40; x++) {
      host.guide = { ...guide('one'), points: [{ x, y: 100 }] };
      overlay.update();
      wait(1);
    }
    expect(overlay.drawings - before).toBeLessThanOrEqual(4);
    wait(20);
    expect(lines().some(([ax, ay, bx, by]) => ax === bx && ay !== by)).toBe(true);
    const last = overlay.drawings;
    wait(1000);
    expect(overlay.drawings).toBe(last);
  });

  it('go along with the page in a pan of up to a quarter of the view, and are drawn once it rests', () => {
    const { overlay, see, moved, canvas } = setup();
    overlay.update();
    wait(20);
    for (let i = 1; i <= 20; i++) {
      see({ panX: 100 + 9 * i, panY: 50 - 5 * i });
      wait(16);
      expect(moved({ x: 100, y: 50 })).toEqual({ x: 100 + 9 * i, y: 50 - 5 * i });
    }
    expect(overlay.drawings).toBe(1);
    wait(130);
    expect([overlay.drawings, canvas.style.transform]).toEqual([2, '']);
    wait(500);
    expect(overlay.drawings).toBe(2);
    // Further than that a strip of them would be missing.
    for (let i = 1; i <= 21; i++) { see({ panX: 280 + 10 * i }); wait(16); }
    expect(overlay.drawings).toBe(3);
  });

  it('are where the page is while it is zoomed and turned, and drawn for a tenth of the time at most', () => {
    const { overlay, see, moved, host, ctx } = setup('isometric');
    // Drawing them keeps the browser for 6 ms.
    ctx.clearRect.mockImplementation(() => { wait(6); });
    sizeViewCanvas(host.shown!, 800, 600, 1);
    overlay.update();
    wait(20);
    const corner = { x: 400, y: 300 };
    let begun = overlay.drawings, drawnFor: View = host.at;
    for (let i = 1; i <= 60; i++) {
      const before = overlay.drawings;
      see(placed({ zoom: 1 + i / 30, angle: i, mirrored: false, panX: 0, panY: 0 }, { x: 200, y: 150 }, { x: 400, y: 300 }));
      if (overlay.drawings > before) drawnFor = host.at;
      const at = moved(toView(drawnFor, corner)), wanted = toView(host.at, corner);
      expect(at.x).toBeCloseTo(wanted.x, 6);
      expect(at.y).toBeCloseTo(wanted.y, 6);
      wait(16);
    }
    const inTurn = overlay.drawings - begun;
    expect(inTurn).toBeGreaterThan(3);
    expect(6 * inTurn).toBeLessThanOrEqual(0.12 * 60 * 16);
    // It rests right after they were drawn for the frame before.
    wait(100);
    see({ angle: 61 });
    see({ angle: 62 });
    begun = overlay.drawings;
    wait(300);
    expect(overlay.drawings).toBe(begun + 1);
  });

  it('are drawn eight times a second at most while it is zoomed, however quick that seems', () => {
    const { overlay, see } = setup('isometric');
    overlay.update();
    wait(20);
    const begun = overlay.drawings;
    for (let i = 1; i <= 63; i++) { see({ zoom: 1 + i / 50 }); wait(16); }
    expect(overlay.drawings - begun).toBeGreaterThanOrEqual(7);
    expect(overlay.drawings - begun).toBeLessThanOrEqual(8);
  });

  it('are hidden for other tools, keep their picture, and go for good with their guides', () => {
    const { overlay, host, canvas, see } = setup();
    overlay.update();
    wait(20);
    host.may = false;
    overlay.update();
    see({ panX: 130 });
    wait(500);
    expect([canvas.style.display, overlay.drawings]).toEqual(['none', 1]);
    host.may = true;
    overlay.update();
    expect([canvas.style.display, overlay.drawings, canvas.style.transform]).toEqual(['', 1, 'translate(30px, 0px) scale(1)']);
    wait(200);
    expect(overlay.drawings).toBe(2);
    host.guide = null;
    see({ panX: 500 });
    wait(500);
    expect(overlay.drawings).toBe(2);
    // A canvas that is made anew has nothing on it.
    host.guide = guide('two');
    host.shown = document.createElement('canvas');
    watch(host.shown);
    overlay.update();
    expect(overlay.drawings).toBe(3);
    wait(20);
    host.shown = document.createElement('canvas');
    watch(host.shown);
    overlay.update();
    expect(overlay.drawings).toBe(4);
    host.shown = null;
    expect(() => overlay.update()).not.toThrow();
  });

  it.each(GUIDE_KINDS)('of the kind "%s" are one pixel of the screen wide over a light one three times as wide, however dense that is', kind => {
    for (const pixels of [1, 1.25, 2]) {
      const { overlay, host, strokes } = setup(kind);
      host.pixels = pixels;
      overlay.update();
      expect(strokes).toHaveLength(2);
      const [under, over] = strokes, device = Math.max(1, Math.round(pixels)) / pixels;
      expect(under.width).toBeCloseTo(3 * device, 9);
      expect(over.width).toBeCloseTo(device, 9);
      expect(under.lines).toEqual(over.lines);
      expect([under.style, over.style]).toEqual(['rgba(255,255,255,0.5)', 'rgba(52,104,224,0.9)']);
      for (const [ax, ay, bx, by] of over.lines) {
        // In the middle of a pixel, or between two for a line of two.
        for (const [a, b] of [[ax, bx], [ay, by]]) if (a === b) expect(((a * pixels + (Math.round(pixels) % 2 ? 0.5 : 0)) % 1 + 1) % 1 % 0.999999).toBeCloseTo(0, 5);
      }
    }
  });

  it('are cut to the page unless their points are being moved', () => {
    const { overlay, host, lines } = setup();
    const isOff = ([ax, ay, bx, by]: number[]) => Math.min(ax, bx) < 99 || Math.max(ax, bx) > 501 || Math.min(ay, by) < 49 || Math.max(ay, by) > 351;
    overlay.update();
    expect(lines().some(isOff)).toBe(false);
    wait(20);
    host.far = true;
    overlay.update();
    expect(lines().some(isOff)).toBe(true);
  });

  it('lie as the page does at an angle', () => {
    const ctx = watch(document.createElement('canvas')), view = placed({ zoom: 2, angle: 90, mirrored: true, panX: 0, panY: 0 }, { x: 0, y: 0 }, { x: 300, y: 200 });
    const line: GuideLine = [{ x: 10, y: 20 }, { x: 60, y: 20 }];
    drawGuideLines(ctx.ctx, [line], view, 1);
    const [p, q] = line.map(end => toView(view, end)), [[ax, ay, bx, by]] = ctx.lines();
    expect([ay, by]).toEqual([p.y, q.y]);
    expect([Math.abs(ax - p.x) <= 0.5, ax === bx, ax % 1]).toEqual([true, true, 0.5]);
  });
});

describe('on the app\u2019s canvas', () => {
  async function editor() {
    vi.useRealTimers();
    installStreams();
    installPixelCanvas({ matrices: true });
    localStorage.setItem('ketchup-guides-told', '1');
    localStorage.setItem('ketchup-snap-told', '1');
    registerTipMask('dot', { width: 2, height: 2, alpha: new Uint8Array(4).fill(255) });
    const s = await selectionEditor({ tool: 'pencil', live: true }), canvas = document.createElement('canvas');
    const context = () => s.app._buildContextValue();
    context().setBrush({ size: 5, tip: { shape: 'image', imageId: 'dot', aspect: 1, angle: 0, orientation: 'fixed' } });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'] });
    watch(canvas);
    Object.defineProperty(s.canvas, 'isConnected', { value: true });
    s.c._guideOverlay._host.canvas = () => canvas;
    context().setGuides({ on: true, kind: 'isometric' });
    s.c._syncOverlays();
    wait(200);
    expect(s.c._guideOverlay.drawings).toBe(1);
    return { ...s, context, element: canvas, drawings: () => s.c._guideOverlay.drawings as number };
  }
  afterEach(() => {
    clearTipMasks();
    localStorage.clear();
  });

  it('none of them is drawn again by a hundred hovers, a stroke, a dragged rectangle or a figure that is held', async () => {
    const s = await editor();
    const steps = (points: [number, number][], up = true) => {
      points.forEach(([x, y], i) => { s.send(i ? 'Move' : 'Down', x, y); s.c._composite(false); wait(16); });
      if (up) s.send('Up', ...points.at(-1)!);
      s.c._composite(true);
      wait(200);
    };
    for (let i = 0; i < 100; i++) { s.send('Move', 10 + i, 20 + i % 40); wait(5); }
    steps([[20, 20], [40, 30], [60, 50], [90, 60]]);
    s.tool('rectangle');
    steps([[20, 20], [40, 30], [60, 50], [90, 60]]);
    s.context().setGuides({ follow: false });
    s.tool('pencil');
    const oval = Array.from({ length: 50 }, (_, i) => [60 + 35 * Math.cos(i * 0.127), 45 + 22 * Math.sin(i * 0.127)] as [number, number]);
    steps(oval, false);
    wait(700);
    expect(s.c._hold.held).toBe(true);
    for (let i = 0; i < 10; i++) { s.send('Move', 90 - i, 45); s.c._composite(false); wait(16); }
    s.send('Up', 80, 45);
    expect(s.steps()).toBeGreaterThan(1);
    expect(s.drawings()).toBe(1);
  });

  it('lie over a shape while it is dragged out as they do once it is let go of, and so do symmetry\u2019s', async () => {
    const s = await editor(), order: string[] = [], over = () => s.canvas.classList.contains('shaping');
    s.context().setSymmetry({ mode: 'four' });
    s.tool('rectangle');
    const lines = vi.spyOn(s.c._symmetryOverlay, 'draw').mockImplementation(() => { order.push('lines'); }), draw = s.c._drawShape.bind(s.c);
    s.c._drawShape = (...args: unknown[]) => { order.push('shape'); draw(...args); };
    for (const end of ['Up', 'Cancel'] as const) for (const selected of [false, true]) {
      s.select(10, 10, 60, 60);
      if (!selected) s.canvas.setSelection(null);
      s.send('Down', 20, 20);
      expect(over()).toBe(false);
      order.length = 0;
      s.send('Move', 70, 50);
      expect([end, selected, over(), order]).toEqual([end, selected, true, ['shape', 'lines']]);
      // The guides' own canvas goes above that of the shape only for so long, as that has the handles too.
      s.send(end, 70, 50);
      expect([end, selected, over(), order.at(-1)]).toEqual([end, selected, false, 'lines']);
      wait(600);
    }
    lines.mockRestore();
    s.tool('pencil');
    s.send('Down', 20, 20);
    s.send('Move', 70, 50);
    expect(over()).toBe(false);
    s.send('Up', 70, 50);
    expect(String((s.canvas.constructor as typeof DrawingCanvas).styles)).toMatch(/:host\(\.shaping\) #guides \{\s*z-index: 1;/);
  });

  it('go for Alt, which samples, for a float and a crop, for a child, and with "Show lines", and come back', async () => {
    const s = await editor(), shows = () => { s.c._syncOverlays(); wait(200); return s.element.style.display !== 'none' && s.c._guideOverlay._drawn !== null; };
    expect(shows()).toBe(true);
    s.c._sampleByAlt(true);
    expect(shows()).toBe(false);
    s.c._sampleByAlt(false);
    expect(shows()).toBe(true);
    for (const tool of ['select', 'move', 'fill', 'text', 'crop', 'hand', 'stamp', 'eyedropper'] as const) {
      s.tool(tool);
      expect([tool, shows()]).toEqual([tool, tool === 'fill']);
    }
    s.tool('eraser');
    expect(shows()).toBe(true);
    s.context().setGuides({ lines: false });
    expect(shows()).toBe(false);
    s.context().setGuides({ lines: true });
    expect(shows()).toBe(true);
    s.context().setChildMode(true);
    expect(shows()).toBe(false);
    s.context().setChildMode(false);
    expect(shows()).toBe(true);
    s.context().setGuides({ on: false });
    expect(shows()).toBe(false);
  });
});
