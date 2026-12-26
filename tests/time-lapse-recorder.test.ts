import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { MockBackend } from '../src/storage/testing/mock-backend.ts';
import type { TimeLapseStore } from '../src/storage/types.ts';
import { Rng } from '../src/engine/rng.ts';
import { Film, type FilmSource } from '../src/time-lapse/film.ts';
import { bytesOf, framesIn, readFrame } from '../src/time-lapse/frame.ts';
import { TimeLapseRecorder } from '../src/time-lapse/recorder.ts';
import type { HistoryEntry, Layer } from '../src/types.ts';
import * as historySize from '../src/utils/history-size.ts';
import type { PixelRect } from '../src/utils/image-diff.ts';
import { Slices, inNextTask } from '../src/utils/slices.ts';
import { storedEditor } from './editor.ts';
import { installStreams, makeLayer } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { inHand, stroke } from './selection-editor.ts';
import { apart, stackEditor, W } from './stack-editor.ts';
import { hasColour, isPartWay, offBy, recordedEditor, recorderOf, settled, stored, switchRecording, tapeOf, taped, type RecordedEditor } from './time-lapse-editor.ts';

beforeEach(() => {
  installStreams();
  installPixelCanvas({ matrices: true });
});
/** Those that are open: what one still has to do would be done within the next test. */
let open: RecordedEditor[] = [];
function close(s: RecordedEditor) {
  s.app._recorder?.end();
  clearTimeout(s.app._saveTimer);
  s.app._saveTimer = s.app._recorder = s.app._currentProject = null;
}
afterEach(() => {
  open.forEach(close);
  open = [];
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

const ONE = '#ff00ff', OTHER = '#00ff00', THIRD = '#ffff00';

type Editor = Pick<RecordedEditor, 'app' | 'canvas'>;
const later = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const frames = (s: Editor): number => recorderOf(s)._records.reduce((sum: number, { frames }: { frames: number }) => sum + frames, 0);
const film = (s: RecordedEditor) => stored(s.backend, s.project.id);
const header = (s: RecordedEditor) => s.backend.timeLapses!.header(s.project.id);

/** An editor with a layer to paint on over a paper, with its first picture recorded and stored. */
async function begun() {
  const s = await recordedEditor('paper a', { active: 'a', tool: 'pencil' });
  // A step, as a recording is stored only once there was one.
  s.fill(0, 0, 5, 5, [9, 9, 9, 255]);
  await settled(s);
  await s.save();
  open.push(s);
  return s;
}

/** A stroke of this colour, which stands by itself. */
function paint(s: RecordedEditor, colour: string, from: [number, number] = [70, 60], to: [number, number] = [105, 80]) {
  s.app._state = { ...s.app._state, strokeColor: colour };
  return stroke(s, from, to, colour);
}
/** Whether some of a colour is in a frame's picture: none of the layers has any that is like it. */
const has = (frame: Awaited<ReturnType<typeof film>>[number], colour: string) => (
  hasColour(frame, [1, 3, 5].map(i => parseInt(colour.slice(i, i + 2), 16)), 60));

/** Opens what is stored as a reload would, and follows it. */
async function reloaded(s: RecordedEditor, early?: (s: RecordedEditor) => void) {
  close(s);
  open = open.filter(other => other !== s);
  const editor = inHand(await s.reload(), { tool: 'pencil', live: true });
  const next = { ...s, ...editor, ctx: () => editor.app._buildContextValue() } as RecordedEditor;
  next.canvas.composite();
  const recorder = recorderOf(next);
  early?.(next);
  await recorder._opened;
  open.push(next);
  return next;
}

/** Records the drawing from now on, or not, as its switch will. */
async function turn(s: RecordedEditor, on: boolean) {
  const { revision, ...now } = (await header(s))!;
  await s.backend.timeLapses!.write({ header: { ...now, revision: revision + 1, on }, from: revision, cut: [], add: [] });
  return reloaded(s);
}

describe('a recording', () => {
  it('has each stroke with its way and its time, one after the other, and ends with the drawing', async () => {
    const s = await begun();
    for (const [i, colour] of [ONE, OTHER, THIRD].entries()) {
      paint(s, colour, [10 + 30 * i, 15], [30 + 30 * i, 35]);
      await settled(s);
      expect(offBy(s)).toBeLessThanOrEqual(4);
    }
    await s.save();
    const all = await film(s), strokes = all.slice(-3);
    expect(all).toHaveLength(frames(s));
    for (const [i, { strokes: [path], ms, patches }] of strokes.entries()) {
      expect(path.x[0]).toBe(10 + 30 * i);
      expect([path.x.at(-1), path.y.at(-1)]).toEqual([30 + 30 * i, 35]);
      expect(ms).toBe(path.ms);
      expect(patches.length).toBeGreaterThan(0);
    }
    expect(strokes.map(frame => [has(frame, ONE), has(frame, OTHER)])).toEqual([[true, false], [true, true], [true, true]]);
    expect(await header(s)).toMatchObject({ on: true, steps: expect.any(Array) });
  });

  it('has the steps that come in one go in one frame', async () => {
    const s = await begun(), were = frames(s);
    paint(s, ONE, [10, 10], [40, 30]);
    paint(s, OTHER, [60, 10], [90, 30]);
    s.ctx().renameLayer('a', 'B');
    s.ctx().setLayerOpacity('paper', 0.5, true);
    await settled(s);
    expect(frames(s)).toBe(were + 1);
    await s.save();
    const last = (await film(s)).at(-1)!;
    expect(last.strokes).toHaveLength(2);
    expect(last.ms).toBe(last.strokes[0].ms + last.strokes[1].ms + 300);
  });

  it('is made while nobody does anything, soon after a stroke and once other steps have stopped coming', async () => {
    const s = await begun(), were = frames(s), made = vi.spyOn(s.canvas, 'drawCommitted');
    paint(s, ONE);
    await vi.waitFor(() => expect(frames(s)).toBe(were + 1), { timeout: 1000, interval: 5 });
    await vi.waitFor(() => expect(recorderOf(s)._waits).toBe(false));
    for (const opacity of [0.9, 0.7, 0.5, 0.3]) {
      s.ctx().setLayerOpacity('paper', opacity, true);
      await later(40);
    }
    expect(frames(s)).toBe(were + 1);
    await vi.waitFor(() => expect(recorderOf(s)._waits).toBe(false), { timeout: 2000 });
    expect(frames(s)).toBe(were + 2);
    // What a held Redo brings back is only looked at if its frames aren't kept,
    // and then all that is on the page by it once.
    const whole = recorderOf(s)._blocks.count;
    for (const [isKept, times] of [[true, 0], [false, whole]] as const) {
      for (let i = 0; i < 4; i++) s.canvas.undo();
      await settled(s);
      expect(frames(s)).toBe(were + 1);
      if (!isKept) recorderOf(s)._undone.clear();
      made.mockClear();
      for (let i = 0; i < 4; i++) {
        s.canvas.redo();
        await later(30);
      }
      await vi.waitFor(() => expect(recorderOf(s)._waits).toBe(false), { timeout: 2000 });
      expect(made).toHaveBeenCalledTimes(times);
      await settled(s);
      expect(offBy(s)).toBeLessThanOrEqual(4);
    }
  });

  it('waits as long as a pointer is down or something floats', async () => {
    const s = await begun(), were = frames(s);
    paint(s, ONE);
    s.send('Down', 20, 20);
    s.send('Move', 30, 30);
    await recorderOf(s).settle();
    expect(frames(s)).toBe(were);
    s.send('Up', 30, 30);
    await settled(s);
    expect(frames(s)).toBe(were + 1);
    s.tool('select');
    s.select(60, 50, 40, 30);
    s.canvas.enterTransformMode();
    s.ctx().renameLayer('paper', 'P');
    s.canvas.setTransformValue('x', 10);
    await recorderOf(s).settle();
    s.canvas.commitTransform();
    await settled(s);
    expect(frames(s)).toBe(were + 2);
    expect(offBy(s)).toBeLessThanOrEqual(4);
  });

  it('looks at nothing within the change that made a step', async () => {
    const s = await begun(), recorder = recorderOf(s), history = recorder._host.history;
    paint(s, ONE);
    const untouchable = (entry: HistoryEntry) => new Proxy(entry, {
      get(target, key) {
        if (key !== 'type') throw new Error(`${String(key)} was read`);
        return target.type;
      },
    });
    // (The keys belong to the entries themselves.)
    const real = new Map(s.canvas.getHistory().map(entry => [untouchable(entry), entry]));
    recorder._host.keyOf = (entry: HistoryEntry) => s.app._entryKey(real.get(entry));
    recorder._host.history = () => ({ ...history(), entries: [...real.keys()] });
    const read = vi.spyOn(CanvasRenderingContext2D.prototype, 'getImageData'), drawn = vi.spyOn(CanvasRenderingContext2D.prototype, 'drawImage');
    recorder._applied = recorder._applied.slice(0, -1);
    recorder.historyChanged();
    expect(recorder._waiting).toHaveLength(1);
    expect(read).not.toHaveBeenCalled();
    expect(drawn).not.toHaveBeenCalled();
  });

  it('goes on in another record as one is full, from the very same picture', async () => {
    const s = await begun(), recorder = recorderOf(s);
    // Full is what has this many bytes.
    vi.spyOn(recorder, '_isFull').mockImplementation(function (this: any, head: any) { return head.frames > 3; } as never);
    for (let i = 0; i < 8; i++) {
      paint(s, i % 2 ? ONE : OTHER, [10 + 10 * i, 15], [15 + 10 * i, 60]);
      await settled(s);
      expect(offBy(s)).toBeLessThanOrEqual(4);
    }
    await s.save();
    expect(recorder._records.map(({ begins }: { begins: string }) => begins)).toEqual(['start', 'on', 'on', 'on'].slice(0, recorder._records.length));
    expect(recorder._records.length).toBeGreaterThan(2);
    // (Which checks that each begins with the picture before.)
    expect((await film(s)).length).toBe(frames(s));
    // Undoing goes back over them all.
    for (let i = 0; i < 8; i++) s.canvas.undo();
    await settled(s);
    await s.save();
    expect(offBy(s)).toBeLessThanOrEqual(4);
    expect((await film(s)).some(frame => has(frame, ONE))).toBe(false);
  });

  it('does so where the page is seen through beside soft edges, and what comes after is as it is drawn', async () => {
    const s = await begun(), recorder = recorderOf(s), drawing = s.canvas as any;
    s.app._state = { ...s.app._state, layers: s.app._state.layers.map((layer: Layer) => (layer.name === 'paper' ? { ...layer, visible: false } : layer)) };
    const { canvas } = s.app._state.layers.find((layer: Layer) => layer.id === s.app._state.activeLayerId), ctx = canvas.getContext('2d')!;
    // Squares that fade out, by a level or two of alpha at the last.
    const fading = (x: number, [r, g, b]: number[]) => {
      drawing._captureBeforeDraw();
      const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
      for (let y = 10; y < 40; y++) {
        for (let k = 0; k < 30; k++) image.data.set([r, g, b, Math.max(0, 197 - 14 * Math.max(Math.abs(y - 25), Math.abs(k - 15)))], (y * canvas.width + x + k) * 4);
      }
      ctx.putImageData(image, 0, 0);
      drawing._pushDrawHistory();
    };
    vi.spyOn(recorder, '_isFull').mockImplementation(function (this: any, head: any) { return head.frames > 2; } as never);
    for (let i = 0; i < 6; i++) {
      fading(5 + 13 * i, i % 2 ? [255, 130, 0] : [0, 160, 255]);
      await settled(s);
    }
    await s.save();
    expect(recorder._records.filter(({ begins }: { begins: string }) => begins === 'on').length).toBeGreaterThan(1);
    // Whoever plays it has what the recorder goes by, to the bit.
    const [last] = (await film(s)).slice(-1);
    expect(last.data).toEqual(recorder._last.data);
    expect(offBy(s)).toBeLessThanOrEqual(4);
  });

  it('has frames that can be read where steps change all of a grainy page faster than it is looked at, and holds on to no more than that', async () => {
    const side = 1080, rng = new Rng(3), grain = Uint8ClampedArray.from({ length: 2 * side * 4 * 200 }, (_, i) => (i % 4 === 3 ? 255 : rng.next() * 255));
    const entries: HistoryEntry[] = [], keys = new Map<HistoryEntry, string>(), { timeLapses } = new MockBackend();
    let drawn = 0;
    const recorder = new TimeLapseRecorder({
      projectId: 'grain', store: timeLapses!, page: () => ({ width: side, height: side }), layers: () => [],
      history: () => ({ entries, index: entries.length - 1, trimmed: 0 }), keyOf: entry => keys.get(entry)!,
      isSettled: () => true, makesParts: () => false, mayStore: () => true, opened: () => {}, recorded: () => {}, stored: () => {},
      draw(ctx, { y, w, h }) {
        drawn++;
        // Another part of the grain for each step.
        const from = 4 * (entries.length * 4099 + 7 * y);
        ctx.putImageData(new ImageData(grain.slice(from, from + 4 * w * h), w, h), 0, 0);
        return true;
      },
    }, { records: true, isPaused: false }) as any;
    await vi.waitFor(() => expect(recorder._waits).toBe(false), { timeout: 10_000 });
    const all = drawn, taken = () => recorder._making.reduce((sum: number, { patch }: any) => sum + patch.values.length + patch.runs.length, 0);
    let most = 0;
    for (let i = 1; i <= 8; i++) {
      const entry = { type: 'visibility', layerId: 'a', before: true, after: false } as unknown as HistoryEntry, from = drawn;
      entries.push(entry);
      keys.set(entry, `step ${i} of them`);
      recorder.historyChanged();
      // The next comes just before all of the page has been looked at.
      if (i < 8) await vi.waitFor(() => expect(drawn).toBeGreaterThan(from + all * 0.7), { timeout: 10_000, interval: 1 });
      most = Math.max(most, taken());
    }
    await recorder.settle(Infinity);
    await recorder.store(recorder.standing());
    expect(most).toBeGreaterThan(2e6);
    expect(most).toBeLessThan(13e6);
    const { rows } = (await timeLapses!.record('grain', recorder._newest.n))!, { frames } = framesIn(await bytesOf(rows.at(-1)!));
    expect(frames.at(-1)!.size).toBeLessThan(13e6);
    await expect(readFrame(frames.at(-1)!, { width: side, height: side })).resolves.toBeTruthy();
    recorder.end();
  }, 60_000);

  it('is pixel for pixel of a page that is smaller than a block', async () => {
    switchRecording(true);
    const editor = await storedEditor(() => [makeLayer(33, 33, { id: 'l1' })]), s = editor as unknown as RecordedEditor;
    editor.canvas.composite();
    recorderOf(s);
    for (let n = 0; n < 6; n++) editor.draw(180 * n);
    await settled(s);
    await editor.save();
    const [last] = (await film(s)).slice(-1);
    expect([last.width, last.height]).toEqual([33, 33]);
    expect(offBy(s)).toBeLessThanOrEqual(2);
    expect([...last.data.subarray(4 * 180, 4 * 180 + 4)]).toEqual([180, 0, 255, 200]);
  });

  it('is begun with nothing but the page where the drawing is switched on in the middle, and with none of it where it isn’t', async () => {
    switchRecording(false);
    const s = await recordedEditorOff();
    const made = vi.spyOn(document, 'createElement'), look = vi.spyOn(s.canvas, 'drawCommitted');
    recorderOf(s);
    paint(s, ONE);
    expect(s.app._newTrace()).toBeNull();
    const before = made.mock.calls.length;
    await recorderOf(s).settle();
    await later(200);
    expect(look).not.toHaveBeenCalled();
    expect(made.mock.calls.length).toBe(before);
    await s.save();
    expect(await header(s)).toBeNull();
    switchRecording(true);
    const on = await reloaded(s);
    paint(on, OTHER, [10, 10], [30, 30]);
    await settled(on);
    await on.save();
    const all = await film(on);
    expect(all.length).toBeLessThanOrEqual(2);
    expect(has(all[0], ONE)).toBe(true);
  });
});

/** An editor whose recorder has nothing to do. */
async function recordedEditorOff() {
  const s = await stackEditor('paper a', { active: 'a', tool: 'pencil' });
  open.push(s);
  return s;
}

describe('what is undone', () => {
  it('is in no frame that is stored, before a save or after one, and comes back with Redo', async () => {
    const s = await begun(), were = frames(s);
    paint(s, ONE);
    await settled(s);
    s.canvas.undo();
    paint(s, OTHER);
    await settled(s);
    await s.save();
    expect((await film(s)).some(frame => has(frame, ONE))).toBe(false);
    expect(frames(s)).toBe(were + 1);
    s.canvas.undo();
    await settled(s);
    await s.save();
    expect((await film(s)).some(frame => has(frame, OTHER))).toBe(false);
    s.canvas.redo();
    await settled(s);
    await s.save();
    const all = await film(s);
    expect(has(all.at(-1)!, OTHER)).toBe(true);
    // Its way is with the step as long as that is in memory.
    expect(all.at(-1)!.strokes).toHaveLength(1);
    expect(offBy(s)).toBeLessThanOrEqual(4);
  });

  it('leaves the recording with the next save also if the store hadn’t said yet what there is', async () => {
    const s = await begun();
    paint(s, ONE);
    await settled(s);
    await s.save();
    const next = await reloaded(s, ({ canvas }) => canvas.undo());
    await next.save();
    expect((await film(next)).some(frame => has(frame, ONE))).toBe(false);
    // Nor does what was done by then have to wait for another step.
    const last = await reloaded(next, again => paint(again, OTHER));
    expect(last.app._recorder.hasWork).toBe(true);
    await last.app._recorder.settle();
    await last.save();
    const all = await film(last);
    expect([has(all.at(-1)!, OTHER), offBy(last) <= 4]).toEqual([true, true]);
    // To look at a drawing is no work.
    expect((await reloaded(last)).app._recorder.hasWork).toBe(false);
  });

  it('leaves the recording if nothing is recorded just now, for a while or any more', async () => {
    for (const how of ['Child Mode', 'switched off', 'a setting that is off'] as const) {
      let s = await begun();
      paint(s, ONE);
      await settled(s);
      await s.save();
      expect((await film(s)).some(frame => has(frame, ONE))).toBe(true);
      if (how === 'switched off') s = await turn(s, false);
      if (how === 'a setting that is off') switchRecording(false);
      if (how === 'Child Mode') s.app._state = { ...s.app._state, childMode: true };
      const were = frames(s), looked = vi.spyOn(s.canvas, 'drawCommitted');
      s.canvas.undo();
      await recorderOf(s).settle();
      await s.save();
      expect((await film(s)).some(frame => has(frame, ONE)), how).toBe(false);
      expect(frames(s)).toBe(were - 1);
      if (how !== 'a setting that is off') expect(looked).not.toHaveBeenCalled();
      recorderOf(s).end();
    }
  });

  it('while others of its frame stay has the rest of that recorded again', async () => {
    const s = await begun(), were = frames(s);
    paint(s, ONE, [10, 10], [40, 30]);
    paint(s, OTHER, [60, 10], [90, 30]);
    await settled(s);
    await s.save();
    s.canvas.undo();
    await settled(s);
    await s.save();
    const all = await film(s);
    expect(all).toHaveLength(were + 1);
    expect(has(all.at(-1)!, ONE)).toBe(true);
    expect(has(all.at(-1)!, OTHER)).toBe(false);
    expect(all.at(-1)!.strokes).toHaveLength(1);
  });

  it('is found after a reload', async () => {
    let s = await begun();
    paint(s, ONE);
    await settled(s);
    await s.save();
    s = await reloaded(s);
    s.canvas.undo();
    await settled(s);
    await s.save();
    expect((await film(s)).some(frame => has(frame, ONE))).toBe(false);
    s.canvas.redo();
    await settled(s);
    expect(offBy(s)).toBeLessThanOrEqual(4);
    await s.save();
    expect(has((await film(s)).at(-1)!, ONE)).toBe(true);
  });

  it('is found among steps of an older build, which gave them no keys, and nothing has to be compared whole for them, now or the next time', async () => {
    switchRecording(false);
    let s = await recordedEditorOff();
    paint(s, ONE);
    paint(s, OTHER, [10, 10], [40, 30]);
    await s.save();
    const { backend } = s, get = backend.history.getEntries.bind(backend.history), old = new Set((await s.records()).map(({ index }) => index));
    vi.spyOn(backend.history, 'getEntries').mockImplementation(async id => (await get(id)).map(({ entryKey, ...entry }) => (old.has(entry.index) ? entry : { ...entry, entryKey })));
    const { historyKeys: _, ...state } = await s.state();
    await backend.state.save(state);
    switchRecording(true);
    s = await reloaded(s);
    paint(s, THIRD, [10, 60], [40, 80]);
    await settled(s);
    await s.save();
    for (let i = 0; i < 2; i++) {
      s = await reloaded(s);
      const recorder = recorderOf(s);
      expect([recorder._comparesWhole, recorder._waiting.length], `reload ${i}`).toEqual([false, 0]);
      expect((await film(s)).length).toBe(frames(s));
      if (i === 0) paint(s, THIRD, [50, 60], [55, 80]);
      await settled(s);
      await s.save();
    }
    for (const [colour, steps] of [[THIRD, 2], [OTHER, 1]] as const) {
      for (let i = 0; i < steps; i++) s.canvas.undo();
      await settled(s);
      await s.save();
      expect((await film(s)).some(frame => has(frame, colour)), colour).toBe(false);
      expect(offBy(s)).toBeLessThanOrEqual(4);
    }
  });

  it('is a picture that was pasted and called off, also over steps made with recording off: nothing of it stays, and nothing waits for it', async () => {
    const drop = async (s: RecordedEditor) => {
      Object.defineProperty(s.canvas, 'updateComplete', { configurable: true, get: () => Promise.resolve(true) });
      s.app._buildContextValue().addLayer('Pasted', { image: true });
      s.c._floatIsExternalImage = true;
      s.c._startFloat(new ImageData(new Uint8ClampedArray(4 * 400).map((_, i) => [255, 0, 255, 255][i % 4]), 20, 20), { x: 5, y: 5, w: 20, h: 20 }, 'inserted', 'stay');
      s.c._floatIsExternalImage = true;
      await recorderOf(s).settle();
      s.canvas.cancelExternalFloat();
    };
    let s = await begun(), were = frames(s);
    await drop(s);
    paint(s, OTHER);
    await settled(s);
    await s.save();
    let all = await film(s);
    expect(all).toHaveLength(were + 1);
    expect(all.some(frame => has(frame, ONE))).toBe(false);
    s = await turn(s, false);
    paint(s, THIRD, [20, 20], [50, 30]);
    await s.save();
    s = await turn(s, true);
    were = frames(s);
    await drop(s);
    paint(s, OTHER, [20, 70], [50, 80]);
    await settled(s);
    await s.save();
    all = await film(s);
    expect(all).toHaveLength(were + 1);
    expect(all.some(frame => has(frame, ONE))).toBe(false);
    expect((await header(s))!.steps.at(-1)!.last).toBe(all.at(-1)!.frame);
    expect(offBy(s)).toBeLessThanOrEqual(4);
  });
});

describe('what is redone', () => {
  const tapeStored = async (s: RecordedEditor) => tapeOf({ records: (await header(s))?.records ?? [], record: n => s.backend.timeLapses!.record(s.project.id, n) });
  /** Six strokes beside each other, each with a frame. */
  async function sixStrokes(s: RecordedEditor) {
    for (let i = 0; i < 6; i++) {
      paint(s, i % 2 ? ONE : OTHER, [10 + 15 * i, 15], [20 + 15 * i, 60]);
      await settled(s);
    }
  }
  const undo = (s: RecordedEditor, n: number) => { for (let i = 0; i < n; i++) s.canvas.undo(); };
  const redo = (s: RecordedEditor, n: number) => { for (let i = 0; i < n; i++) s.canvas.redo(); };

  it.each(['before a save', 'after one', 'after a reload', 'after a reload and a save'])('has the very frames that it had, one for each stroke, however fast it comes: %s', async when => {
    let s = await begun();
    vi.spyOn(TimeLapseRecorder.prototype as any, '_isFull').mockImplementation(function (this: any, head: any) { return head.frames > 3; } as never);
    await sixStrokes(s);
    await s.save();
    if (when.startsWith('after a reload')) s = await reloaded(s);
    const was = await taped(s), looked = vi.spyOn(s.canvas, 'drawCommitted'), written = vi.spyOn(s.backend.timeLapses!, 'write');
    const isSaved = ['after one', 'after a reload and a save'].includes(when);
    expect(was).toHaveLength(8);
    for (const n of [6, 1, 4]) {
      undo(s, n);
      if (isSaved) await s.save();
      const { length } = await taped(s);
      expect(length).toBeLessThan(was.length);
      for (const tape of [taped, ...isSaved ? [tapeStored] : []]) expect(await tape(s)).toEqual(was.slice(0, length));
      redo(s, n);
      expect(await taped(s)).toEqual(was);
      await settled(s);
      expect(looked).not.toHaveBeenCalled();
      expect(offBy(s)).toBeLessThanOrEqual(4);
    }
    // Nothing has to be stored where nothing was cut off.
    if (!isSaved) {
      await recorderOf(s).store(recorderOf(s).standing());
      expect(written).not.toHaveBeenCalled();
    }
    await s.save();
    expect(await tapeStored(s)).toEqual(was);
    // It goes on from there, also as it is opened next.
    paint(s, THIRD, [10, 65], [100, 80]);
    await settled(s);
    await s.save();
    expect((await tapeStored(s)).slice(0, was.length)).toEqual(was);
    const next = await reloaded(s);
    await settled(next);
    expect(offBy(next)).toBeLessThanOrEqual(4);
    expect(has((await film(next)).at(-1)!, THIRD)).toBe(true);
  });

  it('is in nothing that is stored, played or said to be there while it is undone, and never once another step has taken its place or it was deleted', async () => {
    const s = await begun(), recorder = recorderOf(s), were = await taped(s);
    paint(s, ONE);
    await settled(s);
    await s.save();
    const step = recorder._marks.at(-1).step, written = vi.spyOn(s.backend.timeLapses!, 'write');
    s.canvas.undo();
    const isNowhere = async () => {
      expect(await taped(s)).toEqual(were);
      expect(recorder.standing().has(step)).toBe(false);
      await s.save();
      expect(await tapeStored(s)).toEqual(were);
      expect(JSON.stringify(await header(s))).not.toContain(step);
      for (const [{ add }] of written.mock.calls) expect(add).toEqual([]);
    };
    await isNowhere();
    expect(recorder._undone.frames.map(({ made }: any) => made.data.byteLength > 0)).toEqual([true]);
    s.canvas.redo();
    s.canvas.undo();
    await isNowhere();
    paint(s, OTHER);
    expect(recorder._undone.isEmpty).toBe(true);
    await settled(s);
    await s.save();
    s.canvas.redo();
    await settled(s);
    expect((await film(s)).some(frame => has(frame, ONE))).toBe(false);
    s.canvas.undo();
    await recorder.deleteAll();
    s.canvas.redo();
    await settled(s);
    expect(await taped(s)).toHaveLength(1);
    expect(offBy(s)).toBeLessThanOrEqual(4);
  });

  it('comes back together where it was recorded together, whatever was recorded of some of it meanwhile', async () => {
    const s = await begun(), before = await taped(s);
    paint(s, ONE, [10, 10], [40, 30]);
    paint(s, OTHER, [60, 10], [90, 30]);
    await settled(s);
    await s.save();
    const both = await taped(s);
    expect(both).toHaveLength(before.length + 1);
    for (const isStored of [false, true]) {
      s.canvas.undo();
      await settled(s);
      if (isStored) await s.save();
      const [one] = (await taped(s)).slice(before.length);
      expect(one).not.toBe(both.at(-1));
      s.canvas.undo();
      expect(await taped(s)).toEqual(before);
      s.canvas.redo();
      await settled(s);
      expect((await taped(s)).slice(before.length)).toEqual([one]);
      s.canvas.redo();
      expect(await taped(s)).toEqual(both);
      expect(recorderOf(s)._waits).toBe(false);
      await s.save();
      expect(await tapeStored(s)).toEqual(both);
    }
  });

  it('is what it was where the write fails that cuts it off, or is under way as it comes back', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const s = await begun(), store = s.backend.timeLapses!, write = store.write.bind(store);
    await sixStrokes(s);
    await s.save();
    const was = await taped(s);
    for (const isLost of [true, false]) {
      let goOn!: () => void;
      undo(s, 4);
      vi.spyOn(store, 'write').mockImplementationOnce(async change => {
        await new Promise<void>(resolve => { goOn = resolve; });
        if (isLost) throw new Error('No');
        return write(change);
      });
      const saved = s.save();
      await vi.waitFor(() => expect(goOn).toBeTruthy());
      redo(s, 3);
      s.canvas.undo();
      goOn();
      await saved;
      redo(s, 2);
      expect(await taped(s)).toEqual(was);
      await s.save();
      expect(await tapeStored(s)).toEqual(was);
      await settled(s);
      expect(offBy(s)).toBeLessThanOrEqual(4);
    }
  });

  it('is kept as far as there is room for it, or it can be read, and recorded again beyond that', async () => {
    const s = await begun(), store = s.backend.timeLapses!, record = store.record.bind(store);
    await sixStrokes(s);
    await s.save();
    const was = await taped(s), first = was.length - 6;
    for (const how of ['as good as 7 MB each', 'damaged'] as const) {
      const looked = vi.spyOn(s.canvas, 'drawCommitted');
      undo(s, 5);
      vi.spyOn(store, 'record').mockImplementationOnce(async (id, n) => {
        const found = (await record(id, n))!, size = 7 * 1024 * 1024;
        return { ...found, rows: found.rows.flatMap((row, i) => {
          if (how === 'damaged') return i < first + 3 ? [row] : [];
          const large = new ArrayBuffer(12 + size);
          new DataView(large).setUint32(0, size);
          return [i > first ? large : row];
        }) };
      });
      await s.save();
      expect(recorderOf(s)._undone.frames).toHaveLength(2);
      // (Nothing is in those that are only as large.)
      if (how !== 'damaged') for (const { made } of recorderOf(s)._undone.frames) made.data = made.data.slice(0, 100);
      redo(s, 2);
      expect([frames(s), recorderOf(s)._waits]).toEqual([first + 3, false]);
      redo(s, 3);
      expect([frames(s), recorderOf(s)._waits]).toEqual([first + 3, true]);
      if (how === 'damaged') {
        await settled(s);
        expect(looked).toHaveBeenCalled();
        expect(await taped(s)).toHaveLength(first + 4);
        expect(offBy(s)).toBeLessThanOrEqual(4);
      }
      if (how !== 'damaged') {
        // They are let go of, and all of it is recorded anew.
        undo(s, 5);
        recorderOf(s)._undone.clear();
        await s.save();
        for (let i = 0; i < 5; i++) {
          s.canvas.redo();
          await settled(s);
        }
        await s.save();
      }
    }
  });

  it.each([1, 2, 3, 4])('is what it was, by undoing and redoing any number of steps between strokes, saves and reloads, in full records and full history (%i)', async seed => {
    let s = await begun();
    vi.spyOn(TimeLapseRecorder.prototype as any, '_isFull').mockImplementation(function (this: any, head: any) { return this._closed.has(head.n) || head.frames > 4; } as never);
    // (The PNG of a small opaque patch must not pass for the smaller one: it holds nothing here.)
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(done => done(new Blob([new Uint8Array(1e5)])));
    // (There is room for some ten strokes.)
    vi.spyOn(historySize, 'historyByteBudget').mockReturnValue(seed % 2 ? 60_000 : 1e9);
    const rng = new Rng(seed), int = (n: number) => Math.floor(rng.next() * n);
    /** The recording as each step was the last, as far as history can stand there again. */
    let tapes = new Map<string, string[]>(), cameBack = 0;
    const steps = () => s.canvas.getHistory().map(entry => s.app._entryKey(entry).slice(0, 8)), at = () => s.canvas.getHistoryIndex();
    const look = async () => {
      await settled(s);
      // (Undone back into a record that was made smaller, that picture is all there is.)
      if (recorderOf(s)._newest.detail === 'full') expect(offBy(s)).toBeLessThanOrEqual(4);
      if (isPartWay(s)) return;
      const { step } = recorderOf(s)._marks.at(-1), is = await taped(s), was = tapes.get(step);
      if (was) {
        expect(is).toEqual(was);
        cameBack++;
      } else tapes.set(step, is);
    };
    const save = async () => {
      // (There may be nothing new but what was recorded.)
      s.app._markDirty();
      await s.save();
    };
    const does: Record<string, () => unknown> = {
      stroke: () => {
        for (const step of steps().slice(at() + 1)) tapes.delete(step);
        paint(s, [ONE, OTHER, THIRD][int(3)], [int(100), int(80)], [int(100), int(80)]);
      },
      fill: () => {
        for (const step of steps().slice(at() + 1)) tapes.delete(step);
        s.fill(int(90), int(70), 5 + int(20), 5 + int(20), [int(255), int(255), int(255), 255]);
      },
      undo: () => undo(s, 1 + int(9)),
      redo: () => redo(s, 1 + int(9)),
      look,
      save: async () => {
        await save();
        // What is stored is what there is, as far as the drawing goes that was.
        expect(await tapeStored(s)).toEqual((await taped(s)).slice(0, (await tapeStored(s)).length));
      },
      reload: async () => {
        await look();
        await save();
        const undone = steps().slice(at() + 1), isShorter = recorderOf(s)._newest.detail !== 'full';
        s = await reloaded(s);
        for (const step of undone) tapes.delete(step);
        // (That one picture may not be of the drawing as it was undone, which then begins a record.)
        if (isShorter) tapes = new Map();
      },
      shorten: async () => {
        await look();
        await save();
        const records = recorderOf(s)._records;
        if (records.length < 2) return;
        await recorderOf(s).shorten([{ n: records[int(records.length - 1)].n, way: int(2) ? 'half' : 'picture' }], async () => {});
        tapes = new Map();
      },
    };
    const often = [...Object.keys(does), 'stroke', 'stroke', 'stroke', 'undo', 'undo', 'redo', 'redo', 'look', 'look', 'look', 'save'], done: string[] = [];
    for (let i = 0; i < 90; i++) {
      const what = often[int(often.length)];
      done.push(what);
      try {
        await does[what]();
      } catch (cause) {
        throw new Error(`After ${done.join(' ')}`, { cause });
      }
    }
    expect(cameBack).toBeGreaterThan(5);
  }, 60_000);
});

describe('what was missed', () => {
  it.each(['Child Mode', 'switched off'] as const)('is one frame that takes a moment: %s', async how => {
    let s = await begun();
    const were = frames(s);
    if (how === 'Child Mode') s.app._state = { ...s.app._state, childMode: true };
    else s = await turn(s, false);
    recorderOf(s);
    expect(s.app._newTrace()).toBeNull();
    paint(s, ONE, [10, 10], [40, 30]);
    paint(s, OTHER, [60, 10], [90, 30]);
    await recorderOf(s).settle();
    await s.save();
    expect(await film(s)).toHaveLength(were);
    if (how === 'Child Mode') s.app._state = { ...s.app._state, childMode: false };
    else s = await turn(s, true);
    s.canvas.composite();
    recorderOf(s);
    // On being switched on it only looks. It is stored with the next step.
    paint(s, THIRD, [10, 70], [40, 80]);
    await settled(s);
    await s.save();
    const all = await film(s);
    expect(all).toHaveLength(were + 1);
    expect(all.at(-1)!.ms).toBe(600 + all.at(-1)!.strokes[0].ms);
    expect(offBy(s)).toBeLessThanOrEqual(4);
  });

  it('as a page went before its last save has nothing in the film that the drawing hasn’t', async () => {
    let s = await begun();
    const were = frames(s);
    paint(s, ONE);
    await settled(s);
    // (What a crash is to what is in memory.)
    s = await reloaded(s);
    expect(frames(s)).toBe(were);
    paint(s, OTHER);
    await settled(s);
    await s.save();
    const all = await film(s);
    expect(all).toHaveLength(were + 1);
    expect(all.some(frame => has(frame, ONE))).toBe(false);
    expect(offBy(s)).toBeLessThanOrEqual(4);
  });

  it('as the frames of a save weren’t written is one frame, with all that the drawing has', async () => {
    let s = await begun();
    const were = frames(s), { timeLapses } = s.backend, write = timeLapses!.write.bind(timeLapses);
    paint(s, ONE, [10, 10], [40, 30]);
    await settled(s);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(timeLapses!, 'write').mockRejectedValue(new Error('Storage is full'));
    // It fails no save.
    await s.save();
    expect(s.app._saveError).toBeFalsy();
    paint(s, OTHER, [60, 10], [90, 30]);
    await settled(s);
    await s.save();
    expect(await film(s)).toHaveLength(were);
    s = await reloaded(s);
    vi.mocked(timeLapses!.write).mockImplementation(write);
    paint(s, THIRD, [10, 70], [40, 80]);
    await settled(s);
    await s.save();
    const all = await film(s);
    expect(all).toHaveLength(were + 1);
    expect(all.at(-1)!.ms).toBeGreaterThanOrEqual(600);
    expect(offBy(s)).toBeLessThanOrEqual(4);
  });

  it('comes with the next save where a write fails and the page stays', async () => {
    const s = await begun(), were = frames(s), { timeLapses } = s.backend;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    paint(s, ONE);
    await settled(s);
    await s.save();
    s.canvas.undo();
    vi.spyOn(timeLapses!, 'write').mockRejectedValueOnce(new Error('Storage is full'));
    paint(s, OTHER, [10, 10], [40, 30]);
    await settled(s);
    await s.save();
    expect(has((await film(s)).at(-1)!, ONE)).toBe(true);
    s.canvas.undo();
    s.canvas.redo();
    await settled(s);
    paint(s, THIRD, [10, 70], [40, 80]);
    await settled(s);
    await s.save();
    const all = await film(s);
    expect(all).toHaveLength(were + 2);
    expect(all.some(frame => has(frame, ONE))).toBe(false);
  });

  it('is nothing where history was lost and the drawing is the same, by its frames or by all that is left', async () => {
    let s = await begun();
    paint(s, ONE);
    await settled(s);
    await s.save();
    const were = frames(s), at = await header(s);
    vi.spyOn(s.backend.history, 'getEntries').mockResolvedValue([]);
    s = await reloaded(s);
    vi.mocked(s.backend.history.getEntries).mockRestore();
    expect(s.steps()).toBe(0);
    // Only looking at it stores nothing.
    expect(recorderOf(s)._isTouched).toBe(false);
    paint(s, OTHER, [10, 10], [40, 30]);
    await settled(s);
    await s.save();
    expect(frames(s)).toBe(were + 1);
    expect((await film(s)).slice(0, were)).toHaveLength(were);
    expect(at!.records[0].n).toBe((await header(s))!.records[0].n);
  });
});

describe('what is stored', () => {
  it('is never ahead of the drawing: what a save doesn’t have waits for the next', async () => {
    const s = await begun(), were = frames(s), { timeLapses } = s.backend, writes: Parameters<TimeLapseStore['write']>[0][] = [];
    const write = timeLapses!.write.bind(timeLapses);
    vi.spyOn(timeLapses!, 'write').mockImplementation(async how => {
      writes.push(how);
      const keys = (await s.records()).map(({ entryKey }) => entryKey!.slice(0, 8));
      for (const { step } of how.header.steps) if (step) expect(keys).toContain(step);
      return write(how);
    });
    paint(s, ONE);
    await settled(s);
    // Another stroke while the save is under way.
    const append = s.backend.state.save.bind(s.backend.state);
    vi.spyOn(s.backend.state, 'save').mockImplementationOnce(async state => {
      paint(s, OTHER, [10, 10], [40, 30]);
      await settled(s);
      return append(state);
    });
    await s.app._save(true);
    expect(frames(s)).toBe(were + 2);
    expect(writes[0].add).toHaveLength(1);
    await s.save();
    expect(await film(s)).toHaveLength(were + 2);
  });

  it('is the last frame of a drawing with nothing else to save, soon after or as it is left', async () => {
    const s = await begun(), were = frames(s);
    /** Saves before the stroke can be recorded, however long that takes here. */
    const saveFirst = async () => {
      Object.defineProperty(s.canvas, 'isSettled', { configurable: true, get: () => false });
      await s.save();
      delete (s.canvas as any).isSettled;
    };
    paint(s, ONE);
    await saveFirst();
    expect(await film(s)).toHaveLength(were);
    s.app._dirty = false;
    await s.app._storeBeforeLeaving();
    expect(await film(s)).toHaveLength(were + 1);
    paint(s, OTHER, [10, 10], [40, 30]);
    await saveFirst();
    await settled(s);
    expect(await film(s)).toHaveLength(were + 1);
    await vi.waitFor(async () => expect(await film(s)).toHaveLength(were + 2), { timeout: 3000, interval: 100 });
  }, 10_000);

  it.each([['', undefined], [', with room for few steps', 10_000]] as const)('is all of 120 steps before the first save, with an undo and a step while that is under way%s', async (_what, budget) => {
    if (budget) vi.spyOn(historySize, 'historyByteBudget').mockReturnValue(budget);
    const s = await recordedEditor('paper a', { active: 'a', tool: 'pencil' });
    open.push(s);
    const place = (i: number) => ({ x: (i % 12) * 10, y: Math.floor(i / 12) * 9 }), colour = (i: number) => [255 - 2 * i, (i * 37) % 255, 2 * i, 255];
    for (let i = 0; i < 120; i++) {
      const { x, y } = place(i);
      s.fill(x, y, 9, 8, colour(i));
      // Not every step gets a frame of its own.
      if (i % 7 === 0) await settled(s);
    }
    expect(s.steps()).toBeLessThan(budget ? 20 : 51);
    const save = s.backend.state.save.bind(s.backend.state);
    vi.spyOn(s.backend.state, 'save').mockImplementationOnce(async state => {
      s.canvas.undo();
      s.fill(100, 82, 9, 8, [1, 2, 3, 255]);
      await settled(s);
      return save(state);
    });
    await settled(s);
    await s.app._save(true);
    await s.save();
    const all = await film(s), last = all.at(-1)!;
    const near = ({ data }: typeof last, i: number, [r, g, b]: number[]) => {
      const { x, y } = place(i), at = 4 * ((y + 4) * W + x + 4);
      return Math.max(Math.abs(data[at] - r), Math.abs(data[at + 1] - g), Math.abs(data[at + 2] - b)) <= 3;
    };
    for (let i = 0; i < 118; i++) expect(near(last, i, colour(i)), `step ${i}`).toBe(true);
    expect(all.some(frame => near(frame, 119, colour(119)))).toBe(false);
    expect(hasColour(last, [1, 2, 3], 3)).toBe(true);
    // One after the other as they were recorded, and none of them away and back.
    expect(all.length).toBeGreaterThanOrEqual(18);
    for (const [f, frame] of all.entries()) for (let i = 0; i < 118; i++) if (near(frame, i, colour(i)) && f + 1 < all.length) expect(near(all[f + 1], i, colour(i))).toBe(true);
    expect(offBy(s)).toBeLessThanOrEqual(4);
  }, 20_000);

  it('keeps nobody waiting for a store that doesn’t answer: the drawing is saved again and again, and the recording once it does', async () => {
    const s = await begun(), store = s.backend.timeLapses!, write = store.write.bind(store), real = setTimeout, waits: number[] = [];
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    // Five seconds are a moment here.
    vi.stubGlobal('setTimeout', (run: () => void, ms = 0) => { if (ms === 5000) waits.push(ms); return real(run, ms === 5000 ? 20 : ms); });
    let answer!: () => void;
    const asked = vi.spyOn(store, 'write').mockImplementationOnce(change => new Promise(resolve => { answer = () => resolve(write(change)); }));
    for (const colour of [ONE, OTHER, THIRD]) {
      paint(s, colour);
      await settled(s);
      await s.save();
      expect((await s.backend.state.get(s.project.id))!.historyKeys).toHaveLength(s.canvas.getHistory().length);
    }
    // Only the first of them has waited.
    expect([asked.mock.calls.length, waits.length, s.app._saveError]).toEqual([1, 1, false]);
    answer();
    await recorderOf(s)._writing;
    expect([frames(s), (await film(s)).length]).toEqual([4, 4]);
    paint(s, '#00ffff');
    await settled(s);
    await s.save();
    expect([waits.length, (await film(s)).length]).toEqual([2, 5]);
  });

  it('is begun again where someone else has changed it', async () => {
    const s = await begun();
    paint(s, ONE);
    await settled(s);
    const { revision, ...now } = (await header(s))!;
    await s.backend.timeLapses!.write({ header: { ...now, revision: revision + 1 }, from: revision, cut: [], add: [] });
    await s.save();
    await settled(s);
    paint(s, OTHER, [10, 10], [40, 30]);
    await settled(s);
    await s.save();
    const all = await film(s);
    expect(has(all.at(-1)!, ONE) && has(all.at(-1)!, OTHER)).toBe(true);
    expect(offBy(s)).toBeLessThanOrEqual(4);
  });

  it('is let go of where nobody can store so much, and is one frame then', async () => {
    const s = await begun(), recorder = recorderOf(s), were = frames(s);
    const picture = recorder._made;
    expect(picture.every((made: any) => recorder._isStored(made))).toBe(true);
    paint(s, ONE, [10, 10], [40, 30]);
    await settled(s);
    paint(s, OTHER, [60, 10], [90, 30]);
    await settled(s);
    expect(frames(s)).toBe(were + 2);
    // As good as 33 MB.
    Object.defineProperty(recorder._made.at(-1), 'data', { value: { byteLength: 33 * 1024 * 1024 }, writable: true });
    recorder._keepWithin();
    expect(frames(s)).toBe(were);
    recorder._arm(0);
    await settled(s);
    await s.save();
    const all = await film(s);
    expect(all).toHaveLength(were + 1);
    expect(has(all.at(-1)!, ONE) && has(all.at(-1)!, OTHER)).toBe(true);
  });
});

describe('what the person says of a recording', () => {
  it('is stored at once, and leaves what there is as it is: also of steps that history has lost', async () => {
    vi.spyOn(historySize, 'historyByteBudget').mockReturnValue(5_000);
    const s = await begun(), colours = [ONE, OTHER, THIRD, '#00ffff', '#0000ff'];
    for (const [i, colour] of colours.entries()) {
      paint(s, colour, [70, 20 + 10 * i], [105, 40 + 10 * i]);
      await settled(s);
    }
    await s.save();
    const { on, revision, steps, ...was } = (await header(s))!, all = await film(s);
    expect(steps.length).toBeGreaterThan(s.canvas.getHistory().length);
    expect(on).toBe(true);
    const next = await reloaded(s);
    await recorderOf(next).setOwnSwitch(false);
    expect(recorderOf(next).hasOrders).toBe(true);
    await recorderOf(next).store();
    expect(recorderOf(next).hasWork).toBe(false);
    expect(await header(s)).toEqual({ ...was, steps, on: false, revision: revision + 1 });
    // Nothing is recorded of what comes then, and what is undone goes out of the film still.
    paint(next, '#ff8800', [10, 10], [40, 30]);
    await next.save();
    expect(await film(s)).toHaveLength(all.length);
    next.ctx().undo();
    next.ctx().undo();
    await next.save();
    expect((await film(s)).map(({ data }) => data)).toEqual(all.slice(0, -1).map(({ data }) => data));
  });

  it('waits for storage that couldn’t take it, with whatever was said since', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const s = await begun(), recorder = recorderOf(s), store = s.backend.timeLapses!, write = vi.spyOn(store, 'write').mockRejectedValue(new Error('no'));
    await recorder.setOwnSwitch(false);
    await recorder.store();
    await recorder.deleteAll();
    await recorder.store();
    expect([recorder.hasOrders, (await header(s))!.on]).toEqual([true, true]);
    write.mockRestore();
    await recorder.setOwnSwitch(true);
    await recorder.store();
    expect(recorder.hasOrders).toBe(false);
    expect(await header(s)).toMatchObject({ on: true, bytes: 0, records: [], steps: [] });
  });

  it('isn’t done as long as the store hasn’t said so', async () => {
    const s = await begun(), recorder = recorderOf(s), store = s.backend.timeLapses!, write = store.write.bind(store);
    let answer!: () => void;
    vi.spyOn(store, 'write').mockImplementationOnce(change => new Promise(resolve => { answer = () => resolve(write(change)); }));
    await recorder.deleteAll();
    void recorder.store();
    await vi.waitFor(() => expect(answer).toBeTruthy());
    expect(recorder.hasOrders).toBe(true);
    answer();
    await recorder._writing;
    expect([recorder.hasOrders, (await header(s))!.records]).toEqual([false, []]);
  });

  it('is told of nobody who isn’t to be told of it yet: nothing is stored but what was said', async () => {
    const s = await begun(), recorder = recorderOf(s), may = vi.spyOn(recorder._host, 'mayStore').mockReturnValue(false), before = await header(s);
    paint(s, ONE);
    await settled(s);
    await s.save();
    expect([await header(s), recorder.hasUnstored]).toEqual([before, true]);
    may.mockReturnValue(true);
    await s.save();
    await recorder.store();
    expect(has((await film(s)).at(-1)!, ONE)).toBe(true);
  });
});

describe('a film of what is recorded', () => {
  /** The last picture of it, and what that is off the drawing's then. */
  async function lastOf(source: FilmSource) {
    const film = new Film(source, { seconds: null, background: 255, last: null, show: () => {} });
    await film.seek(film.length);
    return film.isDamaged ? null : film.picture;
  }

  it('has what is stored and what isn’t, and stays that as more is recorded, stored, undone and deleted', async () => {
    const s = await begun(), recorder = recorderOf(s);
    paint(s, ONE);
    await settled(s);
    await s.save();
    paint(s, OTHER, [10, 10], [40, 30]);
    await settled(s);
    const source: FilmSource = recorder.source(), [record] = source.records, stored = frames(s) - 1;
    expect(record.frames).toBe(stored + 1);
    const picture = (await lastOf(source))!;
    expect(hasColour(picture, [255, 0, 255], 60) && hasColour(picture, [0, 255, 0], 60)).toBe(true);
    // Stored since, and then another in its place.
    await s.save();
    expect((await lastOf(source))!.data).toEqual(picture.data);
    s.ctx().undo();
    paint(s, THIRD, [60, 10], [90, 30]);
    await settled(s);
    await s.save();
    const { data } = (await lastOf(source))!;
    expect(data).toEqual(picture.data);
    expect(hasColour((await lastOf(recorder.source()))!, [255, 255, 0], 60)).toBe(true);
    // Deleted, it has only what was never stored as it began, which can't be played without the rest.
    await recorder.deleteAll();
    await recorder.store();
    expect(await source.record(record.n)).toBeNull();
    expect(recorder.source().records).toEqual([]);
  });

  /** A wide drawing of thin lines, which is reduced for its recording. */
  async function wide(blendMode: 'normal' | 'multiply') {
    switchRecording(true);
    const lines = (id: string, colours: number[]) => {
      const layer = makeLayer(3840, 16, { id, name: id }), image = new ImageData(3840, 16);
      new Uint32Array(image.data.buffer).forEach((_, i, all) => { all[i] = colours[i % colours.length]; });
      layer.canvas.getContext('2d')!.putImageData(image, 0, 0);
      return layer;
    };
    // The lines of one don't fall on the other's: with layers halved for themselves they would be of other colours.
    const layers = () => [lines('a', [0xffffffff, 0xff202020, 0xff202020, 0xffffffff]), { ...lines('b', [0xff303030, 0xffffffff, 0xffc0c0c0]), blendMode }];
    const s = inHand(await storedEditor(layers), { tool: 'pencil', live: true }) as unknown as RecordedEditor;
    open.push(s);
    s.app._state = { ...s.app._state, activeLayerId: 'b' };
    return s;
  }

  it.each([
    ['whose picture isn’t made yet', 'multiply', false],
    ['whose picture has no room', 'multiply', true],
    ['of flat layers', 'normal', false],
  ] as const)('ends in the drawing as that is recorded, of a page that is reduced for it and %s', async (_, blendMode, cramped) => {
    const s = await wide(blendMode);
    const recorder = recorderOf(s), statics = s.app.constructor, patience = statics.PICTURE_PATIENCE;
    await settled(s);
    s.fill(0, 0, 5, 5, [9, 9, 9, 255]);
    await settled(s);
    onTestFinished(() => { statics.PICTURE_PATIENCE = patience; });
    statics.PICTURE_PATIENCE = 1;
    s.c._stackView._noRoom = cramped;
    expect(s.c.isPictureMade).toBe(blendMode === 'normal');
    const end = async () => (await s.app._filmOf(s.project.id, recorder, 1000)).last, last = await end();
    expect([last.width, last.height]).toEqual([1920, 8]);
    expect(apart(last.data, recorder._last.data)).toBeLessThanOrEqual(2);
    // What isn't put down yet is on it, as it is on screen.
    s.c._startFloat(new ImageData(new Uint8ClampedArray(4 * 80).map((_, i) => [255, 0, 255, 255][i % 4]), 20, 4), { x: 100, y: 4, w: 20, h: 4 }, 'inserted', 'stay');
    const at = ({ data }: { data: Uint8ClampedArray }) => [...data.slice(4 * (3 * 1920 + 55)).slice(0, 4)], put = at(await end());
    expect([put[1], put[3]]).toEqual([0, 255]);
    expect(put).not.toEqual(at(last));
  });

  it('lets the page have its turn while the drawing is made for its end, and begins again if somebody draws meanwhile', async () => {
    const s = await wide('normal'), recorder = recorderOf(s);
    await settled(s);
    s.fill(0, 0, 5, 5, [9, 9, 9, 255]);
    await settled(s);
    // Each part takes long, and there are several.
    vi.spyOn(Slices.prototype, 'isOver', 'get').mockReturnValue(true);
    const real = s.c.drawnAsShown.bind(s.c), drawn: number[] = [];
    const taken = vi.spyOn(s.c, 'drawnAsShown').mockImplementation(() => {
      const shown = real(), isFirst = drawn.push(0) === 1;
      return { ...shown, draw: (ctx: CanvasRenderingContext2D, rect: PixelRect) => {
        if (drawn[drawn.length - 1]++ === 0 && isFirst) inNextTask(() => { s.fill(9, 0, 40, 9, [0, 255, 0, 255]); });
        shown.draw(ctx, rect);
      } };
    });
    const { source, last } = await s.app._filmOf(s.project.id, recorder, 1000);
    expect(taken).toHaveBeenCalledTimes(2);
    expect(drawn).toEqual([1, expect.any(Number)]);
    expect(drawn[1]).toBeGreaterThan(1);
    expect(source.records.at(-1)!.frames).toBe(recorder.source().records.at(-1)!.frames);
    expect(apart(last.data, recorder._last.data)).toBeLessThanOrEqual(2);
    expect([...last.data.slice(4 * 10, 4 * 10 + 4)]).toEqual([0, 255, 0, 255]);
  });

  it('waits for what is being stored as it is made', async () => {
    const s = await begun(), recorder = recorderOf(s), store = s.backend.timeLapses!, write = store.write.bind(store);
    paint(s, ONE);
    await settled(s);
    let goOn!: () => void;
    vi.spyOn(store, 'write').mockImplementation(async change => {
      await new Promise<void>(resolve => { goOn = resolve; });
      return write(change);
    });
    const saved = s.save();
    await vi.waitFor(() => expect(goOn).toBeTruthy());
    const film = lastOf(recorder.source());
    await later(20);
    goOn();
    await saved;
    expect(hasColour((await film)!, [255, 0, 255], 60)).toBe(true);
  });
});

describe('a recording of which not all is there', () => {
  /** Takes rows out of storage behind everybody's back, as where a page went while storage was full. */
  const lose = async (backend: MockBackend, id: string, n: number, keep: number) => {
    const store = backend.timeLapses as any, get = store.record.bind(store);
    vi.spyOn(store, 'record').mockImplementation(async (project: unknown, record: unknown) => {
      const found = await get(project, record);
      return found && project === id && record === n ? { ...found, rows: found.rows.slice(0, keep) } : found;
    });
  };

  it('goes without a newest record that has no rows, and the marks in it, and has the page whole instead', async () => {
    let s = await begun();
    vi.spyOn(recorderOf(s), '_isFull').mockImplementation(((head: any) => head.frames > 1 && head.n === 1) as never);
    paint(s, ONE);
    await settled(s);
    paint(s, OTHER, [10, 10], [40, 30]);
    await settled(s);
    await s.save();
    const [first, second] = (await header(s))!.records;
    expect(second.frames).toBeGreaterThan(1);
    s = await reloaded(s);
    await lose(s.backend as MockBackend, s.project.id, second.n, 0);
    // Undoing the first step after that takes it out of the film.
    paint(s, THIRD, [50, 50], [60, 80]);
    await settled(s);
    expect(offBy(s)).toBeLessThanOrEqual(4);
    expect(recorderOf(s)._records[0].n).toBe(first.n);
    const were = frames(s);
    vi.mocked((s.backend.timeLapses as any).record).mockRestore();
    await s.save();
    s.canvas.undo();
    await settled(s);
    await s.save();
    expect((await film(s)).some(frame => has(frame, THIRD))).toBe(false);
    expect(frames(s)).toBeLessThanOrEqual(were);
    expect(offBy(s)).toBeLessThanOrEqual(4);
  });

  it('goes on from what there is of its newest', async () => {
    let s = await begun();
    paint(s, ONE);
    await settled(s);
    paint(s, OTHER, [10, 10], [40, 30]);
    await settled(s);
    await s.save();
    const were = frames(s), id = s.project.id;
    s = await reloaded(s);
    await lose(s.backend as MockBackend, id, 1, were - 1);
    paint(s, THIRD, [50, 50], [60, 80]);
    await settled(s);
    expect(offBy(s)).toBeLessThanOrEqual(4);
    expect(frames(s)).toBe(were);
  });

  it('begins anew where a frame can’t be read', async () => {
    let s = await begun();
    paint(s, ONE);
    await settled(s);
    await s.save();
    s = await reloaded(s);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const store = s.backend.timeLapses as any, get = store.record.bind(store);
    vi.spyOn(store, 'record').mockImplementation(async (project: unknown, n: unknown) => {
      const found = await get(project, n);
      return n === 1 ? { ...found, rows: found.rows.map((row: ArrayBuffer, i: number) => { const copy = row.slice(0); if (i === 1) new Uint8Array(copy).fill(7, 30); return copy; }) } : found;
    });
    paint(s, THIRD, [50, 50], [60, 80]);
    await settled(s);
    expect(recorderOf(s)._records).toHaveLength(2);
    expect(offBy(s)).toBeLessThanOrEqual(4);
  });

  it('begins anew where the browser can’t read a blob of it any more, as it is read first or later', async () => {
    for (const from of [1, 2]) {
      let s = await begun();
      paint(s, ONE);
      await settled(s);
      await s.save();
      s = await reloaded(s);
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {}), store = s.backend.timeLapses as any, get = store.record.bind(store);
      const gone = Object.assign(new Blob(['x']), { arrayBuffer: () => Promise.reject(new DOMException('It is gone', 'NotFoundError')) });
      let read = 0;
      vi.spyOn(store, 'record').mockImplementation(async (project: unknown, n: unknown) => {
        const found = await get(project, n);
        return n === 1 && ++read >= from ? { ...found, rows: [found.rows[0], gone] } : found;
      });
      // What it has read is of no use where nobody has recorded for a while.
      if (from === 2) {
        await recorderOf(s)._readNewest();
        recorderOf(s)._tape = null;
      }
      paint(s, THIRD, [50, 50], [60, 80]);
      await settled(s);
      expect(offBy(s)).toBeLessThanOrEqual(4);
      expect(recorderOf(s)._records.map(({ begins, frames }: any) => [begins, frames])).toEqual([['start', 2], ['start', 1]]);
      paint(s, OTHER, [10, 10], [40, 30]);
      await settled(s);
      await s.save();
      expect((await header(s))!.records.map(({ frames }) => frames)).toEqual([2, 2]);
      expect(warn.mock.calls.every(([said]) => String(said).includes('can\'t be read'))).toBe(true);
      warn.mockRestore();
    }
  });

  it('costs the drawing nothing where its header is damaged: it is saved, and recorded again if only the marks are', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const damage of [{ steps: [null] }, { steps: { length: 1 } }, { steps: [{ step: 7, n: 1 }] }, { records: [null] }, { records: 5 }]) {
      let s = await begun();
      paint(s, ONE);
      await settled(s);
      await s.save();
      const { revision, ...now } = (await header(s))!;
      await s.backend.timeLapses!.write({ header: { ...now, ...damage, revision: revision + 1 } as never, from: revision, cut: [], add: [] });
      s = await reloaded(s);
      paint(s, THIRD, [50, 50], [60, 80]);
      const steps = s.canvas.getHistory().length;
      if ('steps' in damage) {
        await settled(s);
        expect(offBy(s)).toBeLessThanOrEqual(4);
      }
      await s.app._save(true);
      expect([s.app._saveError, (await s.backend.state.get(s.project.id))!.historyKeys!.length], JSON.stringify(damage)).toEqual([false, steps]);
      if ('steps' in damage) expect(has((await film(s)).at(-1)!, THIRD)).toBe(true);
    }
  });

  it('is left as it is where it can’t be read, and goes on once a save finds that it can', async () => {
    let s = await begun();
    paint(s, ONE);
    await settled(s);
    await s.save();
    const at = await header(s), before = (await film(s)).length;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const asked = vi.spyOn(s.backend.timeLapses!, 'header').mockRejectedValue(new Error('Busy'));
    s = await reloaded(s);
    paint(s, THIRD, [50, 50], [60, 80]);
    await recorderOf(s).settle();
    await s.save();
    expect(recorderOf(s).isOpen).toBe(false);
    asked.mockRestore();
    expect(await header(s)).toEqual(at);
    paint(s, OTHER, [70, 50], [80, 80]);
    await s.save();
    await settled(s);
    expect([recorderOf(s).isOpen, offBy(s) <= 4]).toEqual([true, true]);
    paint(s, ONE, [20, 60], [40, 80]);
    await settled(s);
    await s.save();
    // What was drawn meanwhile is there, if in one frame.
    const frames = await film(s);
    expect(frames.length).toBe(before + 2);
    expect([has(frames.at(-2)!, THIRD), has(frames.at(-1)!, THIRD)]).toEqual([true, true]);
  });

  it('begins with the page as it is where a new drawing’s store has answered late', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const s = await begun();
    const recorder = new TimeLapseRecorder({ ...recorderOf(s)._host, store: { ...s.backend.timeLapses!, header: vi.fn().mockRejectedValueOnce(new Error('Busy')).mockResolvedValue(null) } } as never, {
      records: true, isPaused: false, blank: { background: '#ffffff' },
    });
    await recorder.settle();
    paint(s, ONE);
    recorder.historyChanged();
    expect([recorder.isOpen, recorder.heads.length]).toEqual([false, 0]);
    await recorder.store();
    await recorder.settle();
    expect([recorder.isOpen, recorder.heads.map(({ frames }) => frames)]).toEqual([true, [1]]);
    recorder.end();
  });
});
