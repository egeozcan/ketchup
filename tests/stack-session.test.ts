import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { isFilter } from '../src/engine/adjustments.ts';
import { baseOf, itemOf } from '../src/engine/layer-tree.ts';
import { newLayerMask } from '../src/engine/layer-mask.ts';
import { ellipsePoints, rasterise } from '../src/engine/mask-ops.ts';
import { Rng } from '../src/engine/rng.ts';
import type { Layer } from '../src/types.ts';
import { isUnseenStep } from '../src/utils/unseen-step.ts';
import { installStreams } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { madeAnew, now, recorded, sessionHands, thereAndBack } from './session-hands.ts';
import { apart, H, picture, stackEditor, stackNames, W } from './stack-editor.ts';
import { isPartWay, recorderOf, stored, switchRecording, taped } from './time-lapse-editor.ts';

// A long session with everything there is to a stack: groups, clipping, masks
// and adjustments, painted on, moved, turned, merged, cropped. After each step
// all of it is undone and done again, and now and then opened from what is
// stored, and is each time what it was. A time-lapse is recorded meanwhile, and
// ends each time with the drawing.

beforeEach(() => {
  installStreams();
  installPixelCanvas({ matrices: true });
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  // A small opaque patch is stored as PNG if that is less, and nothing here can make one: they are never less.
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(done => done(new Blob([new Uint8Array(1 << 20)], { type: 'image/png' })));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

it.each([1, 2, 3])('a session of any kind (%i)', async seed => {
  switchRecording(true);
  const s = await stackEditor('paper a+noise1+b g[c+d+noise2 h[e]]+noise3 adj f', { active: 'c', tool: 'pencil', change: {
    paper: { name: 'Paper' }, b: { blendMode: 'multiply' }, h: { blendMode: 'normal', opacity: 0.6 },
    c: { mask: { ...newLayerMask(W, H, null, true), mask: rasterise(W, H, ellipsePoints({ x: 10, y: 5, w: 70, h: 60 }), true) } } as Partial<Layer>,
  } });
  // It gets its text field as it enters a page, but isn't in one: nothing is rendered.
  s.c.scheduleUpdate = () => undefined;
  s.canvas.connectedCallback();
  const hands = sessionHands(s, new Rng(seed)), { does, pick, layers, chosen, asked } = hands;
  /** Two times of three, whatever `int` gives: now and then several steps, or a step and undoing it, are recorded together. */
  const its = new Rng(seed + 100), isTime = () => its.next() < 2 / 3;
  /** Every other step is one that takes long: it waits for a sign, which here is never painted, and is done as the next thing comes. */
  const longs = new Rng(seed + 200);
  let waited = 0;
  const often = [...Object.keys(does), 'make', 'make', 'order', 'order', 'stroke', 'stroke', 'stroke', 'smudge', 'smudge', 'liquify', 'liquify', 'gradient', 'gradient', 'choose', 'chooseMask', 'move', 'transform', 'adjust', 'opacity', 'filter', 'filter', 'scope'];
  const done: string[] = [], unseen: string[] = [];
  /** What each filter is for that is for one layer alone. */
  const forOne = () => new Map(layers().filter(isFilter).flatMap(({ id }) => (baseOf(layers(), id) ? [[id, baseOf(layers(), id)!.id]] : [])));
  let sameAgain = 0, held = 0;
  s.app._state = { ...s.app._state, useFill: true };

  for (let i = 1; i <= 72; i++) {
    const what = pick(often), filters = forOne();
    done.push(what);
    hands.next();
    try {
      // (A change of size brings the document into view, later than here.)
      Object.assign(s.c, { _zoom: 1, _panX: 0, _panY: 0 });
      s.app._longWork.from = longs.next() < 0.5 ? 0 : Infinity;
      does[what]();
      if (s.app._longWork.waiting) waited++;
      s.canvas.finishWork();
      s.app._longWork.from = Infinity;
      for (const problem of asked.splice(0)) expect(await problem).toBeNull();
      s.c._syncMask();
      s.c._composite(false);
      for (const { id } of layers()) expect(itemOf(layers(), id), id).not.toBeNull();
      expect(apart(picture(s), madeAnew(s))).toBe(0);
      // Whatever is done to others, a filter stays with its layer or goes with that.
      if (!hands.goesBack) for (const [id, of] of filters) {
        if (chosen.has(id)) continue;
        expect([id, forOne().get(id)]).toEqual([id, itemOf(layers(), of) && itemOf(layers(), id) && of]);
        held++;
      }
      if (isTime()) await recorded(s);
      const tape = recorderOf(s)._waits || isPartWay(s) ? null : await taped(s), was = thereAndBack(s);
      // Redo gives the recording back what Undo took off it.
      if (tape) {
        expect(await taped(s)).toEqual(tape);
        sameAgain++;
      }
      if (isTime()) await recorded(s);
      // What Child Mode's Undo takes for a step that shows in nothing shows in nothing.
      const last = s.canvas.getHistory()[s.canvas.getHistoryIndex()], looked = picture(s);
      if (last && isUnseenStep(last)) {
        unseen.push(last.type);
        s.canvas.undo();
        expect(apart(picture(s), looked), last.type).toBe(0);
        s.canvas.redo();
      }
      if (i % 12) continue;

      // Opened from what is stored, there is the same at every step; also if it was saved with something floating.
      await recorded(s);
      // (Selecting is saved, too, but there may be nothing else since the last time.)
      s.app._markDirty();
      await s.save();
      const film = await stored(s.backend, s.project.id);
      expect(apart(film.at(-1)!.data, recorderOf(s)._last.data)).toBe(0);
      const next = await s.reload();
      // (It is only looked at: what it saved would go on under the other's hands, as two tabs never may.)
      next.app._markDirty = next.app._storeTimeLapse = () => undefined;
      await recorderOf(next)._opened;
      expect(recorderOf(next)._comparesWhole).toBe(false);
      expect(stackNames(next)).toBe(stackNames(s));
      expect(apart(picture(next), picture(s))).toBe(0);
      expect(thereAndBack(next)).toEqual(was);
      await recorded(next);
      done.push('transform');
      does.transform();
      if (!s.canvas.isTransformActive()) continue;
      await s.save();
      const later = await s.reload();
      later.app._markDirty = later.app._storeTimeLapse = () => undefined;
      // What floats is stored as its commit leaves it; of a group nothing is lifted, and it is stored where it was.
      if (s.c._float) s.canvas.commitTransform();
      else s.canvas.cancelTransform();
      expect(now(later)).toEqual(now(s));
      expect(thereAndBack(later)).toEqual(thereAndBack(s));
      await recorded(later);
    } catch (err) {
      throw new Error(`After ${done.join(' ')}`, { cause: err });
    }
  }
  expect(s.canvas.getHistory().length).toBeGreaterThan(20);
  expect(new Set(unseen).size).toBeGreaterThan(2);
  expect(sameAgain).toBeGreaterThan(20);
  expect(held).toBeGreaterThan(5);
  expect(waited).toBeGreaterThanOrEqual(5);
  s.canvas.disconnectedCallback();
}, 60_000);
