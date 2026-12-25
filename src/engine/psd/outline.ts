// The outlines of shapes and vector masks, drawn: Photoshop stores them as
// curves, whose points are fractions of the page.

import { ByteReader } from '../adobe/reader.js';
import { uniformMask } from '../layer-mask.js';
import { Mask, MASK_TILE, tilesAlong } from '../mask.js';
import { areaInside, combine, invert } from '../mask-ops.js';
import type { Point } from '../../types.js';
import { PSD_LIMITS } from './limits.js';

/** From the point before to it, itself, and on to the next: the y and x of each. */
type Knot = readonly number[];

interface Path {
  isClosed: boolean;
  knots: Knot[];
}

/** Paths that are one area together, cutting holes into each other, and what that does to those before it. */
interface Area {
  how: 'exclude' | 'add' | 'subtract' | 'intersect';
  paths: Path[];
}

export interface Outline {
  areas: Area[];
  /** Without any area it is all of the page, rather than nothing. */
  startsWhole: boolean;
  isInverted: boolean;
  isOff: boolean;
  /** It moves with its layer. */
  isLinked: boolean;
}

const HOW = ['exclude', 'add', 'subtract', 'intersect'] as const;
const FRACTION = 1 << 24;

/** An outline as its block (`vmsk` or `vsms`) has it. Throws an AdobeParseError if that is damaged. */
export function readOutline(bytes: Uint8Array): Outline {
  const r = new ByteReader(bytes);
  r.skip(4);
  const flags = r.u32(), areas: Area[] = [];
  let startsWhole = false, path: Path | null = null;
  while (r.remaining >= 26) {
    const record = r.slice(26), kind = record.u16();
    if (kind === 0 || kind === 3) {
      record.skip(2);
      const how = record.i16();
      path = { isClosed: kind === 0, knots: [] };
      // Below 0 it belongs to the one before.
      if (how < 0 && areas.length) areas.at(-1)!.paths.push(path);
      else areas.push({ how: HOW[how] ?? 'add', paths: [path] });
    } else if (kind === 8) {
      startsWhole = record.u16() !== 0;
    } else if (path && (kind === 1 || kind === 2 || kind === 4 || kind === 5)) {
      path.knots.push(Array.from({ length: 6 }, () => record.i32() / FRACTION));
    }
  }
  // A path that says how many points follow, and has none, is no area.
  return {
    areas: areas.map(({ how, paths }) => ({ how, paths: paths.filter(({ knots }) => knots.length) })).filter(({ paths }) => paths.length),
    startsWhole, isInverted: (flags & 1) !== 0, isLinked: (flags & 2) === 0, isOff: (flags & 4) !== 0,
  };
}

/** Whether nothing is drawn of an outline, as it is all of the page. */
export const isWholePage = ({ areas, startsWhole, isInverted }: Outline): boolean => areas.length === 0 && startsWhole !== isInverted;

/** The page an outline is drawn on: reduced, its sides aren't always whole pixels, and are rounded up. */
export interface PageSize {
  width: number;
  height: number;
}

/** How far a line may be off its curve, in pixels. */
const FLATNESS = 0.02;

/** A path as a line of at most `room` points, or null if it takes more. */
function flatten({ isClosed, knots }: Path, { width, height }: PageSize, room: number): Point[] | null {
  const points: Point[] = [], sides = isClosed ? knots.length : knots.length - 1;
  if (!isClosed) points.push({ x: knots[sides][3] * width, y: knots[sides][2] * height });
  for (let i = 0; i < sides; i++) {
    const a = knots[i], b = knots[(i + 1) % knots.length];
    const [x0, y0, x1, y1] = [a[3] * width, a[2] * height, a[5] * width, a[4] * height];
    const [x2, y2, x3, y3] = [b[1] * width, b[0] * height, b[3] * width, b[2] * height];
    // A curve is off from equal steps along it by no more than this bend lets it.
    const bend = Math.max(Math.hypot(x0 - 2 * x1 + x2, y0 - 2 * y1 + y2), Math.hypot(x1 - 2 * x2 + x3, y1 - 2 * y2 + y3));
    const steps = Math.min(1000, Math.ceil(Math.sqrt(0.75 * bend / FLATNESS)));
    points.push({ x: x0, y: y0 });
    for (let k = 1; k < steps; k++) {
      const t = k / steps, u = 1 - t, [p, q, r, s] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
      points.push({ x: p * x0 + q * x1 + r * x2 + s * x3, y: p * y0 + q * y1 + r * y2 + s * y3 });
    }
    if (points.length > room) return null;
  }
  return points;
}

/** The areas of an outline as closed lines, in the page's pixels. */
export interface FlatOutline {
  outline: Outline;
  areas: Point[][][];
  /** The tiles of the page's mask that a line runs through: all others will be the same all over. */
  tiles: ReadonlySet<number>;
}

/** The lines of an outline on a page, or null if it is beyond the limits. */
export function* flattened(outline: Outline, page: PageSize): Generator<void, FlatOutline | null> {
  const cols = tilesAlong(page.width), rows = tilesAlong(page.height), tiles = new Set<number>(), areas: Point[][][] = [];
  if (outline.areas.length > PSD_LIMITS.maxAreas) return null;
  // Every area is drawn by itself, so a tile that two run through takes twice as long.
  const lastArea = new Int32Array(cols * rows).fill(-1);
  let room: number = PSD_LIMITS.maxOutlineSides, drawn = 0;
  for (const [i, { paths }] of outline.areas.entries()) {
    const lines: Point[][] = [];
    for (const path of paths) {
      const line = flatten(path, page, room);
      if (!line) return null;
      lines.push(line);
      room -= line.length;
      for (let k = 0; k < line.length; k++) {
        for (const tile of tilesOn(line[k], line[(k + 1) % line.length], cols, rows)) {
          if (lastArea[tile] === i) continue;
          lastArea[tile] = i;
          tiles.add(tile);
          if (++drawn > PSD_LIMITS.maxOutlineTiles) return null;
        }
        if (k % 1000 === 999) yield;
      }
      yield;
    }
    areas.push(lines);
  }
  return { outline, areas, tiles };
}

/** The tiles that a straight side runs through, or passes within a hair of. */
function* tilesOn(a: Point, b: Point, cols: number, rows: number): Generator<number> {
  const [from, to] = a.y <= b.y ? [a, b] : [b, a], hair = 1e-6;
  const tileAt = (v: number) => Math.floor(v / MASK_TILE), first = Math.max(0, tileAt(from.y - hair)), last = Math.min(rows - 1, tileAt(to.y + hair));
  const xAt = (y: number) => (to.y > from.y ? from.x + (to.x - from.x) * Math.max(0, Math.min(1, (y - from.y) / (to.y - from.y))) : from.x);
  for (let row = first; row <= last; row++) {
    const ends = to.y > from.y ? [xAt(row * MASK_TILE), xAt((row + 1) * MASK_TILE)] : [from.x, to.x];
    const left = Math.max(0, tileAt(Math.min(...ends) - hair)), right = Math.min(cols - 1, tileAt(Math.max(...ends) + hair));
    for (let col = left; col <= right; col++) yield row * cols + col;
  }
}

/** What an outline covers of a page of whole pixels. */
export function* drawOutline({ outline, areas }: FlatOutline, width: number, height: number): Generator<void, Mask> {
  let mask: Mask | null = null;
  for (const [i, { how }] of outline.areas.entries()) {
    const area = yield* areaInside(width, height, areas[i], { rule: 'even-odd' });
    // One that takes away from nothing before it does so from the page.
    const before: Mask = mask ?? uniformMask(width, height, how === 'subtract' || how === 'intersect' ? 255 : 0);
    if (how === 'exclude') mask = combine(combine(before, area, 'add'), combine(before, area, 'intersect'), 'subtract');
    else mask = combine(before, area, how);
    yield;
  }
  mask ??= uniformMask(width, height, outline.startsWhole ? 255 : 0);
  return outline.isInverted ? invert(mask) : mask;
}

/** Whether an outline covers what is beyond the page, where none of its areas counts: only if it does nothing but take away from the page. */
export function isWholeBeyond({ areas, startsWhole, isInverted }: Outline): boolean {
  const isWhole = areas.length ? areas[0].how === 'subtract' && areas.every(({ how }) => how !== 'intersect') : startsWhole;
  return isWhole !== isInverted;
}
