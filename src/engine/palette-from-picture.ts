// The colours of a picture as a palette: its flat colours as they are, and of
// soft or shaded paint the ones that stand for it best. From single pixels,
// never from a reduced copy, in which every edge is a mixture of two colours.
// To be loaded only by `loadPart`.

import { srgbToOklab } from './ink-model.js';
import { hexOf, hsvOfRgb, type Rgb } from '../utils/colour.js';

/** So many rows across the picture, with so many pixels in each. */
const ROWS = 64, COLUMNS = 1024;
/** What a flat colour has at least of what isn't paper, and in how many pixels: two alike can be an edge's. */
const FLAT_SHARE = 0.01, FLAT_PIXELS = 3;
/** Colours nearer to each other than that look the same (OKLab). */
const SAME = 0.01;
/** Up to so much of it may be neither flat nor the edge of that, and still be left alone. */
const SOFT_SHARE = 0.2;
/** How many colours soft paint fills the palette up to, and how many it adds at least. */
const MOST = 16, LEAST_SOFT = 4;
/** Below that a colour counts as a grey. */
const GREY_CHROMA = 0.02;
/** Where less than that of what is more than half opaque is wholly so, all of it counts. */
const FEW = 0.05;

/** The eight pixels around one, in order. */
const AROUND = 8;
/** Beside the picture, or see-through: no colour (which are numbers from 0 to 0xffffff). */
const NONE = -1;

/** Pixels of a picture, each with the eight around it. */
export interface Samples {
  /** Colours, `NONE` for what doesn't count: a pixel and then the eight, one after the other. */
  colours: Int32Array;
  count: number;
}

const placesOf = (length: number, most: number): number[] => (
  length <= most ? Array.from({ length }, (_, i) => i) : Array.from({ length: most }, (_, i) => Math.floor((i + 0.5) * length / most)));

/** Rows of a picture that belong together: one that pixels are taken from, and those above and below it. */
export interface Strip {
  /** The first of them, and how many there are: three, but at the picture's ends. */
  top: number;
  rows: number;
  /** The one between. */
  y: number;
}
export const STRIP = 3;

/** What of a picture so high is looked at. */
export const stripsOf = (height: number): Strip[] => placesOf(height, ROWS).map(y => {
  const top = Math.max(0, y - 1);
  return { top, rows: Math.min(height, y + 2) - top, y };
});

/** Takes them from the strips of a picture so wide, which `data` has one below the other as RGBA, one every `STRIP` rows. */
export function samplesOf(width: number, strips: readonly Strip[], { buffer, byteOffset, byteLength }: Uint8ClampedArray): Samples {
  const columns = placesOf(width, COLUMNS), pixels = new Uint32Array(buffer, byteOffset, byteLength / 4), taken = new Uint32Array(strips.length * columns.length * (AROUND + 1));
  let at = 0, opaque = 0, solid = 0;
  for (const [i, { top, rows, y }] of strips.entries()) {
    const pixelAt = (x: number, row: number) => (x < 0 || x >= width || row < 0 || row >= rows ? 0 : pixels[(i * STRIP + row) * width + x]), own = y - top;
    for (const x of columns) {
      // Four bytes, of which the last, the highest, is how opaque it is.
      const alpha = (taken[at++] = pixelAt(x, own)) >>> 24;
      if (alpha === 255) opaque++;
      if (alpha > 127) solid++;
      for (let row = own - 1; row <= own + 1; row++) {
        for (let beside = x - 1; beside <= x + 1; beside++) if (row !== own || beside !== x) taken[at++] = pixelAt(beside, row);
      }
    }
  }
  const least = opaque < FEW * solid ? 128 : 255;
  return {
    colours: Int32Array.from(taken, pixel => (pixel >>> 24 >= least ? (pixel & 255) << 16 | (pixel & 0xff00) | (pixel >> 16) & 255 : NONE)),
    count: strips.length * columns.length,
  };
}

type Lab = readonly [L: number, a: number, b: number];

const rgbOfNumber = (colour: number): Rgb => [colour >> 16, (colour >> 8) & 255, colour & 255];

function labOf(colour: number): Lab {
  const [r, g, b] = rgbOfNumber(colour), lab = srgbToOklab(r / 255, g / 255, b / 255);
  return [lab.L, lab.a, lab.b];
}

const distance = (p: Lab, q: Lab): number => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);

/** The palette of a picture, # and six digits each, greys first and then by hue. The same picture always has the same. */
export function coloursOf({ colours, count }: Samples): string[] {
  const step = AROUND + 1, all = new Map<number, number>();
  let counted = 0;
  for (let i = 0; i < count; i++) {
    const colour = colours[i * step];
    if (colour === NONE) continue;
    all.set(colour, (all.get(colour) ?? 0) + 1);
    counted++;
  }
  if (!counted) return [];

  // The paper: most drawings are mostly that, so shares are of the rest.
  const [commonest, times] = [...all].reduce((most, next) => (next[1] > most[1] ? next : most));
  const paper = times * 2 > counted ? commonest : null, rest = counted - (paper === null ? 0 : times);

  // Flat colours have others of the very same beside them, which the mixtures of an edge hardly ever do.
  const spread = new Map<number, number>();
  for (let i = 0; i < count; i++) {
    const at = i * step, colour = colours[at];
    if (colour === NONE || colour === paper) continue;
    for (let k = 1; k <= AROUND; k++) if (colours[at + k] === colour) {
      spread.set(colour, (spread.get(colour) ?? 0) + 1);
      break;
    }
  }
  const flat = distinct([...spread].filter(([, times]) => times >= Math.max(FLAT_PIXELS, FLAT_SHARE * rest)).sort(([a, n], [b, m]) => m - n || a - b).map(([colour]) => colour), paper === null ? [] : [paper]);

  // What has neither one of these nor is beside one.
  const isFlat = memo(colour => {
    const lab = labOf(colour);
    return flat.some(other => distance(lab, labOf(other)) < SAME);
  }), soft = new Map<number, number>();
  let softPixels = 0;
  for (let i = 0; i < count; i++) {
    const at = i * step, colour = colours[at];
    if (colour === NONE || colour === paper) continue;
    let isSoft = true;
    for (let k = 0; k <= AROUND && isSoft; k++) isSoft = colours[at + k] === NONE || !isFlat(colours[at + k]);
    if (!isSoft) continue;
    soft.set(colour, (soft.get(colour) ?? 0) + 1);
    softPixels++;
  }
  const found = [...(paper === null ? [] : [paper]), ...flat];
  if (softPixels > SOFT_SHARE * rest) found.push(...distinct(medianCut(soft, paper, Math.max(LEAST_SOFT, MOST - found.length)), found));
  return sorted(found).map(colour => hexOf(...rgbOfNumber(colour)));
}

function memo<T>(work: (colour: number) => T): (colour: number) => T {
  const known = new Map<number, T>();
  return colour => {
    if (!known.has(colour)) known.set(colour, work(colour));
    return known.get(colour)!;
  };
}

/** Those that look like none of those before them, nor of `others`. */
function distinct(colours: readonly number[], others: readonly number[]): number[] {
  const taken = others.map(labOf);
  return colours.filter(colour => {
    const lab = labOf(colour), isNew = taken.every(other => distance(lab, other) >= SAME);
    if (isNew) taken.push(lab);
    return isNew;
  });
}

interface Shade {
  colour: number;
  lab: Lab;
  /** How much it counts for: as often as it is there, and the more the further it is from the paper, or faint edges would take all the places. */
  weight: number;
}

/**
 * At most `most` colours that stand for all of these, by median cut: groups of
 * them are halved, the one with the most difference in it first, and each
 * gives its colour nearest to its middle.
 */
function medianCut(colours: ReadonlyMap<number, number>, paper: number | null, most: number): number[] {
  const white = paper === null ? null : labOf(paper);
  const groups = [groupOf([...colours].sort(([a], [b]) => a - b).map(([colour, times]): Shade => {
    const lab = labOf(colour);
    return { colour, lab, weight: times * (white ? distance(lab, white) ** 2 : 1) };
  }))];
  while (groups.length < most) {
    const widest = groups.reduce((widest, group) => (group.spread > widest.spread ? group : widest));
    if (widest.spread <= 0) break;
    const { shades, axis, total } = widest, inOrder = [...shades].sort((p, q) => p.lab[axis] - q.lab[axis] || p.colour - q.colour);
    let at = 1, sum = inOrder[0].weight;
    while (at < inOrder.length - 1 && sum + inOrder[at].weight / 2 < total / 2) sum += inOrder[at++].weight;
    groups.splice(groups.indexOf(widest), 1, groupOf(inOrder.slice(0, at)), groupOf(inOrder.slice(at)));
  }
  return groups.sort((a, b) => b.total - a.total).map(({ shades, mean }) => (
    shades.reduce((nearest, shade) => (distance(shade.lab, mean) < distance(nearest.lab, mean) ? shade : nearest)).colour));
}

interface Group {
  shades: readonly Shade[];
  total: number;
  mean: Lab;
  /** The axis along which they differ most, and by how much, all of them together. */
  axis: number;
  spread: number;
}

function groupOf(shades: readonly Shade[]): Group {
  const total = shades.reduce((sum, { weight }) => sum + weight, 0);
  const mean = [0, 1, 2].map(axis => shades.reduce((sum, { lab, weight }) => sum + weight * lab[axis], 0) / total) as unknown as Lab;
  const spreads = mean.map((middle, axis) => (shades.length > 1 ? shades.reduce((sum, { lab, weight }) => sum + weight * (lab[axis] - middle) ** 2, 0) : 0));
  const spread = Math.max(...spreads);
  return { shades, total, mean, axis: spreads.indexOf(spread), spread };
}

function sorted(colours: readonly number[]): number[] {
  const keys = new Map(colours.map(colour => {
    const [l, a, b] = labOf(colour), isGrey = Math.hypot(a, b) < GREY_CHROMA;
    return [colour, isGrey ? [0, l] : [1, hsvOfRgb(rgbOfNumber(colour)).h, l]];
  }));
  return [...colours].sort((p, q) => {
    const a = keys.get(p)!, b = keys.get(q)!, i = a.findIndex((n, i) => n !== b[i]);
    return i < 0 ? 0 : a[i] - b[i];
  });
}
