import { afterEach, describe, expect, it, vi } from 'vitest';
import { MASK_TILE, MASK_TILE_BYTES, Mask } from '../src/engine/mask.ts';
import { combine, ellipsePoints, invert, rasterise } from '../src/engine/mask-ops.ts';
import { MaskLimit, drawLimited, limitPixels, removePixels, takenPixels } from '../src/engine/mask-limit.ts';
import { makeCanvas } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';

/** What is drawn on any canvas made from now on, in order, with the state that matters. (jsdom's canvas draws nothing; pixels are checked in the browser.) */
function recordDrawing() {
  const calls: { on: HTMLCanvasElement; what: string; args: unknown[]; op: string; alpha: number }[] = [];
  const proto = CanvasRenderingContext2D.prototype;
  for (const what of ['fillRect', 'clearRect', 'drawImage', 'putImageData', 'rect', 'clip', 'translate', 'setTransform'] as const) {
    const original = proto[what] as (...args: unknown[]) => unknown;
    vi.spyOn(proto, what as 'fillRect').mockImplementation(function (this: CanvasRenderingContext2D, ...args: unknown[]) {
      calls.push({ on: this.canvas, what, args, op: this.globalCompositeOperation, alpha: this.globalAlpha });
      return original.apply(this, args) as void;
    });
  }
  return calls;
}

const S = 1024;
const box = { x: 300, y: 320, w: 400, h: 200 };
const round = () => rasterise(S, S, ellipsePoints(box), true);
const nothing = () => combine(round(), Mask.rect(S, S, box), 'subtract');

afterEach(() => { vi.restoreAllMocks(); });

describe('MaskLimit', () => {
  it('multiplies by the coverage, drawn once from a canvas around the bounds', () => {
    const limit = new MaskLimit(round());
    const calls = recordDrawing();
    const ctx = makeCanvas(S, S).getContext('2d')!;
    ctx.globalAlpha = 0.3;
    limit.apply(ctx);
    const made = calls.filter(c => c.on !== ctx.canvas);
    // Rounded out to tiles: from 256 to 768 across, and down.
    expect([made[0].on.width, made[0].on.height]).toEqual([512, 512]);
    expect(made.filter(c => c.what === 'putImageData').length).toBe(4);
    const on = calls.filter(c => c.on === ctx.canvas);
    expect(on).toEqual([{ on: ctx.canvas, what: 'drawImage', args: [made[0].on, 256, 256], op: 'destination-in', alpha: 1 }]);
    expect(ctx.globalAlpha).toBeCloseTo(0.3);
    expect(ctx.globalCompositeOperation).toBe('source-over');

    calls.length = 0;
    limit.apply(ctx);
    limit.erase(ctx);
    expect(calls.map(c => [c.what, c.op])).toEqual([['drawImage', 'destination-in'], ['drawImage', 'destination-out']]);
  });

  it('leaves everything outside a region alone', () => {
    const calls = recordDrawing();
    const ctx = makeCanvas(S, S).getContext('2d')!;
    new MaskLimit(Mask.rect(S, S, box)).apply(ctx, { x: 10, y: 20, w: 30, h: 40 });
    expect(calls.map(c => c.what)).toEqual(['rect', 'clip', 'fillRect']);
    expect(calls[0].args).toEqual([10, 20, 30, 40]);
  });

  it('needs no canvas for a rectangle of whole pixels', () => {
    const limit = new MaskLimit(Mask.rect(S, S, box));
    const calls = recordDrawing();
    const ctx = makeCanvas(S, S).getContext('2d')!;
    limit.prepare();
    limit.apply(ctx);
    limit.erase(ctx);
    expect(calls.map(c => [c.on === ctx.canvas, c.what, c.args, c.op])).toEqual([
      [true, 'fillRect', [300, 320, 400, 200], 'destination-in'], [true, 'fillRect', [300, 320, 400, 200], 'destination-out'],
    ]);
  });

  it('changes nothing when everything is covered, but erases all of it', () => {
    const limit = new MaskLimit(Mask.rect(S, S, { x: 0, y: 0, w: S, h: S }));
    const calls = recordDrawing();
    const ctx = makeCanvas(S, S).getContext('2d')!;
    limit.apply(ctx);
    expect(calls).toEqual([]);
    limit.erase(ctx);
    expect(calls.map(c => [c.what, c.args])).toEqual([['fillRect', [0, 0, S, S]]]);
  });

  it('leaves nothing when nothing is covered, whatever the transform, and erases nothing', () => {
    const limit = new MaskLimit(nothing());
    expect(limit.bounds).toEqual({ x: 0, y: 0, w: 0, h: 0 });
    const calls = recordDrawing();
    const ctx = makeCanvas(70, 50).getContext('2d')!;
    limit.apply(ctx, { x: 1, y: 2, w: 3, h: 4 });
    expect(calls.map(c => [c.what, c.args])).toEqual([['rect', [1, 2, 3, 4]], ['clip', []], ['setTransform', [1, 0, 0, 1, 0, 0]], ['clearRect', [0, 0, 70, 50]]]);
    calls.length = 0;
    limit.erase(ctx);
    expect(calls).toEqual([]);
  });

  it('rewrites only the tiles that differ when it is given another mask with the same frame', () => {
    const first = round();
    const limit = new MaskLimit(first);
    const calls = recordDrawing();
    limit.prepare();
    expect(calls.length).toBe(4);
    calls.length = 0;
    const second = combine(first, Mask.rect(S, S, { x: 560, y: 340, w: 20, h: 20 }), 'subtract');
    limit.update(second);
    expect(calls.map(c => [c.what, ...c.args.slice(-2)])).toEqual([['putImageData', 256, 0]]);
    expect(limit.mask).toBe(second);
    expect(limit.bounds).toEqual(second.bounds);
    calls.length = 0;
    // A tile that empties is cleared, one that fills up filled.
    limit.update(combine(second, Mask.rect(S, S, { x: 256, y: 256, w: 256, h: 256 }), 'subtract'));
    limit.update(combine(second, Mask.rect(S, S, { x: 256, y: 256, w: 256, h: 256 }), 'add'));
    expect(calls.map(c => [c.what, ...c.args])).toEqual([['clearRect', 0, 0, 256, 256], ['fillRect', 0, 0, 256, 256]]);
    calls.length = 0;
    limit.update(limit.mask);
    expect(calls).toEqual([]);
  });

  it('lets go of its canvas when the frame changes, or for a rectangle, and makes another when needed', () => {
    const limit = new MaskLimit(round());
    const calls = recordDrawing();
    limit.prepare();
    const canvas = calls[0].on;
    limit.update(rasterise(S, S, ellipsePoints({ x: 10, y: 10, w: 100, h: 100 }), true));
    expect([canvas.width, canvas.height]).toEqual([0, 0]);
    calls.length = 0;
    limit.prepare();
    const second = calls[0].on;
    expect([second.width, second.height]).toEqual([256, 256]);
    // The same frame, but a rectangle needs no canvas.
    limit.update(Mask.rect(S, S, { x: 10, y: 10, w: 100, h: 100 }));
    expect(second.width).toBe(0);
    limit.update(round());
    limit.prepare();
    limit.release();
    calls.length = 0;
    limit.apply(makeCanvas(S, S).getContext('2d')!);
    expect(calls.filter(c => c.what === 'putImageData').length).toBe(4);
  });
});

describe('drawLimited', () => {
  const draw = (ctx: { fillRect(x: number, y: number, w: number, h: number): void }) => ctx.fillRect(100, 100, 500, 500);

  it('draws straight onto the target with the operation without a limit', () => {
    const calls = recordDrawing();
    const ctx = makeCanvas(S, S).getContext('2d')!;
    drawLimited(ctx, { x: 100, y: 100, w: 500, h: 500 }, null, draw, 'source-atop');
    expect(calls).toEqual([{ on: ctx.canvas, what: 'fillRect', args: [100, 100, 500, 500], op: 'source-atop', alpha: 1 }]);
    expect(ctx.globalCompositeOperation).toBe('source-over');
  });

  it('draws on a canvas of the region with a limit, limits that, and lays it', () => {
    const limit = new MaskLimit(Mask.rect(S, S, box));
    const calls = recordDrawing();
    const ctx = makeCanvas(S, S).getContext('2d')!;
    let scratch: HTMLCanvasElement | null = null, size: number[] = [];
    drawLimited(ctx, { x: 99.5, y: -20, w: 500.2, h: 720 }, limit, c => {
      scratch = c.canvas as HTMLCanvasElement;
      size = [scratch.width, scratch.height];
      // Whatever the drawing leaves behind mustn't change how it is limited.
      c.translate(7, 7);
      draw(c);
    }, 'source-atop');
    // Rounded out to whole pixels, and only what is on the document.
    expect(size).toEqual([501, 700]);
    expect(calls.map(c => [c.on === ctx.canvas, c.what, c.args, c.op])).toEqual([
      [false, 'setTransform', [1, 0, 0, 1, -99, -0], 'source-over'],
      [false, 'translate', [7, 7], 'source-over'],
      [false, 'fillRect', [100, 100, 500, 500], 'source-over'],
      [false, 'fillRect', [300, 320, 400, 200], 'destination-in'],
      [true, 'drawImage', [scratch, 99, 0], 'source-atop'],
    ]);
    expect(scratch!.width).toBe(0);
  });

  it('does nothing where the region and the mask don\'t meet', () => {
    const ctx = makeCanvas(S, S).getContext('2d')!;
    const drawn = vi.fn();
    for (const region of [{ x: 0, y: 0, w: 300, h: S }, { x: 0, y: 520, w: S, h: 100 }, { x: 2000, y: 400, w: 10, h: 10 }]) {
      drawLimited(ctx, region, new MaskLimit(Mask.rect(S, S, box)), drawn);
    }
    drawLimited(ctx, { x: 0, y: 0, w: S, h: S }, new MaskLimit(nothing()), drawn);
    expect(drawn).not.toHaveBeenCalled();
  });
});

describe('limitPixels', () => {
  const W = 400, H = 280, X = 200, Y = 150;
  let seed = 3;
  const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 24;
  const noise = () => {
    const image = new ImageData(W, H);
    for (let i = 0; i < image.data.length; i++) image.data[i] = next();
    return image;
  };
  /** Tiles all over: empty, full, and mixed ones with every coverage. */
  const mask = Mask.tiles(768, 512, [0, 1, 2, 3, 4, 5].map(i => (i === 0 ? 0 : i === 4 ? 255 : new Uint8Array(MASK_TILE_BYTES).map((_, k) => (k + i) & 255))));

  it('mixes by coverage: before at 0, after at 255, and the same alpha where both have the same', () => {
    const before = noise(), after = noise();
    for (let i = 3; i < before.data.length; i += 12) after.data[i] = before.data[i];
    const wanted = after.data.slice();
    const job = limitPixels(before, after, X, Y, mask);
    let mixed = 0;
    while (!job.next().done) mixed++;
    // Of the six tiles, all reached, one is skipped.
    expect(mixed).toBe(5);

    let off = 0, wrong = 0;
    for (let i = 0; i < W * H; i++) {
      const m = mask.at(X + (i % W), Y + Math.floor(i / W)), k = i * 4;
      const [p, q, r] = [before.data, wanted, after.data].map(d => d.subarray(k, k + 4));
      if (m === 0 || m === 255) {
        if (r.some((v, c) => v !== (m ? q : p)[c])) wrong++;
        continue;
      }
      if (p[3] === q[3] && r[3] !== p[3]) wrong++;
      // As a canvas mixes: colour times alpha.
      for (let c = 0; c < 4; c++) {
        const of = (d: Uint8ClampedArray) => (c === 3 ? d[3] : (d[c] * d[3]) / 255);
        off = Math.max(off, Math.abs(of(r) - (of(p) * (255 - m) + of(q) * m) / 255));
      }
    }
    expect(wrong).toBe(0);
    expect(off).toBeLessThan(1);
  });

  it('leaves the images alone where all of them is covered', () => {
    const before = noise(), after = noise(), was = after.data.slice();
    expect(limitPixels(before, after, 0, 0, invert(Mask.tiles(768, 512, [0, 0, 0, 0, 0, 0]))).next().done).toBe(true);
    expect(after.data.every((v, i) => v === was[i])).toBe(true);
  });

  it('leaves no colour where less than half a byte is left, as a canvas has none there', () => {
    const before = new ImageData(2, 1), after = new ImageData(new Uint8ClampedArray([230, 200, 119, 3, 230, 200, 119, 5]), 2, 1);
    // (A tenth of 3 and of 5 out of 255.)
    for (const _ of limitPixels(before, after, 0, 0, Mask.tiles(MASK_TILE, MASK_TILE, [new Uint8Array(MASK_TILE_BYTES).fill(26)])));
    expect([...after.data]).toEqual([0, 0, 0, 0, 230, 200, 119, 1]);
  });

  it('works on an image that is a view into a larger buffer', () => {
    const at = (value: number) => new ImageData(new Uint8ClampedArray(new ArrayBuffer(16), 8, 4).fill(value), 1, 1);
    const before = at(10), after = at(250);
    const job = limitPixels(before, after, 5, 5, Mask.rect(MASK_TILE, MASK_TILE, { x: 6, y: 5, w: 1, h: 1 }));
    while (!job.next().done);
    expect(Array.from(after.data)).toEqual([10, 10, 10, 10]);
  });
});

describe('takenPixels and removePixels', () => {
  it('divide each pixel between them: as much of it as is covered, and the rest', () => {
    installPixelCanvas();
    const ctx = makeCanvas(S, S).getContext('2d')!;
    const before = ctx.getImageData(0, 0, S, S);
    for (let i = 0; i < S * S; i++) before.data.set([i % 251, i % 13, i % 7, (i * 31) % 256], i * 4);
    ctx.putImageData(before, 0, 0);
    for (const mask of [round(), Mask.rect(S, S, box), combine(round(), Mask.rect(S, S, { x: 0, y: 0, w: S, h: 340 }), 'subtract')]) {
      const { x, y, w, h } = mask.bounds!;
      const taken = takenPixels(ctx, mask);
      expect([taken.width, taken.height]).toEqual([w, h]);
      removePixels(ctx, mask);
      const left = ctx.getImageData(0, 0, S, S).data;
      let wrong = 0;
      for (let py = 0; py < S; py++) {
        for (let px = 0; px < S; px++) {
          const i = (py * S + px) * 4, a = before.data[i + 3], t = Math.min(a, mask.at(px, py));
          const inside = px >= x && px < x + w && py >= y && py < y + h, k = ((py - y) * w + px - x) * 4;
          if (inside && (taken.data[k + 3] !== t || (t && taken.data[k] !== before.data[i]))) wrong++;
          if (left[i + 3] !== a - t || (a > t && left[i] !== before.data[i])) wrong++;
        }
      }
      expect(wrong).toBe(0);
      ctx.putImageData(before, 0, 0);
    }
  });
});
