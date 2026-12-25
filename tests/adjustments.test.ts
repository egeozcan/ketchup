import { describe, expect, it } from 'vitest';
import {
  ADJUSTMENTS, CHANNELS, adjustmentLabel, compileAdjustment, curveOf, curveThrough, sameAdjustment, whyWithoutEffect,
  type Adjustment, type Curve, type CurvePoint, type Tone,
} from '../src/engine/adjustments.ts';

// Each kind against its formula as docs/plans/2026-12-24-layer-stack-plan.md
// §3.2 has it, written here a second time, plainly and in floating point.

type Rgb = [number, number, number];
const c = (v: number) => Math.min(1, Math.max(0, v));

/** What an adjustment makes of some colours, in one go. */
function made(type: string, settings: Adjustment['settings'], colours: readonly Rgb[]): Rgb[] {
  const bytes = Uint8ClampedArray.from(colours.flatMap((colour, i) => [...colour, i % 256]));
  compileAdjustment({ type, settings })!(bytes);
  expect(colours.every((_, i) => bytes[i * 4 + 3] === i % 256), 'alpha').toBe(true);
  return colours.map((_, i) => [bytes[i * 4], bytes[i * 4 + 1], bytes[i * 4 + 2]]);
}

const GREYS = Array.from({ length: 256 }, (_, v): Rgb => [v, v, v]);
/** Every corner, edge and middle, and a spread of others: more than the memo holds. */
const COLOURS: Rgb[] = [
  ...[0, 1, 127, 128, 254, 255].flatMap(r => [0, 1, 127, 128, 254, 255].flatMap(g => [0, 1, 127, 128, 254, 255].map((b): Rgb => [r, g, b]))),
  ...Array.from({ length: 30000 }, (_, i): Rgb => [(i * 73) % 256, (i * 151 + (i >> 8)) % 256, (i * 199 + (i >> 5)) % 256]),
];

/** Whether each colour comes out as the formula has it, but for how the last half is rounded. */
function expectFormula(type: string, settings: Adjustment['settings'], formula: (rgb: Rgb) => Rgb, colours: readonly Rgb[] = [...GREYS, ...COLOURS]) {
  const results = made(type, settings, colours);
  let worst = 0, at = '';
  colours.forEach((colour, i) => {
    const wanted = formula(colour.map(v => v / 255) as Rgb).map(v => c(v) * 255);
    const off = Math.max(...wanted.map((v, k) => (Number.isFinite(v) ? Math.abs(v - results[i][k]) : Infinity)));
    if (off > worst) [worst, at] = [off, `${colour} became ${results[i]}, not ${wanted}`];
  });
  expect(worst, at).toBeLessThanOrEqual(0.5 + 1e-6);
}

const each = (f: (v: number) => number) => (rgb: Rgb): Rgb => rgb.map(f) as Rgb;

describe('every kind', () => {
  it('starts with settings that change nothing, but for Invert', () => {
    for (const [type, { neutral, label }] of ADJUSTMENTS) {
      if (type === 'invert') continue;
      expect(made(type, neutral, COLOURS), label).toEqual(COLOURS);
      expect(made(type, neutral, GREYS), label).toEqual(GREYS);
    }
  });

  it('goes by sound settings, whatever was stored', () => {
    const stray: unknown[] = [null, undefined, 7, 'x', [], {}, { brightness: 'x', contrast: NaN, hue: Infinity, red: 3, rgb: [], shadows: 'no', tint: null }];
    for (const [type, { neutral, normalize }] of ADJUSTMENTS) {
      // Where nothing is stored of the order it is the one there was before it could be told.
      const unset = type === 'hue-saturation' ? { ...neutral, lightnessFirst: false } : neutral;
      for (const stored of stray) expect(normalize(stored)).toEqual(unset);
      expect(normalize(JSON.parse(JSON.stringify(neutral)))).toEqual(neutral);
    }
    const sound = (type: string, stored: unknown) => ADJUSTMENTS.get(type)!.normalize(stored);
    expect(sound('brightness-contrast', { brightness: 1e9, contrast: -100.4 })).toEqual({ brightness: 100, contrast: -100 });
    expect(sound('levels', { rgb: { black: 300, white: 10, gamma: 0, outBlack: -4, outWhite: 90.6 } })).toMatchObject({
      rgb: { black: 254, white: 255, gamma: 0.1, outBlack: 0, outWhite: 91 }, red: { black: 0, white: 255, gamma: 1, outBlack: 0, outWhite: 255 },
    });
    expect(sound('levels', { blue: { black: 90, white: 90, gamma: 1.236 } })).toMatchObject({ blue: { black: 90, white: 91, gamma: 1.24 } });
    expect(sound('hue-saturation', { hue: 500, saturation: -200, colorize: 1, tint: { saturation: -5 } })).toEqual({
      hue: 180, saturation: -100, lightness: 0, colorize: false, tint: { hue: 0, saturation: 0, lightness: 0 }, lightnessFirst: false,
    });
    expect(sound('color-balance', { midtones: [10, '3', -900, 8], keepBrightness: false })).toEqual({
      shadows: [0, 0, 0], midtones: [10, 0, -100], highlights: [0, 0, 0], keepBrightness: false,
    });
  });

  it('says what it is, and whether another is the same', () => {
    expect([...ADJUSTMENTS.values()].map(({ label }) => label)).toEqual([
      'Brightness and contrast', 'Levels', 'Curves', 'Hue and saturation', 'Colour balance', 'Invert',
    ]);
    expect(adjustmentLabel({ type: 'curves', settings: {} })).toBe('Curves');
    expect(adjustmentLabel({ type: 'toString', settings: {} })).toBe('Unknown adjustment');
    expect(compileAdjustment({ type: 'vibrance', settings: {} })).toBeNull();
    expect(sameAdjustment({ type: 'curves', settings: {} }, { type: 'curves', settings: ADJUSTMENTS.get('curves')!.neutral })).toBe(true);
    expect(sameAdjustment({ type: 'curves', settings: {} }, { type: 'levels', settings: {} })).toBe(false);
    expect(sameAdjustment({ type: 'invert', settings: {} }, { type: 'invert', settings: { x: 1 } })).toBe(true);
    expect(sameAdjustment({ type: 'vibrance', settings: {} }, { type: 'vibrance', settings: {} })).toBe(false);
  });

  it('names what only Photoshop has, and says why that changes nothing', () => {
    const vibrance = { type: 'psd:vibA', settings: { block: '' } };
    expect(adjustmentLabel(vibrance)).toBe('Vibrance, from Photoshop');
    expect(whyWithoutEffect(vibrance)).toContain('Ketchup has no such adjustment');
    expect(compileAdjustment(vibrance)).toBeNull();
    for (const type of ['psd:levl', 'psd:', 'vibA', 'mist']) {
      expect(adjustmentLabel({ type, settings: {} })).toBe('Unknown adjustment');
      expect(whyWithoutEffect({ type, settings: {} })).toContain('newer Ketchup');
    }
  });
});

describe('brightness and contrast', () => {
  it.each([[-100, 0], [100, 0], [0, -100], [0, 100], [50, -30], [-20, 70], [100, 100], [-100, -100]])('of %i and %i follow GIMP\'s formula', (brightness, contrast) => {
    const b = brightness / 200, k = contrast / 100;
    expectFormula('brightness-contrast', { brightness, contrast }, each(v => ((b < 0 ? v * (1 + b) : v + (1 - v) * b) - 0.5) * Math.tan((k + 1) * Math.PI / 4) + 0.5));
  });
});

describe('levels', () => {
  const range = (change: object) => ({ black: 0, gamma: 1, white: 255, outBlack: 0, outWhite: 255, ...change });
  const formula = ({ black, gamma, white, outBlack, outWhite }: ReturnType<typeof range>) => (v: number) => (
    outBlack / 255 + c((v * 255 - black) / (white - black)) ** (1 / gamma) * (outWhite - outBlack) / 255);

  it.each([
    { black: 50, white: 200 }, { gamma: 0.1 }, { gamma: 9.99 }, { gamma: 2.2, black: 30 }, { black: 254, white: 255 }, { black: 0, white: 1 },
    { outBlack: 40, outWhite: 180 }, { outBlack: 255, outWhite: 0 },
  ])('for all colours, %j', change => {
    expectFormula('levels', { rgb: range(change) }, each(formula(range(change))));
  });

  it('makes everything at or below the input black the output black, with any midtones', () => {
    for (const gamma of [0.1, 0.5, 1, 3, 9.99]) {
      const results = made('levels', { rgb: range({ black: 100, gamma, outBlack: 20 }) }, GREYS);
      expect(new Set(results.slice(0, 101).flat())).toEqual(new Set([20]));
      expect(results[255]).toEqual([255, 255, 255]);
    }
  });

  it('for one colour come before those for all, and leave the others alone', () => {
    const red = range({ gamma: 2 }), rgb = range({ black: 40, white: 220, outWhite: 200 });
    expectFormula('levels', { red, rgb }, ([r, g, b]) => [formula(rgb)(formula(red)(r)), formula(rgb)(g), formula(rgb)(b)]);
    expectFormula('levels', { blue: range({ black: 100 }) }, ([r, g, b]) => [r, g, formula(range({ black: 100 }))(b)]);
  });
});

/** A natural cubic spline by solving for its second derivatives as a dense system. */
function spline(points: Curve): (x: number) => number {
  const n = points.length, rows = points.map(([x, y], i) => {
    const row = new Array(n + 1).fill(0);
    if (i === 0 || i === n - 1) row[i] = 1;
    else {
      const [x0, y0] = points[i - 1], [x2, y2] = points[i + 1];
      row[i - 1] = (x - x0) / 6; row[i] = (x2 - x0) / 3; row[i + 1] = (x2 - x) / 6;
      row[n] = (y2 - y) / (x2 - x) - (y - y0) / (x - x0);
    }
    return row as number[];
  });
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const by = rows[j][i] / rows[i][i];
      if (j !== i) for (let k = i; k <= n; k++) rows[j][k] -= by * rows[i][k];
    }
  }
  const bend = rows.map((row, i) => row[n] / row[i]);
  return x => {
    if (x <= points[0][0]) return points[0][1];
    if (x >= points[n - 1][0]) return points[n - 1][1];
    const i = points.findIndex(([at]) => at >= x), [x0, y0] = points[i - 1], [x1, y1] = points[i], h = x1 - x0, a = (x1 - x) / h, b = 1 - a;
    return a * y0 + b * y1 + ((a ** 3 - a) * bend[i - 1] + (b ** 3 - b) * bend[i]) * h ** 2 / 6;
  };
}

describe('curves', () => {
  const CURVES: CurvePoint[][] = [
    [[0, 0], [128, 180], [255, 255]], [[0, 255], [255, 0]], [[60, 0], [190, 255]], [[0, 90], [255, 90]], [[0, 0], [1, 255], [2, 0], [255, 255]],
    Array.from({ length: 16 }, (_, i): CurvePoint => [i * 17, (i * i * 37) % 256]),
  ];

  it.each(CURVES.map(points => [points]))('is a natural cubic spline, level beyond its ends: %j', curve => {
    const wanted = spline(curve);
    expectFormula('curves', { rgb: curve }, each(v => wanted(v * 255) / 255));
    for (const [x, y] of curve) expect(curveThrough(curve)(x)).toBeCloseTo(y);
  });

  it('for one colour come before those for all', () => {
    const [bent, turned] = [spline(CURVES[0]), spline(CURVES[1])];
    expectFormula('curves', { green: CURVES[0], rgb: CURVES[1] }, ([r, g, b]) => [1 - r, turned(bent(g * 255)) / 255, 1 - b]);
  });

  it('takes stored points in their order, one for each input, and no fewer than two', () => {
    expect(curveOf([[200, 10], [3, 4], [200, 20], [-5, 300], ['x', 3], [7], null])).toEqual([[0, 255], [3, 4], [200, 20]]);
    expect(curveOf([[9, 9]])).toEqual([[0, 0], [255, 255]]);
    expect(curveOf(Array.from({ length: 40 }, (_, i) => [i, i]))).toHaveLength(16);
    for (const channel of CHANNELS) expect(ADJUSTMENTS.get('curves')!.neutral[channel]).toEqual([[0, 0], [255, 255]]);
  });
});

/** Hue in turns, saturation and lightness, and back, by the textbook. */
function hslOf([r, g, b]: Rgb): Rgb {
  const x = Math.max(r, g, b), n = Math.min(r, g, b), d = x - n, l = (x + n) / 2;
  if (!d) return [0, 0, l];
  const h = x === r ? ((g - b) / d + 6) % 6 : x === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, l > 0.5 ? d / (2 - x - n) : d / (x + n), l];
}
function rgbOf([h, s, l]: Rgb): Rgb {
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  return [1 / 3, 0, -1 / 3].map(third => {
    const t = ((h + third) % 1 + 1) % 1;
    return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p;
  }) as Rgb;
}

describe('hue and saturation', () => {
  const lighter = (rgb: Rgb, lightness: number) => rgb.map(v => (lightness < 0 ? v * (1 + lightness / 100) : v + (1 - v) * lightness / 100)) as Rgb;
  const shifted = (hue: number, saturation: number, lightness: number) => (rgb: Rgb): Rgb => {
    const [h, S, L] = hslOf(rgb), s = saturation / 100;
    let out = rgbOf([h + hue / 360, S, L]);
    if (S > 0 && s > 0) out = out.map(v => v + (v - L) * (1 / (s + S >= 1 ? S : 1 - s) - 1)) as Rgb;
    if (S > 0 && s < 0) out = out.map(v => L + (v - L) * (1 + s)) as Rgb;
    return lighter(out, lightness);
  };

  it.each([
    [180, 0, 0], [-180, 0, 0], [60, 0, 0], [-37, 0, 0], [0, 100, 0], [0, -100, 0], [0, 50, 0], [0, -50, 0], [0, 0, 100], [0, 0, -100], [0, 0, 30], [120, 60, -40],
  ])('of %i, %i and %i follow the formula, for colours it has met and for others', (hue, saturation, lightness) => {
    expectFormula('hue-saturation', { hue, saturation, lightness }, shifted(hue, saturation, lightness), [...GREYS, ...COLOURS, ...COLOURS]);
  });

  it.each([[0, 40, 30], [-50, 100, -60], [120, -30, 50], [10, 0, -20], [0, 0, 100]])('of %i, %i and %i change the lightness before the rest where that is set', (hue, saturation, lightness) => {
    expectFormula('hue-saturation', { hue, saturation, lightness, lightnessFirst: true }, rgb => (
      // (White is just that, and not a hair less.)
      shifted(hue, saturation, 0)(lighter(rgb, lightness).map(v => Number(v.toFixed(12))) as Rgb)));
  });

  it('are of the new order as they start, which counts for nothing until there is lightness', () => {
    const type = 'hue-saturation', { neutral } = ADJUSTMENTS.get(type)!, same = (a: object, b: object) => sameAdjustment({ type, settings: { ...a } }, { type, settings: { ...b } });
    expect(neutral).toMatchObject({ lightnessFirst: true });
    expect(same({}, neutral)).toBe(true);
    expect(same({ saturation: 20, tint: { lightness: 9 } }, { ...neutral, saturation: 20, tint: { lightness: 9 } })).toBe(true);
    expect(same({ saturation: 20, lightness: 9 }, { ...neutral, saturation: 20, lightness: 9 })).toBe(false);
    expect(same({ colorize: true, tint: { lightness: 9 } }, { colorize: true, tint: { lightness: 9 }, lightnessFirst: true })).toBe(false);
    expect(same({ colorize: true, lightness: 9 }, { colorize: true, lightness: 9, lightnessFirst: true })).toBe(true);
  });

  it('leave every grey as it is, white paper too, at any hue and saturation', () => {
    for (const hue of [-180, 45, 180]) for (const saturation of [-100, -1, 1, 60, 100]) expect(made('hue-saturation', { hue, saturation }, GREYS)).toEqual(GREYS);
  });

  it('make greys of everything at a saturation of -100', () => {
    for (const [r, g, b] of made('hue-saturation', { saturation: -100 }, COLOURS)) expect([g, b]).toEqual([r, r]);
  });

  it.each([[0, 25, 0], [-140, 100, 0], [200 - 360, 60, 35], [90, 0, -20]])('colorize with a tint of %i, %i and %i, whatever else is set', (hue, saturation, lightness) => {
    const settings = { hue: 77, saturation: -5, lightness: 9, colorize: true, tint: { hue, saturation, lightness } };
    const tinted = (rgb: Rgb) => rgbOf([(hue + 360) / 360, saturation / 100, hslOf(rgb)[2]]);
    expectFormula('hue-saturation', settings, rgb => lighter(tinted(rgb), lightness));
    expectFormula('hue-saturation', { ...settings, lightnessFirst: true }, rgb => tinted(lighter(rgb, lightness)));
  });
});

describe('colour balance', () => {
  const near = (d: number) => c(d / 0.25 + 0.5);
  const balanced = ({ shadows = [0, 0, 0], midtones = [0, 0, 0], highlights = [0, 0, 0] }: Partial<Record<Tone, number[]>>) => (rgb: Rgb): Rgb => rgb.map((v, i) => c(v + 0.7 * (
    shadows[i] / 100 * near(1 / 3 - v) + midtones[i] / 100 * near(v - 1 / 3) * near(2 / 3 - v) + highlights[i] / 100 * near(v - 2 / 3)))) as Rgb;

  it.each([
    { shadows: [100, 0, 0] }, { midtones: [0, -100, 0] }, { highlights: [0, 0, 100] }, { shadows: [-100, 100, 40], midtones: [30, 20, 10], highlights: [100, 100, -100] },
  ])('of %j follows GIMP\'s formula, with and without keeping the brightness', tones => {
    expectFormula('color-balance', { ...tones, keepBrightness: false }, balanced(tones));
    expectFormula('color-balance', { ...tones, keepBrightness: true }, rgb => {
      const [h, s] = hslOf(balanced(tones)(rgb));
      return rgbOf([h, s, hslOf(rgb)[2]]);
    });
  });

  it('keeps black, white and the lightness of all', () => {
    const settings = { shadows: [80, -20, 0], midtones: [100, 0, -100], highlights: [30, 0, 60] };
    expect(made('color-balance', settings, [[0, 0, 0], [255, 255, 255]])).toEqual([[0, 0, 0], [255, 255, 255]]);
    made('color-balance', settings, COLOURS).forEach((rgb, i) => {
      const sum = (of: Rgb) => Math.max(...of) + Math.min(...of);
      expect(Math.abs(sum(rgb) - sum(COLOURS[i]))).toBeLessThanOrEqual(1);
    });
  });
});

it('Invert turns every value over', () => {
  expectFormula('invert', {}, each(v => 1 - v));
});
