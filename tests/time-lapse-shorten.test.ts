import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeSymmetry, symmetryTransforms, type SymmetryMode } from '../src/engine/symmetry.ts';
import { Rng } from '../src/engine/rng.ts';
import type { RecordHead, StepMark, TimeLapseHeader } from '../src/storage/types.ts';
import { Film } from '../src/time-lapse/film.ts';
import { bytesOf, framesIn, readFrame } from '../src/time-lapse/frame.ts';
import { applyPatch, newPicture } from '../src/time-lapse/picture-codec.ts';
import { allowance, bytesIn, isTooLong, makeSmaller, nextOfAll, nextOfOne, smallerHeader, toPictures, withSmaller, type Choice, type Way } from '../src/time-lapse/shorten.ts';
import { timeline } from '../src/time-lapse/timeline.ts';
import { installStreams } from './helpers.ts';
import { Recording, at, finish, pathAlong, type Colour, type Paint } from './time-lapse-recording.ts';

beforeEach(installStreams);
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const WHITE: Colour = [255, 255, 255, 255], INK: Colour = [40, 20, 90, 255];
const head = (n: number, more: Partial<RecordHead> = {}): RecordHead => ({ n, w: 10, h: 10, begins: n === 1 ? 'start' : 'on', frames: 5, bytes: 5e6, ms: 1200, detail: 'full', ...more });
const heads = (count: number, more: Partial<RecordHead> = {}) => Array.from({ length: count }, (_, i) => head(i + 1, more));

/** What is left of a record by its head alone, where a half is a third of it and a picture a tenth. */
const SHARES: Record<Way, number> = { half: 1 / 3, picture: 0.1, gone: 0 };
function done(records: readonly RecordHead[], { n, way }: Choice): RecordHead[] {
  const was = records.find(record => record.n === n)!, full = was.detail === 'full' ? was.bytes : was.bytes / SHARES[was.detail];
  const is = way === 'gone' ? null : { ...was, detail: way, bytes: full * SHARES[way], ...(way === 'picture' ? { frames: 1, ms: 0 } : {}) };
  return withSmaller({ records: [...records], steps: [] }, [{ was, is, cut: { n, frame: 0 }, add: [] }]).records;
}

describe('what all recordings may take', () => {
  it.each([
    [undefined, 1e9], [0, 1e9], [0.5e9, 0.125e9], [2e9, 0.5e9], [4e9, 1e9], [8e9, 1e9], [10e9, 1e9], [25e9, 2.5e9], [40e9, 4e9], [300e9, 4e9], [1e12, 4e9],
  ])('is a tenth of what the browser allows, but neither little nor most of it: %s bytes', (quota, bytes) => {
    expect(allowance(quota)).toBe(bytes);
  });
});

describe('which records are made smaller', () => {
  /** All that is done to one recording until it is short enough. */
  function shorten(records: RecordHead[]) {
    const choices: Choice[] = [];
    for (let next; (next = nextOfOne(records)); records = done(records, next)) choices.push(next);
    return { choices, records };
  }

  it('are none as long as one takes no more than it may', () => {
    expect([isTooLong(heads(20)), isTooLong(heads(21))]).toEqual([false, true]);
    expect(nextOfOne([])).toBeNull();
    // It isn't begun with below that, but once it is, it goes on a bit further.
    expect(nextOfOne(heads(19))).toBeNull();
    expect(nextOfOne(heads(20))).toEqual({ n: 1, way: 'half' });
  });

  it('are the oldest first, no more than it takes, and none of the newest 20 MB', () => {
    expect(shorten(heads(21)).choices).toEqual([1, 2, 3].map(n => ({ n, way: 'half' })));
    const { choices, records } = shorten(heads(60));
    expect(choices.slice(0, 56)).toEqual(heads(56).map(({ n }) => ({ n, way: 'half' })));
    expect(choices.slice(56)).toEqual(choices.slice(56).map((_, i) => ({ n: i + 1, way: 'picture' })));
    expect(records.slice(-4).map(({ detail, bytes }) => [detail, bytes])).toEqual(Array(4).fill(['full', 5e6]));
    expect(bytesIn(records)).toBeLessThanOrEqual(95e6);
    expect(records.length).toBe(60);
  });

  it('go where even the pictures are too much, from where they stand closest, but not the first', () => {
    const { choices, records } = shorten(heads(300));
    const gone = choices.filter(({ way }) => way === 'gone').map(({ n }) => n);
    expect(gone.slice(0, 5)).toEqual([2, 4, 6, 8, 10]);
    expect(bytesIn(records)).toBeLessThanOrEqual(95e6);
    // Those that are left are spread over all of it.
    const left = records.map(({ n }) => n), gaps = left.slice(1).map((n, i) => n - left[i]);
    expect([left[0], left.at(-1), Math.max(...gaps)]).toEqual([1, 300, 2]);
    // As much as there may ever be of it.
    const endless = shorten(heads(5000));
    expect(bytesIn(endless.records)).toBeLessThanOrEqual(95e6);
    expect(new Set(endless.records.slice(1, -4).map(({ n }, i) => n - endless.records[i].n)).size).toBeLessThanOrEqual(3);
  });

  it('never have the newest among them, however much that takes', () => {
    expect(nextOfOne([head(1, { bytes: 300e6 })])).toBeNull();
    const { records } = shorten([head(1), head(2), head(3, { bytes: 300e6 })]);
    expect(records.map(({ detail }) => detail)).toEqual(['picture', 'full']);
  });

  it('are halved in every other drawing before a picture is all that is left of any, those changed longest ago first', () => {
    let others = [{ id: 'old', records: heads(3) }, { id: 'one', records: heads(1) }, { id: 'new', records: heads(4) }], bytes = 100e6;
    const choices: string[] = [];
    for (let next; (next = nextOfAll(others, bytes, 50e6));) {
      const { of, n, way } = next, records = done(of.records, next);
      choices.push(`${of.id} ${n} ${way}`);
      bytes += bytesIn(records) - bytesIn(of.records);
      others = others.map(other => (other === of ? { ...other, records } : other));
    }
    expect(choices).toEqual([
      'old 1 half', 'old 2 half', 'new 1 half', 'new 2 half', 'new 3 half', 'old 1 picture', 'old 2 picture', 'new 1 picture', 'new 2 picture', 'new 3 picture',
      'old 2 gone', 'new 2 gone', 'new 3 gone',
    ]);
    // What isn't among them counts, but nothing can be done about it here.
    expect(nextOfAll([], 100e6, 50e6)).toBeNull();
  });

  it('are as many as bring all of them a little under what they may take', () => {
    const others = [{ records: heads(30) }];
    expect(nextOfAll(others, 950e6, 1e9)).toBeNull();
    expect(nextOfAll(others, 951e6, 1e9)).toMatchObject({ n: 1, way: 'half' });
  });

  it('give all but their first pictures where room is needed at once', () => {
    expect(toPictures([head(1, { detail: 'picture' }), head(2, { detail: 'half' }), head(3), head(4)])).toEqual([{ n: 2, way: 'picture' }, { n: 3, way: 'picture' }]);
  });
});

/** Every pixel its own colour, half of them see-through to some degree. */
const noise = (rng: Rng): Paint => () => [rng.next() * 255, rng.next() * 255, rng.next() * 255, rng.next() < 0.3 ? 0 : rng.next() < 0.6 ? 255 : rng.next() * 255];

/** The picture after each frame of a stored record. */
async function pictures(recording: Recording, n: number): Promise<Uint8ClampedArray[]> {
  const { head, rows } = (await recording.record(n))!, picture = newPicture(head.w, head.h), all: Uint8ClampedArray[] = [];
  for (const row of rows) {
    for (const packed of framesIn(await bytesOf(row)).frames) {
      for (const patch of (await readFrame(packed, picture)).patches) finish(applyPatch(picture, patch));
      all.push(picture.data.slice());
    }
  }
  return all;
}

/** A picture at half its size, from the plan's words: colours weighed by alpha, and a last odd row or column with itself. */
function halfOf(data: Uint8ClampedArray, w: number, h: number): number[] {
  const values: number[] = [];
  for (let y = 0; y < Math.ceil(h / 2); y++) {
    for (let x = 0; x < Math.ceil(w / 2); x++) {
      const four = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([dx, dy]) => at({ width: w, height: h, data: data as Uint8ClampedArray<ArrayBuffer> }, Math.min(w - 1, 2 * x + dx), Math.min(h - 1, 2 * y + dy)));
      const alpha = four.reduce((sum, colour) => sum + colour[3], 0);
      for (const channel of [0, 1, 2]) values.push(alpha === 0 ? 0 : four.reduce((sum, colour) => sum + colour[channel] * colour[3], 0) / alpha);
      values.push(alpha / 4);
    }
  }
  return values;
}

describe('a record at half its size', () => {
  it.each([[40, 24], [41, 25], [1, 9], [2, 2]])('has the mean of four pixels for each, in every frame (%i × %i)', async (w, h) => {
    const recording = new Recording(), rng = new Rng(w);
    await recording.begin('start', w, h, noise(rng));
    for (let i = 0; i < 12; i++) {
      const x = Math.floor(rng.next() * w), y = Math.floor(rng.next() * h);
      const box = { x, y, w: 1 + Math.floor(rng.next() * (w - x)), h: 1 + Math.floor(rng.next() * (h - y)) };
      // One of which nothing shows, too.
      await recording.frame(box, i === 5 ? (_x, _y, was) => was : noise(rng), { ms: 100 + i });
    }
    const [was] = recording.records;
    await recording.shorten(1, 'half');
    const [is] = recording.records, rows = recording.rows.get(1)!, after = await pictures(recording, 1);
    expect(is).toMatchObject({ n: 1, w: Math.ceil(w / 2), h: Math.ceil(h / 2), begins: 'start', frames: 13, ms: was.ms, detail: 'half' });
    // The first picture by itself, and all other frames in one row.
    expect(rows.map(row => framesIn(new Uint8Array(row as ArrayBuffer)).frames.length)).toEqual([1, 12]);
    expect(is.bytes).toBe(rows.reduce((sum, row) => sum + (row as ArrayBuffer).byteLength, 0));
    expect(framesIn(new Uint8Array(rows[1] as ArrayBuffer)).frames.map(({ ms }) => ms)).toEqual(Array.from({ length: 12 }, (_, i) => 100 + i));
    after.forEach((data, frame) => {
      const wanted = halfOf(recording.pictures.get(`1/${frame}`)!, w, h);
      const off = wanted.reduce((most, value, i) => Math.max(most, Math.abs(value - data[i])), 0);
      expect(off).toBeLessThanOrEqual(2.5);
    });
  });

  it.each<[string, SymmetryMode | null]>([['alone', null], ['mirrored on both axes', 'four'], ['in a kaleidoscope', 'kaleidoscope']])('grows a stroke in the same place: %s', async (_, mode) => {
    const W = 200, H = 140, recording = new Recording();
    const transforms = mode ? symmetryTransforms(normalizeSymmetry({ mode, slices: 6, mirrorSlices: true }, W, H), W, H) : [{ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }];
    const path = pathAlong([[20, 30], [75, 38], [82, 60]], 6, { ms: 1000, ...(mode ? { symmetry: transforms } : {}) });
    // Painted as the engine would: within reach of any image of any point.
    const isPainted = (px: number, py: number) => transforms.some(({ a, b, c, d, e, f }) => path.x.some((x, i) => (
      Math.hypot(a * x + c * path.y[i] + e - px - 0.5, b * x + d * path.y[i] + f - py - 0.5) < 6)));
    await recording.begin('start', W, H, () => WHITE);
    await recording.frame({ x: 0, y: 0, w: W, h: H }, (x, y, was) => (isPainted(x, y) ? INK : was), { strokes: [path] });
    await recording.begin('on');
    const halved = recording.copy();
    await halved.shorten(1, 'half');
    /** Where there is paint when so much of the stroke is drawn. */
    const painted = async (source: Recording, share: number) => {
      const film = new Film(source, { seconds: null, background: 255, last: null, show: () => {} }), { starts, end } = timeline(source.records, null);
      await film.seek(starts[0] + share * (starts[1] ?? end) - share * starts[0]);
      const { data, width, height } = film.picture, is = Uint8Array.from({ length: width * height }, (_, i) => (data[4 * i] < 150 ? 1 : 0));
      film.close();
      expect([width, height]).toEqual([W, H]);
      return is;
    };
    for (const share of [0.25, 0.5, 0.8]) {
      const full = await painted(recording, share), half = await painted(halved, share), count = full.reduce((sum, is) => sum + is, 0);
      expect(count).toBeGreaterThan(150);
      // Nothing is further off than the pixels are large: whatever is painted in one has paint beside it in the other.
      const isNear = (is: Uint8Array, i: number) => [-3, -2, -1, 0, 1, 2, 3].some(dy => [-3, -2, -1, 0, 1, 2, 3].some(dx => is[i + dy * W + dx]));
      const strays = full.reduce((sum, is, i) => sum + (is && !isNear(half, i) ? 1 : 0) + (half[i] && !isNear(full, i) ? 1 : 0), 0);
      expect(strays / count).toBeLessThan(0.02);
    }
  });

  it('plays as long as before, and ends with the same picture, whatever else is made of the records', async () => {
    const recording = new Recording(), rng = new Rng(3), W = 40, H = 30, all = { x: 0, y: 0, w: W, h: H };
    await recording.begin('start', W, H, () => WHITE);
    for (let record = 0; record < 5; record++) {
      if (record > 0) await recording.begin('on');
      for (let i = 0; i < 3; i++) await recording.frame(all, (x, y, was) => (Math.floor(x / 8) === Math.floor(rng.next() * 3) + record ? [y * 8, 40 * i, 30 * record, 255] : was), { ms: 500 });
    }
    const playedTo = async (source: Recording, time?: number) => {
      const film = new Film(source, { seconds: null, background: 255, last: null, show: () => {} });
      await film.seek(time ?? film.length);
      const result = { length: film.length, data: film.picture.data.slice(), isDamaged: film.isDamaged };
      film.close();
      return result;
    };
    const before = await playedTo(recording);
    expect(before.length).toBeCloseTo(0.5 + 15 * 0.5 + 2, 5);
    await recording.shorten(1, 'half');
    await recording.shorten(2, 'half');
    expect(await playedTo(recording)).toEqual(before);
    // Three frames less, and the page after them comes in by itself.
    await recording.shorten(1, 'picture');
    expect(recording.records.map(({ begins, detail }) => `${begins} ${detail}`)).toEqual(['start picture', 'start half', 'on full', 'on full', 'on full']);
    expect(await playedTo(recording)).toEqual({ ...before, length: expect.closeTo(before.length - 1.5 + 0.6, 5) });
    await recording.shorten(3, 'picture');
    await recording.shorten(3, 'gone');
    expect(recording.records.map(({ n, begins }) => `${n} ${begins}`)).toEqual(['1 start', '2 start', '4 start', '5 on']);
    expect(await playedTo(recording)).toEqual({ ...before, length: expect.closeTo(before.length - 3 + 1.2, 5) });
  });

  it('is called off by its pause, with nothing done', async () => {
    const recording = new Recording();
    await recording.begin('start', 300, 300, () => WHITE);
    for (let i = 0; i < 4; i++) await recording.frame({ x: 0, y: 0, w: 300, h: 300 }, noise(new Rng(i)));
    let pauses = 0;
    const pause = async () => { if (++pauses === 7) throw new DOMException('', 'AbortError'); };
    await expect(makeSmaller((await recording.record(1))!, 'half', pause)).rejects.toThrow(DOMException);
  });
});

describe('a record of which only the first picture is left', () => {
  it('has that as it was', async () => {
    const recording = new Recording(), rng = new Rng(5);
    await recording.begin('start', 30, 20, noise(rng));
    for (let i = 0; i < 3; i++) await recording.frame({ x: 0, y: 0, w: 30, h: 20 }, noise(rng));
    const [first] = recording.rows.get(1)!, smaller = await makeSmaller((await recording.record(1))!, 'picture', async () => {});
    expect(smaller).toEqual({
      was: recording.records[0], is: { ...recording.records[0], frames: 1, ms: 0, bytes: (first as ArrayBuffer).byteLength, detail: 'picture' }, cut: { n: 1, frame: 1 }, add: [],
    });
    // One from a file has all its other frames in a row, and one that was halved.
    await recording.shorten(1, 'half');
    const { bytes, w } = (await makeSmaller((await recording.record(1))!, 'picture', async () => {})).is!;
    expect([bytes, w]).toEqual([(recording.rows.get(1)![0] as ArrayBuffer).byteLength, 15]);
  });
});

describe('a record of which not all can be read', () => {
  const damaged = (row: ArrayBuffer) => {
    const bytes = new Uint8Array(row.slice(0));
    bytes.fill(0xff, 12);
    return bytes.buffer;
  };
  async function recorded() {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const recording = new Recording(), rng = new Rng(9);
    await recording.begin('start', 20, 20, noise(rng));
    for (let i = 0; i < 4; i++) await recording.frame({ x: 0, y: 0, w: 20, h: 20 }, noise(rng), { ms: 100 });
    await recording.begin('on');
    return { recording, rows: recording.rows.get(1)! as ArrayBuffer[] };
  }

  it('keeps what comes before that, and the next begins by itself', async () => {
    const { recording, rows } = await recorded();
    rows[3] = damaged(rows[3]);
    await recording.shorten(1, 'half');
    expect(recording.records).toMatchObject([{ frames: 3, ms: 200, detail: 'half' }, { begins: 'start' }]);
    expect(await pictures(recording, 1)).toHaveLength(3);
  });

  it('is only as long as what is there of it, where that is less than its head says', async () => {
    const { recording, rows } = await recorded();
    rows.length = 2;
    await recording.shorten(1, 'half');
    expect(recording.records).toMatchObject([{ frames: 2, ms: 100 }, { begins: 'start' }]);
  });

  it('goes if there is nothing of it, whichever way it was to be made smaller', async () => {
    for (const way of ['half', 'picture'] as const) {
      const { recording, rows } = await recorded();
      rows.length = 0;
      await recording.shorten(1, way);
      expect(recording.records).toMatchObject([{ n: 2, begins: 'start' }]);
    }
    const { recording, rows } = await recorded();
    rows[0] = damaged(rows[0]);
    await recording.shorten(1, 'half');
    expect(recording.records).toMatchObject([{ n: 2, begins: 'start' }]);
  });

  it('counts what storage can’t give any more as damaged, but want of memory as no reason to lose anything', async () => {
    const { recording, rows } = await recorded(), blob = new Blob([rows[1]]);
    recording.rows.set(1, [rows[0], blob]);
    vi.spyOn(blob, 'arrayBuffer').mockRejectedValue(new DOMException('', 'NotReadableError'));
    await recording.shorten(1, 'half');
    expect(recording.records[0].frames).toBe(1);
    const other = (await recorded()).recording;
    vi.spyOn(blob, 'arrayBuffer').mockRejectedValue(new RangeError('Array buffer allocation failed'));
    other.rows.set(1, [other.rows.get(1)![0], blob]);
    await expect(other.shorten(1, 'half')).rejects.toThrow(RangeError);
  });
});

describe('the header of a recording with smaller records', () => {
  const mark = (step: string, n: number, first: number, last?: number): StepMark => ({ step, n, first, ...(last === undefined ? {} : { last }) });
  const header = (records: RecordHead[], steps: StepMark[]): TimeLapseHeader => ({ projectId: 'p', version: 1, revision: 4, bytes: bytesIn(records), on: false, records, steps });
  const smaller = (was: RecordHead, is: Partial<RecordHead> | null) => ({ was, is: is && { ...was, ...is }, cut: { n: was.n, frame: 0 }, add: [] });
  const STEPS = [mark('a', 1, 0, 0), mark('b', 1, 1, 1), mark('c', 1, 2), mark('d', 1, 2, 4), mark('e', 1, 5, 4), mark('f', 2, 1, 1)];

  it('has its sums and another revision, and what somebody has said of it', () => {
    const records = heads(2), next = smallerHeader(header(records, STEPS), [smaller(records[0], { detail: 'half', w: 5, h: 5, bytes: 1e6 })]);
    // With all its frames the marks hold.
    expect(next).toEqual({ projectId: 'p', version: 1, revision: 5, bytes: 6e6, on: false, records: [{ ...records[0], detail: 'half', w: 5, h: 5, bytes: 1e6 }, records[1]], steps: STEPS });
  });

  it('has steps whose frames are gone stand after the picture, and the last of them on the next record where that began with it', () => {
    const records = heads(2), picture = smaller(records[0], { detail: 'picture', frames: 1 });
    const next = smallerHeader(header(records, STEPS), [picture]);
    expect(next.steps).toEqual([mark('a', 1, 0, 0), mark('b', 1, 1), mark('c', 1, 1), mark('d', 2, 0, 0), mark('e', 2, 1, 0), mark('f', 2, 1, 1)]);
    expect(next.records.map(({ begins }) => begins)).toEqual(['start', 'start']);
    // One that began by itself didn't.
    const apart = [records[0], head(2, { begins: 'start' })];
    expect(smallerHeader(header(apart, STEPS), [picture]).steps.slice(3, 5)).toEqual([mark('d', 1, 1), mark('e', 1, 1)]);
  });

  it('has those of a record that goes stand after the one before', () => {
    const records = [head(1, { detail: 'picture', frames: 1 }), head(2, { begins: 'page', detail: 'picture', frames: 1 }), head(3, { begins: 'start' })];
    const steps = [mark('a', 1, 0, 0), mark('b', 1, 1), mark('c', 2, 0, 0), mark('d', 2, 1), mark('e', 3, 0, 0)];
    const next = smallerHeader(header(records, steps), [smaller(records[1], null)]);
    expect(next.steps).toEqual([mark('a', 1, 0, 0), mark('b', 1, 1), mark('c', 1, 1), mark('d', 1, 1), mark('e', 3, 0, 0)]);
    // The page has another size than that of the record it follows now.
    expect(next.records).toEqual([records[0], { ...records[2], begins: 'page' }]);
    // Before the first nothing is known.
    expect(smallerHeader(header(records, steps), [smaller(records[0], null)]).steps).toEqual(steps.slice(2));
  });

  it('is the same for several at once as for one after the other', () => {
    const records = heads(4), all = records.slice(0, 3).map(record => smaller(record, { detail: 'picture', frames: 1 }));
    const steps = records.flatMap(({ n }) => [mark(`a${n}`, n, 0, 0), mark(`b${n}`, n, 1, 4)]);
    const atOnce = withSmaller({ records, steps }, all);
    expect(atOnce).toEqual(all.reduce((rest, one) => withSmaller(rest, [one]), { records, steps } as Pick<TimeLapseHeader, 'records' | 'steps'>));
    expect(atOnce.records.map(({ begins }) => begins)).toEqual(['start', 'start', 'start', 'start']);
    expect(atOnce.steps.filter(({ step }) => step[0] === 'b')).toEqual([mark('b1', 2, 0, 0), mark('b2', 3, 0, 0), mark('b3', 4, 0, 0), mark('b4', 4, 1, 4)]);
  });
});

it('has 120 whole pages of a grainy photo take no more than a recording may', async () => {
  // As large as a video has them each would take more than 5 MB: here they are a tenth of that wide and high, and so is what they may take.
  const recording = new Recording(), rng = new Rng(1), W = 192, H = 108, photo: Paint = (x, y) => [x + rng.next() * 60, y + rng.next() * 60, 90 + rng.next() * 60, 255], all = { x: 0, y: 0, w: W, h: H };
  await recording.begin('start', W, H, photo);
  for (let i = 1; i < 120; i++) {
    if (i % 2 === 0) await recording.begin('on');
    await recording.frame(all, photo);
  }
  const scaled = () => recording.records.map(record => ({ ...record, bytes: 100 * record.bytes })), before = bytesIn(scaled());
  expect(before).toBeGreaterThan(500e6);
  const newest = recording.records.at(-1)!, last = recording.rows.get(newest.n)!;
  for (let next; (next = nextOfOne(scaled()));) await recording.shorten(next.n, next.way);
  expect(bytesIn(scaled())).toBeLessThanOrEqual(95e6);
  expect([recording.records.at(-1), recording.rows.get(newest.n)]).toEqual([newest, last]);
  expect(recording.records[0]).toMatchObject({ n: 1, detail: 'picture' });
  const film = new Film(recording, { seconds: 15, background: 255, last: null, show: () => {} });
  await film.seek(film.length);
  expect([film.isDamaged, film.length]).toEqual([false, 15]);
  expect(film.picture.data).toEqual(recording.last.data);
}, 20_000);
