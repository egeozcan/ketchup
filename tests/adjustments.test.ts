import { describe, expect, it } from 'vitest';
import {
  ADJUSTMENTS, CHANNELS, MAX_MAP_STOPS, adjustmentLabel, compileAdjustment, curveOf, curveThrough, filterOf, isFilter, sameAdjustment, whyWithoutEffect,
  type Adjustment, type Curve, type CurvePoint, type GradientMap, type Tone,
} from '../src/engine/adjustments.ts';
import { makeAdjustment, makeLayer } from './helpers.ts';

// Each kind against its formula as docs/plans/2026-12-24-layer-stack-plan.md
// §3.2 has it, or docs/plans/2026-12-27-smudge-liquify-gradients-filters-plan.md
// §5.2, written here a second time, plainly and in floating point.

type Rgb = [number, number, number];
const c = (v: number) => Math.min(1, Math.max(0, v));

/** What an adjustment makes of some colours, in one go. */
function made(type: string, settings: Adjustment['settings'], colours: readonly Rgb[]): Rgb[] {
  const bytes = Uint8ClampedArray.from(colours.flatMap((colour, i) => [...colour, i % 256]));
  compileAdjustment({ type, settings })!(bytes, { x: 0, y: 0, w: colours.length, scale: 1 });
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
  it('has settings that change nothing and starts with those, but for some that have none, and filters, which show at once', () => {
    const [none, others]: string[][] = [[], []];
    for (const [type, { neutral, start, label, compile }] of ADJUSTMENTS) {
      if (neutral && compile) {
        expect(made(type, neutral, COLOURS), label).toEqual(COLOURS);
        expect(made(type, neutral, GREYS), label).toEqual(GREYS);
      }
      if (neutral && sameAdjustment({ type, settings: start }, { type, settings: neutral })) continue;
      (neutral ? others : none).push(type);
      if (compile) expect(made(type, start, COLOURS), label).not.toEqual(COLOURS);
    }
    expect([none, others]).toEqual([['invert', 'posterize', 'threshold', 'gradient-map', 'blur', 'pixelate'], ['sharpen', 'noise']]);
  });

  it('is an adjustment, or a filter, of which all but Noise look around', () => {
    const filters = [...ADJUSTMENTS].filter(([, { isFilter }]) => isFilter);
    expect(filters.map(([type]) => type)).toEqual(['blur', 'sharpen', 'noise', 'pixelate']);
    for (const [type, { start, neutral }] of ADJUSTMENTS) {
      expect([type, filterOf({ type, settings: start }, 1) !== null, compileAdjustment({ type, settings: start }) !== null]).toEqual([type, ['blur', 'sharpen', 'pixelate'].includes(type), !['blur', 'sharpen', 'pixelate'].includes(type)]);
      if (neutral) expect(filterOf({ type, settings: neutral }, 1)).toBeNull();
    }
    const clipped = makeAdjustment('n', { type: 'noise', settings: {} }, { clipped: true });
    expect([clipped, makeAdjustment('i', { type: 'invert', settings: {} }), makeAdjustment('x', { type: 'mist', settings: {} }), makeLayer(4, 4)].map(isFilter)).toEqual([true, false, false, false]);
  });

  it('goes by sound settings, whatever was stored', () => {
    const stray: unknown[] = [null, undefined, 7, 'x', [], {}, { brightness: 'x', contrast: NaN, hue: Infinity, red: 3, rgb: [], shadows: 'no', tint: null, levels: '9', level: NaN, stops: [{ at: 0 }], reverse: 1, amount: [], colour: 'red' }];
    for (const [type, { start, neutral, normalize }] of ADJUSTMENTS) {
      // Where nothing is stored of the order it is the one there was before it could be told.
      const unset = type === 'hue-saturation' ? { ...start, lightnessFirst: false } : start;
      for (const stored of stray) expect(normalize(stored)).toEqual(unset);
      for (const settings of [start, neutral ?? start]) expect(normalize(JSON.parse(JSON.stringify(settings)))).toEqual(settings);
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
    expect([0, 1, 7.4, 900].map(levels => sound('posterize', { levels }))).toEqual([2, 2, 7, 255].map(levels => ({ levels })));
    expect([0, 127.6, 256].map(level => sound('threshold', { level }))).toEqual([1, 128, 255].map(level => ({ level })));
    expect([-4, 33.3, 101].map(amount => sound('noise', { amount, colour: true }))).toEqual([0, 33, 100].map(amount => ({ amount, colour: true })));
    expect([-1, 2.34, 1e9].map(radius => sound('blur', { radius, keepOutline: 1 }))).toEqual([0.3, 2.3, 100].map(radius => ({ radius, keepOutline: false })));
    expect(sound('sharpen', { amount: 999, radius: 6 })).toEqual({ amount: 300, radius: 5 });
    expect([1, 7.6, 257].map(size => sound('pixelate', { size, keepOutline: true }))).toEqual([2, 8, 256].map(size => ({ size, keepOutline: true })));
    // Stops in their order, each with a colour of its own and all of it, as brightness has neither the drawing's two nor nothing in its place.
    expect(sound('gradient-map', { reverse: true, stops: [
      { at: 1, colour: '#ABCDEF', alpha: 0.2 }, { at: 0.5, colour: 'stroke', alpha: 1 }, { at: 0.123456789, colour: '#010203' }, { at: 0, colour: 'blue', alpha: 1 },
    ] })).toEqual({ reverse: true, stops: [{ at: 0.12346, colour: '#010203', alpha: 1 }, { at: 1, colour: '#abcdef', alpha: 1 }] });
    const many = sound('gradient-map', { stops: Array.from({ length: 400 }, () => ({ at: 0.5, colour: '#000000', alpha: 1 })) }) as GradientMap;
    expect(many.stops).toHaveLength(MAX_MAP_STOPS);
  });

  it('says what it is, and whether another is the same', () => {
    expect([...ADJUSTMENTS.values()].map(({ label }) => label)).toEqual([
      'Brightness and contrast', 'Levels', 'Curves', 'Hue and saturation', 'Colour balance', 'Invert', 'Posterise', 'Threshold', 'Gradient map',
      'Blur', 'Sharpen', 'Noise', 'Pixelate',
    ]);
    expect(adjustmentLabel({ type: 'curves', settings: {} })).toBe('Curves');
    expect(adjustmentLabel({ type: 'toString', settings: {} })).toBe('Unknown adjustment');
    expect(compileAdjustment({ type: 'vibrance', settings: {} })).toBeNull();
    expect(sameAdjustment({ type: 'curves', settings: {} }, { type: 'curves', settings: ADJUSTMENTS.get('curves')!.start })).toBe(true);
    expect(sameAdjustment({ type: 'curves', settings: {} }, { type: 'levels', settings: {} })).toBe(false);
    expect(sameAdjustment({ type: 'invert', settings: {} }, { type: 'invert', settings: { x: 1 } })).toBe(true);
    expect(sameAdjustment({ type: 'vibrance', settings: {} }, { type: 'vibrance', settings: {} })).toBe(false);
  });

  it('names what only Photoshop has, and says why that changes nothing', () => {
    const vibrance = { type: 'psd:vibA', settings: { block: '' } };
    expect(adjustmentLabel(vibrance)).toBe('Vibrance, from Photoshop');
    expect(whyWithoutEffect(vibrance)).toContain('Ketchup has no such adjustment');
    expect(compileAdjustment(vibrance)).toBeNull();
    // One that an older build kept, or that can't be shown: there is such an adjustment by now.
    expect(adjustmentLabel({ type: 'psd:post', settings: {} })).toBe('Posterise, from Photoshop');
    expect(whyWithoutEffect({ type: 'psd:post', settings: {} })).toContain('couldn’t be read');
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
    for (const channel of CHANNELS) expect(ADJUSTMENTS.get('curves')!.start[channel]).toEqual([[0, 0], [255, 255]]);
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
    const type = 'hue-saturation', neutral = ADJUSTMENTS.get(type)!.neutral!, same = (a: object, b: object) => sameAdjustment({ type, settings: { ...a } }, { type, settings: { ...b } });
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

/** By the weights of the blend modes, to a whole number, half of one up. */
const brightnessOf = ([r, g, b]: Rgb) => Math.floor((30 * r + 59 * g + 11 * b) / 100 + 0.5);

describe('posterise', () => {
  it.each([2, 3, 4, 7, 100, 254, 255])('leaves %i values of each channel, as many levels to each and evenly from black to white', levels => {
    const some = made('posterize', { levels }, GREYS).map(([r]) => r), values = [...new Set(some)];
    expect(values).toEqual(Array.from({ length: levels }, (_, i) => Math.round(i * 255 / (levels - 1))));
    const counts = values.map(value => some.filter(other => other === value).length);
    expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
    // Each channel by itself.
    expect(made('posterize', { levels }, COLOURS)).toEqual(COLOURS.map(colour => colour.map(v => some[v])));
  });
});

describe('threshold', () => {
  it.each([1, 2, 128, 255])('makes white of what is at least as bright as %i, and black of the rest', level => {
    expect(made('threshold', { level }, GREYS).map(([r]) => r)).toEqual(GREYS.map(([v]) => (v >= level ? 255 : 0)));
    expect(made('threshold', { level }, COLOURS)).toEqual(COLOURS.map(colour => Array(3).fill(brightnessOf(colour) >= level ? 255 : 0)));
  });
});

describe('gradient map', () => {
  const stops = [{ at: 0.2, colour: '#102030', alpha: 1 }, { at: 0.5, colour: '#ff0000', alpha: 1 }, { at: 0.5, colour: '#00ff00', alpha: 1 }, { at: 1, colour: '#0080fe', alpha: 1 }];
  const wanted = (v: number): Rgb => {
    if (v < 0.2) return [16, 32, 48];
    if (v < 0.5) return [16, 32, 48].map((from, i) => from + ([255, 0, 0][i] - from) * (v - 0.2) / 0.3) as Rgb;
    return [0, 255, 0].map((from, i) => from + ([0, 128, 254][i] - from) * (v - 0.5) / 0.5) as Rgb;
  };

  it('gives each brightness its colour between the stops, that of the second where two are in one place', () => {
    const near = (settings: object, colours: readonly Rgb[], by: (v: number) => Rgb) => made('gradient-map', { ...settings }, colours).forEach((rgb, i) => {
      const colour = by(brightnessOf(colours[i]) / 255);
      rgb.forEach((v, k) => expect(Math.abs(v - colour[k]), `${colours[i]} became ${rgb}, not ${colour}`).toBeLessThanOrEqual(0.5 + 1e-3));
    });
    near({ stops }, GREYS, wanted);
    near({ stops }, COLOURS.slice(0, 3000), wanted);
    near({ stops, reverse: true }, GREYS, v => (v === 0.5 ? wanted(0.499999) : wanted(1 - v)));
  });

  it('makes greys of everything as it starts, and negatives of those reversed', () => {
    expect(made('gradient-map', {}, GREYS)).toEqual(GREYS);
    expect(made('gradient-map', { reverse: true }, GREYS)).toEqual(GREYS.map(([v]) => [255 - v, 255 - v, 255 - v]));
    expect(made('gradient-map', {}, COLOURS)).toEqual(COLOURS.map(colour => Array(3).fill(brightnessOf(colour))));
  });
});

describe('noise', () => {
  /** What it makes of mid-grey, opaque. */
  const grain = (settings: object, at: { x: number; y: number; w: number; h: number; scale?: number }) => {
    const bytes = new Uint8ClampedArray(at.w * at.h * 4).fill(128);
    compileAdjustment({ type: 'noise', settings: { ...settings } })!(bytes, { scale: 1, ...at });
    return Array.from({ length: at.w * at.h }, (_, i): Rgb => [bytes[i * 4], bytes[i * 4 + 1], bytes[i * 4 + 2]]);
  };

  // What is drawn with it looks as it did for good: these may never change.
  it('is the very same in every build', () => {
    const row = (settings: object, x: number, y: number) => grain(settings, { x, y, w: 8, h: 1 });
    expect({
      grey: [row({ amount: 100 }, 0, 0), row({ amount: 100 }, 4090, 4000)].map(rgbs => rgbs.map(([r]) => r)),
      colour: [row({ amount: 100, colour: true }, 0, 0), row({ amount: 30, colour: true }, 700, 123)],
    }).toEqual({
      grey: [[0, 106, 40, 121, 61, 152, 151, 144], [203, 177, 112, 98, 120, 90, 159, 198]],
      colour: [
        [[0, 97, 144], [106, 153, 204], [40, 142, 194], [121, 125, 116], [61, 150, 206], [152, 83, 40], [151, 199, 141], [144, 86, 195]],
        [[121, 116, 136], [161, 131, 119], [146, 147, 122], [132, 158, 136], [123, 138, 133], [137, 147, 157], [99, 110, 117], [145, 100, 145]],
      ],
    });
  });

  it('is the same however a page is cut, and another at each pixel', () => {
    const whole = grain({ amount: 50, colour: true }, { x: 0, y: 0, w: 64, h: 48 });
    for (const part of [{ x: 5, y: 7, w: 20, h: 11 }, { x: 63, y: 0, w: 1, h: 48 }, { x: 0, y: 47, w: 64, h: 1 }]) {
      expect(grain({ amount: 50, colour: true }, part)).toEqual(Array.from({ length: part.w * part.h }, (_, i) => (
        whole[(part.y + Math.floor(i / part.w)) * 64 + part.x + i % part.w])));
    }
  });

  it('is as strong as it is set, evenly spread, without a pattern, and as strong in every channel', () => {
    const side = 256, amount = 40, of = (settings: object, scale = 1) => grain(settings, { x: 900, y: 3000, w: side, h: side, scale });
    const meanOf = (values: readonly number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;
    const spread = (values: readonly number[]) => Math.sqrt(meanOf(values.map(v => (v - 128) ** 2)));
    const rgbs = of({ amount, colour: true }), channels = [0, 1, 2].map(k => rgbs.map(rgb => rgb[k] - 128));
    // A triangle from -s to s spreads by s/√6.
    for (const channel of channels) {
      expect(Math.abs(meanOf(channel))).toBeLessThan(0.5);
      expect(spread(channel.map(v => v + 128))).toBeCloseTo(1.28 * amount / Math.sqrt(6), 0);
    }
    const together = (a: readonly number[], b: readonly number[]) => meanOf(a.map((v, i) => v * b[i])) / meanOf(a.map(v => v * v));
    for (const [i, k] of [[0, 1], [0, 2], [1, 2]]) expect(Math.abs(together(channels[i], channels[k]))).toBeLessThan(0.02);
    for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [-1, 1], [2, 0], [0, 2], [7, 0], [0, 16]]) {
      const pairs = channels[0].flatMap((v, i) => {
        const x = i % side + dx, y = Math.floor(i / side) + dy;
        return x >= 0 && x < side && y < side ? [[v, channels[0][y * side + x]]] : [];
      });
      expect(Math.abs(together(pairs.map(([v]) => v), pairs.map(([, v]) => v))), `${dx}, ${dy}`).toBeLessThan(0.02);
    }
    const grey = of({ amount });
    expect(grey.every(([r, g, b]) => r === g && g === b)).toBe(true);
    // Of the mean of so many pixels there is as much less: that of 4 has half.
    expect(spread(of({ amount }, 0.5).map(([r]) => r))).toBeCloseTo(spread(grey.map(([r]) => r)) / 2, 0);
  });

  it('counts as the same without any, whatever colour that would have', () => {
    const same = (a: object, b: object) => sameAdjustment({ type: 'noise', settings: { ...a } }, { type: 'noise', settings: { ...b } });
    expect(same({ amount: 0, colour: true }, { amount: 0 })).toBe(true);
    expect(same({ amount: 1, colour: true }, { amount: 1 })).toBe(false);
    expect(same({}, { amount: 12, colour: false })).toBe(true);
  });
});
