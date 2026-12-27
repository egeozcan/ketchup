import type { Layer, LayerSnapshot } from '../types.js';
import { rgbOf } from '../utils/colour.js';
import { normalizeStops, stopsAlong, type GradientStop } from '../utils/gradients.js';
import type { PixelRect } from '../utils/image-diff.js';
import { blurOf, pixelateOf, sharpenOf } from './blur.js';

/**
 * What an adjustment layer does to the colours below it. The settings are
 * replaced, never written to: what is worked out from them is kept by them.
 */
export interface Adjustment {
  /** A key of `ADJUSTMENTS`; one that isn't there (a newer build's) changes nothing. */
  readonly type: string;
  /** As stored, which may be anything: read them through the kind's `normalize`. */
  readonly settings: Readonly<Record<string, unknown>>;
}

export type Settings = Adjustment['settings'];
/** Which pixels some bytes are: of rows of `w`, the first at (x, y) of a picture that is the page at `scale`, or at 1 one that is to look like the page itself (`StackSource.standsIn`). */
export interface PixelsAt { x: number; y: number; w: number; scale: number }
/** Changes the colours of straight RGBA in place, and leaves its alpha alone. */
export type Run = (rgba: Uint8ClampedArray, at: PixelsAt) => void;

/** Straight RGBA of a rectangle of a picture. */
export interface Pixels extends PixelRect {
  data: Uint8ClampedArray;
  /** How long the picture's sides are in its pixels: the last of a reduced one may stand for less than a whole. */
  page: { width: number; height: number };
}

/** Premultiplied means of a picture's pixels in 16 bits a channel, four to a cell: those that `x`, `y`, `w` and `h` say of a grid from its corner on. */
export interface Cells extends PixelRect {
  /** In pixels, and not always a whole number: the grid's lines then lie on the nearest. */
  side: number;
  data: Uint16Array;
}

/** What makes pixels of those around them, at one scale. */
export interface Filter {
  /** How many pixels around a pixel it depends on. */
  reach: number;
  /** Where it looks so far around that its input is kept averaged: in cells of which side, and how many it needs around those of the pixels it makes. Null: it is given the pixels. */
  cells: { side: number; around: number } | null;
  /** Nothing of what it is laid on is needed, if it is laid there whole. */
  covers: boolean;
  /** It changes coverage: what it makes has edges of its own. */
  edges: boolean;
  /** It spreads what there is, so that little may be left of a single thing. */
  spreads: boolean;
  /** How many pixels of an ordinary adjustment one of its takes, with reading and writing them. */
  work: number;
  /** What becomes of `below`, by its `input`: that very thing or, with `cells`, those of as much as it asked for. */
  run(below: Pixels, input: Pixels | Cells): Uint8ClampedArray;
}

export interface AdjustmentKind {
  label: string;
  /** Listed as a filter, not as an adjustment, and when added for the active layer alone: clipped, it is for the one directly below it (`StackDraft`). */
  isFilter: boolean;
  /** What a new one has, and one that is reset. */
  start: Settings;
  /** The settings that change nothing; null where a kind has none, as Invert. */
  neutral: Settings | null;
  /** Settings to go by, whatever was stored: only these are given to the others. */
  normalize(stored: unknown): Settings;
  /** The same settings for all that do the same, where there are others that do. */
  seen?(settings: Settings): Settings;
  /** What it does to each pixel by itself; not of a kind that has `filter`. */
  compile?(settings: Settings): Run;
  /** How many pixels of an ordinary adjustment one takes with that. */
  work(settings: Settings): number;
  /** What a kind that looks around a pixel does, in a picture at `scale`; null where that is nothing. */
  filter?(settings: Settings, scale: number): Filter | null;
}

// ── Settings ──────────────────────────────────────────────

export const CHANNELS = ['rgb', 'red', 'green', 'blue'] as const;
/** All three colours at once, or one of them. What is set for that comes first. */
export type Channel = typeof CHANNELS[number];

export type BrightnessContrast = Readonly<{ brightness: number; contrast: number }>;

/** Input from `black` to `white` becomes output from `outBlack` to `outWhite`, in bytes, with midtones lightened by a `gamma` over 1. */
export type LevelsRange = Readonly<{ black: number; gamma: number; white: number; outBlack: number; outWhite: number }>;
export type Levels = Readonly<Record<Channel, LevelsRange>>;

/** Input and output, 0 to 255. */
export type CurvePoint = readonly [input: number, output: number];
/** Two points or more, by their input, of which each has another. */
export type Curve = readonly CurvePoint[];
export type Curves = Readonly<Record<Channel, Curve>>;
export const MAX_CURVE_POINTS = 16;

export type Hsl = Readonly<{ hue: number; saturation: number; lightness: number }>;
/**
 * With `colorize` everything takes the one colour that `tint` says, instead of
 * what the others do to each. Photoshop changes the lightness before the rest,
 * and so does every new one; without `lightnessFirst`, as in drawings from
 * before there was this setting, it comes last, so that those look as ever.
 */
export type HueSaturation = Hsl & Readonly<{ colorize: boolean; tint: Hsl; lightnessFirst: boolean }>;

export const TONES = ['shadows', 'midtones', 'highlights'] as const;
export type Tone = typeof TONES[number];
/** From cyan to red, magenta to green and yellow to blue, for each tone. */
export type ColorBalance = Readonly<Record<Tone, readonly [red: number, green: number, blue: number]>> & Readonly<{ keepBrightness: boolean }>;

/** How many values are left of each channel's. */
export type Posterize = Readonly<{ levels: number }>;
/** From which brightness on all is white, 1 to 255. */
export type Threshold = Readonly<{ level: number }>;
/** The colours that take the place of brightness, black's first or with `reverse` last. Each stop has one of its own, and all of it. */
export type GradientMap = Readonly<{ stops: readonly GradientStop[]; reverse: boolean }>;
/** So many stops can one have that comes from elsewhere. (People can add them up to `MAX_STOPS`.) */
export const MAX_MAP_STOPS = 256;
/** In percent, the same for all channels or for each its own. */
export type Noise = Readonly<{ amount: number; colour: boolean }>;
/** `radius`: the standard deviation, in pixels. With `keepOutline` coverage stays as it is, and only colours are blurred. */
export type Blur = Readonly<{ radius: number; keepOutline: boolean }>;
/** `amount` in percent. */
export type Sharpen = Readonly<{ amount: number; radius: number }>;
/** `size`: the side of its squares, in pixels. */
export type Pixelate = Readonly<{ size: number; keepOutline: boolean }>;
/** How far each setting of a filter goes that is a length on the page, and so grows and shrinks with it (`resizedAdjustment`). */
const LENGTHS: Readonly<Record<string, Readonly<{ key: string; least: number; most: number; places: number; what: string }>>> = {
  blur: { key: 'radius', least: 0.3, most: 100, places: 1, what: 'radius' },
  sharpen: { key: 'radius', least: 0.3, most: 5, places: 1, what: 'radius' },
  pixelate: { key: 'size', least: 2, most: 256, places: 0, what: 'size' },
};

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const partOf = (value: unknown, key: string): unknown => (isObject(value) ? value[key] : undefined);

/** A number that was stored, brought into its range and to whole ones (or hundredths). */
function number(value: unknown, min: number, max: number, otherwise: number, places = 0): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return otherwise;
  return Number(Math.max(min, Math.min(max, value)).toFixed(places)) + 0;
}

const percent = (value: unknown, otherwise = 0) => number(value, -100, 100, otherwise);

const forChannels = <T>(make: (channel: Channel) => T): Record<Channel, T> => (
  { rgb: make('rgb'), red: make('red'), green: make('green'), blue: make('blue') });

function levelsRange(stored: unknown): LevelsRange {
  const black = number(partOf(stored, 'black'), 0, 254, 0);
  return {
    black, gamma: number(partOf(stored, 'gamma'), 0.1, 9.99, 1, 2), white: number(partOf(stored, 'white'), black + 1, 255, 255),
    outBlack: number(partOf(stored, 'outBlack'), 0, 255, 0), outWhite: number(partOf(stored, 'outWhite'), 0, 255, 255),
  };
}

const STRAIGHT: Curve = [[0, 0], [255, 255]];

/** Points in their order, the last of those with the same input; a straight line where that leaves fewer than two. */
export function curveOf(stored: unknown): Curve {
  const byInput = new Map<number, number>();
  for (const point of Array.isArray(stored) ? stored : []) {
    const [input, output] = Array.isArray(point) ? point.map(value => number(value, 0, 255, NaN)) : [];
    if (input >= 0 && output >= 0) byInput.set(input, output);
  }
  const points = [...byInput].sort(([a], [b]) => a - b).slice(0, MAX_CURVE_POINTS);
  return points.length < 2 ? STRAIGHT : points;
}

const toneOf = (stored: unknown): [number, number, number] => {
  const [red, green, blue] = Array.isArray(stored) ? stored : [];
  return [percent(red), percent(green), percent(blue)];
};

const BLACK_TO_WHITE: readonly GradientStop[] = [{ at: 0, colour: '#000000', alpha: 1 }, { at: 1, colour: '#ffffff', alpha: 1 }];

function gradientMapOf(stored: unknown): GradientMap {
  const given = partOf(stored, 'stops');
  // The drawing's own two colours are nothing to it, as those change.
  const own = Array.isArray(given) ? given.filter(stop => !['stroke', 'fill'].includes(partOf(stop, 'colour') as string)) : null;
  return { stops: normalizeStops(own, MAX_MAP_STOPS)?.map(stop => ({ ...stop, alpha: 1 })) ?? BLACK_TO_WHITE, reverse: partOf(stored, 'reverse') === true };
}

// ── What they do ──────────────────────────────────────────

const clip = (value: number): number => Math.max(0, Math.min(1, value));

/** What becomes of one channel's value, 0 to 1, whatever the others are. */
type Tonal = (value: number) => number;

/** Does something to each channel by itself, by way of three tables. */
function byTables(red: Tonal, green = red, blue = red): Run {
  const [r, g, b] = [red, green, blue].map(of => Uint8ClampedArray.from({ length: 256 }, (_, v) => clip(of(v / 255)) * 255));
  return rgba => {
    for (let i = 0; i < rgba.length; i += 4) {
      rgba[i] = r[rgba[i]];
      rgba[i + 1] = g[rgba[i + 1]];
      rgba[i + 2] = b[rgba[i + 2]];
    }
  };
}

/** The same with what is set for one colour, then for all three. */
function byChannels(make: (channel: Channel) => Tonal): Run {
  const all = make('rgb');
  const [red, green, blue] = (['red', 'green', 'blue'] as const).map(channel => {
    const own = make(channel);
    return (value: number) => all(clip(own(value)));
  });
  return byTables(red, green, blue);
}

/** GIMP's. */
function brightnessContrast({ brightness, contrast }: BrightnessContrast): Tonal {
  const b = brightness / 200, slope = Math.tan((contrast / 100 + 1) * Math.PI / 4);
  return v => ((b < 0 ? v * (1 + b) : v + (1 - v) * b) - 0.5) * slope + 0.5;
}

function levels({ black, gamma, white, outBlack, outWhite }: LevelsRange): Tonal {
  // Clipped before the power, which there is none of for what lies below black.
  return v => (outBlack + clip((v * 255 - black) / (white - black)) ** (1 / gamma) * (outWhite - outBlack)) / 255;
}

/** A natural cubic spline through the points, level beyond the ends and within 0 to 255, as those are. */
export function curveThrough(points: Curve): (input: number) => number {
  const last = points.length - 1;
  // The second derivatives, none at either end, by elimination.
  const bend = new Float64Array(last + 1), rest = new Float64Array(last + 1);
  for (let i = 1; i < last; i++) {
    const [[x0, y0], [x1, y1], [x2, y2]] = points.slice(i - 1, i + 2);
    const share = (x1 - x0) / (x2 - x0), by = share * bend[i - 1] + 2;
    bend[i] = (share - 1) / by;
    rest[i] = (6 * ((y2 - y1) / (x2 - x1) - (y1 - y0) / (x1 - x0)) / (x2 - x0) - share * rest[i - 1]) / by;
  }
  for (let i = last - 1; i > 0; i--) bend[i] = bend[i] * bend[i + 1] + rest[i];
  return input => {
    if (input <= points[0][0]) return points[0][1];
    if (input >= points[last][0]) return points[last][1];
    const i = points.findIndex(([x]) => x > input), [x0, y0] = points[i - 1], [x1, y1] = points[i];
    const h = x1 - x0, a = (x1 - input) / h, b = (input - x0) / h;
    const output = a * y0 + b * y1 + ((a ** 3 - a) * bend[i - 1] + (b ** 3 - b) * bend[i]) * h * h / 6;
    return Math.max(0, Math.min(255, output));
  };
}

/** A pixel's channels, 0 to 1. */
type Rgb = Float64Array;

/** How much of its chroma a colour of a hue (0 to 6 around the circle) has in the channel at `from`: 0 for red, 4 for green, 2 for blue. */
const shareOf = (hue: number, from: number): number => clip(Math.abs(((hue + from) % 6 + 6) % 6 - 3) - 1);

/** A value that much lighter, or darker below 0. (1 at the most: a hair more, and what follows would divide by nothing.) */
const lightened = (value: number, by: number): number => (by < 0 ? value * (1 + by) : Math.min(1, value + (1 - value) * by));

/** What hue, saturation and lightness, by HSL, do to a colour. */
function shiftHsl({ hue, saturation, lightness }: Hsl, lightnessFirst: boolean): (rgb: Rgb) => void {
  const turn = hue / 60, s = saturation / 100, l = lightness / 100;
  const lighten = (rgb: Rgb) => {
    if (l) for (let i = 0; i < 3; i++) rgb[i] = lightened(rgb[i], l);
  };
  return rgb => {
    if (lightnessFirst) lighten(rgb);
    const [r, g, b] = rgb, max = Math.max(r, g, b), min = Math.min(r, g, b), chroma = max - min, middle = (max + min) / 2;
    // A grey has no hue to turn, and no colour to strengthen.
    if (chroma > 0) {
      if (turn) {
        const was = max === r ? (g - b) / chroma : max === g ? 2 + (b - r) / chroma : 4 + (r - g) / chroma;
        for (let i = 0; i < 3; i++) rgb[i] = min + chroma * shareOf(was + turn, (6 - 2 * i) % 6);
      }
      const saturated = chroma / (1 - Math.abs(2 * middle - 1));
      const by = s > 0 ? 1 / (s + saturated >= 1 ? saturated : 1 - s) : 1 + s;
      if (s) for (let i = 0; i < 3; i++) rgb[i] = middle + (rgb[i] - middle) * by;
    }
    if (!lightnessFirst) lighten(rgb);
  };
}

const MEMO_BITS = 14;

/** Does something to whole pixels that takes a while, and keeps what became of the colours it met last. */
function byColours(change: (rgb: Rgb) => void): Run {
  const colours = new Int32Array(1 << MEMO_BITS).fill(-1), made = new Uint8ClampedArray(3 << MEMO_BITS), rgb = new Float64Array(3);
  return rgba => {
    for (let i = 0; i < rgba.length; i += 4) {
      const colour = rgba[i] << 16 | rgba[i + 1] << 8 | rgba[i + 2], slot = Math.imul(colour, 0x9e3779b1) >>> (32 - MEMO_BITS), at = slot * 3;
      if (colours[slot] !== colour) {
        colours[slot] = colour;
        for (let c = 0; c < 3; c++) rgb[c] = rgba[i + c] / 255;
        change(rgb);
        for (let c = 0; c < 3; c++) made[at + c] = rgb[c] * 255;
      }
      rgba[i] = made[at];
      rgba[i + 1] = made[at + 1];
      rgba[i + 2] = made[at + 2];
    }
  };
}

/** Gives everything one hue and saturation: what is left of a pixel is its lightness, half of its greatest channel with its least. */
function colorize({ hue, saturation, lightness }: Hsl, lightnessFirst: boolean): Run {
  const made = new Uint8ClampedArray(511 * 3), before = lightnessFirst ? lightness / 100 : 0, after = lightnessFirst ? 0 : lightness / 100;
  for (let sum = 0; sum <= 510; sum++) {
    const middle = lightened(sum / 510, before), chroma = (1 - Math.abs(2 * middle - 1)) * saturation / 100;
    for (let i = 0; i < 3; i++) {
      made[sum * 3 + i] = 255 * lightened(middle + chroma * (shareOf(hue / 60, (6 - 2 * i) % 6) - 0.5), after);
    }
  }
  return rgba => {
    for (let i = 0; i < rgba.length; i += 4) {
      const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
      const at = 3 * ((r > g ? (r > b ? r : b) : g > b ? g : b) + (r < g ? (r < b ? r : b) : g < b ? g : b));
      rgba[i] = made[at];
      rgba[i + 1] = made[at + 1];
      rgba[i + 2] = made[at + 2];
    }
  };
}

/** GIMP's. */
function colorBalance({ shadows, midtones, highlights, keepBrightness }: ColorBalance): Run {
  const near = (distance: number) => clip(distance * 4 + 0.5);
  const [red, green, blue] = [0, 1, 2].map(i => (v: number) => clip(v + 0.7 / 100 * (
    shadows[i] * near(1 / 3 - v) + midtones[i] * near(v - 1 / 3) * near(2 / 3 - v) + highlights[i] * near(v - 2 / 3))));
  if (!keepBrightness) return byTables(red, green, blue);
  const [rs, gs, bs] = [red, green, blue].map(of => Float64Array.from({ length: 256 }, (_, v) => of(v / 255) * 255));
  return rgba => {
    for (let i = 0; i < rgba.length; i += 4) {
      const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2], r1 = rs[r], g1 = gs[g], b1 = bs[b];
      const was = Math.max(r, g, b) + Math.min(r, g, b), is = Math.max(r1, g1, b1) + Math.min(r1, g1, b1);
      // With its hue and HSL saturation, the lightness it had; black and white have neither to keep.
      const room = 255 - Math.abs(is - 255), by = room > 0 ? (255 - Math.abs(was - 255)) / room : 0;
      rgba[i] = (was + (2 * r1 - is) * by) / 2;
      rgba[i + 1] = (was + (2 * g1 - is) * by) / 2;
      rgba[i + 2] = (was + (2 * b1 - is) * by) / 2;
    }
  };
}

/** By the weights that the blend modes go by, 0 to 255 (and in whole numbers, so that a grey has just its own). */
export const brightnessOf = (r: number, g: number, b: number): number => (30 * r + 59 * g + 11 * b + 50) / 100 | 0;

/** Gives each pixel the colour that `colourOf` has for its brightness. */
function byBrightness(colourOf: (brightness: number) => readonly number[]): Run {
  const made = Uint8ClampedArray.from(Array.from({ length: 256 }, (_, v) => colourOf(v)).flat());
  return rgba => {
    for (let i = 0; i < rgba.length; i += 4) {
      const at = 3 * brightnessOf(rgba[i], rgba[i + 1], rgba[i + 2]);
      rgba[i] = made[at];
      rgba[i + 1] = made[at + 1];
      rgba[i + 2] = made[at + 2];
    }
  };
}

/** The colour that some stops have at a place, 0 to 1; where two are in one place, that of the second. */
function colourBetween(stops: readonly GradientStop[], place: number): readonly number[] {
  const next = stops.findIndex(({ at }) => at > place);
  if (next <= 0) return rgbOf(stops.at(next)!.colour);
  const { at, colour } = stops[next - 1], to = rgbOf(stops[next].colour), share = (place - at) / (stops[next].at - at);
  return rgbOf(colour).map((value, i) => value + (to[i] - value) * share);
}

/** 32 bits out of 32, each of which hangs on all (MurmurHash3's last step). */
function mixed(bits: number): number {
  let h = bits ^ bits >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h = Math.imul(h ^ h >>> 13, 0xc2b2ae35);
  return h ^ h >>> 16;
}

/** A number for those bits between -1 and 1, those near 0 the most likely. */
const spreadOf = (bits: number): number => ((bits >>> 16) + (bits & 0xffff)) / 65535 - 1;

/**
 * Grain that hangs on a pixel's place on the page alone, so that every picture
 * and export has the same. (No two pixels of a page begin with the same bits.)
 * In a reduced picture, whose pixels are several of the page's, there is as
 * much of it as their mean has. How it comes out may never change.
 */
function noise({ amount, colour }: Noise): Run {
  return (rgba, { x, y, w, scale }) => {
    const strength = 1.28 * amount * scale;
    if (strength === 0) return;
    for (let i = 0, row = y; i < rgba.length; row++) {
      let bits = Math.imul(row, 0x165667b1) + Math.imul(x, 0x27d4eb2f);
      for (const end = i + 4 * w; i < end; i += 4, bits += 0x27d4eb2f) {
        const by = strength * spreadOf(mixed(bits));
        rgba[i] += by;
        rgba[i + 1] += colour ? strength * spreadOf(mixed(bits + 0x9e3779b9)) : by;
        rgba[i + 2] += colour ? strength * spreadOf(mixed(bits + 0x3c6ef372)) : by;
      }
    }
  };
}

// ── The kinds ─────────────────────────────────────────────

interface Extras<S> {
  isFilter?: boolean;
  /** What a new one has other than what comes of no settings at all. */
  start?: Partial<S>;
  /** What changes nothing, where a new one does something; null where all do. */
  neutral?: S | null;
  seen?: (settings: S) => S;
  work?: (settings: S) => number;
}

/** A length of `LENGTHS` that was stored. */
const lengthOf = (type: keyof typeof LENGTHS & string, stored: unknown, otherwise: number): number => {
  const { key, least, most, places } = LENGTHS[type];
  return number(partOf(stored, key), least, most, otherwise, places);
};

/** A kind that looks at no pixel but the one it changes. */
const kind = <S extends Settings>(
  label: string, normalize: (stored: unknown) => S, compile: (settings: S) => Run, { isFilter = false, start, neutral, seen, work = () => 1 }: Extras<S> = {},
): AdjustmentKind => ({
  label, isFilter, start: normalize(start), neutral: neutral === undefined ? normalize(start) : neutral, normalize,
  compile: settings => compile(settings as S), work: settings => work(settings as S), ...(seen ? { seen: settings => seen(settings as S) } : {}),
});

/** One that looks at those around it, too. */
const wide = <S extends Settings>(
  label: string, normalize: (stored: unknown) => S, filter: (settings: S, scale: number) => Filter | null, { neutral = null, seen }: Extras<S> = {},
): AdjustmentKind => ({
  label, isFilter: true, start: normalize({}), neutral, normalize, work: settings => filter(settings as S, 1)?.work ?? 0,
  filter: (settings, scale) => filter(settings as S, scale), ...(seen ? { seen: settings => seen(settings as S) } : {}),
});

/** The kinds there are, by `Adjustment.type`, in the order they are offered. (A map, so no stored name finds what an object inherits.) */
export const ADJUSTMENTS = new Map<string, AdjustmentKind>([
  ['brightness-contrast', kind('Brightness and contrast', (stored): BrightnessContrast => (
    { brightness: percent(partOf(stored, 'brightness')), contrast: percent(partOf(stored, 'contrast')) }),
  settings => byTables(brightnessContrast(settings)))],
  ['levels', kind('Levels', (stored): Levels => forChannels(channel => levelsRange(partOf(stored, channel))),
    settings => byChannels(channel => levels(settings[channel])))],
  ['curves', kind('Curves', (stored): Curves => forChannels(channel => curveOf(partOf(stored, channel))),
    settings => byChannels(channel => {
      const curve = curveThrough(settings[channel]);
      return v => curve(v * 255) / 255;
    }))],
  ['hue-saturation', kind('Hue and saturation', (stored): HueSaturation => {
    const hsl = (of: unknown, least: number, saturation: number): Hsl => ({
      hue: number(partOf(of, 'hue'), -180, 180, 0), saturation: number(partOf(of, 'saturation'), least, 100, saturation), lightness: percent(partOf(of, 'lightness')),
    });
    // A tint that is none would only take the colours away.
    return {
      ...hsl(stored, -100, 0), colorize: partOf(stored, 'colorize') === true, tint: hsl(partOf(stored, 'tint'), 0, 25),
      lightnessFirst: partOf(stored, 'lightnessFirst') === true,
    };
  }, settings => (settings.colorize ? colorize(settings.tint, settings.lightnessFirst) : byColours(shiftHsl(settings, settings.lightnessFirst))), {
    start: { lightnessFirst: true },
    // Without lightness nothing shows of when it is changed.
    seen: settings => ({ ...settings, lightnessFirst: settings.lightnessFirst && (settings.colorize ? settings.tint : settings).lightness !== 0 }),
  })],
  ['color-balance', kind('Colour balance', (stored): ColorBalance => ({
    shadows: toneOf(partOf(stored, 'shadows')), midtones: toneOf(partOf(stored, 'midtones')), highlights: toneOf(partOf(stored, 'highlights')),
    keepBrightness: partOf(stored, 'keepBrightness') !== false,
  }), colorBalance)],
  ['invert', kind('Invert', () => ({}), () => byTables(v => 1 - v), { neutral: null })],
  ['posterize', kind('Posterise', (stored): Posterize => ({ levels: number(partOf(stored, 'levels'), 2, 255, 4) }),
    ({ levels }) => byTables(v => Math.round(Math.floor(Math.round(v * 255) * levels / 256) * 255 / (levels - 1)) / 255), { neutral: null })],
  ['threshold', kind('Threshold', (stored): Threshold => ({ level: number(partOf(stored, 'level'), 1, 255, 128) }),
    ({ level }) => byBrightness(v => (v >= level ? [255, 255, 255] : [0, 0, 0])), { neutral: null })],
  ['gradient-map', kind('Gradient map', gradientMapOf, settings => {
    const stops = stopsAlong(settings);
    return byBrightness(v => colourBetween(stops, v / 255));
  }, { neutral: null })],
  ['blur', wide('Blur', (stored): Blur => ({ radius: lengthOf('blur', stored, 6), keepOutline: partOf(stored, 'keepOutline') === true }), blurOf)],
  ['sharpen', wide('Sharpen', (stored): Sharpen => ({ amount: number(partOf(stored, 'amount'), 0, 300, 100), radius: lengthOf('sharpen', stored, 1.5) }), sharpenOf, {
    neutral: { amount: 0, radius: 1.5 }, seen: settings => (settings.amount ? settings : { amount: 0, radius: 1.5 }),
  })],
  ['noise', kind('Noise', (stored): Noise => ({ amount: number(partOf(stored, 'amount'), 0, 100, 12), colour: partOf(stored, 'colour') === true }), noise, {
    isFilter: true, neutral: { amount: 0, colour: false },
    // Of none it doesn't show what colour it has.
    seen: settings => (settings.amount ? settings : { amount: 0, colour: false }), work: ({ colour }) => (colour ? 3 : 2),
  })],
  ['pixelate', wide('Pixelate', (stored): Pixelate => ({ size: lengthOf('pixelate', stored, 12), keepOutline: partOf(stored, 'keepOutline') === true }), pixelateOf)],
]);

/**
 * Kinds of Photoshop's that Ketchup lacks, by the key of their block in a PSD.
 * One is kept as it came, as an adjustment of the type `psd:` and that key
 * with the settings `{ block }`, the block's bytes in base64, and changes
 * nothing here.
 */
export const PSD_ONLY: ReadonlyMap<string, string> = new Map([
  ['vibA', 'Vibrance'], ['blwh', 'Black and white'], ['phfl', 'Photo filter'], ['mixr', 'Channel mixer'], ['clrL', 'Colour lookup'],
  ['post', 'Posterise'], ['thrs', 'Threshold'], ['grdm', 'Gradient map'], ['selc', 'Selective colour'],
]);
export const PSD_TYPE = 'psd:';

const psdOnly = (type: string) => (type.startsWith(PSD_TYPE) ? PSD_ONLY.get(type.slice(PSD_TYPE.length)) : undefined);

/** What an adjustment is called; one of an unknown kind says so. */
export function adjustmentLabel({ type }: Adjustment): string {
  const foreign = psdOnly(type);
  return ADJUSTMENTS.get(type)?.label ?? (foreign ? `${foreign}, from Photoshop` : 'Unknown adjustment');
}

/** Why one of a kind that isn't among `ADJUSTMENTS` changes nothing. */
export function whyWithoutEffect({ type }: Adjustment): string {
  const foreign = psdOnly(type);
  const why = !foreign ? 'It was made by a newer Ketchup.'
    : [...ADJUSTMENTS.values()].some(({ label }) => label === foreign) ? 'It couldn\u2019t be read as the PSD was opened.' : 'Ketchup has no such adjustment.';
  return `${why} It is kept, but changes nothing here.`;
}

/** Whether a layer is a filter. Clipped, it is for the one layer or group directly below it alone, where any other adjustment works on a base with all that is clipped to it. */
export const isFilter = (layer: Layer | LayerSnapshot): boolean => layer.kind === 'adjustment' && ADJUSTMENTS.get(layer.adjustment.type)?.isFilter === true;

/** How many pixels of an ordinary adjustment one of this one's takes; 0 for one that does nothing here. */
export function workOf({ type, settings }: Adjustment): number {
  const kind = ADJUSTMENTS.get(type);
  return kind ? kind.work(kind.normalize(settings)) : 0;
}

/** Whether two adjustments of a known kind do the same. */
export function sameAdjustment(a: Adjustment, b: Adjustment): boolean {
  const known = ADJUSTMENTS.get(a.type);
  if (a === b || !known || a.type !== b.type) return a === b;
  const [one, other] = [a, b].map(({ settings }) => {
    const sound = known.normalize(settings);
    return JSON.stringify(known.seen?.(sound) ?? sound);
  });
  return one === other;
}

const compiled = new WeakMap<Settings, Run>();

/** What an adjustment does to straight RGBA, in place; null for one of a kind not known here, or that looks around a pixel (`filterOf`). */
export function compileAdjustment({ type, settings }: Adjustment): Run | null {
  const known = compiled.get(settings);
  if (known) return known;
  const kind = ADJUSTMENTS.get(type), run = kind?.compile?.(kind.normalize(settings));
  if (!run) return null;
  compiled.set(settings, run);
  return run;
}

/** By their scale. */
const filters = new WeakMap<Settings, Map<number, Filter | null>>();

/** What an adjustment does in a picture at `scale` that looks around each pixel; null for any other, and where it does nothing at that scale. */
export function filterOf({ type, settings }: Adjustment, scale: number): Filter | null {
  const kind = ADJUSTMENTS.get(type);
  if (!kind?.filter) return null;
  let made = filters.get(settings);
  if (!made) filters.set(settings, made = new Map());
  let filter = made.get(scale);
  if (filter === undefined) made.set(scale, filter = kind.filter(kind.normalize(settings), scale));
  return filter;
}

/** Whether a new one keeps the outline of what it is for, if it can. */
export const withOutline = (settings: Settings, keepOutline: boolean): Settings => ('keepOutline' in settings ? { ...settings, keepOutline } : settings);

/**
 * An adjustment for the page made `by` times as large: the lengths of a filter
 * go along, as far as they can. `short` says which can't, and where it ends.
 */
export function resizedAdjustment(adjustment: Adjustment, by: number): { adjustment: Adjustment; short: string | null } {
  const length = Object.hasOwn(LENGTHS, adjustment.type) ? LENGTHS[adjustment.type] : null;
  if (!length) return { adjustment, short: null };
  const { key, least, most, what } = length, settings = ADJUSTMENTS.get(adjustment.type)!.normalize(adjustment.settings), wanted = settings[key] as number * by;
  const now = lengthOf(adjustment.type, { [key]: wanted }, least);
  const short = wanted > most ? `${what} ends at ${most} px` : wanted < least ? `${what} ends at ${least} px` : null;
  return { adjustment: now === settings[key] ? adjustment : { ...adjustment, settings: { ...settings, [key]: now } }, short };
}
