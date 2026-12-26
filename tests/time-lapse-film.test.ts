import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Film, type FilmOptions, type FilmSource } from '../src/time-lapse/film.ts';
import { PageFit } from '../src/time-lapse/page-fit.ts';
import { newPicture, type Picture } from '../src/time-lapse/picture-codec.ts';
import { timeline } from '../src/time-lapse/timeline.ts';
import { Rng } from '../src/engine/rng.ts';
import { normalizeSymmetry, symmetryTransforms } from '../src/engine/symmetry.ts';
import type { RecordHead } from '../src/storage/types.ts';
import type { PixelRect } from '../src/utils/image-diff.ts';
import { installStreams } from './helpers.ts';
import { TimedMessageChannel } from './timed-message-channel.ts';
import { Slices } from '../src/utils/slices.ts';
import { Recording, at, pathAlong, type Colour, type Paint } from './time-lapse-recording.ts';

/** A frame that was read before is there at once, so what is counted in turns doesn't depend on how busy the machine is. */
const read = vi.hoisted(() => new WeakMap<ArrayBuffer, Promise<unknown>>());
vi.mock('../src/time-lapse/frame.ts', async original => {
  const actual = await original<typeof import('../src/time-lapse/frame.ts')>();
  const readFrame: typeof actual.readFrame = (packed, picture) => {
    const { buffer } = packed.body, reading = read.get(buffer) as ReturnType<typeof actual.readFrame> | undefined ?? actual.readFrame(packed, picture);
    read.set(buffer, reading);
    return reading;
  };
  return { ...actual, readFrame };
});

beforeEach(installStreams);
afterEach(() => { vi.unstubAllGlobals(); });

const RED: Colour = [200, 30, 20, 255], INK: Colour = [128, 48, 32, 255], NOTHING: Colour = [0, 0, 0, 0], WHITE: Colour = [255, 255, 255, 255];
const same = (a: Uint8ClampedArray, b: Uint8ClampedArray): boolean => a.length === b.length && a.every((value, i) => value === b[i]);
/** How far two opaque pictures are apart at the most. */
const off = (a: Uint8ClampedArray, b: Uint8ClampedArray): number => a.reduce((most, value, i) => Math.max(most, Math.abs(value - b[i])), 0);
const onBackground = (data: Uint8ClampedArray, background: number) => data.map((value, i) => (i % 4 === 3 ? 255 : (value * data[i - i % 4 + 3] + background * (255 - data[i - i % 4 + 3])) / 255));

function filmOf(source: FilmSource, options: Partial<FilmOptions> = {}): { film: Film; shown: PixelRect[] } {
  const shown: PixelRect[] = [];
  return { film: new Film(source, { seconds: null, background: 255, last: null, show: changed => { shown.push(changed); }, ...options }), shown };
}

/** When a frame of a film as slow as it was drawn is done, by record and frame, and what it takes. */
function timesOf(recording: Recording): Map<string, { start: number; end: number }> {
  const times = new Map<string, { start: number; end: number }>(), { starts, end } = timeline(recording.records, null);
  recording.records.forEach((_, i) => times.set(`record ${i}`, { start: starts[i], end: starts[i + 1] ?? end }));
  return times;
}

describe('timeline', () => {
  const record = (begins: RecordHead['begins'], ms: number) => ({ begins, ms });
  const records = [record('start', 20_000), record('on', 30_000), record('page', 4_400), record('start', 0)];

  it.each([15, 30, 60, 120, null])('adds up over %s seconds', seconds => {
    const { length, starts, end } = timeline(records, seconds), drawn = 20 + 30 + 4.4 + 2 * 0.6;
    const wanted = Math.min(seconds ?? Infinity, 0.5 + drawn + 2), scale = (wanted - 2.5) / drawn;
    expect(length).toBeCloseTo(wanted, 9);
    expect(end).toBeCloseTo(wanted - 2, 9);
    [0.5, 0.5 + 20 * scale, 0.5 + 50 * scale, 0.5 + 55 * scale].forEach((start, i) => expect(starts[i]).toBeCloseTo(start, 9));
    expect(starts[3] + 0.6 * scale).toBeCloseTo(end, 9);
  });

  it('is never slower than it was drawn', () => {
    expect(timeline([record('start', 1500)], 15)).toEqual({ length: 4, starts: [0.4], end: 2.4 });
    expect(timeline([record('start', 0)], 15).length).toBe(2.5);
    expect(timeline([], 30)).toMatchObject({ length: 2.5, starts: [] });
  });
});

describe('a page in a film of another size', () => {
  const page = (width: number, height: number, value: (x: number, y: number, channel: number) => number): Picture => ({
    width, height, data: Uint8ClampedArray.from({ length: 4 * width * height }, (_, i) => (i % 4 === 3 ? 255 : value((i >> 2) % width, Math.floor((i >> 2) / width), i % 4))),
  });
  const whole = ({ width, height }: Picture) => ({ x: 0, y: 0, w: width, h: height });
  const shownIn = (small: Picture, film: Picture) => new PageFit(small, film).draw(small, film, whole(small));

  it('is in the middle, as large as fits, and leaves the rest alone', () => {
    const film = newPicture(30, 20);
    expect(shownIn(page(4, 8, () => 90), film)).toEqual({ x: 10, y: 0, w: 10, h: 20 });
    expect([at(film, 9, 10), at(film, 10, 0), at(film, 19, 19), at(film, 20, 10)]).toEqual([NOTHING, [90, 90, 90, 255], [90, 90, 90, 255], NOTHING]);
    expect(shownIn(page(300, 40, () => 90), newPicture(30, 20))).toEqual({ x: 0, y: 8, w: 30, h: 4 });
    expect(shownIn(page(500, 1, () => 90), newPicture(30, 20))).toEqual({ x: 0, y: 9, w: 30, h: 1 });
  });

  it('fills the film where it is that at half its size, or but for a rounded side', () => {
    for (const [w, h, width, height] of [[15, 10, 30, 20], [16, 10, 31, 20], [3, 541, 5, 1081], [1080, 1350, 1079, 1350], [810, 1080, 1080, 1441]]) {
      expect(shownIn(page(w, h, () => 0), newPicture(width, height))).toEqual({ x: 0, y: 0, w: width, h: height });
    }
  });

  it('is averaged as it gets smaller, and mixed as it gets larger', () => {
    const film = newPicture(2, 2);
    shownIn(page(4, 4, (x, y, channel) => 10 * x + y + 100 * channel), film);
    expect(at(film, 0, 0)).toEqual([6, 106, 206, 255]);
    expect(at(film, 1, 1)).toEqual([28, 128, 228, 255]);
    const large = newPicture(4, 4);
    shownIn(page(2, 2, x => 100 * x), large);
    expect([0, 1, 2, 3].map(x => at(large, x, 2)[0])).toEqual([0, 25, 75, 100]);
  });

  it('has something of the page in each of its pixels, whatever the two sizes are', () => {
    const lost: string[] = [];
    // One line of a page is enough of it: how high that gets doesn't matter here.
    for (let w = 1; w <= 150; w++) {
      const line = page(w, 1, () => 200);
      for (let width = 1; width <= 150; width++) {
        const film = newPicture(width, Math.max(1, Math.round(width / w))), shown = shownIn(line, film);
        for (let x = 0; x < shown.w; x++) if (at(film, shown.x + x, shown.y)[0] < 199) lost.push(`${w} in ${width}: ${x}`);
      }
    }
    expect(lost).toEqual([]);
  });

  // What a turn, a crop and a page made larger leave behind of the usual ones.
  it.each([[800, 600, 600, 800], [1280, 720, 720, 1280], [1024, 768, 768, 1024], [810, 1440, 1440, 810], [600, 450, 800, 600], [640, 480, 1000, 750]])('shows an even page evenly (%i × %i in %i × %i)', (w, h, width, height) => {
    const film = newPicture(width, height), shown = shownIn(page(w, h, () => 255), film), colours = new Set<number>();
    for (let y = shown.y; y < shown.y + shown.h; y++) for (let x = shown.x; x < shown.x + shown.w; x++) colours.add(film.data[4 * (y * width + x)]);
    expect([...colours]).toEqual([255]);
  });

  it.each([[37, 23, 12, 30], [12, 30, 37, 23], [20, 20, 40, 40], [40, 40, 27, 27]])('is drawn in parts as in one go, and says where (%i × %i in %i × %i)', (w, h, width, height) => {
    const rng = new Rng(w), before = page(w, h, () => rng.next() * 255), film = newPicture(width, height), fit = new PageFit(before, film);
    fit.draw(before, film, whole(before));
    for (let i = 0; i < 40; i++) {
      const x = Math.floor(rng.next() * w), y = Math.floor(rng.next() * h), rect = { x, y, w: 1 + Math.floor(rng.next() * (w - x)), h: 1 + Math.floor(rng.next() * (h - y)) }, was = film.data.slice();
      for (let row = y; row < y + rect.h; row++) for (let i = (row * w + x) * 4; i < (row * w + x + rect.w) * 4; i++) if (i % 4 < 3) before.data[i] = rng.next() * 255;
      const shown = fit.draw(before, film, rect), anew = newPicture(width, height);
      fit.draw(before, anew, whole(before));
      expect(same(film.data, anew.data)).toBe(true);
      expect(film.data.every((value, i) => value === was[i] || ((i >> 2) % width >= shown.x && (i >> 2) % width < shown.x + shown.w && Math.floor((i >> 2) / width) >= shown.y && Math.floor((i >> 2) / width) < shown.y + shown.h))).toBe(true);
    }
  });
});

/** Records of every kind, 40 px pages: strokes, dissolves, a page of another size, one at half its size, see-through parts. */
async function everything(): Promise<Recording> {
  const recording = new Recording(), rng = new Rng(7);
  const noise: Paint = (x, y) => [x * 6, y * 6, rng.next() * 60, 255], all = { x: 0, y: 0, w: 40, h: 40 };
  const line = (paint: Colour, reach: number, y: number): Paint => (_x, py, was) => (Math.abs(py + 0.5 - y) < reach ? paint : was);
  await recording.begin('start', 40, 40, (x, y) => (x + y < 30 ? NOTHING : WHITE));
  await recording.frame(all, line(INK, 3, 10), { strokes: [pathAlong([[0, 10], [40, 10]], 3)] });
  await recording.frame(all, line([0, 90, 200, 120], 8, 20), { strokes: [pathAlong([[0, 20], [40, 20]], 8, { solid: 0, ms: 700 })] });
  await recording.frame({ x: 5, y: 5, w: 20, h: 30 }, noise);
  await recording.frame(all, (_x, _y, was) => was);
  const four = symmetryTransforms(normalizeSymmetry({ mode: 'four' }, 40, 40), 40, 40);
  await recording.frame(all, (x, y, was) => (Math.min(y, 39 - y) < 6 && Math.min(x, 39 - x) < 18 ? RED : was), { strokes: [pathAlong([[0, 3], [16, 3]], 4, { symmetry: four, solid: 40 })] });
  await recording.begin('on');
  await recording.frame(all, (x, y, was) => (y < 12 ? RED : y > 30 ? INK : x > 35 ? [1, 2, 3, 40] : was), { strokes: [pathAlong([[0, 6], [40, 6]], 7), pathAlong([[40, 34], [0, 34]], 5, { solid: 30 })], ms: 2600 });
  await recording.frame(all, () => NOTHING);
  await recording.begin('page', 20, 30, noise);
  await recording.frame({ x: 0, y: 0, w: 20, h: 30 }, line(RED, 4, 15), { strokes: [pathAlong([[0, 15], [20, 15]], 4)] });
  await recording.begin('start', 41, 33, (x, y) => (x > y ? WHITE : NOTHING));
  await recording.frame({ x: 0, y: 0, w: 41, h: 33 }, line(INK, 2, 8), { strokes: [pathAlong([[0, 8], [41, 8]], 2)] });
  await recording.begin('start', 21, 17, noise);
  recording.records[4].detail = 'half';
  await recording.frame({ x: 0, y: 0, w: 21, h: 17 }, line(WHITE, 2, 8), { strokes: [pathAlong([[0, 8], [21, 8]], 2)] });
  await recording.begin('start', 41, 33, (x, y) => (x > y ? RED : NOTHING));
  await recording.frame({ x: 0, y: 0, w: 41, h: 33 }, noise);
  return recording;
}

/** In `longOne`, whose steps are a level brighter each: which is the last in the picture. */
const newestStep = ({ data }: Picture): number => data.reduce((most, value, i) => (i % 4 === 0 && data[i + 1] === 0 && data[i + 2] === 0 ? Math.max(most, value) : most), 0);

/** A film shorter than five seconds has less of its first and last picture: this makes one longer. */
const threeSecondsMore = (recording: Recording, paint: Paint = (_x, _y, [r, g, b, a]) => [r, g, b, a === 255 ? 250 : a + 5]) => recording.frame({ x: 0, y: 0, w: 1, h: 1 }, paint, { ms: 3000 });

describe('Film', () => {
  it.each([[null, 255], [9, 0]] as const)('gives the same picture at a time however it came there (%s s, on %i)', async (seconds, background) => {
    const recording = await everything(), last = newPicture(41, 33);
    last.data.fill(130).forEach((_, i) => { if (i % 4 === 3) last.data[i] = 255; });
    const options = { seconds, background, last } as const, { film: played } = filmOf(recording, options);
    const times = Array.from({ length: 220 }, (_, i) => played.length * i / 219), pictures: Uint8ClampedArray[] = [];
    for (const time of times) {
      await played.seek(time);
      pictures.push(played.picture.data.slice());
    }
    expect(new Set(pictures.map(String)).size).toBeGreaterThan(120);
    expect(same(pictures[219], last.data)).toBe(true);
    expect(played.isDamaged).toBe(false);
    const { film: sought } = filmOf(recording, options), rng = new Rng(5);
    for (let k = 0; k < 330; k++) {
      // Near where it is as well as anywhere, and led away before it is there.
      const i = Math.floor(rng.next() * 220), then = rng.next() < 0.5 ? i : Math.max(0, Math.min(219, i + Math.floor(rng.next() * 9) - 5));
      void sought.seek(times[i]);
      if (rng.next() < 0.5) await new Promise(resolve => setTimeout(resolve, 0));
      await sought.seek(times[then]);
      expect(same(sought.picture.data, pictures[then]), `at ${times[then]} by way of ${times[i]}`).toBe(true);
    }
  }, 60_000);

  it('has each picture that was recorded, on its background, and says all that changes', async () => {
    const recording = await everything(), { film, shown } = filmOf(recording, { background: 0 }), times = timesOf(recording);
    const copy = newPicture(41, 33), { picture } = film;
    for (const [i, { n, w, h, ms, begins }] of recording.records.entries()) {
      const { start, end } = times.get(`record ${i}`)!, own = i > 0 && begins !== 'on' ? 600 : 0;
      let passed = own;
      for (let frame = 0; frame < recording.framesOf(n); frame++) {
        if (frame > 0) passed += recording.msOf(n, frame);
        await film.seek(start + (end - start) * passed / (own + ms) - 1e-6);
        for (const { x, y, w, h } of shown.splice(0)) {
          for (let row = y; row < y + h; row++) copy.data.set(picture.data.subarray((row * 41 + x) * 4, (row * 41 + x + w) * 4), (row * 41 + x) * 4);
        }
        expect(same(copy.data, picture.data)).toBe(true);
        if (w === 41 && h === 33) expect(off(picture.data, onBackground(recording.pictures.get(`${n}/${frame}`)!, 0)), `record ${n}, frame ${frame}`).toBeLessThanOrEqual(1);
      }
    }
  });

  it('has nothing of the background in a page until something is see-through, and all of it then', async () => {
    const recording = new Recording(), all = { x: 0, y: 0, w: 70, h: 66 };
    await recording.begin('start', 70, 66, () => WHITE);
    await recording.frame(all, (x, y, was) => (x < y ? RED : was));
    await recording.frame(all, (x, y, was) => (x > 60 && y > 40 ? [10, 20, 30, 100] : was));
    await recording.frame(all, (x, y, was) => (y < 9 ? INK : was));
    const { film } = filmOf(recording, { background: 0 }), { start, end } = timesOf(recording).get('record 0')!, then = (frame: number) => start + (end - start) * frame / 3 - 1e-6;
    const isAsRecorded = (frame: number) => off(film.picture.data, onBackground(recording.pictures.get(`1/${frame}`)!, 0)) <= 1;
    for (const [frame, isSeeThrough] of [[1, false], [2, true], [3, true], [1, true], [2, true]] as const) {
      await film.seek(then(frame));
      expect([isAsRecorded(frame), film.isSeeThrough], `frame ${frame}`).toEqual([true, isSeeThrough]);
    }
  });

  it('goes over into a record that goes on from the one before without a change', async () => {
    const recording = new Recording(), rng = new Rng(1), noise: Paint = () => [rng.next() * 256, rng.next() * 256, rng.next() * 256, rng.next() * 256];
    await recording.begin('start', 30, 30, noise);
    await recording.frame({ x: 0, y: 0, w: 30, h: 30 }, noise);
    await recording.begin('on');
    await recording.frame({ x: 0, y: 0, w: 5, h: 5 }, () => RED);
    const { film } = filmOf(recording), { end } = timesOf(recording).get('record 0')!;
    await film.seek(end - 1e-9);
    const before = film.picture.data.slice();
    await film.seek(end);
    expect(same(film.picture.data, before)).toBe(true);
  });

  it.each([[255, [192, 152, 144, 255]], [0, [64, 24, 16, 255]]])('has a step half faded in lie on %i like paint, where the page is see-through', async (background, wanted) => {
    const recording = new Recording();
    await recording.begin('start', 4, 4);
    await recording.frame({ x: 1, y: 1, w: 2, h: 2 }, () => [128, 48, 32, 255], { ms: 1000 });
    await threeSecondsMore(recording);
    const { film } = filmOf(recording, { background: background as 0 | 255 });
    await film.seek(0.5 + 0.5);
    at(film.picture, 1, 1).forEach((value, i) => expect(Math.abs(value - wanted[i])).toBeLessThanOrEqual(2));
    expect(at(film.picture, 0, 0)).toEqual([background, background, background, 255]);
  });

  it('dissolves into a page that is captured whole, also after a record of which only the first picture is left, and cuts to another page', async () => {
    const recording = new Recording();
    await recording.begin('start', 4, 4, () => [0, 0, 0, 255]);
    await recording.frame({ x: 0, y: 0, w: 4, h: 4 }, () => RED);
    await recording.begin('start', 4, 4, () => [200, 200, 200, 255]);
    await recording.begin('page', 2, 4, () => WHITE);
    // As `picture` leaves the first: without its frames.
    recording.rows.get(1)!.length = 1;
    Object.assign(recording.records[0], { frames: 1, ms: 0, detail: 'picture' });
    await threeSecondsMore(recording);
    const { film } = filmOf(recording, { background: 0 }), red = async (time: number) => {
      await film.seek(time);
      return at(film.picture, 1, 2)[0];
    };
    expect([await red(0.5), await red(0.5 + 0.3), await red(0.5 + 0.6 - 1e-9), await red(0.5 + 0.6)]).toEqual([0, 100, 200, 255]);
    // The film is of the last page: four of these pixels by two, with nothing beside them.
    await film.seek(0.5 + 0.3);
    expect(film.picture).toMatchObject({ width: 2, height: 4 });
    expect([at(film.picture, 0, 0), at(film.picture, 1, 1), at(film.picture, 0, 3)]).toEqual([[0, 0, 0, 255], [100, 100, 100, 255], [0, 0, 0, 255]]);
  });

  it('ends in the drawing, which the last picture recorded dissolves into', async () => {
    const recording = new Recording(), last = newPicture(4, 4);
    last.data.set(last.data.map(() => 255));
    await recording.begin('start', 4, 4, () => [0, 0, 0, 255]);
    await threeSecondsMore(recording);
    const { film } = filmOf(recording, { last }), { length } = film, red = async (time: number) => {
      await film.seek(time);
      return at(film.picture, 2, 2)[0];
    };
    expect([await red(length - 2 + 0.1), await red(length - 2 + 0.05), await red(length), await red(length - 2 - 1e-9), await red(length - 1)]).toEqual([128, 64, 255, 0, 255]);
    const { film: nothing } = filmOf(new Recording(), { last, background: 0 });
    await nothing.seek(0);
    expect(at(nothing.picture, 0, 0)).toEqual([0, 0, 0, 255]);
    await nothing.seek(99);
    expect([nothing.time, at(nothing.picture, 0, 0)]).toEqual([2.5, WHITE]);
  });

  describe('of a recording that isn’t as it was when the film opened', () => {
    /** Three records of three steps each, a grey level more with each; the steps take a second. */
    async function steps(): Promise<Recording> {
      const recording = new Recording();
      for (let record = 0; record < 3; record++) {
        await recording.begin(record === 0 ? 'start' : 'on', 2, 2, (_x, _y, was) => (record === 0 ? [10, 10, 10, 255] : was));
        for (let i = 1; i < 4; i++) await recording.frame({ x: 0, y: 0, w: 2, h: 2 }, () => [10 + 30 * record + 10 * i, 0, 0, 255], { ms: 1000 });
      }
      return recording;
    }
    const levels = async (film: Film, times: number[]) => {
      const found: number[] = [];
      for (const time of times) {
        await film.seek(time);
        found.push(Math.round(at(film.picture, 0, 0)[0] / 10) * 10);
      }
      return found;
    };
    const ENDS = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(second => second + 0.5 - 1e-6);

    it('has every step when it is', async () => {
      expect(await levels(filmOf(await steps()).film, ENDS)).toEqual([20, 30, 40, 50, 60, 70, 80, 90, 100]);
    });

    it('plays what is left of a record in the time that it had, and stays where nothing is', async () => {
      const recording = await steps(), now = recording.copy(), { film } = filmOf({ records: recording.records, record: now.record });
      // The second lost its last two steps, and the third went.
      now.rows.get(2)!.length = 2;
      now.records.pop();
      expect(await levels(film, ENDS)).toEqual([20, 30, 40, 40, 50, 50, 50, 50, 50]);
      expect(film.isDamaged).toBe(false);
    });

    it('has nothing that came after', async () => {
      const recording = await steps(), records = structuredClone(recording.records), { film } = filmOf({ records, record: recording.record });
      await recording.frame({ x: 0, y: 0, w: 2, h: 2 }, () => [250, 0, 0, 255], { ms: 1000 });
      expect(await levels(film, ENDS)).toEqual([20, 30, 40, 50, 60, 70, 80, 90, 100]);
    });

    it('begins with what is there first', async () => {
      const recording = await steps(), now = recording.copy(), { film } = filmOf({ records: recording.records, record: now.record });
      now.records.shift();
      expect(await levels(film, [0, ...ENDS])).toEqual([40, 40, 40, 40, 50, 60, 70, 80, 90, 100]);
      now.records.length = 0;
      expect(await levels(filmOf({ records: recording.records, record: now.record }, { background: 0 }).film, [0, 3, 9, 10])).toEqual([0, 0, 0, 0]);
    });

    it('ends a record where it is damaged, and says so', async () => {
      const recording = await steps(), rows = recording.rows.get(2)!, broken = new Uint8Array(rows[2] as ArrayBuffer).slice();
      broken.fill(255, 14);
      rows[2] = broken.buffer;
      const { film } = filmOf(recording);
      expect(await levels(film, ENDS)).toEqual([20, 30, 40, 50, 50, 50, 80, 90, 100]);
      expect(film.isDamaged).toBe(true);
      // Cut short in the middle of its first picture there is nothing of it, or of its record.
      recording.rows.set(2, [(rows[0] as ArrayBuffer).slice(0, 20)]);
      const { film: other } = filmOf(recording);
      expect(await levels(other, ENDS)).toEqual([20, 30, 40, 40, 40, 40, 80, 90, 100]);
      expect(other.isDamaged).toBe(true);
    });

    it('plays on where a record can’t be had from storage', async () => {
      const recording = await steps(), { film } = filmOf({ records: recording.records, record: async n => (n === 2 ? Promise.reject(new Error('gone')) : recording.record(n)) });
      expect(await levels(film, ENDS)).toEqual([20, 30, 40, 40, 40, 40, 80, 90, 100]);
      expect(film.isDamaged).toBe(true);
    });
  });

  describe('under a finger', () => {
    /** Counts milliseconds only as work is done: one for each time that anyone looks. */
    function clock() {
      let now = 0;
      vi.spyOn(performance, 'now').mockImplementation(() => now++);
      vi.stubGlobal('MessageChannel', TimedMessageChannel);
    }
    async function longOne(records = 2): Promise<Recording> {
      const recording = new Recording();
      for (let record = 0; record < records; record++) {
        await recording.begin(record === 0 ? 'start' : 'on', 18, 16, (_x, _y, was) => (record === 0 ? WHITE : was));
        for (let i = 0; i < 160; i++) await recording.frame({ x: i % 16, y: i % 13, w: 3, h: 3 }, () => [i, 0, 100 * record, 255]);
      }
      const { film } = filmOf(recording);
      for (const start of timeline(recording.records, null).starts) await film.seek(start);
      await film.seek(film.length);
      return recording;
    }
    const aTurn = () => new Promise(resolve => setTimeout(resolve, 0));

    it('keeps showing something, though it is asked for another place all the time', async () => {
      clock();
      const { film, shown } = filmOf(await longOne(), { seconds: 15 }), length = film.length - 2;
      await film.seek(0);
      const still: number[] = [];
      for (const way of [Array.from({ length: 120 }, (_, i) => length * i / 119), Array.from({ length: 120 }, (_, i) => length * (1 - i / 119)), Array.from({ length: 120 }, (_, i) => length * (0.3 + 0.2 * Math.sin(i / 3)))]) {
        for (const time of way) {
          void film.seek(time);
          await aTurn();
          still.push(shown.splice(0).length ? 0 : 1 + (still[still.length - 1] ?? 0));
        }
      }
      // It takes a few turns to read a record, or to come from a picture that was kept on the way back.
      expect(Math.max(...still)).toBeLessThan(8);
      // Nobody could see more than one of two slices of 8 ms.
      expect(still.filter(turns => turns > 0).length / still.length).toBeLessThan(0.5);
      const wanted = film.time;
      await film.seek(wanted);
      const { film: other } = filmOf(await longOne(), { seconds: 15 });
      await other.seek(wanted);
      expect(same(film.picture.data, other.picture.data)).toBe(true);
    });

    it('goes back without going forth on screen, unless it takes long', async () => {
      vi.spyOn(performance, 'now').mockReturnValue(0);
      vi.stubGlobal('MessageChannel', TimedMessageChannel);
      const seen: number[] = [], { film } = filmOf(await longOne(1), { seconds: 15, show: () => { seen.push(newestStep(film.picture)); } });
      await film.seek(12);
      expect(seen.splice(0).pop()).toBeGreaterThan(140);
      for (let i = 1; i < 60; i++) {
        void film.seek(12 - i * 0.15);
        await aTurn();
      }
      expect(seen.length).toBeGreaterThan(40);
      expect(seen).toEqual([...seen].sort((a, b) => b - a));
      clock();
      seen.length = 0;
      await film.seek(2.4);
      expect(seen.length).toBeGreaterThanOrEqual(1);
      expect(seen).toEqual([...seen].sort((a, b) => a - b));
    });

    it('plays on without waiting for anyone, and waits where the pictures don’t come', async () => {
      const recording = await longOne();
      let goOn: () => void = () => {};
      const { film } = filmOf({ records: recording.records, record: async n => { if (n === 2) await new Promise<void>(resolve => { goOn = resolve; }); return recording.record(n); } });
      await film.seek(0);
      for (let i = 0; i < 10; i++) {
        film.advance(0.1);
        await film.seek(film.time);
      }
      expect(film.time).toBeCloseTo(1, 9);
      // A tab that was hidden for an hour, or a phone that stopped.
      film.advance(3600);
      expect(film.time).toBeCloseTo(1.25, 9);
      const { starts } = timeline(recording.records, null);
      await film.seek(starts[1] - 0.1);
      for (let i = 0; i < 9; i++) {
        film.advance(0.1);
        await aTurn();
      }
      expect(film.time).toBeCloseTo(starts[1] - 0.1 + 0.25, 9);
      goOn();
      await film.seek(film.time);
      film.advance(0.1);
      expect(film.time).toBeCloseTo(starts[1] + 0.25, 9);
      await film.seek(film.length);
      film.advance(1);
      expect(film.time).toBe(film.length);
    });

    it('goes on with what is on screen, in the direction it was asked for, while another record is opened', async () => {
      const recording = await longOne(3), opens = new Map<number, () => void>(), { starts } = timeline(recording.records, null);
      const source = { records: recording.records, record: async (n: number) => { await new Promise<void>(resolve => { opens.set(n, resolve); }); return recording.record(n); } };
      const { film, shown } = filmOf(source), aWhile = () => new Promise(resolve => setTimeout(resolve, 40));
      const is = (n: number, frame: number) => same(film.picture.data, recording.pictures.get(`${n}/${frame}`)!);
      /** However long it takes here to get there, that is shown, and there it stays. */
      const comesTo = async (n: number, frame: number) => {
        await vi.waitFor(() => { expect(is(n, frame)).toBe(true); }, { timeout: 4000, interval: 5 });
        await aWhile();
        expect([is(n, frame), shown.length > 0]).toEqual([true, true]);
      };
      const first = film.seek(starts[0]);
      await aWhile();
      opens.get(1)!();
      await first;
      expect(is(1, 0)).toBe(true);
      shown.length = 0;
      const there = film.seek(starts[2] + 1);
      await comesTo(1, 160);
      opens.get(3)!();
      await there;
      expect(is(1, 160)).toBe(false);
      shown.length = 0;
      const back = film.seek(starts[1] + 1);
      await comesTo(3, 0);
      opens.get(2)!();
      await back;
      const { film: other } = filmOf(recording);
      await other.seek(starts[1] + 1);
      expect(same(film.picture.data, other.picture.data)).toBe(true);
    });

    it('stays where it is as it is made longer or shorter, and ends for good as it is closed', async () => {
      const { film, shown } = filmOf(await longOne(), { seconds: 15 });
      await film.seek(10);
      const before = film.picture.data.slice();
      await film.setLength(30);
      expect([film.length, film.time]).toEqual([30, 20]);
      expect(off(film.picture.data, before)).toBeLessThan(256);
      const there = film.seek(1);
      film.close();
      shown.length = 0;
      await there;
      await new Promise(resolve => setTimeout(resolve, 20));
      expect(shown).toEqual([]);
    });

    it('says why it can’t go on, and works in the slices that it is given', async () => {
      const { film } = filmOf(await longOne(), { slices: new Slices({ signal: AbortSignal.abort(new RangeError('Called off')) }) });
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      await film.seek(1);
      expect([film.isDamaged, film.failure]).toEqual([true, new RangeError('Called off')]);
      expect(warn).toHaveBeenCalledOnce();
      expect(filmOf(await longOne()).film.failure).toBeNull();
      // What is closed by then has nothing to say.
      const { film: closed } = filmOf(await longOne(), { slices: new Slices({ signal: AbortSignal.abort() }) });
      const there = closed.seek(1);
      closed.close();
      await there;
      expect([closed.isDamaged, closed.failure, warn.mock.calls.length]).toEqual([false, null, 1]);
      warn.mockRestore();
    });
  });
});
