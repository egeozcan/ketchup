import { afterEach, describe, expect, it, vi } from 'vitest';
import { getDefaultTipDescriptor } from '../src/engine/brush-capabilities.ts';
import { Mask, MASK_TILE_BYTES } from '../src/engine/mask.ts';
import { SmudgeSurface, brushTip, roundTip, smudgeBrush, type SmudgeOptions } from '../src/engine/smudge.ts';
import { StampStrokeEngine, type StrokeOptions } from '../src/engine/stamp-stroke.ts';
import { NO_SYMMETRY, symmetryTransforms, type SymmetrySettings } from '../src/engine/symmetry.ts';
import { WorkTiles } from '../src/engine/work-tiles.ts';
import { StrokeTrace } from '../src/time-lapse/stroke-path.ts';
import { makeBrush } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';

afterEach(() => { vi.restoreAllMocks(); });

type Point = [number, number];
type Picture = (x: number, y: number) => number[];

const ROUND = getDefaultTipDescriptor('round');
const CLEAR = [0, 0, 0, 0], RED = [220, 30, 40, 255], WHITE = [255, 255, 255, 255];
/** Edges and lines of all kinds, with see-through places. */
const busy: Picture = (x, y) => (x % 40 < 3 ? [0, 0, 0, 255] : (x + y) % 90 < 30 ? RED : y % 50 < 20 ? [20, 90, 200, 128] : (x * 7 + y * 13) % 11 ? WHITE : CLEAR);

function tilesOf(width: number, height: number, at: Picture) {
  return new WorkTiles(width, height, (x, y, w, h) => {
    const image = new ImageData(w, h);
    for (let i = 0; i < w * h; i++) image.data.set(at(x + i % w, y + Math.floor(i / w)), i * 4);
    return image;
  });
}

/** What there is now, all of it. */
function pictureOf(tiles: WorkTiles, mask: Mask | null = null): Uint8ClampedArray {
  const out = new Uint8ClampedArray(tiles.width * tiles.height * 4);
  for (let ty = 0; ty * 256 < tiles.height; ty++) {
    for (let tx = 0; tx * 256 < tiles.width; tx++) {
      const tile = tiles.tile(tx, ty), { x, y, w, h } = tile.rect, { data } = tiles.bytes(tile, tile.rect, mask);
      for (let row = 0; row < h; row++) out.set(data.subarray(row * w * 4, (row + 1) * w * 4), ((y + row) * tiles.width + x) * 4);
    }
  }
  return out;
}

interface Smudge extends Partial<Omit<SmudgeOptions, 'tip'>> {
  softness?: number;
  tip?: SmudgeOptions['tip'];
  pressure?: number;
  symmetry?: Partial<SymmetrySettings>;
  options?: StrokeOptions;
  /** How it is laid, all at once if this isn't given. */
  lay?: (engine: StampStrokeEngine) => void;
}

/** Smudges along these points; `surface` is what did. */
function smudge(tiles: WorkTiles, points: Point[], { softness = 0.5, tip, size = 40, strength = 0.5, pressure = 1, symmetry, options, lay, ...more }: Smudge = {}) {
  const engine = new StampStrokeEngine(), surface = new SmudgeSurface(tiles, { size, strength, tip: tip ?? roundTip(size, softness), ...more });
  engine.begin(smudgeBrush(size, softness, ROUND), '#000000', false, tiles.width, tiles.height, {
    surface, ...(symmetry && { symmetry: symmetryTransforms({ ...NO_SYMMETRY, ...symmetry }, tiles.width, tiles.height) }), ...options,
  });
  for (const [i, [x, y]] of points.entries()) engine.stroke(x, y, pressure, undefined, i * 10);
  lay?.(engine);
  expect(engine.commit(null as never)).toBe(true);
  return { engine, surface };
}

/** The most that two pictures differ by in any channel, premultiplied, so that a colour counts by how much it shows. */
function mostApart(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  let most = 0;
  for (let i = 0; i < a.length; i += 4) {
    for (let c = 0; c < 4; c++) most = Math.max(most, Math.abs(c < 3 ? a[i + c] * a[i + 3] / 255 - b[i + c] * b[i + 3] / 255 : a[i + 3] - b[i + 3]));
  }
  return most;
}

const across: Point[] = [[40, 60], [80, 66], [130, 58], [200, 64]];

describe('smudging', () => {
  it.each([[RED], [[90, 140, 200, 77]], [[1, 2, 3, 1]], [[255, 255, 255, 254]], [CLEAR]])('leaves an even area of %j as it is, to the byte', colour => {
    for (const alphaLocked of [false, true]) {
      const tiles = tilesOf(260, 120, () => colour);
      smudge(tiles, [...across, ...across, ...across], { size: 60, alphaLocked });
      expect(tiles.changes()).toEqual([]);
    }
  });

  it('pulls what lies under the tip along, further the stronger it is, and for good at full strength', () => {
    // How far a red area is carried into a white one, in sizes of the tip: until a quarter of it is left.
    const reach = (strength: number, pressure = 1) => {
      const tiles = tilesOf(1400, 60, x => (x < 60 ? RED : WHITE)), size = 32;
      smudge(tiles, [[40, 30], [700, 30], [1360, 30]], { size, strength, softness: 0.5, pressure });
      const picture = pictureOf(tiles), at = (x: number) => 255 - picture[(30 * 1400 + x) * 4 + 1];
      let x = 60;
      while (x < 1340 && at(x) > (255 - 30) / 4) x++;
      return (x - 60) / size;
    };
    const reached = [0.2, 0.5, 0.8].map(strength => reach(strength));
    expect(reached[0]).toBeLessThan(1);
    expect(reached[1]).toBeGreaterThan(1);
    expect(reached[2]).toBeGreaterThan(5);
    expect(reach(1)).toBe((1340 - 60) / 32);
    // A pen that is pressed half as hard is one of half the strength, and one that isn't leaves all as it is.
    expect(reach(1, 0.5)).toBe(reached[1]);
    expect(reach(1, 0)).toBe(0);
  });

  it('looks the same at any size', () => {
    /** The same smear at `scale` times its size, in squares of a tenth of the tip. */
    const smear = (scale: number) => {
      const w = 220, h = 128, tiles = tilesOf(w * scale, h * scale, (x, y) => {
        const u = x / scale, v = y / scale;
        return u < 50 || (v >= 50 && v < 60) ? RED : u % 30 < 4 ? [0, 0, 0, 255] : WHITE;
      });
      smudge(tiles, across.map(([x, y]) => [x * scale, y * scale]), { size: 40 * scale });
      const picture = pictureOf(tiles), cell = 4 * scale, columns = Math.ceil(w / 4), out = new Float64Array(columns * Math.ceil(h / 4) * 3);
      for (let y = 0; y < h * scale; y++) {
        for (let x = 0; x < w * scale; x++) {
          for (let c = 0; c < 3; c++) out[(Math.floor(y / cell) * columns + Math.floor(x / cell)) * 3 + c] += picture[(y * w * scale + x) * 4 + c] / cell ** 2;
        }
      }
      return out;
    };
    const apart = (a: Float64Array, b: Float64Array) => Math.sqrt(a.reduce((sum, n, i) => sum + (n - b[i]) ** 2, 0) / a.length);
    const [small, double, large] = [1, 2, 10].map(smear);
    expect(apart(small, double)).toBeLessThan(2);
    expect(apart(small, large)).toBeLessThan(2);
    expect(apart(small, smear(1))).toBe(0);
  });

  it.each([[40, 4], [60, 4], [100, 4], [200, 9]])('grows ever fainter where it takes an edge along that lay under the rear of a tip of %i px', (size, most) => {
    for (const softness of [0, 0.5]) {
      const tiles = tilesOf(900, 256, x => (x < 200 ? WHITE : [16, 16, 16, 255]));
      smudge(tiles, [[200 + size * 0.3, 128], [500, 128], [860, 128]], { size, softness, strength: 0.9 });
      const green = (x: number) => tiles.tile(x >> 8, 0).pixels[(128 * 256 + (x & 255)) * 4 + 1] / 257;
      let risen = 0, least = green(200);
      for (let x = 201; x < 700; x++) {
        least = Math.min(least, green(x));
        risen = Math.max(risen, green(x) - least);
      }
      expect(green(200 + size)).toBeGreaterThan(30);
      expect(risen).toBeLessThan(most);
    }
  });

  it.each([[128, 0.5], [300, 0.8]])('shows no bands as far apart as its dabs come, with a tip of %i px', (size, strength) => {
    const tiles = tilesOf(1024, 256, x => (x % 60 < 50 ? RED : WHITE)), apart = size / 32;
    smudge(tiles, [[160, 128], [500, 128], [860, 128]], { size, strength });
    // How much of a wave of that length there is in a row of the smear (with even steps 10 levels and 3).
    const n = Math.round(Math.floor(500 / apart) * apart);
    let sine = 0, cosine = 0;
    for (let i = 0; i < n; i++) {
      const x = 250 + i, at = 2 * Math.PI * i / apart, green = tiles.tile(x >> 8, 0).pixels[(100 * 256 + (x & 255)) * 4 + 1] / 257;
      const part = (1 - Math.cos(2 * Math.PI * i / n)) * green * 2 / n;
      sine += part * Math.sin(at);
      cosine += part * Math.cos(at);
    }
    expect(Math.hypot(sine, cosine)).toBeLessThan(1);
  });

  it('brings no colour to a see-through edge that was not there', () => {
    const tiles = tilesOf(260, 120, (x, y) => (x < 90 && y > 20 ? RED : CLEAR));
    smudge(tiles, across, { strength: 0.8 });
    const picture = pictureOf(tiles);
    let faint = 0;
    for (let i = 0; i < picture.length; i += 4) {
      const alpha = picture[i + 3];
      if (alpha === 0) expect([...picture.subarray(i, i + 3)]).toEqual([0, 0, 0]);
      else {
        if (alpha < 255) faint++;
        for (let c = 0; c < 3; c++) if (Math.abs(picture[i + c] - RED[c]) > 1 + 130 / alpha) throw new Error(`${picture.subarray(i, i + 4)} at ${i / 4}`);
      }
    }
    expect(faint).toBeGreaterThan(1000);
  });

  it('changes nothing by a press without a drag, but for a finger with paint on it', () => {
    const tiles = tilesOf(200, 120, busy);
    const { engine } = smudge(tiles, [[80, 60]]);
    expect(tiles.changes()).toEqual([]);
    // (It has been there all the same.)
    expect(engine.getDirtyBounds()).toEqual({ x: 60, y: 40, w: 40, h: 40 });
    smudge(tiles, [[80, 60]], { finger: '#00ff00' });
    const at = (px: number, py: number) => [...pictureOf(tiles).subarray((py * 200 + px) * 4, (py * 200 + px) * 4 + 4)];
    expect([at(80, 60), at(75, 55)]).toEqual([[0, 255, 0, 255], [0, 255, 0, 255]]);
    expect([at(80, 39), at(101, 60)]).toEqual([busy(80, 39), busy(101, 60)]);
  });

  it('pulls a colour along from a finger that begins with it, until that runs out', () => {
    const tiles = tilesOf(400, 120, () => WHITE);
    smudge(tiles, [[40, 60], [200, 60], [360, 60]], { finger: '#0000ff', size: 24 });
    const picture = pictureOf(tiles), blue = [40, 60, 100, 340].map(x => 255 - picture[(60 * 400 + x) * 4]);
    expect(blue[0]).toBeGreaterThan(200);
    expect(blue[1]).toBeGreaterThan(blue[2]);
    expect(blue[3]).toBe(0);
  });

  it('goes on beyond the page with its outermost pixels', () => {
    const tiles = tilesOf(200, 100, x => (x < 30 ? RED : WHITE));
    smudge(tiles, [[-12, 50], [40, 50], [120, 50]], { size: 40, strength: 1 });
    const picture = pictureOf(tiles);
    // At full strength the red that the left half of the tip has taken from beyond the edge comes along.
    expect([...picture.subarray((50 * 200 + 119) * 4, (50 * 200 + 120) * 4)]).toEqual(RED);
  });

  it('keeps the coverage of a layer whose alpha is locked, and moves its colours', () => {
    const tiles = tilesOf(260, 120, busy), before = pictureOf(tiles);
    smudge(tiles, across, { alphaLocked: true, size: 50 });
    const after = pictureOf(tiles);
    let moved = 0;
    for (let i = 0; i < before.length; i += 4) {
      if (after[i + 3] !== before[i + 3]) throw new Error(`alpha ${before[i + 3]} became ${after[i + 3]}`);
      if (after[i] !== before[i]) moved++;
    }
    expect(moved).toBeGreaterThan(2000);
  });

  it('lays only what is selected, picks up from anywhere, and changes the more the more is selected', () => {
    const soft = new Uint8Array(MASK_TILE_BYTES);
    for (let y = 0; y < 120; y++) for (let x = 100; x < 200; x++) soft[y * 256 + x] = Math.min(255, (x - 100) * 5);
    const mask = Mask.tiles(260, 120, [soft, 0]), at: Picture = x => (x < 95 ? RED : WHITE);
    const tiles = tilesOf(260, 120, at), before = pictureOf(tiles), { surface } = smudge(tiles, across, { mask, strength: 0.9 });
    const after = pictureOf(tiles, mask), i = (x: number, y: number) => (y * 260 + x) * 4;
    for (let y = 0; y < 120; y++) for (let x = 0; x < 260; x++) if (mask.at(x, y) === 0) expect(after[i(x, y) + 1]).toBe(before[i(x, y) + 1]);
    // The red lies outside, so it was picked up there.
    expect(after[i(155, 60) + 1]).toBeLessThan(150);
    expect(surface.landed).toBe(true);
    // Halfway in there is half of what the smear itself has there.
    const full = pictureOf(tiles), x = 125, covered = mask.at(x, 60) / 255;
    expect(255 - after[i(x, 60) + 1]).toBeCloseTo((255 - full[i(x, 60) + 1]) * covered, -0.3);

    const missed = smudge(tilesOf(260, 120, at), [[30, 60], [60, 60]], { mask });
    expect(missed.surface.landed).toBe(false);
    // Nothing was to be laid there.
    expect(smudge(tilesOf(260, 120, at), [[30, 60]], { mask }).surface.landed).toBeNull();
  });

  it('picks up from what is seen and lays it on an empty layer', () => {
    const seen = tilesOf(260, 120, x => (x < 90 ? RED : WHITE)), tiles = tilesOf(260, 120, () => CLEAR), alone = tilesOf(260, 120, x => (x < 90 ? RED : WHITE));
    smudge(tiles, across, { seen, strength: 0.8 });
    smudge(alone, across, { strength: 0.8 });
    const layer = pictureOf(tiles), over = new Uint8ClampedArray(layer.length);
    let laid = 0;
    for (let i = 0; i < layer.length; i += 4) {
      const base = i / 4 % 260 < 90 ? RED : WHITE;
      if (layer[i + 3]) laid++;
      for (let c = 0; c < 4; c++) over[i + c] = c === 3 ? 255 : layer[i + c] * layer[i + 3] / 255 + base[c] * (1 - layer[i + 3] / 255);
    }
    expect(laid).toBeGreaterThan(3000);
    // It looks as if the drawing itself had been smudged.
    expect(mostApart(over, pictureOf(alone))).toBeLessThan(3);
    expect(mostApart(pictureOf(seen), pictureOf(alone))).toBeLessThan(2);
  });

  it('starts from what is there again where a pen was lifted on the way', () => {
    const at: Picture = x => (x < 100 ? RED : WHITE);
    const tiles = tilesOf(400, 120, at), engine = new StampStrokeEngine();
    engine.begin(smudgeBrush(40, 0.5, ROUND), '#000000', false, 400, 120, { surface: new SmudgeSurface(tiles, { size: 40, strength: 1, tip: roundTip(40, 0.5) }) });
    for (const [x, pressure] of [[40, 1], [60, 1], [70, 0], [240, 1], [340, 1]]) engine.stroke(x, 60, pressure, undefined, x);
    engine.commit(null as never);
    expect(tiles.changes()).toEqual([]);
  });
});

describe('the tip of what smudges', () => {
  it.each([[2, 0], [7, 0.2], [40, 0], [41, 0.5], [40, 1], [301, 0.01]])('is round and even at %i px and a softness of %f', (size, softness) => {
    const { side, of } = roundTip(size, softness).cover({ a: 1, b: 0, c: 0, d: 1 }), r = size / 2;
    expect(side % 2).toBe(0);
    let area = 0;
    for (let y = 0; y < side; y++) {
      for (let x = 0; x < side; x++) {
        const covered = of[y * side + x];
        area += covered;
        if (covered !== of[y * side + side - 1 - x] || covered !== of[(side - 1 - y) * side + x] || covered !== of[x * side + y]) throw new Error('uneven');
        const at = Math.hypot(x + 0.5 - side / 2, y + 0.5 - side / 2);
        if (at > r + 0.5) expect(covered).toBe(0);
        if (at < r * (1 - softness) - 0.5) expect(covered).toBe(1);
      }
    }
    if (softness === 0) expect(Math.abs(area - Math.PI * r * r)).toBeLessThan(Math.max(0.5, 0.12 * size));
  });

  it('is that of a brush, whose copies are its mirror images to the pixel', () => {
    installPixelCanvas({ matrices: true });
    const tip = brushTip({ ...getDefaultTipDescriptor('chisel'), angle: 0, aspect: 4 }, 40, 0);
    expect(tip.round).toBe(false);
    const own = tip.cover({ a: 1, b: 0, c: 0, d: 1 });
    const rows = (of: Float32Array) => Array.from({ length: own.side }, (_, y) => of.subarray(y * own.side, (y + 1) * own.side).some(n => n > 0)).filter(Boolean).length;
    expect(rows(own.of)).toBeLessThan(16);
    const tiles = tilesOf(200, 160, busy);
    smudge(tiles, [[30, 40], [60, 50], [90, 70]], { tip, symmetry: { mode: 'horizontal' } });
    expect(brushTip({ ...getDefaultTipDescriptor('image'), imageId: 'gone' }, 40, 0).round).toBe(true);
  });
});

describe('smudging in symmetry', () => {
  /** A drawing that is its own image under all of the kaleidoscope's transforms, as far as pixels are. */
  const even: Picture = (x, y) => {
    const u = Math.abs(x + 0.5 - 150), v = Math.abs(y + 0.5 - 150), near = Math.min(u, v), far = Math.max(u, v);
    return far % 30 < 6 ? [0, 0, 0, 255] : near < 20 ? RED : near + far < 120 ? [20, 90, 200, 120] : WHITE;
  };
  const modes: [string, Partial<SymmetrySettings>, ((x: number, y: number) => Point)[]][] = [
    ['left and right', { mode: 'horizontal' }, [(x, y) => [299 - x, y]]],
    ['up and down', { mode: 'vertical' }, [(x, y) => [x, 299 - y]]],
    ['four ways', { mode: 'four' }, [(x, y) => [299 - x, y], (x, y) => [x, 299 - y], (x, y) => [299 - x, 299 - y]]],
    ['as a kaleidoscope of four mirrored slices', { mode: 'kaleidoscope', slices: 4 }, [(x, y) => [299 - x, y], (x, y) => [299 - y, x], (x, y) => [y, x], (x, y) => [299 - y, 299 - x]]],
    ['as one of four slices', { mode: 'kaleidoscope', slices: 4, mirrorSlices: false }, [(x, y) => [299 - y, x], (x, y) => [299 - x, 299 - y], (x, y) => [y, 299 - x]]],
    ['as one of six mirrored slices', { mode: 'kaleidoscope', slices: 6 }, [(x, y) => [299 - x, y], (x, y) => [299 - x, 299 - y]]],
  ];
  // Over the axis, along it, through the centre and away from it again.
  const way: Point[] = [[130.3, 100.7], [160.2, 120], [150, 150], [141.6, 170.4], [90, 200], [60, 170]];

  it.each(modes)('%s all sides are alike to a level', (_, symmetry, images) => {
    for (const softness of [0, 0.5]) {
      const tiles = tilesOf(300, 300, even);
      smudge(tiles, way, { symmetry, softness, size: 50, strength: 0.8 });
      const picture = pictureOf(tiles);
      expect(tiles.changes().length).toBeGreaterThan(0);
      for (const image of images) {
        const other = new Uint8ClampedArray(picture.length);
        for (let y = 0; y < 300; y++) {
          for (let x = 0; x < 300; x++) {
            const [u, v] = image(x, y);
            other.set(picture.subarray((v * 300 + u) * 4, (v * 300 + u) * 4 + 4), (y * 300 + x) * 4);
          }
        }
        expect(mostApart(picture, other)).toBeLessThanOrEqual(1);
      }
    }
  });

  it('a stroke along the axis is what it is without', () => {
    const along: Point[] = [[150, 40], [150, 130], [150, 260]];
    const [plain, mirrored] = [undefined, { mode: 'horizontal' } as const].map(symmetry => {
      const tiles = tilesOf(300, 300, busy);
      smudge(tiles, along, { symmetry, size: 60 });
      return pictureOf(tiles);
    });
    expect(mirrored).toEqual(plain);
  });

  it('takes a centre anywhere, and copies that never come onto the page', () => {
    const tiles = tilesOf(300, 200, busy), alone = tilesOf(300, 200, busy);
    smudge(tiles, across, { symmetry: { mode: 'horizontal', centre: { x: 296.3, y: 20 } } });
    smudge(alone, across);
    const picture = pictureOf(tiles), own = pictureOf(alone);
    for (let y = 0; y < 200; y++) expect(picture.subarray(y * 1200, y * 1200 + 4 * 230)).toEqual(own.subarray(y * 1200, y * 1200 + 4 * 230));
    // Odd sides: a quarter turn has no pixel in the middle to turn about in both, but goes on without a gap.
    const odd = tilesOf(301, 200, () => WHITE);
    smudge(odd, [[60, 60], [150, 100], [200, 120]], { finger: '#ff0000', strength: 1, symmetry: { mode: 'kaleidoscope', slices: 8 } });
    expect(odd.changes().length).toBeGreaterThan(0);
  });
});

describe('a stroke that smudges, in the engine', () => {
  const many: Point[] = [[40, 60], [80, 66], [130, 58], [200, 64], [210, 90], [120, 100], [50, 80]];
  const symmetry = { mode: 'four' } as const;

  it('is to the byte the same laid at once, bit by bit, or as it comes, on a machine that keeps up', () => {
    vi.spyOn(SmudgeSurface.prototype, 'paced').mockImplementation(() => {});
    const laid = [
      undefined,
      (engine: StampStrokeEngine) => {
        engine.endPath();
        let looks = 0;
        // (No time at all: it stops as soon as it can.)
        while (engine.layWaiting(0)) looks++;
        expect(looks).toBeGreaterThan(100);
      },
    ].map(lay => {
      const tiles = tilesOf(260, 120, busy);
      smudge(tiles, many, { symmetry, lay });
      return pictureOf(tiles);
    });
    const tiles = tilesOf(260, 120, busy), engine = new StampStrokeEngine();
    engine.begin(smudgeBrush(40, 0.5, ROUND), '#000000', false, 260, 120, {
      surface: new SmudgeSurface(tiles, { size: 40, strength: 0.5, tip: roundTip(40, 0.5) }), symmetry: symmetryTransforms({ ...NO_SYMMETRY, ...symmetry }, 260, 120),
    });
    for (const [i, [x, y]] of many.entries()) {
      engine.stroke(x, y, 1, undefined, i * 10);
      engine.layWaiting(0);
    }
    engine.commit(null as never);
    expect(laid[1]).toEqual(laid[0]);
    expect(pictureOf(tiles)).toEqual(laid[0]);
  });

  it('lays its steps in fewer parts for as long as the hand is quicker than the machine', () => {
    let clock = 0;
    // Every look at the time comes a millisecond after the last, and there is one after each piece of a step.
    vi.spyOn(performance, 'now').mockImplementation(() => clock++);
    const tiles = tilesOf(1200, 300, busy), engine = new StampStrokeEngine(), size = 160;
    const surface = new SmudgeSurface(tiles, { size, strength: 0.5, tip: roundTip(size, 0.5) }), pieces: number[] = [], lay = surface.lay.bind(surface);
    vi.spyOn(surface, 'lay').mockImplementation(function* (...given) {
      let n = 0;
      for (const _ of lay(...given)) {
        n++;
        yield;
      }
      pieces.push(n);
    });
    engine.begin(smudgeBrush(size, 0.5, ROUND), '#000000', false, 1200, 300, { surface });
    /** What a step takes in the mean as the pointer goes on by `dabs` a frame. */
    let x = 100, frames = 0;
    const go = (dabs: number, until: number) => {
      pieces.length = 0;
      let isLeft = false;
      for (; x < until; frames++) {
        engine.stroke(x += dabs * size / 32, 150, 1, undefined, frames * 16);
        isLeft = engine.layWaiting(40);
      }
      return { isLeft, each: pieces.slice(-10).reduce((sum, n) => sum + n, 0) / 10 };
    };
    // One dab a frame has all of its parts. Of 13 with those or half of them most would be left each time.
    expect(go(1, 250)).toEqual({ isLeft: false, each: 9 });
    expect(go(13, 900)).toEqual({ isLeft: false, each: 1 });
    // Once the hand is slow again it is as it was.
    expect(go(1, 1100)).toEqual({ isLeft: false, each: 9 });
  });

  it('is the same in one part, whether the tip takes as it lays or before', () => {
    const covered = Mask.tiles(520, 120, [255, 255, 0]), [alone, under] = [null, covered].map(mask => {
      const tiles = tilesOf(520, 120, busy), surface = new SmudgeSurface(tiles, { size: 90, strength: 0.6, tip: roundTip(90, 0.5), mask }), engine = new StampStrokeEngine();
      for (let i = 0; i < 3; i++) surface.paced(Infinity);
      engine.begin(smudgeBrush(90, 0.5, ROUND), '#000000', false, 520, 120, { surface });
      for (const [i, [x, y]] of many.entries()) engine.stroke(x, y, 1, undefined, i * 10);
      engine.commit(null as never);
      return pictureOf(tiles);
    });
    expect(alone).toEqual(under);
    expect(alone).not.toEqual(pictureOf(tilesOf(520, 120, busy)));
  });

  it('says where it was laid, on the way from dab to dab too', () => {
    const tiles = tilesOf(700, 400, busy), engine = new StampStrokeEngine();
    const surface = new SmudgeSurface(tiles, { size: 150, strength: 0.6, tip: roundTip(150, 0) });
    engine.begin(smudgeBrush(150, 0, ROUND), '#000000', false, 700, 400, { surface });
    for (const [i, [x, y]] of ([[120, 120], [300, 200], [420, 330]] as Point[]).entries()) engine.stroke(x, y, 1, undefined, i * 10);
    let before = pictureOf(tiles), steps = 0;
    const lay = surface.lay.bind(surface);
    // Each dab in one go, so that `layWaiting(0)` is one of them.
    vi.spyOn(surface, 'lay').mockImplementation(function* (...given) { for (const _ of lay(...given)); });
    for (let isLeft = true; isLeft; steps++) {
      isLeft = engine.layWaiting(0);
      const now = pictureOf(tiles), box = engine.takePreviewDelta();
      let outside = 0;
      for (let i = 0; i < now.length; i += 4) {
        const x = i / 4 % 700, y = Math.floor(i / 2800);
        if (box && x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h) continue;
        for (let c = 0; c < 4; c++) if (now[i + c] !== before[i + c]) outside++;
      }
      expect(outside).toBe(0);
      before = now;
    }
    expect(steps).toBeGreaterThan(30);
  });

  it('waits to be laid, and counts for what is laid of it alone', () => {
    const tiles = tilesOf(260, 120, busy), engine = new StampStrokeEngine(), trace = new StrokeTrace(1, 1);
    engine.begin(smudgeBrush(40, 0.5, ROUND), '#000000', false, 260, 120, {
      surface: new SmudgeSurface(tiles, { size: 40, strength: 0.5, tip: roundTip(40, 0.5) }), trace,
    });
    for (const [i, [x, y]] of many.entries()) engine.stroke(x, y, 1, undefined, 100 + i * 10);
    expect(engine.getDirtyBounds()).toBeNull();
    expect(engine.getStrokePreview()).toBeNull();
    expect(tiles.changes()).toEqual([]);
    for (let i = 0; i < 12; i++) engine.layWaiting(0);
    const box = engine.getDirtyBounds()!;
    expect(box.x + box.w).toBeLessThan(90);
    expect(engine.takePreviewDelta()).toEqual(box);
    // Given up where it is: what is laid stays, to the end of the dab it is at.
    engine.endPath();
    engine.dropWaiting();
    expect(engine.layWaiting()).toBe(false);
    expect(engine.getDirtyBounds()!.x + engine.getDirtyBounds()!.w).toBeLessThan(90);
    expect(engine.commit(null as never)).toBe(true);
    expect(engine.commit(null as never)).toBe(false);
    expect(tiles.changes().length).toBe(1);
    const path = trace.end()!;
    expect(path.x[0]).toBe(40);
    expect(Math.max(...path.x)).toBeLessThan(60);
  });

  it('gives its way with the time of each sample, whenever its dabs are laid', () => {
    const trace = new StrokeTrace(1, 1);
    smudge(tilesOf(400, 120, busy), [[40, 60], [120, 60], [200, 60], [280, 60]], { options: { trace } });
    const path = trace.end()!;
    expect(path.solid).toBe(50);
    expect(Math.max(...path.time)).toBeGreaterThanOrEqual(28);
    expect([...path.reach].every(r => r === 20)).toBe(true);
    expect(path.x[path.x.length - 1]).toBeCloseTo(280, -0.5);
  });

  it('leaves nothing for the brush stroke after it, nor of the one before', () => {
    installPixelCanvas({ matrices: true });
    const engine = new StampStrokeEngine(), brush = makeBrush({ size: 20, tip: { shape: 'flat', aspect: 1, orientation: 'fixed' } });
    const stroke = (points: Point[]) => {
      const canvas = document.createElement('canvas');
      canvas.width = 200;
      canvas.height = 120;
      const layer = canvas.getContext('2d')!;
      engine.begin(brush, '#ff0000', false, 200, 120);
      for (const [x, y] of points) engine.stroke(x, y, 1);
      engine.commit(layer);
      return layer.getImageData(0, 0, 200, 120).data;
    };
    stroke([[30, 30], [160, 30]]);
    const surface = new SmudgeSurface(tilesOf(200, 120, busy), { size: 40, strength: 0.5, tip: roundTip(40, 0.5) });
    engine.begin(smudgeBrush(40, 0.5, ROUND), '#000000', false, 200, 120, { surface });
    engine.stroke(100, 90, 1);
    engine.stroke(120, 90, 1);
    engine.cancel();
    const after = stroke([[30, 90], [60, 90]]);
    const row = (y: number) => after.subarray(y * 800, (y + 1) * 800).some(n => n > 0);
    expect([row(30), row(90)]).toEqual([false, true]);
  });
});
