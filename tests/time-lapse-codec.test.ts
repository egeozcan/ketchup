import { beforeAll, afterAll, describe, expect, it, vi } from 'vitest';
import { applyPatch, encodePatch, enlargement, newPicture, putBack, recordingSize, type Coding, type Encoded, type Patch, type Picture } from '../src/time-lapse/picture-codec.ts';
import { bytesOf, firstFrames, framesIn, hasFrame, packFrame, readFrame, sizeOf, type Frame } from '../src/time-lapse/frame.ts';
import { StrokeTrace, type StrokePath } from '../src/time-lapse/stroke-path.ts';
import { symmetryTransforms, normalizeSymmetry } from '../src/engine/symmetry.ts';
import { PixelDecodeError, deflate, inflate } from '../src/utils/canvas-helpers.ts';
import { Rng } from '../src/engine/rng.ts';
import type { PixelRect } from '../src/utils/image-diff.ts';
import { installStreams } from './helpers.ts';
import { finish } from './time-lapse-recording.ts';

beforeAll(installStreams);
afterAll(() => { vi.unstubAllGlobals(); });

const encode = (last: Picture, rect: PixelRect, pixels: Uint8ClampedArray, coding: Coding = 'changed') => finish(encodePatch(last, rect, pixels, coding));
const play = (picture: Picture, patch: Patch) => finish(applyPatch(picture, patch));

/** Something like a drawing: smooth areas, hard edges, noise and see-through parts. */
function paintAt(rng: Rng, width: number, height: number) {
  const [r, g, b, kind] = [rng.next() * 255, rng.next() * 255, rng.next() * 255, rng.next()], alpha = rng.next() < 0.3 ? 0 : 55 + rng.next() * 200;
  return (x: number, y: number): [number, number, number, number] => {
    if (kind < 0.3) return [rng.next() * 256, rng.next() * 256, rng.next() * 256, rng.next() * 256];
    if (kind < 0.6) return [r + x * 100 / width, g - y * 90 / height, b, 255];
    return [r, g, b, (x + y) % 7 === 0 ? 0 : alpha];
  };
}

/** toEqual takes seconds for as many bytes as there are here. */
const same = (a: Uint8ClampedArray, b: Uint8ClampedArray): boolean => a.length === b.length && a.every((value, i) => value === b[i]);

function off(picture: Uint8ClampedArray, wanted: Uint8ClampedArray): number {
  let most = 0;
  for (let i = 0; i < wanted.length; i++) {
    // Nobody sees the colour of nothing.
    const value = wanted[i - i % 4 + 3] === 0 ? 0 : wanted[i];
    most = Math.max(most, Math.abs(value - picture[i]));
  }
  return most;
}

describe('the recorded picture', () => {
  it.each([[61, 47], [1, 1], [1, 40], [40, 1]])('is within two levels of the drawing over 500 frames, and played it is the very same (%i × %i)', (width, height) => {
    const rng = new Rng(width * 1000 + height), page = new Uint8ClampedArray(width * height * 4);
    const last = newPicture(width, height), played = newPicture(width, height), all = { x: 0, y: 0, w: width, h: height };
    let changes = 0;
    for (let frame = 0; frame < 500; frame++) {
      const x = Math.floor(rng.next() * width), y = Math.floor(rng.next() * height);
      const w = 1 + Math.floor(rng.next() * (width - x)), h = 1 + Math.floor(rng.next() * (height - y));
      const paint = paintAt(rng, w, h), share = rng.next();
      for (let j = 0; j < h; j++) {
        for (let i = 0; i < w; i++) if (rng.next() < share) page.set(paint(i, j), ((y + j) * width + x + i) * 4);
      }
      const rect = frame === 0 ? all : { x, y, w, h }, pixels = new Uint8ClampedArray(rect.w * rect.h * 4);
      for (let j = 0; j < rect.h; j++) {
        const at = ((rect.y + j) * width + rect.x) * 4;
        pixels.set(page.subarray(at, at + rect.w * 4), j * rect.w * 4);
      }
      const was = last.data.slice(), encoded = encode(last, rect, pixels, frame === 0 ? 'whole' : 'changed');
      if (!encoded) {
        expect(same(last.data, was)).toBe(true);
        continue;
      }
      changes++;
      if (encoded.before) {
        const now = last.data.slice();
        putBack(last, encoded.patch, encoded.before);
        expect(same(last.data, was)).toBe(true);
        last.data.set(now);
      }
      play(played, encoded.patch);
      if (frame % 25 === 0 || frame === 499) {
        expect(off(last.data, page)).toBeLessThanOrEqual(2);
        expect(same(played.data, last.data)).toBe(true);
      }
    }
    expect(changes).toBeGreaterThan(width * height > 1 ? 300 : 100);
  });

  it('goes on in the next record from the very same picture', () => {
    const rng = new Rng(3), { width, height } = { width: 50, height: 30 }, last = newPicture(width, height);
    for (let i = 0; i < last.data.length; i++) last.data[i] = rng.next() * 256;
    // Coded in steps a pixel that hardly shows is one that doesn't, but keeps its colour, from which the next to it is foretold.
    for (let i = 3; i < last.data.length; i += 12) last.data[i] = 0;
    const was = last.data.slice(), all = { x: 0, y: 0, w: width, h: height };
    const { patch, before } = encode(last, all, last.data.slice(), 'exact')!, next = newPicture(width, height);
    play(next, patch);
    expect([last.data, next.data]).toEqual([was, was]);
    expect([patch.isExact, before]).toEqual([true, null]);
  });

  it('has no patch for what is no more than two levels off, nor for colour that can\u2019t be seen', () => {
    const last = newPicture(4, 1), pixels = Uint8ClampedArray.from([2, 2, 2, 2, 200, 100, 50, 0, 0, 0, 0, 0, 1, 0, 1, 1]);
    expect(encode(last, { x: 0, y: 0, w: 4, h: 1 }, pixels)).toBeNull();
    pixels.set([0, 3, 0, 1], 8);
    expect(encode(last, { x: 0, y: 0, w: 4, h: 1 }, pixels)!.patch).toMatchObject({ x: 2, y: 0, w: 1, h: 1, count: 1 });
  });

  it('is of the page\u2019s size, or no larger than a video', () => {
    const sizes = [[33, 33], [1080, 1920], [1920, 1080], [1081, 1081], [4096, 4096], [4096, 2048], [16384, 1], [3000, 4000]];
    expect(sizes.map(([w, h]) => Object.values(recordingSize(w, h)))).toEqual(
      [[33, 33], [1080, 1920], [1920, 1080], [1080, 1080], [1080, 1080], [1920, 960], [1920, 1], [1080, 1440]]);
    // Those of half a video's sides are shown larger, with their pixels as they are.
    expect(([[540, 960], [960, 540], [541, 900], [500, 961], [1080, 1920], [33, 33], [360, 640], [1, 1]] as const).map(([width, height]) => enlargement({ width, height }))).toEqual([2, 2, 1, 1, 1, 32, 3, 1080]);
  });

  it('is worked on in pieces', () => {
    const last = newPicture(1000, 1000), pixels = last.data.slice().fill(90), all = { x: 0, y: 0, w: 1000, h: 1000 };
    const count = (work: Generator<void, unknown>) => { let n = 0; while (!work.next().done) n++; return n; };
    let encoded: Encoded | null = null;
    const encoding = count((function* () { encoded = yield* encodePatch(last, all, pixels, 'changed'); })());
    expect(encoding).toBeGreaterThanOrEqual(30);
    expect(count(applyPatch(newPicture(1000, 1000), encoded!.patch))).toBeGreaterThanOrEqual(14);
  });
});

/** A stroke of `n` dabs with every image of a mirrored kaleidoscope, or none. */
function stroke(rng: Rng, n: number, slices = 0): StrokePath {
  const trace = new StrokeTrace(0.5, 0.5);
  let x = rng.next() * 2000, y = rng.next() * 2000, time = 1e6 * rng.next();
  for (let i = 0; i < n; i++) trace.add(x += rng.next() * 60 - 30, y += rng.next() * 60 - 30, 4 + rng.next() * 30, time += rng.next() * 30);
  trace.solid = rng.next() * 100;
  const symmetry = slices ? symmetryTransforms(normalizeSymmetry({ mode: 'kaleidoscope', slices, mirrorSlices: true, angle: 12, centre: { x: 700.5, y: 913 } }, 2000, 2000), 2000, 2000) : undefined;
  return trace.end(symmetry)!;
}

function patches(rng: Rng, width: number, height: number): Patch[] {
  const last = newPicture(width, height);
  return Array.from({ length: 3 }, (_, i) => {
    const pixels = Uint8ClampedArray.from({ length: width * height * 4 }, (_, k) => (rng.next() < 0.5 ? 0 : k % 4 === 3 ? 255 : rng.next() * 256));
    return encode(last, { x: 0, y: 0, w: width, h: height }, pixels, i === 0 ? 'exact' : 'changed')!.patch;
  });
}

const PICTURE = { width: 23, height: 11 };
const packed = async (frame: Frame, ms = 300) => framesIn(new Uint8Array(await packFrame(frame, ms))).frames[0];

describe('a frame', () => {
  it('comes back as it was, also with 120 strokes of 32 images each', async () => {
    const rng = new Rng(8);
    const frame = { strokes: Array.from({ length: 120 }, (_, i) => stroke(rng, 1 + Math.floor(rng.next() * 200), i % 2 ? 16 : 0)), patches: patches(rng, PICTURE.width, PICTURE.height) };
    expect(frame.strokes[1].symmetry).toHaveLength(32);
    const row = await packFrame(frame, 12_345.4), { frames, isWhole } = framesIn(new Uint8Array(row));
    expect([frames.length, isWhole, frames[0].ms, sizeOf(frames)]).toEqual([1, true, 12_345, row.byteLength]);
    const read = await readFrame(frames[0], PICTURE);
    expect(read.strokes).toEqual(frame.strokes);
    expect(read.patches).toEqual(frame.patches);
  });

  it('comes back without anything in it', async () => {
    expect(await readFrame(await packed({ strokes: [], patches: [] }), PICTURE)).toEqual({ strokes: [], patches: [] });
  });

  it('gives up its paths before it is too large to be read', async () => {
    const { patches: some } = { patches: patches(new Rng(2), PICTURE.width, PICTURE.height) };
    // 8192 points take 32 KB at the least, and a frame 16 MB at the most.
    const long: StrokePath = { ...stroke(new Rng(1), 1), ...Object.fromEntries(['x', 'y', 'reach', 'time'].map(of => [of, new Float32Array(8192)])) };
    const read = await readFrame(await packed({ strokes: Array(600).fill(long), patches: some }), PICTURE);
    expect(read).toEqual({ strokes: [], patches: some });
  }, 20_000);

  it('is deflated and inflated a few milliseconds at a time, which makes no difference to its bytes', async () => {
    const side = 512, rng = new Rng(5), pixels = Uint8ClampedArray.from({ length: 4 * side * side }, (_, i) => (i % 4 === 3 ? 255 : rng.next() * 256));
    const { patch } = encode(newPicture(side, side), { x: 0, y: 0, w: side, h: side }, pixels, 'whole')!;
    const pieces: Record<string, number[]> = { CompressionStream: [], DecompressionStream: [] };
    for (const [name, sizes] of Object.entries(pieces)) {
      const Native = (globalThis as any)[name];
      vi.stubGlobal(name, class {
        constructor(format: string) {
          const native = new Native(format), counting = new TransformStream({ transform: (piece, controller) => { sizes.push(piece.byteLength); controller.enqueue(piece); } });
          void counting.readable.pipeTo(native.writable).catch(() => undefined);
          return { readable: native.readable, writable: counting.writable };
        }
      });
    }
    try {
      const { frames: [frame] } = framesIn(new Uint8Array(await packFrame({ strokes: [], patches: [patch] }, 0)));
      const { patches: [read] } = await readFrame(frame, { width: side, height: side });
      const isSame = (a: ArrayLike<number>, b: ArrayLike<number>) => a.length === b.length && Array.prototype.every.call(a, (value, i) => value === b[i]);
      expect({ ...read, runs: isSame(read.runs, patch.runs), values: isSame(read.values, patch.values) }).toEqual({ ...patch, runs: true, values: true });
      const most = Object.values(pieces).map(sizes => Math.max(...sizes));
      expect(most).toEqual([32 * 1024, 256 * 1024]);
      const whole = new Uint8Array(await (await deflate([await inflate(frame.body, frame.size)])).arrayBuffer());
      expect(whole.length === frame.body.length && whole.every((byte, i) => byte === frame.body[i])).toBe(true);
    } finally {
      installStreams();
    }
  });

  it('names its lengths and its time first, big endian, so that it can be passed over', async () => {
    const row = new DataView(await packFrame({ strokes: [], patches: [] }, 300));
    // Nothing but what a body begins with: 1, a length, {"strokes":[]} and no patches.
    expect([row.getUint32(0), row.getUint32(4), row.getUint32(8)]).toEqual([row.byteLength - 12, 5 + 14 + 2, 300]);
  });

  it('is none without a body, and no more are made of a row than one could ever have', async () => {
    const own = await packFrame({ strokes: [], patches: patches(new Rng(1), 5, 5) }, 100), found = framesIn(await bytesOf(new Blob([own, new Uint8Array(1e6)])));
    expect([found.frames.length, found.isWhole]).toEqual([1, false]);
    // A byte of a body for each: 13 bytes a frame.
    const row = new Uint8Array(13 * 20_000);
    for (let at = 3; at < row.length; at += 13) row[at] = 1;
    expect([framesIn(row).frames.length, framesIn(row).isWhole]).toEqual([16384, false]);
    expect([framesIn(row.slice(0, 13 * 16384)).frames.length, framesIn(row.slice(0, 13 * 16384)).isWhole]).toEqual([16384, true]);
    for (const [blob, is] of [[new Blob([own]), true], [new Blob([own, row]), true], [new Blob([own]).slice(0, -1), false], [new Blob([new Uint8Array(50)]), false], [new Blob([]), false], [new Blob([row]).slice(0, 12), false]] as const) {
      expect(await hasFrame(blob)).toBe(is);
    }
  });

  it('is found and counted in a row of several, as far as they are whole', async () => {
    const some = await Promise.all([1, 2, 3].map(seed => packFrame({ strokes: [], patches: patches(new Rng(seed), 5, 5) }, 100 * seed)));
    const row = await bytesOf(new Blob(some)), { frames, isWhole } = framesIn(row);
    expect([frames.map(({ ms }) => ms), isWhole]).toEqual([[100, 200, 300], true]);
    expect(framesIn(row.slice(0, row.length - 1))).toMatchObject({ frames: { length: 2 }, isWhole: false });
    expect(framesIn(row.slice(0, some[0].byteLength + 11))).toMatchObject({ frames: { length: 1 }, isWhole: false });
    expect(await firstFrames(row.buffer, 2)).toEqual(row.slice(0, some[0].byteLength + some[1].byteLength).buffer);
    expect(await firstFrames(row.slice(0, some[0].byteLength).buffer, 1)).toBeNull();
    expect(await firstFrames(row.slice(0, some[0].byteLength).buffer, 3)).toBeNull();
    // What is behind the last whole one is of no use to anybody.
    expect(await firstFrames(row.slice(0, some[0].byteLength + 5).buffer, 1)).toEqual(some[0]);
  });
});

describe('version 1', () => {
  // Recordings are kept for good, in browsers and in files: what is expected
  // here is never changed. The bytes were read by a decoder that was written
  // from the plan's words alone.
  const ROW = '000000d100000125000004ec78da63646060e8a9562a2e29cacf4e2d56b28aae562ac8cfcc2b01328d7594120b128b4a94ac0c75948af373325394accc4d759472817286460606b53ad8d41ac1d51a40949a01e9e2cadcdcd492a24aa0f9d1863a064008266375a275615c532037b636b696856d211313031707c32c460696154c685c062606106065600131981844d4a6cc9f32ff17f757eeafacbf4010c4ba0d56330544fc0611bf80589501027eb18244d9202c4620c5ccc00ca238189818818089f13f13d74543cd3fd75418befd639000ca3c3f6b0c00084246f9';
  const BODY = '010000008c7b227374726f6b6573223a5b7b22706f696e7473223a332c226170617274223a312c22736f6c6964223a37352c226d73223a313230307d2c7b22706f696e7473223a332c226170617274223a322c22736f6c6964223a302c226d73223a36302c2273796d6d65747279223a5b5b312c302c302c312c302c305d2c5b2d312c302c302c312c352c305d5d7d5d7d0406a10202000a08009a010004a8020406a10202000a08009a010004a802000200000000000500040200000002001426949f949ffa0bf50bf505fa05fa05fa0bf50bf5db00000000009400000000fb00000000fa0000002500000000000000fa05000000fb06000000fa05000100000003000301000000080002010101010201ff020ad13129fcd62400f6fe0018000000e7cd33';
  const PICTURE_AFTER = '00254affc82013ffbe2a13ffc7ec11ff668bb0fffa1f44ff5a5145822d5277ff000102006085aaffff2449ff93b8ddff32577cfffafbfcff658aaffff91e43ff98bde2ff2c5176ffcbf015ff5f84a9ff';
  const hex = (bytes: Uint8Array | Uint8ClampedArray) => Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('');
  const bytes = (text: string) => Uint8Array.from(text.match(/../g)!, byte => parseInt(byte, 16));
  const PATH = { x: Float32Array.of(1, 2.5, -70), y: Float32Array.of(0.5, 0.5, 3), reach: Float32Array.of(2, 2, 40.5), time: Float32Array.of(0, 16, 1200) };
  const STROKES: StrokePath[] = [
    { ...PATH, apart: 1, solid: 75, ms: 1200 },
    { ...PATH, apart: 2, solid: 0, ms: 60, symmetry: [{ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }, { a: -1, b: 0, c: 0, d: 1, e: 5, f: 0 }] },
  ];

  it('is read as ever', async () => {
    const { frames, isWhole } = framesIn(bytes(ROW)), picture = newPicture(5, 4);
    expect([frames.length, isWhole, frames[0].ms]).toEqual([1, true, 1260]);
    expect(hex(await inflate(frames[0].body, frames[0].size))).toBe(BODY);
    const { strokes, patches } = await readFrame(frames[0], picture);
    expect(strokes).toEqual(STROKES);
    for (const patch of patches) play(picture, patch);
    expect(hex(picture.data)).toBe(PICTURE_AFTER);
  });

  it('is written as ever', async () => {
    const last = newPicture(5, 4), page = { x: 0, y: 0, w: 5, h: 4 };
    const pixels = Uint8ClampedArray.from({ length: 80 }, (_, i) => (i % 4 === 3 ? 255 : (i * 37 + (i >> 3) * 11) % 256)), first = encode(last, page, pixels, 'exact')!.patch;
    ([[1, 200, 30, 20, 255], [2, 190, 40, 20, 255], [6, 90, 80, 70, 128], [8, 1, 2, 3, 0], [13, 250, 250, 250, 255]]).forEach(([i, ...rgba]) => pixels.set(rgba, 4 * i));
    const { body, size } = await packed({ strokes: STROKES, patches: [first, encode(last, page, pixels)!.patch] });
    expect(hex(await inflate(body, size))).toBe(BODY);
    expect(hex(last.data)).toBe(PICTURE_AFTER);
  });
});

describe('a frame from anyone\u2019s file', () => {
  const utf8 = (text: string) => [...new TextEncoder().encode(text)];
  const u32 = (n: number) => [n >>> 24, n >>> 16 & 255, n >>> 8 & 255, n & 255], u16 = (n: number) => [n >>> 8, n & 255];
  /** A frame whose body is just these bytes. */
  async function framed(body: number[] | Uint8Array, size = body.length) {
    const bytes = new Uint8Array(await (await deflate([Uint8Array.from(body)])).arrayBuffer());
    return { ms: 0, size, body: bytes };
  }
  const bodyOf = (strokes: unknown, rest: number[] = [0, 0]) => {
    const json = utf8(typeof strokes === 'string' ? strokes : JSON.stringify({ strokes }));
    return [1, ...u32(json.length), ...json, ...rest];
  };
  const read = async (body: number[], size?: number) => readFrame(await framed(body, size), PICTURE);
  const point = { points: 1, apart: 1, solid: 50, ms: 60 }, ONE = [2, 2, 2, 1], NONE = [0, 0];
  /** One patch: its box, flags, runs and values. */
  const patch = (box: number[], flags: number, runs: number[], values: number[]) => [...u16(1), ...box.flatMap(u16), flags, ...u32(runs.length), ...runs, ...values];

  it('is read if it makes sense', async () => {
    expect((await read(bodyOf([point], [...ONE, ...NONE]))).strokes[0]).toMatchObject({ x: Float32Array.of(0.5), reach: Float32Array.of(0.5), time: Float32Array.of(4) });
    expect((await read(bodyOf([], patch([22, 10, 1, 1], 2, [0, 1], [7, 7, 7])))).patches[0]).toMatchObject({ count: 1, isExact: true, hasAlpha: false });
    expect((await read(bodyOf([], patch([0, 0, 23, 11], 1, [253 & 127 | 128, 1], [])))).patches[0]).toMatchObject({ count: 0, w: 23, h: 11 });
  });

  it.each<[string, unknown, number[]?]>([
    ['no strokes', '{}'], ['no JSON', '{"strokes":['], ['null', 'null'], ['a stroke that is none', [null]], ['a list in place of one', [[1, 1, 50, 60]]],
    ...['points', 'apart', 'solid', 'ms'].flatMap(of => [undefined, null, -1, '1', 1e12, {}].map((value): [string, unknown, number[]] => [`${of}: ${value}`, [{ ...point, [of]: value }], [...ONE, ...NONE]])),
    ['no point', [{ ...point, points: 0 }]], ['half a point', [{ ...point, points: 1.5 }], [...ONE, ...ONE, ...NONE]], ['too many points', [{ ...point, points: 8193 }], Array(40_000).fill(0)],
    ['more points than there is room for', [{ ...point, points: 8192 }], Array(8192 * 4 - 1).fill(0)],
    ['one of three kept', [{ ...point, apart: 3 }], [...ONE, ...NONE]], ['more than all of it', [{ ...point, solid: 101 }], [...ONE, ...NONE]],
    ...([[], [[1, 0, 0, 1, 0]], [[1, 0, 0, 1, 0, null]], [[1, 0, 0, 1, 0, 'x']], [1], 7, Array(33).fill([1, 0, 0, 1, 0, 0])].map((symmetry): [string, unknown, number[]] => [`symmetry: ${JSON.stringify(symmetry).slice(0, 30)}`, [{ ...point, symmetry }], [...ONE, ...NONE]])),
    ['a point too far off', [point], [130, 128, 8, 2, 2, 1, ...NONE]], ['a number without an end', [point], [255, 255, 255, 255, 255, 255, 1, 2, 2, 1, ...NONE]],
    ['a box off the right', [], patch([22, 0, 2, 1], 0, [2], [])], ['a box off the bottom', [], patch([0, 10, 1, 2], 0, [2], [])],
    ['a box without a width', [], patch([0, 0, 0, 1], 0, [0], [])], ['one without a height', [], patch([0, 0, 1, 0], 0, [], [])], ['unknown flags', [], patch([0, 0, 1, 1], 4, [1], [])],
    ['runs that are too short', [], patch([0, 0, 4, 1], 0, [1, 2], Array(6).fill(0))], ['runs that are too long', [], patch([0, 0, 4, 1], 0, [1, 4], Array(12).fill(0))], ['no runs', [], patch([0, 0, 4, 1], 0, [], [])],
    ['a run that never ends', [], patch([0, 0, 4, 1], 0, [128, 128, 128, 128, 128, 1], [])], ['a run cut short', [], patch([0, 0, 4, 1], 0, [4, 128], [])],
    ['too few values', [], patch([0, 0, 4, 1], 0, [1, 3], Array(8).fill(0))], ['too many', [], patch([0, 0, 4, 1], 0, [1, 3], Array(10).fill(0))], ['no alpha where there should be', [], patch([0, 0, 4, 1], 1, [1, 3], Array(9).fill(0))],
    ['fewer patches than it says', [], [255, 255]],
  ])('is refused with %s', async (_, strokes, rest) => {
    await expect(read(bodyOf(strokes, rest))).rejects.toThrow(PixelDecodeError);
  });

  it('is refused if its version or its lengths are off', async () => {
    const body = bodyOf([]);
    await expect(read([2, ...body.slice(1)])).rejects.toThrow('unknown version');
    await expect(read([1, ...u32(2 ** 32 - 1), ...body.slice(5)])).rejects.toThrow('truncated');
    await expect(read(body, body.length + 1)).rejects.toThrow(PixelDecodeError);
    await expect(read(body, body.length - 1)).rejects.toThrow(PixelDecodeError);
    await expect(readFrame({ ms: 0, size: body.length, body: Uint8Array.from([1, 2, 3, 4]) }, PICTURE)).rejects.toThrow(PixelDecodeError);
  });

  it('is refused by the size that it says before anything is inflated', async () => {
    const stream = vi.spyOn(Blob.prototype, 'stream'), { body } = await framed(bodyOf([]));
    stream.mockClear();
    await expect(readFrame({ ms: 0, size: 16 * 1024 * 1024 + 1, body: new Uint8Array(1e6) }, PICTURE)).rejects.toThrow('impossible size');
    await expect(readFrame({ ms: 0, size: 4e6, body }, PICTURE)).rejects.toThrow('impossible size');
    expect(stream).not.toHaveBeenCalled();
  });

  it('is refused cut off after any byte, or read if nothing is missing', async () => {
    const strokes = [stroke(new Rng(4), 5), stroke(new Rng(5), 3, 3)], frame = { strokes, patches: patches(new Rng(6), PICTURE.width, PICTURE.height).slice(0, 2) };
    const row = new Uint8Array(await packFrame(frame, 300)), { body: deflated, size } = framesIn(row).frames[0];
    const body = await inflate(deflated, size);
    for (let length = 0; length < body.length; length++) {
      await expect(readFrame(await framed(body.slice(0, length)), PICTURE), `${length} of ${body.length} bytes`).rejects.toThrow(PixelDecodeError);
    }
    expect(await readFrame(await framed(body), PICTURE)).toEqual(frame);
    // Cut off as it is stored it isn't found at all.
    for (let length = 0; length < row.length; length += 7) expect(framesIn(row.slice(0, length))).toMatchObject({ frames: [], isWhole: length === 0 });
  }, 30_000);
});
