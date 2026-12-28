import { describe, expect, it } from 'vitest';
import { GRADIENT_KINDS, Gradient, gradientPicture, layGradient, spread, type ColourStop, type GradientKind, type GradientLimits, type GradientLine } from '../src/engine/gradient.ts';
import { Mask } from '../src/engine/mask.ts';

type Pixel = number[];

const line = (x0: number, y0: number, x1: number, y1: number): GradientLine => ({ from: { x: x0, y: y0 }, to: { x: x1, y: y1 } });
const stop = (at: number, rgb: Pixel, alpha = 1): ColourStop => ({ at, rgb: rgb as unknown as ColourStop['rgb'], alpha });
const BLUE = [20, 90, 200], RED = [230, 30, 40];
const TO_RED = [stop(0, BLUE), stop(1, RED)], FADE = [stop(0, BLUE), stop(1, BLUE, 0)];

function filled(w: number, h: number, pixel: Pixel | ((x: number, y: number) => Pixel)): ImageData {
  const image = new ImageData(w, h);
  for (let i = 0; i < w * h; i++) image.data.set(typeof pixel === 'function' ? pixel(i % w, Math.floor(i / w)) : pixel, i * 4);
  return image;
}
const pixelAt = ({ data, width }: ImageData, x: number, y: number) => [...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)];

/** What a canvas has of an image: whole numbers of colours by their alpha. */
const stored = ({ data }: ImageData): Uint8Array => Uint8Array.from(data, (value, i) => (i % 4 === 3 ? value : Math.round(value * data[i - i % 4 + 3] / 255)));
/** What a canvas gives back of an image that is put on it. */
const readBack = (image: ImageData): ImageData => {
  const kept = stored(image);
  return new ImageData(Uint8ClampedArray.from(kept, (value, i) => (i % 4 === 3 ? value : kept[i - i % 4 + 3] ? Math.round(value * 255 / kept[i - i % 4 + 3]) : 0)), image.width, image.height);
};

const clamp = (t: number) => Math.max(0, Math.min(1, t));
/** Each kind by what it is said to be. */
const WAYS: Record<GradientKind, (line: GradientLine, x: number, y: number) => number> = {
  linear: ({ from, to }, x, y) => clamp(((x - from.x) * (to.x - from.x) + (y - from.y) * (to.y - from.y)) / Math.hypot(to.x - from.x, to.y - from.y) ** 2),
  reflected: (line, x, y) => {
    const { from, to } = line;
    return clamp(Math.abs(((x - from.x) * (to.x - from.x) + (y - from.y) * (to.y - from.y)) / Math.hypot(to.x - from.x, to.y - from.y) ** 2));
  },
  radial: ({ from, to }, x, y) => clamp(Math.hypot(x - from.x, y - from.y) / Math.hypot(to.x - from.x, to.y - from.y)),
  // (The page's y goes down, so that angles grow clockwise.)
  angle: ({ from, to }, x, y) => ((Math.atan2(y - from.y, x - from.x) - Math.atan2(to.y - from.y, to.x - from.x)) / (2 * Math.PI) + 2) % 1,
};

/** What is laid by the definition, in floats, colours by their alpha: of `stops` (0 to 1) over `below`. */
function byDefinition(t: number, stops: readonly ColourStop[], below: Pixel, share = 1, locked = false): Pixel {
  const i = stops.filter(({ at }) => at <= t).length - 1, a = stops[Math.max(0, i)], b = stops[Math.min(stops.length - 1, i + 1)];
  const f = b.at > a.at ? (t - a.at) / (b.at - a.at) : 0, much = (a.alpha + (b.alpha - a.alpha) * f) * share, kept = below[3] / 255;
  const colour = [0, 1, 2].map(c => (a.rgb[c] * a.alpha + (b.rgb[c] * b.alpha - a.rgb[c] * a.alpha) * f) * share);
  if (locked) return [...colour.map((g, c) => kept * (g + below[c] * (1 - much))), below[3]];
  return [...colour.map((g, c) => g + below[c] * kept * (1 - much)), 255 * (much + kept * (1 - much))];
}

describe('a gradient', () => {
  it('has its ends\' very colours at its handles and beyond them', () => {
    for (const kind of GRADIENT_KINDS) {
      if (kind === 'angle') continue;
      const laid = layGradient(filled(80, 60, [255, 255, 255, 255]), 0, 0, new Gradient(kind, line(20.5, 30.5, 60.5, 30.5), TO_RED));
      expect(pixelAt(laid, 20, 30), kind).toEqual([...BLUE, 255]);
      for (const x of [60, 61, 79]) expect(pixelAt(laid, x, 30), kind).toEqual([...RED, 255]);
      // On the other side of where it begins there is that, or as much as on this one.
      if (kind === 'linear') expect(pixelAt(laid, 3, 30)).toEqual([...BLUE, 255]);
      else for (const [c, value] of pixelAt(laid, 3, 30).entries()) expect(Math.abs(value - pixelAt(laid, 37, 30)[c]), kind).toBeLessThanOrEqual(1);
    }
    // Once round it is one just after the line, and the other just before it.
    const round = layGradient(filled(400, 400, [0, 0, 0, 0]), 0, 0, new Gradient('angle', line(200, 200, 300, 200), [stop(0, BLUE), stop(0.25, BLUE), stop(0.75, RED), stop(1, RED)]));
    expect([pixelAt(round, 380, 201), pixelAt(round, 380, 198)]).toEqual([[...BLUE, 255], [...RED, 255]]);
  });

  it('measures the way as each kind is said to', () => {
    for (const kind of GRADIENT_KINDS) for (const at of [line(30, 20, 90, 70), line(80, 90, 20, 60), line(50, 100, 50, 20)]) {
      const gradient = new Gradient(kind, at, TO_RED), laid = layGradient(filled(120, 110, [0, 0, 0, 0]), 0, 0, gradient);
      let most = 0;
      for (let y = 0; y < 110; y += 3) for (let x = 0; x < 120; x += 3) {
        const t = WAYS[kind](at, x + 0.5, y + 0.5);
        // (At the jump, and round its middle, *Angle* is smoothed.)
        if (kind === 'angle' && (Math.min(t, 1 - t) < 0.02 || Math.hypot(x - at.from.x, y - at.from.y) < 8)) continue;
        const wanted = byDefinition(t, TO_RED, [0, 0, 0, 0]);
        most = Math.max(most, ...pixelAt(laid, x, y).map((value, c) => Math.abs(value - wanted[c])));
      }
      expect(most, kind).toBeLessThanOrEqual(1);
    }
  });

  it('is laid over what there is by the definition, to a level', () => {
    const cases: [string, Pixel, GradientLimits & { share?: number }][] = [
      ['nothing', [0, 0, 0, 0], {}], ['white', [255, 255, 255, 255], {}], ['half a colour', [40, 200, 80, 128], {}], ['a trace', [255, 0, 0, 3], {}],
      ['half a colour, locked', [40, 200, 80, 128], { alphaLocked: true }], ['nothing, locked', [0, 0, 0, 0], { alphaLocked: true }],
      ['half a colour, softly', [40, 200, 80, 128], { share: 77 }], ['white, softly', [255, 255, 255, 255], { share: 200 }],
    ];
    const at = line(10, 8, 100, 50);
    for (const [name, below, { share = 255, ...limits }] of cases) for (const stops of [TO_RED, FADE, [stop(0, BLUE, 0.3), stop(0.4, RED), stop(1, BLUE, 0.8)]]) {
      // (What is there is what a canvas had.)
      const was = readBack(filled(120, 60, below)), selection = share < 255 ? Mask.tiles(120, 60, [new Uint8Array(65536).fill(share)]) : null;
      const kept = stored(layGradient(was, 0, 0, new Gradient('linear', at, stops, 0.9), { ...limits, selection }));
      let most = 0;
      for (let y = 0; y < 60; y++) for (let x = 0; x < 120; x++) {
        const wanted = byDefinition(WAYS.linear(at, x + 0.5, y + 0.5), stops, pixelAt(was, x, y), 0.9 * share / 255, limits.alphaLocked);
        for (let c = 0; c < 4; c++) most = Math.max(most, Math.abs(kept[(y * 120 + x) * 4 + c] - wanted[c]));
      }
      expect(most, name).toBeLessThanOrEqual(1.01);
    }
  });

  it('is right in the mean of a few pixels, wherever it is laid, as a canvas gives it back', () => {
    // 16 levels over 4000 px, which would be bands of 250.
    const stops = [stop(0, [100, 120, 140]), stop(1, [116, 104, 141], 0.94)], at = line(-1000, -300, 2800, 948);
    const soft = Mask.tiles(1024, 64, Array.from({ length: 4 }, () => Uint8Array.from({ length: 65536 }, (_, i) => 60 + i % 256 / 2)));
    const cases: [string, Pixel, GradientLimits][] = [
      ['nothing', [0, 0, 0, 0], {}], ['half', [40, 200, 80, 128], {}], ['locked', [40, 200, 80, 128], { alphaLocked: true }], ['white', [255, 255, 255, 255], {}],
      ['soft', [40, 200, 80, 128], { selection: soft }],
    ];
    for (const [name, below, limits] of cases) for (const kind of GRADIENT_KINDS) {
      const was = readBack(filled(1024, 64, below)), kept = stored(layGradient(was, 0, 0, new Gradient(kind, at, stops), limits));
      let most = 0;
      for (let left = 0; left < 1024; left += 64) {
        const sums = [0, 0, 0, 0];
        for (let y = 0; y < 64; y++) for (let x = left; x < left + 64; x++) {
          const share = limits.selection ? limits.selection.at(x, y) / 255 : 1;
          const wanted = byDefinition(WAYS[kind](at, x + 0.5, y + 0.5), stops, pixelAt(was, x, y), share, limits.alphaLocked);
          for (let c = 0; c < 4; c++) sums[c] += (kept[(y * 1024 + x) * 4 + c] - wanted[c]) / 4096;
        }
        most = Math.max(most, ...sums.map(Math.abs));
      }
      expect(most, `${name}, ${kind}`).toBeLessThan(0.02);
    }
  });

  it('has no noise where it is the same all round, whatever it is laid over', () => {
    const stops = [stop(0.2, BLUE, 0.503), stop(0.5, RED, 0.7), stop(0.7, RED, 0.7), stop(1, BLUE, 0.31)];
    for (const kind of GRADIENT_KINDS) for (const below of [[0, 0, 0, 0], [40, 200, 80, 128], [255, 255, 255, 255]]) {
      const at = line(100, 100, 180, 100), laid = layGradient(filled(200, 200, below), 0, 0, new Gradient(kind, at, stops, 0.77)), found = new Map<number, Set<string>>();
      for (let y = 0; y < 200; y++) for (let x = 0; x < 200; x++) {
        const t = WAYS[kind](at, x + 0.5, y + 0.5), part = t < 0.19 ? 0 : t > 0.51 && t < 0.69 ? 1 : 2;
        // (Once round, and near its middle, a pixel is more than it is elsewhere.)
        if (part === 2 || (kind === 'angle' && (t < 0.02 || Math.hypot(x - 100, y - 100) < 20))) continue;
        found.set(part, (found.get(part) ?? new Set()).add(pixelAt(laid, x, y).join()));
      }
      expect([...found.values()].map(({ size }) => size), kind).toEqual([1, 1]);
    }
  });

  it('fades a colour out in its own hue', () => {
    const laid = layGradient(filled(300, 40, [0, 0, 0, 0]), 0, 0, new Gradient('linear', line(0, 0, 300, 0), [stop(0, BLUE), stop(1, RED, 0)]));
    for (let x = 0; x < 240; x += 7) {
      const [r, g, b, a] = pixelAt(laid, x, 20);
      // As far as so few levels can tell.
      for (const [value, i] of [[r, 0], [g, 1], [b, 2]]) expect(Math.abs(value - BLUE[i])).toBeLessThanOrEqual(255 / a + 1);
    }
  });

  it('leaves what it has none of as it was, to the byte', () => {
    const was = filled(90, 40, (x, y) => [(x * 7) % 256, (y * 13) % 256, (x + y) % 256, (x * 3 + y) % 256]);
    const laid = layGradient(was, 0, 0, new Gradient('linear', line(0, 0, 45, 0), FADE));
    for (let y = 0; y < 40; y++) for (let x = 45; x < 90; x++) expect(pixelAt(laid, x, y)).toEqual(pixelAt(was, x, y));
    const selection = Mask.rect(90, 40, { x: 5, y: 5, w: 10, h: 10 }), inside = layGradient(was, 0, 0, new Gradient('linear', line(0, 0, 45, 0), TO_RED), { selection });
    for (let y = 0; y < 40; y++) for (let x = 0; x < 90; x++) {
      const isIn = x >= 5 && x < 15 && y >= 5 && y < 15;
      if (!isIn) expect(pixelAt(inside, x, y)).toEqual(pixelAt(was, x, y));
    }
    // And the image it was given.
    expect(was).toEqual(filled(90, 40, (x, y) => [(x * 7) % 256, (y * 13) % 256, (x + y) % 256, (x * 3 + y) % 256]));
  });

  it('is the same in tiles as whole', () => {
    const at = line(60, 40, 170, 130), noisy = (x: number, y: number) => [(x * 7) % 256, (y * 13) % 256, (x + y) % 256, x % 3 ? 255 : 100];
    for (const kind of GRADIENT_KINDS) {
      const gradient = new Gradient(kind, at, [stop(0, BLUE), stop(0.5, RED, 0.2), stop(0.5, BLUE), stop(1, RED)]), whole = layGradient(filled(200, 160, noisy), 0, 0, gradient);
      for (const [x, y, w, h] of [[0, 0, 128, 128], [128, 0, 72, 128], [0, 128, 128, 32], [128, 128, 72, 32]]) {
        const tile = layGradient(filled(w, h, (px, py) => noisy(x + px, y + py)), x, y, gradient);
        for (let row = 0; row < h; row += 5) for (let i = 0; i < w; i += 3) expect(pixelAt(tile, i, row), kind).toEqual(pixelAt(whole, x + i, y + row));
      }
    }
  });

  it('draws a hard edge smooth, at an angle too, and once round', () => {
    const stops = [stop(0, [0, 0, 0]), stop(0.5, [0, 0, 0]), stop(0.5, [255, 255, 255]), stop(1, [255, 255, 255])];
    for (const [kind, at] of [['linear', line(40, 30, 160, 70)], ['radial', line(100, 60, 170, 60)], ['reflected', line(40, 30, 160, 70)], ['angle', line(100, 60, 160, 95)]] as const) {
      const { data } = layGradient(filled(200, 120, [0, 0, 0, 0]), 0, 0, new Gradient(kind, at, stops));
      let between = 0, sum = 0, wanted = 0;
      for (let y = 0; y < 120; y++) for (let x = 0; x < 200; x++) {
        const value = data[(y * 200 + x) * 4];
        if (value > 0 && value < 255) between++;
        sum += value / 255;
        // How much of the pixel is on the bright side, by 8 × 8 places in it.
        for (let i = 0; i < 64; i++) wanted += Number(WAYS[kind](at, x + (i % 8 + 0.5) / 8, y + (Math.floor(i / 8) + 0.5) / 8) >= 0.5) / 64;
      }
      // About a pixel and a half wide, all along, and where it belongs.
      expect(between, kind).toBeGreaterThan(80);
      expect(between, kind).toBeLessThan(900);
      expect(Math.abs(sum - wanted), kind).toBeLessThan(wanted * 0.01);
    }
  });

  it('is as sharp far out as near its middle, once round', () => {
    const stops = [stop(0, [0, 0, 0]), stop(0.5, [0, 0, 0]), stop(0.5, [255, 255, 255]), stop(1, [255, 255, 255])], gradient = new Gradient('angle', line(0, 0, 100, 0), stops);
    // Its edge is to the left of the middle, and the jump from its end to its beginning to the right.
    for (const x of [-5000, -300, 300, 5000]) {
      const { data } = layGradient(filled(1, 12, [0, 0, 0, 0]), x, -6, gradient), column = Array.from({ length: 12 }, (_, i) => data[i * 4]);
      expect([column.slice(0, 4), column.slice(8)], String(x)).toEqual([Array(4).fill(255), Array(4).fill(0)]);
    }
  });

  it('is what the quick picture of it shows, but for the noise', () => {
    for (const kind of GRADIENT_KINDS) {
      const gradient = new Gradient(kind, line(30, 20, 150, 90), TO_RED, 0.8);
      const laid = layGradient(filled(180, 110, [0, 0, 0, 0]), 0, 0, gradient), picture = gradientPicture(gradient, 0, 0, 180, 110, 1);
      const [a, b] = [stored(laid), stored(picture)];
      expect(a.reduce((most, value, i) => Math.max(most, Math.abs(value - b[i])), 0), kind).toBeLessThanOrEqual(1);
      // One of whose pixels stand for several has the colour of their middles.
      const small = gradientPicture(gradient, 0, 0, 45, 27, 4);
      if (kind !== 'angle') expect(Math.abs(pixelAt(small, 20, 10)[0] - (pixelAt(laid, 81, 41)[0] + pixelAt(laid, 82, 42)[0]) / 2), kind).toBeLessThanOrEqual(2);
    }
  });
});

describe('spread', () => {
  it('moves places apart, as little as that takes', () => {
    expect(spread([0, 0.5, 1], 0.01)).toEqual([0, 0.5, 1]);
    expect(spread([0, 0.5, 0.5, 1], 0.1)).toEqual([0, 0.45, 0.55, 1].map(n => expect.closeTo(n, 12)));
    expect(spread([0, 0.5, 0.5, 0.5, 1], 0.1)).toEqual([0, 0.4, 0.5, 0.6, 1].map(n => expect.closeTo(n, 12)));
    // At its ends there is room to one side only.
    expect(spread([0, 0, 1, 1], 0.1)).toEqual([0, 0.1, 0.9, 1].map(n => expect.closeTo(n, 12)));
    // More than there is room for lie evenly.
    expect(spread([0.5, 0.5, 0.5], 1)).toEqual([0, 0.5, 1]);
    expect(spread([0.3], 0.1)).toEqual([0.3]);
  });

  it('keeps any number of them in order and between the ends', () => {
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let n = 0; n < 200; n++) {
      const places = Array.from({ length: 2 + Math.floor(random() * 15) }, () => Math.round(random() * 20) / 20).sort((a, b) => a - b), apart = random() * 0.1;
      const found = spread(places, apart), gap = Math.min(apart, 1 / (places.length - 1));
      expect(found.every((at, i) => at >= 0 && at <= 1 && (i === 0 || at - found[i - 1] >= gap - 1e-12))).toBe(true);
      const moved = Math.max(...found.map((at, i) => Math.abs(at - places[i])));
      expect(moved).toBeLessThanOrEqual(places.length * gap);
    }
  });
});
