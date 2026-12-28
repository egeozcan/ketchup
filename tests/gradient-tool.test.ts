import { describe, expect, it, vi } from 'vitest';
import { GRADIENT_KINDS, layGradient } from '../src/engine/gradient.ts';
import { newLayerMask } from '../src/engine/layer-mask.ts';
import { Mask } from '../src/engine/mask.ts';
import { combine } from '../src/engine/mask-ops.ts';
import { gradientOf } from '../src/tools/gradient-tool.ts';
import { DEFAULT_GRADIENT, GRADIENTS } from '../src/utils/gradients.ts';
import { FocusOrigin, isForFocused } from '../src/utils/focus-origin.ts';
import { placed, toDocument, toView } from '../src/utils/view.ts';
import { gradientEditor, off, WAY, type GradientEditor } from './gradient-editor.ts';
import { differ, installLiquify, machine, paint, type Point } from './liquify-editor.ts';
import { failCanvas } from './pixel-canvas.ts';
import { drawing, H, picture, W } from './stack-editor.ts';
import { offBy, recordedEditor, settled } from './time-lapse-editor.ts';

// The Gradient tool in the real app and canvas: what a drag lays, what is open
// after it, and what its handles, controls and keys make of it.

installLiquify();

const RAINBOW = GRADIENTS.find(({ id }) => id === 'rainbow')!.stops, SUNSET = GRADIENTS.find(({ id }) => id === 'sunset')!.stops;
const OPAQUE = { stops: SUNSET };

describe('a drag with the Gradient tool', () => {
  it('lays it on the layer as it is let go of, and is no step before Done', async () => {
    const s = await gradientEditor(), before = drawing(s), pixels = s.dataOf('a');
    s.press(WAY);
    paint();
    expect(differ(s.dataOf('a'), pixels)).toBe(0);
    expect(s.held()).not.toBeNull();
    s.send('Up', 95, 70);
    // All of the page, by definition.
    const was = new ImageData(pixels.slice(), W, H), { data } = layGradient(was, 0, 0, gradientOf(s.now(), false), {});
    expect(differ(s.dataOf('a'), data)).toBe(0);
    expect([s.types(), s.canvas.openStep!.type, s.open(), s.held(), s.line()]).toEqual([[], 'patch', [true, true, false], null, [20, 15, 95, 70]]);
    const after = drawing(s), held = s.canvas.openStep;
    s.keep();
    expect(s.canvas.getHistory()).toEqual([held]);
    expect(s.canvas.getHistory()[0]).toBe(held);
    s.canvas.undo();
    expect(drawing(s)).toEqual(before);
    s.canvas.redo();
    expect(drawing(s)).toEqual(after);
  });

  it.each(['normal', 'multiply'])('shows meanwhile what it then lays, in %s', async mode => {
    for (const kind of GRADIENT_KINDS) for (const { angle = 0, mirrored = false, zoom = 1, limited = false, locked = false } of [{}, { angle: 90 }, { angle: 17, zoom: 1.2, mirrored: true }, { limited: true }, { locked: true }]) {
      const s = await gradientEditor('a b c', { active: 'b', gradient: { kind, ...OPAQUE, opacity: 0.8 }, change: { b: { blendMode: mode as never, opacity: 0.7, alphaLocked: locked } } });
      const what = JSON.stringify({ kind, mode, angle, mirrored, limited, locked });
      s.c._view = placed({ zoom, panX: 0, panY: 0, angle, mirrored }, { x: W / 2, y: H / 2 }, { x: W / 2, y: H / 2 });
      if (limited) s.select(35, 20, 50, 40);
      const states = [s.shown()];
      // The second takes the place of the first.
      for (const way of [[[60, 30], [78, 60]], [[30, 60], [90, 20]]] as Point[][]) {
        s.press(way.map(([x, y]): Point => { const at = toView(s.c._view, { x, y }); return [at.x, at.y]; }));
        paint();
        const inParts = s.c.mainCanvas.getContext('2d')!.getImageData(0, 0, s.c.mainCanvas.width, s.c.mainCanvas.height).data.slice(), during = s.shown();
        expect(differ(during, states.at(-1)!), what).toBeGreaterThan(200);
        expect(differ(inParts, during), what).toBe(0);
        const at = toView(s.c._view, { x: way.at(-1)![0], y: way.at(-1)![1] });
        s.send('Up', at.x, at.y);
        // (Whether a pixel on the page's edge is on it, a clip of this canvas says otherwise than a picture.)
        const isOnPage = (_: number, i: number) => {
          const { x, y } = toDocument(s.c._view, { x: (i >> 2) % W + 0.5, y: Math.floor((i >> 2) / W) + 0.5 });
          return angle % 90 === 0 || (x > 0.5 && y > 0.5 && x < W - 0.5 && y < H - 0.5);
        };
        const [most, mean] = off(s.shown().filter(isOnPage), during.filter(isOnPage));
        // (Along the seam of an angle's gradient a pixel is one colour or the other.)
        expect(most, what).toBeLessThanOrEqual(kind === 'angle' ? 255 : 3);
        expect(mean, what).toBeLessThan(kind === 'angle' ? 1.5 : 0.7);
        states.push(s.shown());
      }
      for (const at of [1, 0]) {
        s.canvas.undo();
        expect(differ(s.shown(), states[at]), what).toBe(0);
      }
      expect(s.steps(), what).toBe(limited ? 1 : 0);
    }
  });

  it('gives after ten changes what the last alone would have given, and Undo and Redo go through them', async () => {
    const s = await gradientEditor('a b', { gradient: { ...OPAQUE, opacity: 0.6 } }), states = [drawing(s)];
    for (let i = 0; i < 10; i++) {
      if (i % 3 === 0) s.lay([[10 + i * 11, 80 - i * 2], [60, 50], [118 - i * 11, 5 + i]]);
      else if (i % 3 === 1) s.turn({ kind: GRADIENT_KINDS[(i / 3 | 0) + 1] });
      else s.turn({ reverse: i % 2 === 0 });
      states.push(drawing(s));
    }
    const other = await gradientEditor('a b', { gradient: { ...OPAQUE, opacity: 0.6, kind: s.now().kind, reverse: s.now().reverse } });
    other.lay([[109, 62], [60, 50], [19, 14]]);
    expect(drawing(other)).toEqual(drawing(s));
    const { gradient } = s.app._state;
    for (let i = 9; i >= 0; i--) {
      s.canvas.undo();
      s.hear();
      expect(drawing(s), String(i)).toEqual(states[i]);
    }
    expect([s.now(), s.canvas.openStep, s.open()]).toEqual([null, null, [true, false, true]]);
    for (let i = 1; i <= 10; i++) {
      s.canvas.redo();
      s.hear();
      expect(drawing(s), String(i)).toEqual(states[i]);
    }
    expect(s.app._state.gradient).toEqual(gradient);
    s.keep();
    s.canvas.undo();
    expect(drawing(s)).toEqual(states[0]);
  });

  it('is none where it is a click, or two pixels of the page long', async () => {
    const s = await gradientEditor(), before = drawing(s);
    s.lay([[30, 30]]);
    s.lay([[30, 30], [31, 30]]);
    s.c._zoom = 6;
    s.press([[10, 10], [11.5, 10]]);
    s.send('Up', 11.5, 10);
    expect([drawing(s), s.open(), s.held()]).toEqual([before, [false, false, false], null]);
    s.c._zoom = 1;
    s.lay();
    const laid = drawing(s);
    // Beside one that is there it leaves that alone.
    s.lay([[100, 10]]);
    expect([drawing(s), s.line()]).toEqual([laid, [20, 15, 95, 70]]);
  });

  it('goes in steps of 15° with Shift, as it is seen', async () => {
    const s = await gradientEditor();
    s.lay([[20, 20], [60, 25], [90, 27]], { shiftKey: true });
    const [, y1, x2, y2] = s.line();
    expect(y2).toBeCloseTo(y1);
    expect(x2).toBeCloseTo(90);
    s.keep();
    s.c._view = placed({ zoom: 1, panX: 0, panY: 0, angle: 30, mirrored: false }, { x: 60, y: 45 }, { x: 60, y: 45 });
    s.lay([[30, 40], [60, 45], [95, 43]], { shiftKey: true });
    const [ax, ay, bx, by] = s.line(), a = toView(s.c._view, { x: ax, y: ay }), b = toView(s.c._view, { x: bx, y: by });
    expect([a.y, Math.abs(b.y - a.y)]).toEqual([expect.closeTo(40), expect.closeTo(0)]);
  });

  it.each([['Undo', { key: 'z', ctrlKey: true }], ['Escape', { key: 'Escape' }]])('is taken back by %s in the middle of it, and alone', async (_, { key, ...held }) => {
    const s = await gradientEditor(), before = drawing(s);
    s.press(WAY);
    paint();
    s.key(key, held);
    s.send('Up', 95, 70);
    s.hear();
    expect([drawing(s), s.open(), s.canvas.isSettled]).toEqual([before, [false, false, false], true]);
    s.lay();
    const one = drawing(s);
    s.press([[90, 10], [30, 60]]);
    s.key(key, held);
    s.send('Up', 30, 60);
    expect([drawing(s), s.open(), s.held()]).toEqual([one, [true, true, false], null]);
  });

  it('is taken back by a pinch', async () => {
    const s = await gradientEditor(), before = drawing(s);
    s.press(WAY, { type: 'touch' });
    paint();
    s.send('Down', 60, 60, { id: 2, type: 'touch' });
    s.send('Move', 70, 70, { id: 2, type: 'touch' });
    s.send('Up', 95, 70, { type: 'touch' });
    s.send('Up', 70, 70, { id: 2, type: 'touch' });
    expect([drawing(s), s.open(), s.canvas.hasInteractionInProgress()]).toEqual([before, [false, false, false], false]);
  });
});

describe('where a gradient is laid', () => {
  it('is what is selected, by how much it is, and nothing beyond', async () => {
    const s = await gradientEditor('a', { gradient: OPAQUE }), before = s.dataOf('a');
    s.select(40, 10, 30, 50);
    s.lay();
    const after = s.dataOf('a');
    for (let i = 0; i < W * H; i++) {
      const x = i % W, y = Math.floor(i / W), inside = x >= 40 && x < 70 && y >= 10 && y < 60;
      if (inside) expect(after[i * 4 + 3]).toBe(255);
      else for (let k = 0; k < 4; k++) expect(after[i * 4 + k]).toBe(before[i * 4 + k]);
    }
    expect(s.canvas.openStep).toMatchObject({ x: 40, y: 10, after: { width: 30, height: 50 } });
  });

  it('is within a locked layer\'s outline', async () => {
    const s = await gradientEditor('a', { gradient: OPAQUE, change: { a: { alphaLocked: true } } }), before = s.dataOf('a');
    s.lay();
    const after = s.dataOf('a');
    expect(differ(after, before)).toBeGreaterThan(500);
    for (let i = 3; i < after.length; i += 4) expect(after[i]).toBe(before[i]);
  });

  it('says why nothing comes of it on an empty layer that is locked', async () => {
    const s = await gradientEditor('a', { gradient: OPAQUE, change: { a: { alphaLocked: true } } }), says = 'The transparent pixels of \u201ca\u201d are locked, and there are no others here';
    s.layerOf('a').canvas.getContext('2d').clearRect(0, 0, W, H);
    s.lay();
    expect([s.message(), s.row()!.says]).toEqual([says, 'Drag again to replace it']);
    s.keep();
    expect([s.steps(), s.status()]).toEqual([0, says]);
    // Paint that isn't selected is none.
    const around = await gradientEditor('a', { gradient: OPAQUE, change: { a: { alphaLocked: true } } });
    around.canvas.setSelection(combine(Mask.rect(W, H, { x: 0, y: 0, w: 4, h: 4 }), Mask.rect(W, H, { x: 100, y: 80, w: 10, h: 5 }), 'add'));
    around.lay();
    expect(around.message()).toBe(says);
    // One that comes out as what was there has nothing to do with the lock.
    const other = await gradientEditor('a', { gradient: { ...OPAQUE, opacity: 0 }, change: { a: { alphaLocked: true } } });
    other.lay();
    expect(other.message()).toBeNull();
  });

  it('is said to be missing on a group or a hidden layer, and to be unseen where it is', async () => {
    const s = await gradientEditor('a g[b]', { active: 'g' });
    s.lay();
    expect([s.message(), s.open()]).toEqual(['Choose a layer to paint on', [false, false, false]]);
    s.set({ activeLayerId: 'a', layers: s.app._state.layers.map((l: { id: string }) => (l.id === 'a' ? { ...l, visible: false } : l)) });
    s.lay();
    expect([s.message(), s.open()]).toEqual(['This layer is hidden', [false, false, false]]);
    s.key('Enter');
    expect(s.open()).toEqual([false, false, false]);
    const other = await gradientEditor('a+b', { active: 'b' });
    other.app._state.layers[0].canvas.getContext('2d').clearRect(0, 0, W, H);
    other.lay();
    expect([other.message(), other.open()[0]]).toEqual([expect.stringContaining('clipped'), true]);
  });

  it('is a mask while that is edited, in greys: what it is painted with, its opposite, and colours as bright as they are', async () => {
    const s = await gradientEditor('b a', { active: 'a' });
    s.ctx().layerCommand('add-mask');
    s.set({ editMask: true, activeTool: 'gradient', maskColor: '#000000' });
    const pixels = s.dataOf('a'), there = s.layerOf('a').mask, revision = s.canvas.getLayerRevision('a'), steps = s.steps(), before = s.shown();
    // Hides at one end and leaves the other as it is: a layer that fades out.
    s.press([[10, 5], [10, 20], [10, 85]]);
    paint();
    const during = s.shown();
    s.send('Up', 10, 85);
    const covers = s.maskOf('a');
    expect([covers[2 * W + 3], covers[88 * W + 100]]).toEqual([0, 255]);
    expect(Math.abs(covers[45 * W + 60] - 128)).toBeLessThanOrEqual(2);
    expect(off(s.shown(), during)[0]).toBeLessThanOrEqual(3);
    expect(s.canvas.openStep).toMatchObject({ type: 'patch', onMask: true, layerId: 'a' });
    expect([differ(s.dataOf('a'), pixels), s.canvas.getLayerRevision('a')]).toEqual([0, revision]);
    // Stroke to fill is black to white there, whatever the drawing's colours are.
    s.turn({ stops: GRADIENTS[1].stops });
    expect([s.maskOf('a')[2 * W + 3], s.maskOf('a')[88 * W + 100]]).toEqual([0, 255]);
    s.ctx().setMaskColor('#404040');
    s.hear();
    expect([s.maskOf('a')[2 * W + 3], s.maskOf('a')[88 * W + 100]]).toEqual([64, 191]);
    s.turn({ stops: [{ at: 0, colour: '#ff0000', alpha: 1 }, { at: 1, colour: '#00ff00', alpha: 1 }] });
    expect([s.maskOf('a')[2 * W + 3], s.maskOf('a')[88 * W + 100]]).toEqual([77, 150]);
    // Undo has the grey again that it had.
    s.canvas.undo();
    s.hear();
    s.canvas.undo();
    s.hear();
    expect(s.app._state.maskColor).toBe('#000000');
    expect(s.app._state.strokeColor).toBe('#000000');
    s.canvas.undo();
    expect(s.maskOf('a')).toEqual(covers);
    s.cancel();
    expect(s.layerOf('a').mask).toBe(there);
    expect(differ(s.shown(), before)).toBe(0);
    s.chip().press('Bring back');
    s.keep();
    expect(s.done()).toBe(steps + 1);
    expect(s.maskOf('a')).toEqual(covers);
  });

  it('is the picture of an adjustment\'s mask too', async () => {
    const s = await gradientEditor('a adj', { active: 'a' });
    s.set({ activeLayerId: 'adj', activeTool: 'gradient' });
    s.ctx().layerCommand('add-mask');
    s.lay([[60, 5], [60, 40], [60, 85]]);
    expect(s.canvas.openStep).toMatchObject({ type: 'patch', onMask: true });
  });
});

describe('the handles of a gradient', () => {
  const laid = async (gradient = {}, options = {}) => {
    const s = await gradientEditor('a b', { gradient: { ...OPAQUE, ...gradient }, ...options });
    s.lay([[20, 20], [60, 50], [100, 60]]);
    return s;
  };

  it('move its ends, the line, and its stops along it', async () => {
    const s = await laid();
    s.lay([[21, 20], [30, 40], [31, 70]]);
    expect(s.line()).toEqual([30, 70, 100, 60]);
    s.lay([[99, 60], [89, 20]]);
    expect(s.line()).toEqual([30, 70, 90, 20]);
    // Between two dots.
    s.lay([[40, 61.7], [45, 65]]);
    expect(s.line()).toEqual([35, 73.3, 95, 23.3].map(n => expect.closeTo(n)));
    const { from, to } = s.now().line, at = (t: number): Point => [from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t];
    s.lay([at(1 / 3), at(0.5)]);
    expect(s.now().stops.map((stop: { at: number }) => stop.at)).toEqual([0, expect.closeTo(0.5), expect.closeTo(2 / 3), 1]);
    expect([s.app._state.gradient.stops, s.app._state.gradientStop]).toEqual([s.now().stops, 1]);
    // Past the next one.
    s.lay([at(0.5), at(0.8)]);
    expect([s.now().stops.map((stop: { colour: string }) => stop.colour), s.app._state.gradientStop]).toEqual([['#2b1055', '#f5734b', '#a83279', '#ffd37a'], 2]);
    // One that is only pressed is the one that is set, and nothing more.
    const count = s.work()._steps._states.length;
    s.lay([at(2 / 3)]);
    expect([s.app._state.gradientStop, s.work()._steps._states.length]).toEqual([1, count]);
    // Its settings go back with it.
    s.canvas.undo();
    expect(s.app._state.gradient.stops.map((stop: { colour: string }) => stop.colour)).toEqual(['#2b1055', '#a83279', '#f5734b', '#ffd37a']);
  });

  it('put back what they had begun to move as the press is called off', async () => {
    const s = await laid(), was = s.now();
    for (const part of [[20, 20], [46.7, 33.3], [33, 27]] as Point[]) {
      s.press([part, [70, 70]]);
      expect(s.held()).not.toBeNull();
      s.key('Escape');
      s.send('Up', 70, 70);
      s.hear();
      expect([s.now(), s.held(), s.app._state.gradient.stops]).toEqual([was, null, was.stops]);
    }
  });

  it('go the other way round with Reverse', async () => {
    const s = await laid({ reverse: true }), { from, to } = s.now().line;
    s.lay([[from.x + (to.x - from.x) / 3, from.y + (to.y - from.y) / 3], [from.x + (to.x - from.x) / 2, from.y + (to.y - from.y) / 2]]);
    expect(s.now().stops.map((stop: { at: number }) => stop.at)).toEqual([0, expect.closeTo(1 / 3), expect.closeTo(0.5), 1]);
    expect(s.app._state.gradientStop).toBe(2);
  });

  it('are where nothing else is put, and show only with the tool', async () => {
    const s = await laid(), grips = () => s.c._grips().length;
    // Two ends, and four stops of which two are there as well.
    expect(grips()).toBe(6);
    s.tool('hand');
    expect(grips()).toBe(0);
    expect(s.c._gradient).not.toBeNull();
    s.tool('gradient');
    s.key('Enter');
    expect(grips()).toBe(0);
  });

  it('have the buttons go above one that these would cover, but not under a finger', async () => {
    const s = await gradientEditor('a b');
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(60);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(20);
    const buttons = document.createElement('div'), root = s.c.shadowRoot ?? s.canvas.attachShadow({ mode: 'open' });
    buttons.className = 'crop-actions';
    root.append(buttons);
    const home = s.c._vh - 36, middle = toDocument(s.c._view, { x: s.c._vw / 2, y: home + 10 }), below = (y: number): Point => [middle.x, middle.y + y];
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockReturnValue(home);
    const up = () => { s.c._placeOnView(); return parseFloat(buttons.style.translate.split(' ')[1]); };
    s.lay([below(-200), below(-100)]);
    expect(up()).toBe(0);
    // Its end is under them, and still is as it is dragged on.
    s.press([below(-100), below(0)]);
    expect(up()).toBe(0);
    s.send('Up', ...below(0));
    s.hear();
    const at = home + up(), { y } = toView(s.c._view, s.now().line.to);
    expect(at + 20).toBeLessThan(y);
    expect(at + 20).toBeGreaterThan(y - 30);
    // What else is put there keeps off them where they are then.
    expect(s.c._placeActions()).toEqual({ x: s.c._vw / 2 - 30, y: at, w: 60, h: 20 });
    s.lay([below(0), [middle.x + 100, middle.y]]);
    expect(up()).toBe(0);
  });
});

describe('the controls of a gradient', () => {
  it('only have it shown for as long as one is held, and make one step of it', async () => {
    const s = await gradientEditor('a b', { gradient: OPAQUE });
    s.lay();
    const one = drawing(s), step = s.canvas.openStep;
    s.ctx().holdGradient(true);
    for (const opacity of [0.9, 0.7, 0.3]) {
      s.ctx().setGradient({ opacity });
      s.hear();
      paint();
      expect([drawing(s), s.canvas.openStep === step, s.held().opacity, s.canvas.isSettled]).toEqual([one, true, opacity, false]);
    }
    const during = s.shown();
    s.ctx().holdGradient(false);
    s.hear();
    expect([s.now().opacity, s.held(), s.work()._steps._states.length]).toEqual([0.3, null, 3]);
    expect(off(s.shown(), during)[0]).toBeLessThanOrEqual(3);
    s.canvas.undo();
    expect([drawing(s), s.app._state.gradient.opacity]).toEqual([one, 1]);
    // Back at what it was, there was no change.
    s.hold(ctx => ctx.setGradient({ opacity: 0.5 }), ctx => ctx.setGradient({ opacity: 1 }));
    expect([drawing(s), s.open()]).toEqual([one, [true, true, true]]);
  });

  it('have the drawing\'s two colours in it for as long as it is open, and leave one alone that hasn\'t them', async () => {
    const s = await gradientEditor('a b', { gradient: { stops: GRADIENTS[1].stops } });
    s.lay();
    const one = drawing(s), states = () => s.work()._steps._states.length;
    s.ctx().setFillColor('#00ff00');
    s.hear();
    expect([s.now().paint.fill, states()]).toEqual(['#00ff00', 3]);
    s.canvas.undo();
    s.hear();
    expect([drawing(s), s.app._state.fillColor]).toEqual([one, '#ff0000']);
    s.turn({ stops: SUNSET });
    const { length } = s.work()._steps._states;
    s.ctx().setStrokeColor('#123456');
    s.hear();
    expect(states()).toBe(length);
    s.turn({ stops: GRADIENTS[0].stops });
    expect(s.now().paint.stroke).toBe('#123456');
  });

  it('that are held as it ends count, however it does', async () => {
    for (const end of [s => s.keep(), s => s.canvas.finishWork(), s => s.tool('pencil'), s => s.canvas.finishStroke()] as ((s: GradientEditor) => void)[]) {
      const s = await gradientEditor();
      s.lay();
      s.ctx().holdGradient(true);
      s.ctx().setGradient({ kind: 'radial' });
      s.hear();
      end(s);
      s.canvas.recordOpenStep();
      const after = drawing(s), other = await gradientEditor('a b', { gradient: { kind: 'radial' } });
      other.lay();
      other.keep();
      expect(after.layers).toEqual(drawing(other).layers);
      expect(s.steps()).toBe(1);
    }
    const s = await gradientEditor(), before = drawing(s);
    s.lay();
    s.ctx().holdGradient(true);
    s.ctx().setGradient({ kind: 'radial' });
    s.hear();
    s.cancel();
    expect(drawing(s)).toEqual(before);
  });

  // `b`, whose mask it is on, is another object once it leaves its group or has lost its base.
  it.each([
    ['is moved out of a group', 'a g[b]', s => s.ctx().moveLayers(['b'], { parent: null, above: 'a' })], ['loses its base', 'c a+b', s => s.ctx().layerCommand('delete', ['a'])],
  ] as [string, string, (s: GradientEditor) => void][])('that are held as the layer with the mask it is on %s have it changed there', async (_, text, change) => {
    const s = await gradientEditor(text, { active: 'b', change: { b: { mask: newLayerMask(W, H, null, false) } } }), before = drawing(s);
    s.set({ editMask: true });
    s.lay();
    const laid = s.maskOf('b');
    s.ctx().holdGradient(true);
    s.ctx().setGradient({ reverse: true });
    s.hear();
    // The canvas hears of another state only as the app is drawn again.
    s.c._ctx.value = { ...s.c._ctx.value };
    change(s);
    s.c._ctx.value = undefined;
    const turned = s.maskOf('b');
    expect([differ(turned, laid) > 0, s.types()]).toEqual([true, ['patch', 'stack']]);
    while (s.done()) s.canvas.undo();
    expect(drawing(s)).toEqual(before);
    for (let i = 0; i < 2; i++) s.canvas.redo();
    expect(differ(s.maskOf('b'), turned)).toBe(0);
  });

  it('that are held as it is called off leave nothing of it in the picture of a stack', async () => {
    const s = await gradientEditor('a b', { change: { b: { blendMode: 'multiply' } } });
    s.lay();
    s.ctx().holdGradient(true);
    s.ctx().setGradient({ opacity: 0.4 });
    s.hear();
    s.shown();
    s.key('Escape');
    const kept = s.shown(), given = picture(s);
    s.c._stackView.free();
    expect([off(kept, s.shown()), off(given, picture(s))]).toEqual([[0, 0], [0, 0]]);
  });
});

describe('a gradient by keyboard', () => {
  const enter = (s: GradientEditor, at: number, repeat = false) => {
    const e = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true, repeat });
    Object.defineProperty(e, 'timeStamp', { value: at });
    s.app._onKeyDown(e);
    s.hear();
  };

  it('is laid by Enter from top to bottom of the page, or of what is selected, and kept by the next', async () => {
    const s = await gradientEditor();
    enter(s, 1000);
    expect(s.line()).toEqual([W / 2, 0, W / 2, H]);
    enter(s, 1200);
    expect([s.open()[0], s.steps()]).toEqual([false, 1]);
    // Pressed twice, or held, it is no other one.
    enter(s, 1500);
    enter(s, 1900, true);
    expect(s.open()[0]).toBe(false);
    s.select(20, 30, 40, 20);
    enter(s, 5000);
    expect(s.line()).toEqual([40, 30, 40, 50]);
    // Nor does a key that is still held keep it.
    enter(s, 5600, true);
    expect(s.open()[0]).toBe(true);
    s.keep();
    s.select(20, 30, 40, 1);
    enter(s, 9000);
    expect(s.line()).toEqual([20, 30.5, 60, 30.5]);
  });

  it('has buttons for its two ends, moved by arrow keys as they are seen, in one step for as long as a key is held', async () => {
    const s = await gradientEditor();
    s.lay();
    expect(s.row()!.buttons).toEqual(['Start', 'End', 'Done', 'Cancel']);
    const { length } = s.work()._steps._states, button = Object.assign(document.createElement('button'));
    Object.assign(button.dataset, { end: 'to', name: 'End' });
    const key = (type: 'keydown' | 'keyup', name: string, held = {}) => {
      const e = new KeyboardEvent(type, { key: name, cancelable: true, ...held });
      Object.defineProperty(e, 'currentTarget', { value: button });
      if (type === 'keydown') s.c._onEndKey(e);
      else s.c._onEndKeyUp(e);
      s.hear();
    };
    key('keydown', 'ArrowRight');
    key('keydown', 'ArrowRight');
    key('keydown', 'ArrowDown', { shiftKey: true });
    expect([s.line(), s.held().line.to]).toEqual([[20, 15, 95, 70], { x: 97, y: 80 }]);
    key('keyup', 'ArrowDown');
    expect([s.line(), s.work()._steps._states.length]).toEqual([[20, 15, 97, 80], length + 1]);
    s.c._view = { ...s.c._view, angle: 90 };
    button.dataset.end = 'from';
    key('keydown', 'ArrowRight');
    key('keyup', 'ArrowRight');
    expect(s.line()).toEqual([20, 14, 97, 80]);
  });

  it('is kept by Enter on one of its ends too, which has no use for that itself, and is on a button that has', async () => {
    const s = await gradientEditor(), button = document.body.appendChild(document.createElement('button'));
    const origin = new FocusOrigin(document.body, () => true, () => {});
    Object.assign(button.dataset, { end: 'to', name: 'End' });
    origin.listen();
    button.focus();
    s.lay();
    for (const isEnd of [false, true]) {
      const e = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
      button.dispatchEvent(e);
      expect(isForFocused(e)).toBe(true);
      Object.defineProperty(e, 'currentTarget', { value: button });
      if (isEnd) s.c._onEndKey(e);
      s.app._onKeyDown(e);
      s.hear();
      expect([s.open()[0], s.steps()]).toEqual(isEnd ? [false, 1] : [true, 0]);
    }
    origin.unlisten();
    button.remove();
  });

  it('has no size for the brackets to change, nor hardness', async () => {
    const s = await gradientEditor(), { brush } = s.app._state;
    for (const [key, held] of [[']', {}], ['[', {}], ['}', { shiftKey: true }], ['{', { shiftKey: true }]] as const) s.key(key, held);
    expect(s.app._state.brush).toEqual(brush);
  });
});

describe('a gradient that is open', () => {
  it('has its buttons at the lower edge once it is there, and can be brought back after Cancel', async () => {
    const s = await gradientEditor(), before = drawing(s);
    s.press(WAY);
    expect(s.row()).toBeNull();
    s.send('Up', 95, 70);
    const laid = drawing(s);
    expect(s.row()).toMatchObject({ label: 'Gradient', says: 'Drag again to replace it, Done to keep it' });
    s.key('Escape');
    expect([drawing(s), s.row(), s.steps(), s.message()]).toEqual([before, null, 0, 'Gradient called off']);
    s.turn({ kind: 'angle' });
    s.chip().press('Bring back');
    s.hear();
    expect([drawing(s), s.app._state.gradient.kind, s.open()]).toEqual([laid, 'linear', [true, true, false]]);
    s.canvas.undo();
    expect(drawing(s)).toEqual(before);
    // There is none to replace or keep then.
    expect(s.row()!.says).toBe('Drag to lay a gradient');
    s.canvas.redo();
    expect(s.row()!.says).toBe('Drag again to replace it, Done to keep it');
  });

  it('is said to be kept, but where there is nothing of it', async () => {
    const s = await gradientEditor();
    s.lay();
    s.keep();
    expect([s.steps(), s.status(), s.message()]).toEqual([1, 'Gradient kept', null]);
    // Said again, it is another text, or nothing would be heard.
    s.lay();
    s.keep();
    expect([s.steps(), s.status()]).toEqual([2, 'Gradient kept\u00a0']);
    s.c._selectionTool.status = '';
    s.lay();
    s.canvas.undo();
    s.keep();
    expect([s.steps(), s.done(), s.status()]).toEqual([3, 2, '']);
  });

  it('is asked for by a drag, as a click is told where nothing is open', async () => {
    const s = await gradientEditor(), click = (x: number, y: number) => {
      s.send('Down', x, y);
      s.send('Up', x, y);
      s.hear();
    };
    click(30, 30);
    expect([s.message(), s.open()[0], s.steps()]).toEqual(['Drag to lay a gradient', false, 0]);
    s.lay();
    expect([s.message(), s.open()[0]]).toEqual([null, true]);
    click(5, 80);
    expect([s.message(), s.open()[0]]).toEqual([null, true]);
  });

  it('stays open for the hand tool, a look around and an export, and shows in that', async () => {
    const s = await gradientEditor();
    s.lay();
    const after = drawing(s), work = s.work(), shown = picture(s);
    s.tool('hand');
    s.drag(50, 50, 10, 4);
    s.tool('gradient');
    s.canvas.viewCommand('turn-right' as never);
    s.canvas.zoomIn();
    s.canvas.finishWork({ keepCrop: true, keepOpen: true });
    expect([s.work(), s.steps(), drawing(s)]).toEqual([work, 0, after]);
    expect(differ(picture(s), shown)).toBe(0);
  });

  it.each([
    ['another tool', s => s.tool('pencil')],
    ['another layer', s => s.app._buildContextValue().setActiveLayer('b')],
    ['a command for layers', s => s.app._buildContextValue().layerCommand('duplicate'), true],
    ['a slider in the panel', s => s.app._buildContextValue().setLayerOpacity('b', 0.4, true)],
    ['selecting something', s => s.canvas.selectAll()],
    ['turning the image', s => s.app._buildContextValue().imageCommand('rotate-right')],
    ['Clear', s => s.canvas.clearCanvas()],
    ['Child Mode', s => s.app._buildContextValue().setChildMode(true)],
  ] as [string, (s: GradientEditor) => void, boolean?][])('is kept as one step by %s, also in the middle of a drag', async (_, end, waits = false) => {
    for (const isPressed of waits ? [false] : [false, true]) {
      const s = await gradientEditor(), before = drawing(s);
      s.lay([[20, 70], [80, 20]]);
      const one = drawing(s);
      if (isPressed) {
        s.press([[90, 80], [50, 34]]);
        paint();
      }
      end(s);
      expect(s.c._openWork).toBeNull();
      expect(s.canvas.getHistory()[0]).toMatchObject({ type: 'patch', layerId: 'a' });
      while (s.done() > 1) s.canvas.undo();
      if (isPressed) expect(drawing(s).layers).not.toEqual(one.layers);
      else expect(drawing(s).layers).toEqual(one.layers);
      s.canvas.undo();
      expect(drawing(s).layers).toEqual(before.layers);
    }
  });

  it('is none of Child Mode\'s, which takes the pencil', async () => {
    const s = await gradientEditor();
    s.lay();
    s.ctx().setChildMode(true);
    expect(s.app._state.activeTool).toBe('pencil');
    s.key('G', { shiftKey: true });
    expect(s.app._state.activeTool).toBe('pencil');
  });

  it('counts its colours as painted with once it is kept, but for those of a gradient that is always there', async () => {
    const s = await gradientEditor(), recent = () => s.app._colours.recent, painted = vi.fn();
    s.c.addEventListener('painted', (e: Event) => painted((e as CustomEvent).detail));
    s.set({ strokeColor: '#aa3377' });
    s.lay();
    expect(painted).not.toHaveBeenCalled();
    s.keep();
    s.lay();
    s.turn({ stops: RAINBOW });
    s.keep();
    s.lay();
    s.turn({ stops: [{ at: 0, colour: '#010203', alpha: 1 }, { at: 1, colour: 'fill', alpha: 1 }] });
    s.keep();
    expect(painted.mock.calls.map(([colours]) => colours)).toEqual([['#aa3377'], ['#010203', '#ff0000']]);
    expect(recent()).toBeDefined();
  });

  it('has a change taken back as a whole where there is no memory for it', async () => {
    const s = await gradientEditor(), before = drawing(s), NONE = 'There isn\'t enough memory for this';
    const spy = vi.spyOn(s.c, '_takeDrawn').mockImplementationOnce(() => { throw new RangeError('none'); });
    s.lay();
    expect([s.message(), drawing(s), s.open(), s.held()]).toEqual([NONE, before, [false, false, false], null]);
    s.lay();
    const one = drawing(s);
    spy.mockImplementationOnce(() => { throw new RangeError('none'); });
    s.turn({ kind: 'radial' });
    // The bar says what there is.
    expect([s.message(), drawing(s), s.now().kind, s.app._state.gradient.kind]).toEqual([NONE, one, 'linear', 'linear']);
    // Without a canvas for what it shows a frame does without.
    s.c._workCopy = null;
    const canvases = failCanvas(1, W, H);
    s.press([[90, 20], [30, 60]]);
    paint();
    canvases.restore();
    s.send('Up', 30, 60);
    expect(s.line()).toEqual([90, 20, 30, 60]);
  });

  it('is laid under a sign on a large page, and shows until then', async () => {
    const s = await gradientEditor('a'), before = drawing(s), size = vi.spyOn(Object.getPrototypeOf(s.c._openGradient(s.c._target())), 'size', 'get').mockReturnValue(9_000_000);
    s.c._endOpen();
    s.press(WAY);
    s.send('Up', 95, 70);
    expect([drawing(s), s.held() !== null, s.canvas.isSettled]).toEqual([before, true, false]);
    // Whatever comes next finds it laid.
    s.app._longWork.runWaiting();
    s.hear();
    expect([s.line(), s.held()]).toEqual([[20, 15, 95, 70], null]);
    s.turn({ kind: 'radial' });
    expect([s.now().kind, s.held().kind]).toEqual(['linear', 'radial']);
    // So does Undo, which takes that back.
    s.canvas.undo();
    s.app._longWork.runWaiting();
    expect([s.now().kind, s.app._state.gradient.kind]).toEqual(['linear', 'linear']);
    size.mockRestore();
    machine.cost = 0;
  });

  it('is stored after each release as Done would leave it, with what is set, and while anything is held as it was before', async () => {
    const s = await gradientEditor('a b', { gradient: OPAQUE }), before = drawing(s), KEYS = ['gradient', 'strokeColor', 'fillColor'];
    const stored = async (steps: number, as = drawing(s)) => {
      await s.save();
      const again = await s.reload();
      expect([drawing(again), again.canvas.getHistory().length]).toEqual([as, steps]);
      again.canvas.undo();
      expect(drawing(again)).toEqual(before);
      return again.app._state;
    };
    s.lay();
    const one = drawing(s);
    await stored(1);
    s.turn({ kind: 'reflected', opacity: 0.4 });
    const state = await stored(1);
    for (const key of KEYS) expect(state[key], key).toEqual(s.app._state[key]);
    s.canvas.undo();
    expect((await stored(1)).gradient.kind).toBe('linear');
    // A press, or a slider, that is held.
    s.press([[90, 80], [20, 50]]);
    paint();
    await s.app._save(true);
    expect(drawing(await s.reload())).toEqual(one);
    s.send('Up', 20, 50);
    s.ctx().holdGradient(true);
    s.ctx().setGradient({ opacity: 0.2 });
    s.hear();
    const two = drawing(s);
    await s.app._save(true);
    expect(drawing(await s.reload())).toEqual(two);
    s.ctx().holdGradient(false);
    s.hear();
    s.cancel();
    await stored(0, before);
    s.chip().press('Bring back');
    s.keep();
    await stored(1);
  });

  it('is recorded for the time-lapse once it is kept, and never what was called off', async () => {
    const s = await gradientEditor('a b', {}, recordedEditor as never);
    await settled(s);
    const frames = () => JSON.stringify(s.app._recorder.standing()), none = frames();
    s.lay();
    s.turn({ kind: 'angle' });
    await s.app._recorder.settle();
    expect(frames()).toBe(none);
    s.cancel();
    await settled(s);
    expect(frames()).toBe(none);
    s.lay();
    s.keep();
    await settled(s);
    expect(offBy(s)).toBeLessThanOrEqual(4);
  });

  it('starts from what is set with an older project, which has none', async () => {
    const s = await gradientEditor('a');
    expect(s.app._state.gradient).toEqual(DEFAULT_GRADIENT);
  });
});
