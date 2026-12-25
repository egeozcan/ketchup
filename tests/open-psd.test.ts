import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PsdNotes, PsdPlan, PsdResult } from '../src/engine/psd/index.ts';
import { FileProblem } from '../src/files/file-problem.ts';
import { atSize, noticeOf, openPsd, openPsdUnasked, type PsdReport, type PsdWay, type ReadPsd } from '../src/files/open-psd.ts';
import { NoInflateError } from '../src/utils/canvas-helpers.ts';
import type { ProjectContents } from '../src/utils/project-contents.ts';

// How a PSD is opened: when the person is asked, what they are shown by then,
// and what comes of each answer at each moment. The file is made up, so that
// its reading ends when a test says so.

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); });

const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const said = (notes: Partial<PsdNotes> = {}): PsdNotes => ({ looks: [], becomes: [], also: [], ...notes });
const image = (n = 1) => new ImageData(n, n);
const SHADOW = 'Drop shadow on \u201cTitle\u201d is missing', TEXT = 'The text \u201cTitle\u201d becomes pixels', GUIDES = 'Guides aren\'t kept', DAMAGED = 'The layer \u201cInk\u201d is damaged, and part of it is missing';

/** One reading of the layers or the picture. */
interface Run {
  scale: number | undefined;
  signal: AbortSignal;
  onProgress: (done: number, total: number) => void;
  done(result?: Partial<PsdResult>): Promise<void>;
  fail(error: unknown): Promise<void>;
}

/** A file whose readings a test ends. */
function file(facts: Partial<Record<keyof PsdPlan, unknown>> = {}) {
  const runs = { layers: [] as Run[], flat: [] as Run[] };
  const reads = (kind: 'layers' | 'flat') => ({ signal, onProgress, scale }: { signal: AbortSignal; onProgress: Run['onProgress']; scale?: number }) => (
    new Promise<PsdResult>((resolve, reject) => {
      const usual = kind === 'layers' ? plan.scale : plan.flatScale;
      signal?.addEventListener('abort', () => reject(signal.reason));
      runs[kind].push({
        scale, signal, onProgress,
        async done(result = {}) {
          const notes = kind === 'layers' ? plan.notes : plan.flatNotes;
          resolve({ contents: { kind } as unknown as ProjectContents, picture: image(), matches: kind === 'layers' ? true : null, isUnexplained: false, notes, scale: scale ?? usual, ...result });
          await settle();
        },
        async fail(error) {
          reject(error);
          await settle();
        },
      });
    }));
  const plan = {
    width: 4000, height: 2000, layerCount: 3, whyFlat: null, hasPicture: true, scale: 1, leastScale: 1, flatScale: 1, leastFlatScale: 1,
    notes: said(), flatNotes: said(), certain: false,
    sizeAt: (n: number) => ({ width: Math.ceil(4000 / n), height: Math.ceil(2000 / n) }),
    saved: vi.fn(async () => image(2)), layers: vi.fn(reads('layers')), flat: vi.fn(reads('flat')), ...facts,
  } as unknown as PsdPlan;
  return { plan, runs };
}

/** Opens it as the app does. */
function opening(plan: PsdPlan, open: (read: ReadPsd) => Promise<unknown> = async () => 'open') {
  const stop = new AbortController(), reports: PsdReport[] = [], steps: string[] = [];
  let answer: ((way: PsdWay | null) => void) | null = null, isOver = false;
  const opens = vi.fn(open);
  const result = openPsd(plan, 'poster.psd', {
    signal: stop.signal, onStep: step => { steps.push(step); },
    ask: report => {
      reports.push(report);
      return new Promise(resolve => { answer = resolve; });
    },
    tell: report => { reports.push(report); },
  }, opens);
  result.catch(() => {}).finally(() => { isOver = true; });
  return {
    result, opens, steps, stop, reports,
    get report() { return reports.at(-1)!; },
    get isAsking() { return answer !== null; },
    get isOver() { return isOver; },
    async choose(way: PsdWay | null | number) {
      const chosen = typeof way === 'number' ? reports.at(-1)!.ways[way] : way, resolve = answer!;
      answer = null;
      resolve(chosen);
      await settle();
    },
  };
}

describe('a PSD that loses nothing', () => {
  it('opens without a question, once its layers are read', async () => {
    const { plan, runs } = file({ notes: said({ also: [GUIDES] }) }), app = opening(plan);
    await settle();
    expect([runs.layers.length, app.isAsking]).toEqual([1, false]);
    runs.layers[0].onProgress(0, 3);
    runs.layers[0].onProgress(3, 3);
    expect(app.steps).toEqual(['Reading layer 1 of 3', 'Reading layer 3 of 3']);
    await runs.layers[0].done();
    const { read, opened } = (await app.result)!;
    expect([opened, app.reports.length]).toEqual(['open', 0]);
    expect(plan.flat).not.toHaveBeenCalled();
    expect(read).toMatchObject({ wasAsked: false, leavesLayers: false, way: { as: 'layers', scale: 1 }, report: { notes: said({ also: [GUIDES] }), ways: [], lead: null, reading: null } });
    expect(read.report.saved && read.report.ours).toBeTruthy();
  });

  it('is asked about for what only shows as they are read', async () => {
    for (const found of [
      { matches: false, isUnexplained: true }, { matches: false, notes: said({ looks: [DAMAGED] }) }, { scale: 2 },
    ] as Partial<PsdResult>[]) {
      const { plan, runs } = file(), app = opening(plan);
      await settle();
      await runs.layers[0].done(found);
      expect(app.isAsking).toBe(true);
      expect(app.report).toMatchObject({ differs: !!found.isUnexplained, notes: found.notes ?? said(), reading: null });
      expect(app.report.ours).not.toBeNull();
      // What is read already isn't again.
      await app.choose(0);
      expect((await app.result)!.read).toMatchObject({ wasAsked: true, way: { as: 'layers', scale: found.scale ?? 1 } });
      expect(plan.layers).toHaveBeenCalledTimes(1);
    }
  });

  it('opens at once without a picture of its own, and with one that is damaged', async () => {
    for (const facts of [{ hasPicture: false, saved: async () => null }, { saved: async () => null }]) {
      const { plan, runs } = file(facts), app = opening(plan);
      await settle();
      await runs.layers[0].done({ matches: null });
      expect([app.isOver, app.reports.length]).toEqual([true, 0]);
    }
  });

  it('and has no layers opens as its picture, whatever that loses', async () => {
    const { plan, runs } = file({ layerCount: 0, flatNotes: said({ looks: ['Colours are approximate: this is a file for print'] }) }), app = opening(plan);
    await settle();
    runs.flat[0].onProgress(5, 10);
    expect(app.steps.at(-1)).toBe('Reading the picture');
    await runs.flat[0].done();
    const { read } = (await app.result)!;
    expect([read.leavesLayers, app.reports.length]).toEqual([false, 0]);
    expect(plan.saved).not.toHaveBeenCalled();
    expect(noticeOf(read)).toEqual({ text: 'Opened \u201cposter.psd\u201d. Colours are approximate: this is a file for print.', stays: true, hasMore: true });
  });
});

describe('a PSD that loses something', () => {
  const lossy = (more: Partial<Record<keyof PsdPlan, unknown>> = {}) => file({ certain: true, notes: said({ looks: [SHADOW], becomes: [TEXT] }), ...more });

  it('is asked about before a layer of it is read', async () => {
    const { plan, runs } = lossy(), app = opening(plan);
    await settle();
    expect(app.report).toMatchObject({
      fileName: 'poster.psd', width: 4000, height: 2000, layerCount: 3, ours: null, reading: '', differs: false, notes: plan.notes, lead: null, whyOne: null,
      ways: [{ as: 'layers', scale: 1, isRisky: false }, { as: 'flat', scale: 1, isRisky: false }],
    });
    expect(app.report.saved).not.toBeNull();
    // They are read behind it.
    runs.layers[0].onProgress(1, 3);
    expect(app.report.reading).toBe('Reading layer 2 of 3');
    await runs.layers[0].done();
    expect([app.report.reading, app.report.ours !== null, app.reports.length]).toEqual([null, true, 3]);
    await app.choose(0);
    expect((await app.result)!.opened).toBe('open');
    expect(plan.layers).toHaveBeenCalledTimes(1);
  });

  it('opens when it is read, if *Open* was pressed before', async () => {
    const { plan, runs } = lossy(), app = opening(plan);
    await settle();
    await app.choose(0);
    expect([app.isOver, app.opens.mock.calls.length]).toEqual([false, 0]);
    // Nothing is told to a dialog that doesn't show it.
    runs.layers[0].onProgress(1, 3);
    expect(app.reports).toHaveLength(1);
    await runs.layers[0].done();
    const { read } = (await app.result)!;
    expect(read).toMatchObject({ wasAsked: true, report: { notes: plan.notes, differs: false } });
    expect(noticeOf(read)).toEqual({ text: 'Opened \u201cposter.psd\u201d. Some of it isn\'t as it was in the file.', stays: true, hasMore: true });
  });

  it.each<[string, Partial<PsdResult>]>([
    ['a damaged layer', { matches: false, notes: said({ looks: [DAMAGED, SHADOW], becomes: [TEXT] }) }],
    ['pictures that differ without a reason', { matches: false, isUnexplained: true }],
    ['less room than was thought', { scale: 2 }],
  ])('comes back with %s found after *Open*, and opens at the next press', async (_what, found) => {
    const { plan, runs } = lossy({ notes: said({ becomes: [TEXT] }) }), app = opening(plan);
    await settle();
    await app.choose(0);
    await runs.layers[0].done({ notes: plan.notes, ...found });
    expect([app.isAsking, app.reports.length, app.isOver]).toEqual([true, 2, false]);
    expect(app.report).toMatchObject({ differs: !!found.isUnexplained, notes: found.notes ?? plan.notes, reading: null });
    expect(app.report.ours).not.toBeNull();
    if (found.scale) expect(app.report).toMatchObject({ lead: expect.stringContaining('memory'), ways: [{ scale: 2, width: 2000 }, { scale: 1, as: 'layers', isRisky: true }, { as: 'flat', scale: 1 }] });
    await app.choose(0);
    expect((await app.result)!.read.report.notes).toEqual(found.notes ?? plan.notes);
    expect(plan.layers).toHaveBeenCalledTimes(1);
  });

  it('is read no further once it is to be one picture, or none', async () => {
    const { plan, runs } = lossy(), app = opening(plan);
    await settle();
    expect(app.report.ways[1].as).toBe('flat');
    await app.choose(1);
    expect([runs.layers[0].signal.aborted, runs.flat.length]).toEqual([true, 1]);
    await runs.flat[0].done();
    const { read } = (await app.result)!;
    expect(read).toMatchObject({ leavesLayers: true, way: { as: 'flat' }, report: { saved: null, notes: said(), lead: 'It was opened as one picture.' } });
    expect(noticeOf(read)).toEqual({ text: 'Opened \u201cposter.psd\u201d as one picture.', stays: false, hasMore: false });

    const other = lossy(), left = opening(other.plan);
    await settle();
    await left.choose(null);
    expect(await left.result).toBeNull();
    expect(left.opens).not.toHaveBeenCalled();
    expect(other.plan.flat).not.toHaveBeenCalled();
    // The dialog that is closed ends what goes on.
    left.stop.abort();
    expect(other.runs.layers[0].signal.aborted).toBe(true);
  });

  it('has only one way without a picture of its own, or with a damaged one', async () => {
    for (const [facts, whyOne] of [
      [{ hasPicture: false, saved: async () => null }, 'It was saved without a picture of its own, so it can only be opened with its layers.'],
      [{ hasPicture: false, isCut: true, saved: async () => null }, 'The picture in it is missing, so it can only be opened with its layers.'],
      [{ saved: async () => null }, 'The picture in it is damaged, so it can only be opened with its layers.'],
    ] as const) {
      const { plan, runs } = lossy(facts), app = opening(plan);
      await settle();
      expect(app.report).toMatchObject({ saved: null, whyOne, ways: [{ as: 'layers' }] });
      await runs.layers[0].done({ matches: null });
      expect(app.report.ours).not.toBeNull();
      await app.choose(0);
      expect((await app.result)!.opened).toBe('open');
    }
  });

  it('or as one picture where its layers can\u2019t be read, before it is asked, while it is, and after', async () => {
    const whyFlat = 'The list of its layers is damaged';
    const first = file({ layerCount: 0, whyFlat, certain: true }), app = opening(first.plan);
    await settle();
    expect(app.report).toMatchObject({ ours: null, reading: null, ways: [{ as: 'flat' }], whyOne: `${whyFlat}, so it can only be opened as one picture.`, notes: said() });
    expect(first.plan.layers).not.toHaveBeenCalled();
    await app.choose(0);
    await first.runs.flat[0].done({ notes: said({ looks: ['The picture in the file is damaged, and part of it is missing'] }) });
    // That is new, too.
    expect(app.report.notes.looks).toHaveLength(1);
    await app.choose(0);
    expect((await app.result)!.read).toMatchObject({ leavesLayers: true, report: { lead: `${whyFlat}, so it was opened as one picture.` } });
    expect(first.plan.flat).toHaveBeenCalledTimes(1);

    for (const isPressed of [false, true]) {
      const { plan, runs } = lossy(), late = opening(plan);
      await settle();
      if (isPressed) await late.choose(0);
      await runs.layers[0].fail(new NoInflateError());
      expect(late.isAsking).toBe(true);
      expect(late.report).toMatchObject({ reading: null, ways: [{ as: 'flat' }], whyOne: 'Its layers couldn\'t be read, so it can only be opened as one picture.' });
    }
  });

  it('ends where the file is gone, or nothing of it can be read', async () => {
    for (const [facts, error] of [
      [{}, new DOMException('', 'NotReadableError')], [{ hasPicture: false, saved: async () => null }, new FileProblem('No')],
    ] as const) {
      for (const isPressed of [false, true]) {
        const { plan, runs } = lossy(facts), app = opening(plan);
        await settle();
        if (isPressed) await app.choose(0);
        await runs.layers[0].fail(error);
        await expect(app.result).rejects.toBe(error);
        expect(app.opens).not.toHaveBeenCalled();
      }
    }
  });
});

describe('a PSD that is too large', () => {
  it('is offered at the size there is room for, with why it is smaller', async () => {
    for (const [facts, lead] of [
      [{ width: 20000, height: 10000, scale: 2, leastScale: 2, flatScale: 2, leastFlatScale: 2 }, 'At full size it is larger than a page can be: a side can have 16384 pixels.'],
      [{ scale: 2, leastScale: 2 }, 'At full size its layers would take more memory than Ketchup gives a project.'],
      [{ scale: 2 }, 'At full size there may not be enough memory for its layers on this device.'],
      [{ layerCount: 0, scale: 2, leastScale: 1, flatScale: 2, leastFlatScale: 1 }, 'At full size there may not be enough memory for it on this device.'],
    ] as const) {
      const { plan, runs } = file({ certain: true, ...facts }), app = opening(plan);
      await settle();
      expect(app.report.lead).toBe(lead);
      expect(app.report.ways[0]).toMatchObject({ scale: 2, width: 2000, height: 1000, isRisky: false });
      expect(app.report.ways.filter(({ isRisky }) => isRisky)).toHaveLength(plan.leastScale === 1 ? 1 : 0);
      const as = app.report.ways[0].as;
      await app.choose(0);
      await runs[as][0].done();
      const { read } = (await app.result)!;
      expect(read.report.lead).toBe(`It was opened at half size, 2000 \u00d7 1000. ${lead}`);
      expect(noticeOf(read)).toMatchObject({ stays: true, hasMore: true });
    }
  });

  it('can be had larger than this device may have the memory for, if that is chosen', async () => {
    const { plan, runs } = file({ certain: true, scale: 3 }), app = opening(plan);
    await settle();
    expect(app.report.ways).toMatchObject([{ as: 'layers', scale: 3 }, { as: 'layers', scale: 1, isRisky: true }, { as: 'flat', scale: 1 }]);
    // It is asked for by its number only then, as it may take more than the device's share.
    expect(runs.layers[0].scale).toBeUndefined();
    await app.choose(1);
    expect([runs.layers[0].signal.aborted, runs.layers[1].scale]).toEqual([true, 1]);
    await runs.layers[1].done();
    expect((await app.result)!.read.way).toMatchObject({ as: 'layers', scale: 1 });
  });

  it('is offered at the next size once a canvas can\u2019t be had, while it is read or opened', async () => {
    const { plan, runs } = file(), app = opening(plan, async ({ way }) => {
      if (way.scale < 4) throw new RangeError('no canvas');
      return way.scale;
    });
    await settle();
    await runs.layers[0].fail(new RangeError('no memory'));
    expect(app.report).toMatchObject({ lead: "There wasn't enough memory to open it at full size.", ways: [{ as: 'layers', scale: 2 }, { as: 'flat', scale: 1 }] });
    expect(runs.layers[1].scale).toBe(2);
    await runs.layers[1].done();
    await app.choose(0);
    expect(app.opens).toHaveBeenCalledTimes(1);
    expect(app.report).toMatchObject({ lead: "There wasn't enough memory to open it at half size.", ways: [{ as: 'layers', scale: 3 }, { as: 'flat', scale: 1 }] });
    // While it is asked about, too.
    await runs.layers[2].fail(new RangeError('no memory'));
    expect(app.report).toMatchObject({ lead: "There wasn't enough memory to open it at a third of its size.", ways: [{ as: 'layers', scale: 4 }, { as: 'flat', scale: 1 }] });
    await runs.layers[3].done();
    await app.choose(0);
    const { read, opened } = (await app.result)!;
    expect(opened).toBe(4);
    expect(read.report.lead).toBe("It was opened at a quarter of its size, 1000 \u00d7 500. There wasn't enough memory to open it at a third of its size.");
  });

  it('or as one picture, which goes smaller likewise', async () => {
    const { plan, runs } = file({ certain: true, notes: said({ looks: [SHADOW] }) }), app = opening(plan);
    await settle();
    await app.choose(1);
    await runs.flat[0].fail(new RangeError('no memory'));
    expect(app.report).toMatchObject({ lead: "There wasn't enough memory to open it at full size.", ways: [{ as: 'layers', scale: 1 }, { as: 'flat', scale: 2 }] });
    // Its layers are read again, as one may choose them now.
    expect(runs.layers).toHaveLength(2);
    await app.choose(1);
    expect(runs.flat[1].scale).toBe(2);
  });

  it('is given up at a quarter of the size it should have had', async () => {
    const none = () => new RangeError('no memory');
    const { plan, runs } = file(), app = opening(plan);
    await settle();
    for (let i = 0; i < 4; i++) await runs.layers[i].fail(none());
    expect(runs.layers.map(({ scale }) => scale)).toEqual([undefined, 2, 3, 4]);
    expect(app.report).toMatchObject({ ways: [{ as: 'flat', scale: 1 }], whyOne: "There isn't enough memory for its layers, so it can only be opened as one picture." });
    for (let i = 0; i < 4; i++) {
      await app.choose(0);
      await runs.flat[i].fail(none());
    }
    await expect(app.result).rejects.toThrow('This project is too large for this device.');

    const other = file({ scale: 2, leastScale: 2, hasPicture: false, saved: async () => null, certain: true }), asked = opening(other.plan);
    await settle();
    for (let i = 0; i < 7; i++) await other.runs.layers[i].fail(none());
    await expect(asked.result).rejects.toThrow('This project is too large for this device.');
    expect(other.runs.layers.at(-1)!.scale).toBe(8);
  });

  it.each([[1, 'at full size'], [2, 'at half size'], [3, 'at a third of its size'], [8, 'at an eighth of its size'], [11, 'at 1/11 of its size']])('1/%s is %s', (scale, words) => {
    expect(atSize(scale)).toBe(words);
  });
});

describe('a PSD for a host', () => {
  const contents = { layers: { kind: 'layers' }, flat: { kind: 'flat' } };
  const PRINT = 'Colours are approximate: this is a file for print';

  it('is opened without a question, with all there is to say of it', async () => {
    const { plan, runs } = file({ certain: true, notes: said({ looks: [SHADOW], becomes: [TEXT], also: [GUIDES] }), flatNotes: said({ looks: [PRINT] }) });
    const open = vi.fn(async () => ['Its brush isn\u2019t here.']), result = openPsdUnasked(plan, 'layers', undefined, open);
    await runs.layers[0].done({ matches: false, isUnexplained: true });
    expect(await result).toEqual([
      `${SHADOW}.`, `${TEXT}.`, `${GUIDES}.`, 'It looks different from the picture saved in the file.', 'Its brush isn\u2019t here.']);
    expect(open).toHaveBeenCalledWith(contents.layers);

    const flat = openPsdUnasked(plan, 'flat', undefined, async () => []);
    await runs.flat[0].done();
    // That it is one picture is what was asked for.
    expect(await flat).toEqual([`${PRINT}.`]);
  });

  it('is one picture where it can\u2019t be more, which is said', async () => {
    const { plan, runs } = file({ layerCount: 0, whyFlat: 'It has 1200 layers, and Ketchup keeps at most 1000', certain: true }), result = openPsdUnasked(plan, 'layers', undefined, async () => []);
    await runs.flat[0].done();
    expect(await result).toEqual(['It has 1200 layers, and Ketchup keeps at most 1000, so it was opened as one picture.']);

    const single = file({ layerCount: 0 }), one = openPsdUnasked(single.plan, 'layers', undefined, async () => []);
    await single.runs.flat[0].done();
    expect(await one).toEqual([]);
  });

  it('is one picture too where its layers turn out not to be readable, if it has one and the file is there', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { plan, runs } = file({ flatScale: 2, notes: said({ looks: [SHADOW] }), flatNotes: said({ looks: [PRINT] }) }), open = vi.fn(async () => []);
    const result = openPsdUnasked(plan, 'layers', undefined, open);
    await runs.layers[0].fail(new TypeError('undone'));
    await runs.flat[0].done();
    expect(await result).toEqual([
      "Its layers couldn't be read, so it was opened as one picture.", 'It was opened at half size, 2000 \u00d7 1000. At full size there may not be enough memory for it on this device.', `${PRINT}.`]);
    expect(open.mock.calls).toEqual([[contents.flat]]);

    for (const [more, error] of [[{ hasPicture: false }, new TypeError('undone')], [{}, new DOMException('gone', 'NotReadableError')]] as const) {
      const other = file(more), none = openPsdUnasked(other.plan, 'layers', undefined, open);
      none.catch(() => {});
      await other.runs.layers[0].fail(error);
      await expect(none).rejects.toBe(error);
      expect(other.runs.flat).toHaveLength(0);
    }
  });

  it('is refused as one picture without one of its own', async () => {
    const { plan } = file({ hasPicture: false });
    await expect(openPsdUnasked(plan, 'flat', undefined, async () => [])).rejects.toThrow(new FileProblem('This file was saved without its picture.'));
  });

  it('is made smaller as far as it has to be, which is said too', async () => {
    const { plan, runs } = file({ certain: true, scale: 2 }), sizes: number[] = [];
    const result = openPsdUnasked(plan, 'layers', undefined, async () => {
      if (sizes.push(1) < 2) throw new RangeError('no canvas');
      return [];
    });
    expect(runs.layers[0].scale).toBeUndefined();
    await runs.layers[0].done();
    expect(runs.layers[1].scale).toBe(3);
    await runs.layers[1].fail(new RangeError('no memory'));
    await runs.layers[2].done();
    expect(await result).toEqual(["It was opened at a quarter of its size, 1000 \u00d7 500. There wasn't enough memory to open it at a third of its size."]);

    const large = file({ certain: true, scale: 2 }), other = openPsdUnasked(large.plan, 'layers', undefined, async () => []);
    await large.runs.layers[0].done();
    expect(await other).toEqual(['It was opened at half size, 2000 \u00d7 1000. At full size there may not be enough memory for its layers on this device.']);
  });

  it('ends with what else goes wrong, as it is called off, and at a quarter of the size it should have had', async () => {
    const { plan, runs } = file(), wrong = new Error('storage'), result = openPsdUnasked(plan, 'layers', undefined, async () => { throw wrong; });
    result.catch(() => {});
    await runs.layers[0].done();
    await expect(result).rejects.toBe(wrong);

    const stop = new AbortController(), second = file(), off = openPsdUnasked(second.plan, 'layers', stop.signal, async () => []);
    off.catch(() => {});
    stop.abort();
    await expect(off).rejects.toBe(stop.signal.reason);

    const tight = file(), none = new RangeError('no canvas'), never = openPsdUnasked(tight.plan, 'layers', undefined, async () => { throw none; });
    never.catch(() => {});
    for (let i = 0; i < 4; i++) await tight.runs.layers[i].done();
    await expect(never).rejects.toBe(none);
    expect(tight.runs.layers.at(-1)!.scale).toBe(4);
  });
});

describe('what is said once it is open', () => {
  const read = (notes: Partial<PsdNotes>, more: Partial<Record<'wasAsked' | 'leavesLayers', boolean>> = {}, scale = 1, differs = false) => ({
    wasAsked: false, leavesLayers: false, way: { scale }, report: { fileName: 'poster.psd', notes: said(notes), differs }, ...more,
  }) as unknown as ReadPsd;

  it('goes by itself unless something was lost', () => {
    expect(noticeOf(read({}))).toEqual({ text: 'Opened \u201cposter.psd\u201d.', stays: false, hasMore: false });
    expect(noticeOf(read({ also: [GUIDES, '16 bits per colour become 8', 'More'] }))).toEqual({
      text: `Opened \u201cposter.psd\u201d. ${GUIDES}. 16 bits per colour become 8.`, stays: false, hasMore: true });
    expect(noticeOf(read({ also: [GUIDES] }, { wasAsked: true, leavesLayers: true }))).toEqual({
      text: `Opened \u201cposter.psd\u201d as one picture. ${GUIDES}.`, stays: false, hasMore: true });
    for (const lost of [read({ becomes: [TEXT], also: [GUIDES] }, { wasAsked: true }), read({}, { wasAsked: true }, 2), read({}, { wasAsked: true }, 1, true)]) {
      expect(noticeOf(lost)).toEqual({ text: 'Opened \u201cposter.psd\u201d. Some of it isn\'t as it was in the file.', stays: true, hasMore: true });
    }
  });
});
