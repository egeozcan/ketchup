// Photoshop's adjustments as those that Ketchup has. Most work on the very
// numbers of the file, so where its colours are converted, theirs have to be.

import {
  MAX_CURVE_POINTS, PSD_ONLY, PSD_TYPE, adjustmentLabel, compileAdjustment, curveThrough,
  type Adjustment, type Channel, type Curve, type CurvePoint, type Curves, type Hsl, type Levels, type LevelsRange,
} from '../adjustments.js';
import { getBool, getNumber, getString, readDescriptorBody, type DescObject } from '../adobe/descriptor.js';
import { AdobeParseError } from '../adobe/errors.js';
import { ByteReader } from '../adobe/reader.js';
import type { FileColours } from './colour.js';
import { PSD_LIMITS } from './limits.js';
import type { NoteKind } from './notes.js';
import type { PsdRecord } from './read.js';

type Blocks = PsdRecord['blocks'];
type Say = (kind: NoteKind, detail?: string) => void;

/** In the order in which they are looked for. */
const KINDS: readonly string[] = ['CgEd', 'brit', 'levl', 'curv', 'expA', 'hue2', 'hue ', 'blnc', 'nvrt', ...PSD_ONLY.keys()];

/** The key of the block that makes a layer an adjustment, if it is one. */
export function adjustmentKey(blocks: Blocks): string | undefined {
  const found = KINDS.filter(key => blocks.has(key));
  // The newer block stands beside others too, for what a panel remembers.
  return found[0] === 'CgEd' && found.length > 1 && found[1] !== 'brit' ? found[1] : found[0];
}

/**
 * The adjustment that a layer is, with what has to be said of it; null for one
 * that can't be kept. Throws an AdobeParseError if it is damaged.
 */
export function readAdjustment(key: string, blocks: Blocks, colours: FileColours, say: Say): Adjustment | null {
  const block = blocks.get(key), { space, curves, isLinear } = colours;
  const only = PSD_ONLY.get(key);
  if (only !== undefined) {
    // Of a file for print its numbers are for inks, which one of ours hasn't.
    const isKept = !!block && block.length <= PSD_LIMITS.maxKeptBlockBytes && space !== 'print';
    say(isKept ? 'noSuch' : 'noSuchKept', only);
    return isKept ? { type: PSD_TYPE + key, settings: { block: inBase64(block) } } : null;
  }
  if (!block) throw new AdobeParseError('The settings of an adjustment are too large.');
  const read = READERS[key](new ByteReader(block), blocks, colours, say), label = labelOf(key, read);
  if (space === 'print') say('nearFor', `${label}\nprint colours`);
  else if (isLinear) say('nearFor', `${label}\n32 bits`);
  else if (curves && space === 'grey') {
    say('asCurves');
    return throughProfile(read, colours);
  } else if (curves) say('nearFor', `${label}\n${curves.name || 'another colour profile'}`);
  return read;
}

const labelOf = (key: string, read: Adjustment) => (
  key === 'expA' ? 'Exposure' : key === 'brit' || key === 'CgEd' ? 'Brightness and contrast' : adjustmentLabel(read));

function inBase64(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 4096) text += String.fromCharCode(...bytes.subarray(i, i + 4096));
  return btoa(text);
}

// ── One by one ────────────────────────────────────────────

const READERS: Readonly<Record<string, (r: ByteReader, blocks: Blocks, colours: FileColours, say: Say) => Adjustment>> = {
  levl: (r, blocks, { space }) => {
    const settings = readLevels(r, space === 'grey'), ours = ownBrightness(blocks.get('CgEd'));
    return ours && isSameLevels(brightnessAsLevels(ours.brightness, ours.contrast), settings)
      ? { type: 'brightness-contrast', settings: ours } : { type: 'levels', settings };
  },
  curv: (r, _, { space }) => ({ type: 'curves', settings: readCurves(r, space === 'grey') }),
  nvrt: () => ({ type: 'invert', settings: {} }),
  brit: r => ({ type: 'levels', settings: { ...NO_LEVELS, rgb: lineAsLevels(...olderBrightness(r.i16(), r.i16())) } }),
  CgEd: (r, _blocks, _colours, say) => {
    const settings = readSettings(r), brightness = getNumber(settings, 'Brgh') ?? 0, contrast = getNumber(settings, 'Cntr') ?? 0;
    if (getBool(settings, 'useLegacy')) return { type: 'levels', settings: { ...NO_LEVELS, rgb: lineAsLevels(...olderBrightness(brightness, contrast)) } };
    say('near', 'Brightness and contrast');
    return { type: 'curves', settings: { ...NO_CURVES, rgb: fitted(newerBrightness(brightness, contrast)) } };
  },
  expA: (r, _, { space }) => {
    r.skip(2);
    const by = 2 ** within(r.f32(), -20, 20), offset = within(r.f32(), -1, 1), gamma = within(r.f32(), 0.01, 9.99);
    // It works on light, for which Photoshop's own profiles stand here in short.
    const light = space === 'grey' ? 1.75 : 2.2;
    const table = tableOf(v => within(v ** light * by + offset, 0, 1) ** (1 / gamma / light));
    return { type: 'curves', settings: { ...NO_CURVES, rgb: fitted(table) } };
  },
  'hue ': readHue,
  hue2: readHue,
  blnc: (r, _blocks, _colours, say) => {
    const [shadows, midtones, highlights] = [0, 1, 2].map(() => [r.i16(), r.i16(), r.i16()]);
    say('balance');
    return { type: 'color-balance', settings: { shadows, midtones, highlights, keepBrightness: r.u8() !== 0 } };
  },
};

const within = (v: number, min: number, max: number) => (v > min ? Math.min(v, max) : min);
/** What becomes of each level, itself 0 to 255 but not rounded. */
const tableOf = (change: (v: number) => number) => Float64Array.from({ length: 256 }, (_, v) => within(change(v / 255), 0, 1) * 255);

function readSettings(r: ByteReader): DescObject {
  r.skip(4);
  return readDescriptorBody(r, 0, { nodes: 0 });
}

const NO_RANGE: LevelsRange = { black: 0, gamma: 1, white: 255, outBlack: 0, outWhite: 255 };
const NO_LEVELS: Levels = { rgb: NO_RANGE, red: NO_RANGE, green: NO_RANGE, blue: NO_RANGE };
const COLOURS: readonly Channel[] = ['red', 'green', 'blue'];

function readLevels(r: ByteReader, isGrey: boolean): Levels {
  r.skip(2);
  const [all, ...own] = Array.from({ length: 4 }, (): LevelsRange => {
    const [floor, ceiling, outBlack, outWhite, gamma] = [r.u16(), r.u16(), r.u16(), r.u16(), r.u16()];
    const black = within(floor, 0, 254);
    return {
      black, white: within(ceiling, black + 1, 255), gamma: within(gamma / 100, 0.1, 9.99), outBlack: within(outBlack, 0, 255), outWhite: within(outWhite, 0, 255),
    };
  });
  // The one channel of a grey file has its own; a file for print has black's besides, for which there is nothing here.
  return isGrey ? { ...NO_LEVELS, rgb: own[0] } : { rgb: all, red: own[0], green: own[1], blue: own[2] };
}

const STRAIGHT: Curve = [[0, 0], [255, 255]];
const NO_CURVES: Curves = { rgb: STRAIGHT, red: STRAIGHT, green: STRAIGHT, blue: STRAIGHT };

function readCurves(r: ByteReader, isGrey: boolean): Curves {
  const isDrawn = r.u8() !== 0, version = r.u16(), channels = r.u32(), found = new Map<number, Curve>();
  const read = (): Curve => {
    if (isDrawn) return fitted(Float64Array.from(r.bytes(256)));
    const count = r.u16();
    r.need(count * 4);
    const points = new Map<number, number>();
    for (let i = 0; i < count; i++) {
      const output = r.u16(), input = r.u16();
      if (input < 256 && output < 256) points.set(input, output);
    }
    const curve = [...points].sort(([a], [b]) => a - b);
    if (curve.length <= MAX_CURVE_POINTS) return curve.length < 2 ? STRAIGHT : curve;
    const through = curveThrough(curve);
    return fitted(tableOf(v => through(v * 255) / 255));
  };
  // First by the bits of a number which are there, in newer versions how many.
  const first = version === 1 ? Array.from({ length: 32 }, (_, i) => i).filter(i => channels >>> i & 1) : Array.from({ length: Math.min(channels, 32) }, (_, i) => i);
  for (const channel of first) found.set(channel, read());
  // Then again, each with its number.
  if (r.remaining >= 10 && r.peekFourCC() === 'Crv ') {
    r.skip(6);
    found.clear();
    for (let i = Math.min(r.u32(), PSD_LIMITS.maxChannels); i > 0; i--) found.set(r.u16(), read());
  }
  const of = (channel: number) => found.get(channel) ?? STRAIGHT;
  return isGrey ? { ...NO_CURVES, rgb: of(1) } : { rgb: of(0), red: of(1), green: of(2), blue: of(3) };
}

/** Around the circle from where each range begins, as Photoshop lists them. */
const RANGES = ['reds', 'yellows', 'greens', 'cyans', 'blues', 'magentas'];

function readHue(r: ByteReader, _blocks: Blocks, _colours: FileColours, say: Say): Adjustment {
  r.skip(2);
  const colorize = r.u8() !== 0;
  r.skip(1);
  const triple = (): Hsl => ({ hue: r.i16(), saturation: r.i16(), lightness: r.i16() });
  const { hue, ...tint } = triple(), all = triple(), changed: string[] = [];
  for (const range of RANGES) {
    if (r.remaining < 14) break;
    r.skip(8);
    const { hue: turn, saturation, lightness } = triple();
    if (turn || saturation || lightness) changed.push(range);
  }
  if (changed.length && !colorize) say('hueRanges', changed.length > 1 ? `${changed.slice(0, -1).join(', ')} and ${changed.at(-1)}` : changed[0]);
  const around = ((hue % 360) + 360) % 360;
  return {
    type: 'hue-saturation',
    settings: { ...all, colorize, tint: { hue: around > 180 ? around - 360 : around, ...tint }, lightnessFirst: true },
  };
}

// ── Brightness and contrast ───────────────────────────────

/** A line by which levels change, `v · slope + offset`, both 0 to 255. */
type Line = [slope: number, offset: number];

/** Photoshop's older kind turns the line of levels around 127. */
function olderBrightness(brightness: number, contrast: number): Line {
  const c = within(contrast, -100, 100);
  return c > 0 ? aroundMiddle(100 / (100 - Math.min(c, 99.9)), brightness, 0) : aroundMiddle((100 + c) / 100, 0, brightness);
}
const aroundMiddle = (slope: number, before: number, after: number): Line => [slope, (before - 127) * slope + 127 + after];

/** A line as levels, of which each end is a whole number: where it leaves the range of levels, or what the ends become. */
function lineAsLevels(slope: number, offset: number): LevelsRange {
  const end = (v: number) => Math.round(within(v, 0, 255)), black = Math.min(254, end(offset < 0 ? -offset / slope : 0));
  const white = Math.max(black + 1, end(slope * 255 + offset > 255 ? (255 - offset) / slope : 255));
  return { black, white, gamma: 1, outBlack: end(slope * black + offset), outWhite: end(slope * white + offset) };
}

/** Ketchup's brightness and contrast, which is a line too, as the levels a PSD has for it. */
export function brightnessAsLevels(brightness: number, contrast: number): Levels {
  const b = brightness / 200, slope = Math.min(1000, Math.tan((contrast / 100 + 1) * Math.PI / 4));
  return { ...NO_LEVELS, rgb: lineAsLevels(slope * (b < 0 ? 1 + b : 1 - b), ((b < 0 ? 0 : b) - 0.5) * slope * 255 + 127.5) };
}

/** What says in a file of ours that levels were these numbers: a name that Photoshop keeps for its presets. */
export const nameOfBrightness = (brightness: number, contrast: number) => `Ketchup brightness ${brightness}, contrast ${contrast}`;

/** The numbers that Ketchup wrote beside levels it made of its brightness and contrast, by that name. */
function ownBrightness(block: Uint8Array | null | undefined): { brightness: number; contrast: number } | null {
  if (!block) return null;
  try {
    const settings = readSettings(new ByteReader(block));
    for (const key of settings.items.keys()) {
      const found = /^Ketchup brightness (-?\d{1,3}), contrast (-?\d{1,3})$/.exec(getString(settings, key) ?? '');
      if (found) return { brightness: within(Number(found[1]), -100, 100), contrast: within(Number(found[2]), -100, 100) };
    }
  } catch (err) {
    if (!(err instanceof AdobeParseError)) throw err;
  }
  return null;
}

const isSameLevels = (a: Levels, b: Levels) => (['rgb', ...COLOURS] as const).every(channel => (
  (Object.keys(NO_RANGE) as (keyof LevelsRange)[]).every(key => a[channel][key] === b[channel][key])));

/**
 * What Photoshop's newer kind makes of each level: a curve for the contrast,
 * and one for the brightness that is laid on it at an angle of 45 degrees. The
 * model and its numbers are those of psd-tools (composite/adjustments.py),
 * Copyright (c) 2019 Kota Yamaguchi, under the MIT licence, found out by
 * trying, as Photoshop's own aren't published.
 */
function newerBrightness(brightness: number, contrast: number): Float64Array {
  const b = within(brightness / 150, -1, 1), by = within(contrast / 100, -1, 1) * 25, size = Math.abs(b);
  const steepened = curveThrough([[0, 0], [63, 63 - by], [191, 191 + by], [255, 255]]);
  const bent = (v: number) => b * v * (1 - v) / 2 * (
    size * (1.65 * v ** 0.35 - v ** 10) + (1 - size) * (1.96 * v ** 0.4 + v ** 4) + v ** 1.25);
  const steps = 1024, xs = new Float64Array(steps + 1), ys = new Float64Array(steps + 1);
  for (let i = 0; i <= steps; i++) {
    const v = i / steps, up = bent(v);
    xs[i] = v - up;
    ys[i] = steepened(v * 255) / 255 + up;
  }
  return tableOf(v => between(xs, ys, v));
}

/** The value at `x` on the line through points that go up in `xs`. */
function between(xs: ArrayLike<number>, ys: ArrayLike<number>, x: number): number {
  let low = 0, high = xs.length - 1;
  if (x <= xs[0]) return ys[0];
  if (x >= xs[high]) return ys[high];
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (xs[middle] <= x) low = middle;
    else high = middle;
  }
  return ys[low] + (ys[high] - ys[low]) * (x - xs[low]) / (xs[high] - xs[low]);
}

// ── Curves for what has none ──────────────────────────────

/** A curve that does what a table of 256 levels does, as nearly as one of 16 points can: from both ends on, each next is set where it is furthest off. */
export function fitted(table: Float64Array): Curve {
  const at = (x: number): CurvePoint => [x, Math.round(table[x])], inputs = [0, 255];
  let best: Curve = STRAIGHT, least = Infinity;
  for (;;) {
    const curve = inputs.map(at), through = curveThrough(curve), off = Array.from(table, (v, x) => Math.abs(through(x) - v)), most = Math.max(...off);
    if (most < least) [best, least] = [curve, most];
    if (inputs.length === MAX_CURVE_POINTS || most <= 1) return best;
    for (const x of inputs) off[x] = 0;
    inputs.push(off.indexOf(Math.max(...off)));
    inputs.sort((a, b) => a - b);
  }
}

/** For greys that were converted from a profile: back to the file's own number, there what the adjustment does, and forth again. */
function throughProfile(adjustment: Adjustment, colours: FileColours): Adjustment {
  const greys = new Uint8ClampedArray(256 * 4), levels = Float64Array.from({ length: 256 }, (_, v) => v);
  for (let v = 0; v < 256; v++) greys.fill(v, v * 4, v * 4 + 4);
  compileAdjustment(adjustment)?.(greys);
  const forth = Float64Array.from(levels, v => colours.exact(v / 255) * 255), changed = Float64Array.from(levels, v => greys[v * 4]);
  const table = Float64Array.from(levels, v => between(levels, forth, between(levels, changed, between(forth, levels, v))));
  return { type: 'curves', settings: { ...NO_CURVES, rgb: fitted(table) } };
}
