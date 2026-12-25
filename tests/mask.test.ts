import { describe, expect, it } from 'vitest';
import { MASK_TILE, MASK_TILE_BYTES, Mask, greyMask, tilesAlong } from '../src/engine/mask.ts';
import {
  areaInside, combine, ellipsePoints, fromAlpha, fromImageAt, grow, growKernel, invert, mapNeighbourhood, matching, multiply, rasterise,
  runToEnd, shrink, smoothOutward, soften, softenKernel, transformMask, translate, type PixelSource,
} from '../src/engine/mask-ops.ts';
import { transformedSize, flipImageData, placeImageData, rotateImageData, scaleImageDataPixelated, type DocumentTransform } from '../src/utils/document-transform.ts';
import type { PixelRect } from '../src/utils/image-diff.ts';

/** A mask with `value(x, y)` for each pixel. Bytes of its tiles beyond the document are junk, which nothing may read. */
function maskOf(width: number, height: number, value: (x: number, y: number) => number): Mask {
  const cols = tilesAlong(width);
  return Mask.tiles(width, height, Array.from({ length: cols * tilesAlong(height) }, (_, i) => {
    const left = (i % cols) * MASK_TILE, top = Math.floor(i / cols) * MASK_TILE;
    const tile = new Uint8Array(MASK_TILE_BYTES).fill(77);
    for (let y = top; y < Math.min(height, top + MASK_TILE); y++) {
      for (let x = left; x < Math.min(width, left + MASK_TILE); x++) tile[(y - top) * MASK_TILE + x - left] = value(x, y);
    }
    return tile;
  }));
}

const all = (mask: Mask) => mask.read(0, 0, mask.width, mask.height);
/** expect().toEqual on arrays this long takes seconds; this says where they differ. */
function expectSame(got: ArrayLike<number>, want: ArrayLike<number>, within = 0) {
  expect(got.length).toBe(want.length);
  let worst = 0, at = -1;
  for (let i = 0; i < got.length; i++) {
    const d = Math.abs(got[i] - want[i]);
    if (d > worst) { worst = d; at = i; }
  }
  if (worst > within) throw new Error(`${got[at]} instead of ${want[at]} at ${at}`);
}

function randomly(seed: number) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
}

/** Soft blobs and hard specks, some of them across tiles and along the document's edges. */
function blobs(width: number, height: number, seed = 5): Mask {
  const next = randomly(seed);
  const at = Array.from({ length: 6 }, () => ({ x: next() * width, y: next() * height, r: 10 + next() * 40, soft: 1 + next() * 20 }));
  const specks = new Set(Array.from({ length: 20 }, () => Math.floor(next() * width * height)));
  return maskOf(width, height, (x, y) => specks.has(y * width + x) ? 255
    : Math.max(...at.map(b => Math.max(0, Math.min(255, Math.round(255 * (b.r - Math.hypot(x - b.x, y - b.y)) / b.soft))))));
}

function factsByHand(mask: Mask) {
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1, peak = 0, whole = 0;
  all(mask).forEach((v, i) => {
    if (!v) return;
    const x = i % mask.width, y = Math.floor(i / mask.width);
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    peak = Math.max(peak, v);
    if (v === 255) whole++;
  });
  const bounds = peak ? { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 } : null;
  return { bounds, solid: !!bounds && whole === bounds.w * bounds.h, everything: whole === mask.width * mask.height };
}
const facts = ({ bounds, solid, everything }: Mask) => ({ bounds, solid, everything });

describe('Mask', () => {
  it('keeps tiles that are all 0 or all 255 on the document as that number', () => {
    const mask = maskOf(300, 300, x => (x >= 256 ? 255 : 0));
    expect(mask.tiles).toEqual([0, 255, 0, 255]);
    expect(mask.bytes).toBe(0);
    expect(facts(mask)).toEqual({ bounds: { x: 256, y: 0, w: 44, h: 300 }, solid: true, everything: false });
  });

  it('judges an array by the part of it that is on the document, wherever it stands', () => {
    const tile = new Uint8Array(MASK_TILE_BYTES);
    for (let y = 0; y < MASK_TILE; y++) tile.fill(255, y * MASK_TILE, y * MASK_TILE + 44);
    const narrow = Mask.tiles(300, 256, [0, tile]), wide = Mask.tiles(512, 256, [0, tile]), again = Mask.tiles(300, 256, [tile, tile]);
    expect(narrow.tiles).toEqual([0, 255]);
    expect(wide.tiles[1]).toBe(tile);
    expect(facts(wide)).toEqual({ bounds: { x: 256, y: 0, w: 44, h: 256 }, solid: true, everything: false });
    expect(again.tiles[0]).toBe(tile);
    expect(facts(again)).toEqual({ bounds: { x: 0, y: 0, w: 300, h: 256 }, solid: false, everything: false });
  });

  it('refuses a wrong number of tiles', () => {
    expect(() => Mask.tiles(300, 300, [0, 0, 0])).toThrow(RangeError);
  });

  it('knows its bounds and whether it is a rectangle or everything, as counted by hand', () => {
    const { width, height } = { width: 530, height: 300 };
    const some: Mask[] = [
      blobs(width, height),
      maskOf(width, height, () => 0),
      maskOf(width, height, () => 255),
      maskOf(width, height, () => 254),
      maskOf(width, height, (x, y) => (x === 256 && y === 255 ? 1 : 0)),
      maskOf(width, height, (x, y) => (x === 529 && y === 299 ? 255 : 0)),
      // A rectangle over four tiles, the same with a pixel missing in the middle, at a corner, or one short in one tile only.
      ...[() => true, (x: number, y: number) => x !== 256 || y !== 256, (x: number, y: number) => x !== 200 || y !== 180,
        (x: number, y: number) => x !== 299 || y < 256].map(keep =>
        maskOf(width, height, (x, y) => (x >= 200 && x < 300 && y >= 180 && y < 290 && keep(x, y) ? 255 : 0))),
      // Two full tiles with an empty one between.
      maskOf(768, 256, x => (x < 256 || x >= 512 ? 255 : 0)),
    ];
    for (const mask of some) {
      expect(facts(mask)).toEqual(factsByHand(mask));
      // Where it doesn't cover all, as its opposite would say.
      expect(mask.hiddenBounds()).toEqual(invert(mask).bounds);
    }
  });

  it.each([[255, 128], [128, 128], [127, 64], [100, 50], [1, 1], [0, 128]])('with a peak of %i counts pixels from %i as inside', (peak, level) => {
    expect(maskOf(300, 20, (x, y) => (x === 280 && y === 3 ? peak : Math.min(peak, 1))).level).toBe(level);
  });

  it('makes a rectangle, cut off at the document\'s edges, whose like tiles share an array', () => {
    for (const rect of [{ x: 10, y: 20, w: 900, h: 800 }, { x: -50, y: 250, w: 2000, h: 12 }, { x: 256, y: 256, w: 256, h: 300 }, { x: 990, y: -5, w: 40, h: 2000 }, { x: 3, y: 3, w: 0, h: 9 }]) {
      const mask = Mask.rect(1000, 900, rect);
      expectSame(all(mask), Uint8Array.from({ length: 1000 * 900 }, (_, i) => {
        const x = i % 1000, y = Math.floor(i / 1000);
        return x >= rect.x && x < rect.x + rect.w && y >= rect.y && y < rect.y + rect.h ? 255 : 0;
      }));
      expect(facts(mask)).toEqual(factsByHand(mask));
    }
    const large = Mask.rect(4096, 4096, { x: 100, y: 100, w: 3800, h: 3900 });
    expect(large.tiles.filter(tile => typeof tile !== 'number').length).toBe(60);
    expect(large.bytes).toBe(8 * MASK_TILE_BYTES);
    expect(Mask.rect(700, 500, { x: 0, y: 0, w: 700, h: 500 }).everything).toBe(true);
  });

  it('reads single pixels and regions, 0 outside the document', () => {
    const mask = blobs(530, 300);
    const bytes = all(mask);
    for (const [x, y] of [[0, 0], [255, 255], [256, 256], [529, 299], [300, 17]]) expect(mask.at(x + 0.6, y + 0.4)).toBe(bytes[y * 530 + x]);
    for (const [x, y] of [[-0.2, 5], [530, 5], [5, 300], [5, -1]]) expect(mask.at(x, y)).toBe(0);
    const [x, y, w, h] = [-20, 200, 590, 130];
    expectSame(mask.read(x, y, w, h), Uint8Array.from({ length: w * h }, (_, i) => mask.at(x + (i % w), y + Math.floor(i / w))));
    expectSame(mask.read(600, 10, 5, 5), new Uint8Array(25));
  });

  it('says whether a region holds any coverage', () => {
    const mask = maskOf(700, 700, (x, y) => (x === 300 && y === 400 ? 1 : x >= 512 && x < 600 && y >= 512 ? 255 : 0));
    const touches = (x: number, y: number, w: number, h: number) => mask.touches({ x, y, w, h });
    expect(touches(300, 400, 1, 1)).toBe(true);
    expect(touches(300.4, 400.4, 0.2, 0.2)).toBe(true);
    expect(touches(0, 0, 300, 700)).toBe(false);
    expect(touches(301, 300, 200, 200)).toBe(false);
    expect(touches(500, 500, 13, 13)).toBe(true);
    expect(touches(600, 0, 100, 700)).toBe(false);
    expect(touches(-100, -100, 1000, 1000)).toBe(true);
    expect(touches(700, 700, 50, 50)).toBe(false);
    expect(Mask.rect(700, 700, { x: 5, y: 5, w: 2, h: 2 }).touches({ x: 6, y: 6, w: 9, h: 9 })).toBe(true);
    expect(maskOf(20, 20, () => 0).touches({ x: 0, y: 0, w: 20, h: 20 })).toBe(false);
  });
});

describe('greyMask', () => {
  it.each([[300, 520], [257, 1], [40, 30], [256, 256]])('holds the greys of %i × %i pixels as coverage', (w, h) => {
    const greys = Uint8Array.from({ length: w * h }, (_, i) => (i * 31 + (i >> 8)) % 256);
    const mask = greyMask(greys, w, h);
    expect([mask.width, mask.height]).toEqual([w, h]);
    expect(mask.read(0, 0, w, h)).toEqual(greys);
  });
});

describe('combining masks', () => {
  const values = [0, 1, 100, 128, 254, 255];
  const n = values.length;
  // Every value of one against every one of the other, side by side; the rest of both is empty, and full.
  const pair = (rest: [number, number]) => [
    maskOf(300, 300, (x, y) => (x < n && y < n ? values[x] : rest[0])),
    maskOf(300, 300, (x, y) => (x < n && y < n ? values[y] : rest[1])),
  ];

  it.each([
    ['add', (a: number, b: number) => Math.max(a, b)],
    ['subtract', (a: number, b: number) => Math.min(a, 255 - b)],
    ['intersect', (a: number, b: number) => Math.min(a, b)],
  ] as const)('%s', (how, want) => {
    for (const rest of [[0, 0], [0, 255], [255, 0], [255, 255]] as [number, number][]) {
      const [a, b] = pair(rest);
      const once = combine(a, b, how);
      const from = all(a), and = all(b);
      expectSame(all(once), from.map((v, i) => want(v, and[i])));
      expect(facts(once)).toEqual(factsByHand(once));
      // Again changes nothing, and says so.
      expect(combine(once, b, how)).toBe(once);
    }
  });

  it('agrees with invert', () => {
    const a = blobs(300, 300, 1), b = blobs(300, 300, 2);
    expectSame(all(combine(a, b, 'subtract')), all(combine(a, invert(b), 'intersect')));
    expectSame(all(combine(a, b, 'add')), all(invert(combine(invert(a), invert(b), 'intersect'))));
  });

  it('refuses masks of different sizes', () => {
    expect(() => combine(blobs(300, 300), blobs(300, 200), 'add')).toThrow(RangeError);
    expect(() => multiply(blobs(300, 300), blobs(300, 200))).toThrow(RangeError);
  });

  it('multiplies, sharing the tiles that one leaves as the other has them', () => {
    for (const rest of [[0, 0], [0, 255], [255, 0], [255, 255], [90, 200]] as [number, number][]) {
      const [a, b] = pair(rest), once = multiply(a, b), and = all(b);
      expectSame(all(once), Array.from(all(a), (v, i) => Math.round(v * and[i] / 255)));
      expect(facts(once)).toEqual(factsByHand(once));
    }
    const soft = maskOf(600, 300, (x, y) => (x + y) % 200), part = Mask.rect(600, 300, { x: 0, y: 0, w: 512, h: 256 });
    expect(multiply(soft, part).tiles.map((tile, i) => tile === soft.tiles[i])).toEqual([true, true, false, false, false, false]);
    expect(multiply(part, soft).tiles).toEqual(multiply(soft, part).tiles);
  });

  it('shares the tiles a small area leaves alone, and doesn\'t read them again', () => {
    const large = maskOf(1000, 1000, (x, y) => (x + y) % 200);
    const small = Mask.rect(1000, 1000, { x: 600, y: 600, w: 50, h: 50 });
    const both = combine(large, small, 'add');
    const touched = 2 * 4 + 2;
    both.tiles.forEach((tile, i) => expect(tile === large.tiles[i], `tile ${i}`).toBe(i !== touched));
    // Nothing writes to a mask's tiles. Here it is done to see that what is known of them is not found out anew.
    for (const tile of large.tiles) (tile as Uint8Array).fill(0);
    const again = combine(large, small, 'add');
    expect(again.bounds).toEqual({ x: 0, y: 0, w: 1000, h: 1000 });
    expect(again.level).toBe(128);
  });

  it('inverts: twice is the mask as it was, and tiles that shared an array still do', () => {
    const mask = blobs(300, 300);
    expectSame(all(invert(mask)), all(mask).map(v => 255 - v));
    expectSame(all(invert(invert(mask))), all(mask));
    expect(invert(maskOf(300, 300, () => 255)).bounds).toBeNull();
    const rect = Mask.rect(4096, 4096, { x: 100, y: 100, w: 3800, h: 3900 });
    expect(invert(rect).bytes).toBe(rect.bytes);
  });
});

describe('moving a mask', () => {
  it('translates by whole pixels, exactly, and cuts off at the document\'s edge', () => {
    const mask = blobs(530, 300);
    for (const [dx, dy] of [[1, 0], [-37, 91], [256, -256], [-529, 299], [600, 0]]) {
      const moved = translate(mask, dx, dy);
      expectSame(all(moved), mask.read(-dx, -dy, 530, 300));
      expect(facts(moved)).toEqual(factsByHand(moved));
    }
    expect(translate(mask, 0, 0)).toBe(mask);
  });

  it('comes back as it was while it stays on the document', () => {
    const inside = combine(blobs(530, 300), Mask.rect(530, 300, { x: 60, y: 60, w: 400, h: 180 }), 'intersect');
    expectSame(all(translate(translate(inside, 60, -55), -60, 55)), all(inside));
  });

  const changes: [string, DocumentTransform, (image: ImageData) => ImageData][] = [
    ['clockwise', { type: 'rotate', clockwise: true }, d => rotateImageData(d, true)],
    ['counter-clockwise', { type: 'rotate', clockwise: false }, d => rotateImageData(d, false)],
    ['flipped left to right', { type: 'flip', axis: 'horizontal' }, d => flipImageData(d, 'horizontal')],
    ['flipped top to bottom', { type: 'flip', axis: 'vertical' }, d => flipImageData(d, 'vertical')],
    ['on a larger canvas', { type: 'canvas', width: 800, height: 600, x: 130, y: 7, fill: 'white' }, d => placeImageData(d, 800, 600, 130, 7, 'transparent')],
    ['cropped', { type: 'canvas', width: 290, height: 100, x: -200, y: -140, fill: 'transparent' }, d => placeImageData(d, 290, 100, -200, -140, 'transparent')],
    ['on a canvas beside it', { type: 'canvas', width: 100, height: 100, x: 100, y: 0, fill: 'white' }, d => placeImageData(d, 100, 100, 100, 0, 'transparent')],
    ['enlarged in pixels', { type: 'scale', width: 1300, height: 311, smooth: false }, d => scaleImageDataPixelated(d, 1300, 311)],
    ['reduced in pixels', { type: 'scale', width: 70, height: 299, smooth: false }, d => scaleImageDataPixelated(d, 70, 299)],
  ];
  it.each(changes)('goes through a change of the document as the layers do: %s', (_name, change, layer) => {
    const mask = blobs(530, 300);
    const image = new ImageData(530, 300);
    all(mask).forEach((v, i) => { image.data[i * 4 + 3] = v; });
    const after = layer(image);
    const got = transformMask(mask, change);
    expect({ width: got.width, height: got.height }).toEqual(transformedSize(530, 300, change));
    expectSame(all(got), Uint8Array.from({ length: after.width * after.height }, (_, i) => after.data[i * 4 + 3]));
  });

  it('is the very same after four turns, or two flips', () => {
    const mask = blobs(530, 300);
    const turned = [1, 2, 3, 4].reduce(m => transformMask(m, { type: 'rotate', clockwise: true }), mask);
    expectSame(all(turned), all(mask));
    const flip: DocumentTransform = { type: 'flip', axis: 'horizontal' };
    expectSame(all(transformMask(transformMask(mask, flip), flip)), all(mask));
  });

  it('stays everything when the document is turned or scaled, but not where canvas is added', () => {
    const everything = Mask.rect(530, 300, { x: 0, y: 0, w: 530, h: 300 });
    expect(transformMask(everything, { type: 'rotate', clockwise: true }).everything).toBe(true);
    expect(transformMask(everything, { type: 'scale', width: 77, height: 990, smooth: false }).everything).toBe(true);
    expect(transformMask(everything, { type: 'scale', width: 77, height: 990, smooth: true }).everything).toBe(true);
    expect(facts(transformMask(everything, { type: 'canvas', width: 600, height: 400, x: 10, y: 20, fill: 'white' })))
      .toEqual({ bounds: { x: 10, y: 20, w: 530, h: 300 }, solid: true, everything: false });
  });
});

describe('rasterise', () => {
  /** How often the closed line goes round a point. */
  function winding(points: { x: number; y: number }[], x: number, y: number) {
    let n = 0;
    points.forEach((a, i) => {
      const b = points[(i + 1) % points.length];
      if ((a.y <= y) === (b.y <= y)) return;
      if (a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x) > x) n += a.y < b.y ? 1 : -1;
    });
    return n;
  }
  /** The share of each pixel inside several lines together, by looking at 16 × 16 points in it. */
  function sampledInside(width: number, height: number, lines: { x: number; y: number }[][], isInside: (times: number) => boolean) {
    return Float64Array.from({ length: width * height }, (_, i) => {
      let inside = 0;
      for (let k = 0; k < 256; k++) {
        const x = (i % width) + ((k & 15) + 0.5) / 16, y = Math.floor(i / width) + ((k >> 4) + 0.5) / 16;
        if (isInside(lines.reduce((times, line) => times + winding(line, x, y), 0))) inside++;
      }
      return (inside / 256) * 255;
    });
  }
  const sampled = (width: number, height: number, points: { x: number; y: number }[]) => sampledInside(width, height, [points], times => times !== 0);

  it('covers each pixel by the share of it that lies inside', () => {
    const outlines = {
      triangle: [{ x: 3.2, y: 1.7 }, { x: 37.9, y: 12.1 }, { x: 10.4, y: 28.8 }],
      'the other way round': [{ x: 10.4, y: 28.8 }, { x: 37.9, y: 12.1 }, { x: 3.2, y: 1.7 }],
      'beyond every edge': [{ x: -30.5, y: 12.2 }, { x: 20.1, y: -40 }, { x: 90.3, y: 14.6 }, { x: 18, y: 77 }],
      'level and upright sides between pixels': [{ x: 4.25, y: 5.5 }, { x: 30.75, y: 5.5 }, { x: 30.75, y: 20.25 }, { x: 4.25, y: 20.25 }],
      'less than a pixel wide': [{ x: 5.1, y: 2 }, { x: 5.4, y: 2 }, { x: 25.4, y: 28 }, { x: 25.1, y: 28 }],
    };
    for (const points of Object.values(outlines)) expectSame(all(rasterise(40, 30, points, true)), sampled(40, 30, points), 9);
  });

  it('leaves no hole where the line overlaps itself, and none between tiles', () => {
    // Twice round, the second time a little larger; every side crosses tiles.
    const twice = [0, 1, 2, 3, 4, 5, 6, 7].map(i => ({ x: 270 + (150 + i * 3) * Math.cos((i * Math.PI) / 2 + 0.3), y: 260 + (150 + i * 3) * Math.sin((i * Math.PI) / 2 + 0.3) }));
    const mask = rasterise(530, 520, twice, true);
    for (const [x, y] of [[270, 260], [255, 255], [256, 256], [200, 300], [330, 220]]) expect(mask.at(x, y)).toBe(255);
    expect(mask.at(5, 5)).toBe(0);
    const row = mask.read(0, 256, 530, 1), inside = Array.from(row.keys()).filter(x => row[x] === 255);
    expect(inside.length).toBe(inside.at(-1)! - inside[0] + 1);
  });

  it('makes the same rectangle as Mask.rect of whole pixels, over many tiles', () => {
    const rect: PixelRect = { x: 40, y: 100, w: 900, h: 700 };
    const corners = [{ x: 40, y: 100 }, { x: 940, y: 100 }, { x: 940, y: 800 }, { x: 40, y: 800 }];
    for (const points of [corners, [...corners].reverse()]) {
      const mask = rasterise(1000, 900, points, true);
      expect(facts(mask)).toEqual({ bounds: rect, solid: true, everything: false });
    }
    // A side that is level runs through the middle tiles without adding anything there.
    expect(rasterise(1000, 900, corners, true).tiles[1]).toBeInstanceOf(Uint8Array);
  });

  it('comes out as it always did, to the byte', () => {
    const next = randomly(7);
    let hash = 0;
    for (let i = 0; i < 24; i++) {
      const w = 100 + Math.floor(next() * 600), h = 100 + Math.floor(next() * 600), whole = i % 5 === 0 ? 64 : 0;
      const points = Array.from({ length: 3 + Math.floor(next() * 14) }, () => {
        const x = (next() * 1.6 - 0.3) * w, y = (next() * 1.6 - 0.3) * h;
        return whole ? { x: Math.round(x / whole) * whole, y: Math.round(y / whole) * whole } : { x, y };
      });
      for (const v of all(rasterise(w, h, points, i % 2 > 0))) hash = (Math.imul(hash, 31) + v) >>> 0;
    }
    // What was counted before there were several lines and pauses.
    expect(hash).toBe(159690542);
  });

  it('takes several lines together, by either rule', () => {
    const square = (x: number, y: number, side: number, back = false) => {
      const points = [{ x, y }, { x: x + side, y }, { x: x + side, y: y + side }, { x, y: y + side }];
      return back ? points.reverse() : points;
    };
    const lines = [square(2.5, 3.25, 24), square(8, 9, 9.5), square(20, 4, 15.75, true), [{ x: 1, y: 25 }, { x: 38, y: 29 }, { x: 12, y: 8 }]];
    // Where a line runs through a pixel that others cover in part, the share is the sum's, which is near enough.
    expectSame(all(runToEnd(areaInside(40, 30, lines.slice(0, 2), { rule: 'even-odd' }))), sampledInside(40, 30, lines.slice(0, 2), n => n % 2 !== 0), 9);
    expectSame(all(runToEnd(areaInside(40, 30, lines.slice(0, 2), { rule: 'nonzero' }))), sampledInside(40, 30, lines.slice(0, 2), n => n !== 0), 9);
    for (const rule of ['even-odd', 'nonzero'] as const) {
      const got = all(runToEnd(areaInside(40, 30, lines, { rule }))), want = sampledInside(40, 30, lines, n => (rule === 'nonzero' ? n !== 0 : n % 2 !== 0));
      expect(got.reduce((sum, v, i) => sum + Math.abs(v - want[i]), 0) / got.length).toBeLessThan(3);
      for (let i = 0; i < got.length; i++) if (want[i] === 0 || want[i] === 255) expect(Math.abs(got[i] - want[i]), `${rule} at ${i}`).toBeLessThanOrEqual(2);
    }
    expect(runToEnd(areaInside(300, 300, [], { rule: 'nonzero' })).bounds).toBeNull();
  });

  it('goes over only the tiles of the lines\' box, and yields within a long row of them', () => {
    const zigzag = Array.from({ length: 40 }, (_, i) => ({ x: 20 + (i % 2) * 8000, y: 300 + i * 5 }));
    const job = areaInside(8192, 2048, [zigzag], { rule: 'even-odd' });
    let steps = 0;
    while (!job.next().done) steps++;
    // One row of tiles, thirty-two wide.
    expect(steps).toBe(32 * MASK_TILE_BYTES / (512 * 512) + 1);
  });

  it('is hard without smooth edges: in from half covered', () => {
    const points = [{ x: 3.2, y: 1.7 }, { x: 37.9, y: 12.1 }, { x: 10.4, y: 28.8 }];
    expectSame(all(rasterise(40, 30, points, false)), all(rasterise(40, 30, points, true)).map(v => (v < 128 ? 0 : 255)));
  });

  it('covers nothing with fewer than three points, or beside the document', () => {
    const line = [{ x: 3, y: 3 }, { x: 30, y: 20 }];
    for (const points of [[], line.slice(0, 1), line, [...line, { x: 3, y: 3 }], [{ x: 300, y: 3 }, { x: 330, y: 3 }, { x: 330, y: 20 }], [{ x: -300, y: 3 }, { x: -330, y: 3 }, { x: -330, y: 20 }].map(p => ({ ...p, y: p.y + 100 }))]) {
      expect(rasterise(40, 30, points, true).bounds).toBeNull();
    }
  });

  it('rounds an ellipse that fills its box', () => {
    const mask = rasterise(600, 400, ellipsePoints({ x: 30, y: 20, w: 501, h: 340 }), true);
    expect(mask.bounds).toEqual({ x: 30, y: 20, w: 501, h: 340 });
    const area = all(mask).reduce((sum, v) => sum + v / 255, 0);
    expect(Math.abs(area / (Math.PI * 250.5 * 170) - 1)).toBeLessThan(1e-4);
    expectSame(all(mask), all(transformMask(translate(mask, 600 - 30 - 531, 0), { type: 'flip', axis: 'horizontal' })), 1);
    const narrow = rasterise(40, 40, ellipsePoints({ x: 7, y: 5, w: 1, h: 20 }), true);
    expect(narrow.bounds).toEqual({ x: 7, y: 5, w: 1, h: 20 });
    expect(narrow.at(7, 15)).toBeGreaterThan(250);
  });
});

describe('a mask of a layer\'s pixels', () => {
  const next = randomly(9);
  const image = new ImageData(300, 270);
  for (let i = 0; i < image.data.length; i++) image.data[i] = next() * 256;
  const source: PixelSource = {
    width: 300, height: 270,
    read: (x, y, w, h) => {
      const out = new ImageData(w, h);
      for (let row = 0; row < h; row++) out.data.set(image.data.subarray(((y + row) * 300 + x) * 4, ((y + row) * 300 + x + w) * 4), row * w * 4);
      return out;
    },
  };

  it('takes their alpha', () => {
    expectSame(all(runToEnd(fromAlpha(source))), image.data.filter((_, i) => i % 4 === 3));
  });

  it('takes all of a colour, each channel within the tolerance', () => {
    const colour = [120, 130, 90, 200] as const;
    const mask = runToEnd(matching(source, colour, 60));
    expectSame(all(mask), Uint8Array.from({ length: 300 * 270 }, (_, i) =>
      colour.every((c, k) => Math.abs(image.data[i * 4 + k] - c) <= 60) ? 255 : 0));
    expect(mask.bounds).not.toBeNull();
    expect(runToEnd(matching(source, colour, 255)).everything).toBe(true);
  });

  it('takes that of an image placed anywhere, as far as it is on the document', () => {
    for (const [x, y] of [[0, 0], [250, 240], [-120, -30], [90, -200]] as const) {
      expectSame(all(fromImageAt(400, 300, image, x, y)), Uint8Array.from({ length: 400 * 300 }, (_, i) => {
        const px = i % 400 - x, py = Math.floor(i / 400) - y;
        return px >= 0 && py >= 0 && px < 300 && py < 270 ? image.data[(py * 300 + px) * 4 + 3] : 0;
      }));
    }
    expect(fromImageAt(400, 300, image, 400, 0).bounds).toBeNull();
    expect(fromImageAt(400, 300, image, 0, -270).bounds).toBeNull();
  });

  it('reads a tile at a time and yields after each', () => {
    let steps = 0;
    const job = fromAlpha(source);
    while (!job.next().done) steps++;
    expect(steps).toBe(4);
  });
});

describe('edges', () => {
  const W = 300, H = 290;
  /** The mask at (x, y) as it is taken to go on beyond the document. */
  const beyond = (mask: Mask, outside: 'edge' | 'empty') => outside === 'empty' ? (x: number, y: number) => mask.at(x, y)
    : (x: number, y: number) => mask.at(Math.max(0, Math.min(mask.width - 1, x)), Math.max(0, Math.min(mask.height - 1, y)));

  /** The shape a single pixel grows to, as steps from it. */
  function shapeOf(r: number) {
    const side = 2 * r + 5, c = r + 2;
    const grown = runToEnd(grow(Mask.rect(side, side, { x: c, y: c, w: 1, h: 1 }), r));
    const steps: [number, number][] = [];
    all(grown).forEach((v, i) => { if (v) steps.push([(i % side) - c, Math.floor(i / side) - c]); });
    return { grown, steps, c };
  }

  it.each([1, 2, 3, 5, 7, 8, 12, 30, 77, 128, 200])('grows a pixel by %i to a round shape, the same from every side', r => {
    const { grown, c } = shapeOf(r);
    expect(grown.bounds).toEqual({ x: c - r, y: c - r, w: 2 * r + 1, h: 2 * r + 1 });
    const { width } = grown, bytes = all(grown);
    let wrong = 0;
    for (let i = 0; i < bytes.length; i++) {
      const off = Math.hypot((i % width) - c, Math.floor(i / width) - c);
      // All of a circle, and at most a pixel, or 4%, beyond it: no gaps, no corners.
      if (bytes[i] ? off > Math.max(r + 1, r * 1.04) : off < r) wrong++;
    }
    expect(wrong).toBe(0);
    expectSame(all(transformMask(grown, { type: 'rotate', clockwise: true })), bytes);
    expectSame(all(transformMask(grown, { type: 'flip', axis: 'horizontal' })), bytes);
  });

  /** The most (or least) coverage in a shape round each pixel, looked at one by one. */
  function byHand(mask: Mask, steps: [number, number][], outside: 'edge' | 'empty', least: boolean) {
    const at = beyond(mask, outside);
    const r = Math.max(...steps.map(([dx]) => dx)), wide = W + 2 * r;
    const padded = new Uint8Array(wide * (H + 2 * r));
    for (let y = -r, i = 0; y < H + r; y++) for (let x = -r; x < W + r; x++) padded[i++] = at(x, y);
    const out = new Uint8Array(W * H).fill(least ? 255 : 0);
    for (const [dx, dy] of steps) {
      for (let y = 0, i = 0; y < H; y++) {
        for (let from = (y + r + dy) * wide + r + dx, end = from + W; from < end; from++, i++) {
          const v = padded[from];
          if (least ? v < out[i] : v > out[i]) out[i] = v;
        }
      }
    }
    return out;
  }

  it.each([1, 2, 3, 5, 8, 13])('grows and shrinks soft coverage by %i pixels to the most and least in that shape', r => {
    const { steps } = shapeOf(r);
    const mask = blobs(W, H), grown = all(runToEnd(grow(mask, r)));
    // What lies beyond the page makes no difference to growing.
    expectSame(grown, byHand(mask, steps, 'empty', false));
    expectSame(grown, byHand(mask, steps, 'edge', false));
    const rest = invert(mask);
    for (const outside of ['edge', 'empty'] as const) {
      expectSame(all(runToEnd(shrink(rest, r, outside))), byHand(rest, steps, outside, true));
    }
  });

  it('keeps the softness of an edge as it moves it', () => {
    const ramp = maskOf(W, H, x => Math.max(0, Math.min(255, (150 - x) * 10)));
    const row = (mask: Mask) => Array.from(mask.read(90, 140, 100, 1));
    expect(row(runToEnd(grow(ramp, 20)))).toEqual(row(translate(ramp, 20, 0)));
    expect(row(runToEnd(shrink(ramp, 20, 'edge')))).toEqual(row(translate(ramp, -20, 0)));
  });

  /** Blurred by a Gaussian of standard deviation `amount` / 2, straight from the formula. */
  function gaussian(mask: Mask, amount: number, outside: 'edge' | 'empty') {
    const at = beyond(mask, outside), sigma = amount / 2, reach = Math.ceil(sigma * 5);
    const weights = Array.from({ length: 2 * reach + 1 }, (_, i) => Math.exp(-((i - reach) ** 2) / (2 * sigma * sigma)));
    const total = weights.reduce((a, b) => a + b);
    const across = new Float64Array(W * (H + 2 * reach)), out = new Float64Array(W * H);
    weights.forEach((weight, k) => {
      for (let y = -reach, i = 0; y < H + reach; y++) for (let x = 0; x < W; x++, i++) across[i] += (weight / total) * at(x + k - reach, y);
    });
    weights.forEach((weight, k) => { for (let i = 0; i < out.length; i++) out[i] += (weight / total) * across[i + k * W]; });
    return out;
  }

  it.each([1, 2, 3, 8, 21, 60])('softens a straight edge by %i pixels to within 3 levels of a Gaussian', amount => {
    // The box is so far from the page's other sides that only this edge is near.
    const half = Mask.rect(W, H, { x: 0, y: 0, w: 140, h: H });
    expectSame(all(runToEnd(soften(half, amount, 'edge'))), gaussian(half, amount, 'edge'), 3);
  });

  // Where edges meet, what each is off by adds up.
  it.each([1, 2, 3, 8, 21])('softens shapes by %i pixels to within 5 levels of a Gaussian', amount => {
    const shapes = combine(Mask.rect(W, H, { x: 40, y: 0, w: 120, h: 200 }), rasterise(W, H, ellipsePoints({ x: 170, y: 150, w: 130, h: 130 }), true), 'add');
    for (const outside of ['edge', 'empty'] as const) {
      expectSame(all(runToEnd(soften(shapes, amount, outside))), gaussian(shapes, amount, outside), 5);
    }
  });

  it('comes out the same whatever the size of a block', () => {
    const mask = blobs(700, 530);
    for (const kernel of [() => softenKernel(9), () => growKernel(17)]) {
      const [one, two, four] = [1, 2, 4].map(side => all(runToEnd(mapNeighbourhood(mask, kernel(), 'edge', side))));
      expectSame(two, one);
      expectSame(four, one);
    }
  });

  it('takes a selection along the page\'s edge as going on, unless that edge counts too', () => {
    const band = Mask.rect(600, 600, { x: 0, y: 0, w: 600, h: 200 });
    const softOn = runToEnd(soften(band, 40, 'edge')), softOff = runToEnd(soften(band, 40, 'empty'));
    expect([softOn.at(300, 0), softOn.at(0, 100), softOn.at(599, 100)]).toEqual([255, 255, 255]);
    expect(softOn.at(300, 199)).toBeGreaterThan(120);
    expect(softOn.at(300, 200)).toBeLessThan(135);
    expect(softOff.at(300, 0)).toBeGreaterThan(120);
    expect(softOff.at(300, 0)).toBeLessThan(135);
    expect(softOff.at(300, 100)).toBe(255);
    expect(runToEnd(shrink(band, 30, 'edge')).bounds).toEqual({ x: 0, y: 0, w: 600, h: 170 });
    expect(runToEnd(shrink(band, 30, 'empty')).bounds).toEqual({ x: 30, y: 30, w: 540, h: 140 });
    // With everything selected, the page's edge is the only one there is.
    const everything = Mask.rect(600, 600, { x: 0, y: 0, w: 600, h: 600 });
    expect(runToEnd(shrink(everything, 30, 'edge')).everything).toBe(true);
    expect(facts(runToEnd(shrink(everything, 40, 'empty')))).toEqual({ bounds: { x: 40, y: 40, w: 520, h: 520 }, solid: true, everything: false });
  });

  it('can shrink to nothing', () => {
    expect(runToEnd(shrink(Mask.rect(600, 600, { x: 250, y: 250, w: 20, h: 300 }), 10, 'edge')).bounds).toBeNull();
  });

  it('smooths a hard edge outward only', () => {
    const hard = maskOf(W, H, (x, y) => ((x >= 250 && y >= 100 && x < 260 && y < 110) || (x === 10 && y === 10) || (x === W - 1 && y > 200) ? 255 : 0));
    const smooth = runToEnd(smoothOutward(hard));
    // None that was in loses any, and a pixel beside them gets the share they have of its weighed neighbours.
    const before = all(hard);
    expectSame(all(smooth).map((v, i) => (before[i] ? v : 255)), new Uint8Array(W * H).fill(255));
    const quarter = Math.round(255 / 4), corner = Math.round(255 / 16), side = Math.round((255 * 2) / 16);
    expect(Array.from(smooth.read(247, 105, 5, 1))).toEqual([0, 0, quarter, 255, 255]);
    expect(Array.from(smooth.read(248, 99, 4, 1))).toEqual([0, corner, Math.round((255 * 3) / 16), quarter]);
    expect(Array.from(smooth.read(9, 9, 3, 3))).toEqual([corner, side, corner, side, 255, side, corner, side, corner]);
    // Down to the page's last row, where the area is taken to go on.
    expect(smooth.at(W - 2, H - 1)).toBe(quarter);
  });

  it('works in slices within a block too', () => {
    const mask = Mask.rect(1024, 1024, { x: 300, y: 300, w: 400, h: 400 });
    for (const job of [soften(mask, 200, 'edge'), grow(mask, 200), shrink(mask, 200, 'edge')]) {
      let steps = 0;
      while (!job.next().done) steps++;
      // One block of 4 × 4 tiles and its surroundings, over 2 million pixels, gone over six times or more.
      expect(steps).toBeGreaterThan(30);
    }
  });

  it('goes over no block where nothing or everything is covered', () => {
    let runs = 0;
    const kernel = growKernel(8);
    const counted = { reach: 8, run: (src: Uint8Array, w: number, h: number) => { runs++; return kernel.run(src, w, h); } };
    const mask = Mask.rect(2048, 2048, { x: 300, y: 300, w: 1200, h: 1200 });
    const grown = runToEnd(mapNeighbourhood(mask, counted, 'edge'));
    expect(grown.bounds).toEqual({ x: 292, y: 292, w: 1216, h: 1216 });
    // The tiles its four sides run through.
    expect(runs).toBe(16);
  });
});
