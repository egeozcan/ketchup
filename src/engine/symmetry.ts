import type { TipShape } from './types.js';

/**
 * Symmetry drawing: every dab (or shape) is laid once per transform of the
 * mode. Pure maths, no canvas, shared by the brush engine, the shape tools and
 * the guides, so what is painted and what the guides promise can't disagree.
 */

export const SYMMETRY_MODES = ['off', 'horizontal', 'vertical', 'four', 'kaleidoscope'] as const;

/** 'horizontal' mirrors left/right (about a vertical line), 'vertical' up/down. */
export type SymmetryMode = typeof SYMMETRY_MODES[number];

export const MIN_SLICES = 3;
export const MAX_SLICES = 16;
export const DEFAULT_SLICES = 6;

export interface SymmetrySettings {
  mode: SymmetryMode;
  /** Kaleidoscope: how many times the drawing repeats around the centre. */
  slices: number;
  /** Kaleidoscope: each slice also holds its own mirror image. */
  mirrorSlices: boolean;
  /** Where the mirror lines meet, in document pixels; null is the document's middle, whatever its size. */
  centre: { x: number; y: number } | null;
  /** Degrees the lines are turned clockwise about the centre, -90 to 90 (a line is the same every half turn). */
  angle: number;
  /** Whether the lines show; what is drawn doesn't depend on it. */
  guides: boolean;
}

export const NO_SYMMETRY: Readonly<SymmetrySettings> = { mode: 'off', slices: DEFAULT_SLICES, mirrorSlices: true, centre: null, angle: 0, guides: true };

/** x' = a·x + c·y + e, y' = b·x + d·y + f, as a canvas transform; always a turn or a mirror image, never a scale. */
export interface SymmetryTransform { a: number; b: number; c: number; d: number; e: number; f: number }

/** A linear map (no translation): a dab's own shape and turn. */
export interface Linear { a: number; b: number; c: number; d: number }

export function isSymmetryMode(v: unknown): v is SymmetryMode {
  return typeof v === 'string' && (SYMMETRY_MODES as readonly string[]).includes(v);
}

/** A centre kept on the document, or null for anything that isn't a point. */
export function clampCentre(centre: unknown, docWidth: number, docHeight: number): { x: number; y: number } | null {
  const c = centre as { x?: unknown; y?: unknown } | null | undefined;
  if (!c || !Number.isFinite(c.x) || !Number.isFinite(c.y)) return null;
  return { x: Math.max(0, Math.min(docWidth, c.x as number)), y: Math.max(0, Math.min(docHeight, c.y as number)) };
}

/** Settings from storage or a control, with anything missing or malformed at its default (off). */
export function normalizeSymmetry(stored: unknown, docWidth: number, docHeight: number): SymmetrySettings {
  const s = (stored && typeof stored === 'object' ? stored : {}) as Partial<Record<keyof SymmetrySettings, unknown>>;
  const slices = Math.round(Number(s.slices ?? DEFAULT_SLICES));
  return {
    mode: isSymmetryMode(s.mode) ? s.mode : 'off',
    slices: Number.isFinite(slices) ? Math.max(MIN_SLICES, Math.min(MAX_SLICES, slices)) : DEFAULT_SLICES,
    mirrorSlices: s.mirrorSlices !== false,
    centre: clampCentre(s.centre, docWidth, docHeight),
    angle: normalizeAngle(s.angle),
    guides: s.guides !== false,
  };
}

/** The same lines within -90 to 90 degrees; 0 for anything that isn't an angle. */
export function normalizeAngle(angle: unknown): number {
  if (typeof angle !== 'number' || !Number.isFinite(angle)) return 0;
  return (Math.abs(angle) <= 90 ? angle : angle - Math.round(angle / 180) * 180) || 0;
}

/** The smallest angle that gives a kaleidoscope the same lines. */
function leastAngle(s: SymmetrySettings, angle: number): number {
  const every = (s.mirrorSlices ? 180 : 360) / s.slices;
  return angle - Math.round(angle / every) * every || 0;
}

/**
 * Settings for a document turned by 90 degrees. Left/right
 * mirroring has become up/down, so the mode says so and the angle stays; four
 * lines are the same four; a kaleidoscope takes the smallest angle that gives
 * its new lines.
 */
export function turnQuarter(s: SymmetrySettings, clockwise: boolean): SymmetrySettings {
  switch (s.mode) {
    case 'horizontal': return { ...s, mode: 'vertical' };
    case 'vertical': return { ...s, mode: 'horizontal' };
    // Unmirrored slices are divided by rays, not whole lines, so which way it turned matters.
    case 'kaleidoscope': return { ...s, angle: leastAngle(s, s.angle + (clockwise ? 90 : -90)) };
    default: return s;
  }
}

/** Settings for a document flipped: a line leaning one way leans the other, whichever way it was flipped, but a ray that pointed up points down. */
export function flipLines(s: SymmetrySettings, axis: 'horizontal' | 'vertical'): SymmetrySettings {
  const rays = s.mode === 'kaleidoscope' && !s.mirrorSlices;
  return { ...s, angle: rays ? leastAngle(s, (axis === 'vertical' ? 180 : 0) - s.angle) : 0 - s.angle || 0 };
}

/** The centre in document pixels. */
export function symmetryCentre(s: SymmetrySettings, docWidth: number, docHeight: number): { x: number; y: number } {
  return s.centre ?? { x: docWidth / 2, y: docHeight / 2 };
}

/** Sines and cosines of a quarter or half turn come out exact, so those copies are pixel for pixel. */
function exact(v: number): number {
  const r = Math.round(v);
  return Math.abs(v - r) < 1e-12 ? r + 0 : v;
}

/** A turn by `degrees`, clockwise as the document is seen. */
export function turn(degrees: number): Linear {
  const t = (degrees * Math.PI) / 180;
  const cos = exact(Math.cos(t)), sin = exact(Math.sin(t));
  return { a: cos, b: sin, c: 0 - sin, d: cos };
}

function about(centre: { x: number; y: number }, m: Linear): SymmetryTransform {
  return { ...m, e: centre.x - m.a * centre.x - m.c * centre.y, f: centre.y - m.b * centre.x - m.d * centre.y };
}

const IDENTITY: Linear = { a: 1, b: 0, c: 0, d: 1 };
const FLIP_X: Linear = { a: -1, b: 0, c: 0, d: 1 };
const FLIP_Y: Linear = { a: 1, b: 0, c: 0, d: -1 };
const HALF_TURN: Linear = { a: -1, b: 0, c: 0, d: -1 };

/**
 * The transforms a stroke is laid under, itself (the identity) first. A
 * kaleidoscope's mirror images are of the left/right flip, so one of its
 * mirror lines stands upright, or as far off it as `angle` says. (A mirror
 * image about a line turned by an angle is the upright one turned by twice it.)
 */
export function symmetryTransforms(s: SymmetrySettings, docWidth: number, docHeight: number): SymmetryTransform[] {
  let linear: Linear[];
  const twice = 2 * (s.angle || 0);
  const flipX = multiply(turn(twice), FLIP_X), flipY = multiply(turn(twice), FLIP_Y);
  switch (s.mode) {
    case 'horizontal': linear = [IDENTITY, flipX]; break;
    case 'vertical': linear = [IDENTITY, flipY]; break;
    case 'four': linear = [IDENTITY, flipX, flipY, HALF_TURN]; break;
    case 'kaleidoscope': {
      const slice = 360 / s.slices;
      linear = Array.from({ length: s.slices }, (_, i) => turn(i * slice));
      if (s.mirrorSlices) linear.push(...linear.map((_, i) => multiply(turn(i * slice + twice), FLIP_X)));
      break;
    }
    default: linear = [IDENTITY];
  }
  const centre = symmetryCentre(s, docWidth, docHeight);
  return linear.map(m => about(centre, m));
}

/** Directions (radians) of the guide lines from the centre outward; `strong` ones divide the slices, the rest are the mirror inside each. */
export function symmetryRays(s: SymmetrySettings): { angle: number; strong: boolean }[] {
  const right = ((s.angle || 0) * Math.PI) / 180, up = right - Math.PI / 2;
  const both = (angle: number) => [{ angle, strong: true }, { angle: angle + Math.PI, strong: true }];
  switch (s.mode) {
    case 'horizontal': return both(up);
    case 'vertical': return both(right);
    case 'four': return [...both(up), ...both(right)];
    case 'kaleidoscope': {
      const n = s.mirrorSlices ? s.slices * 2 : s.slices;
      return Array.from({ length: n }, (_, i) => ({ angle: up + (i * 2 * Math.PI) / n, strong: !s.mirrorSlices || i % 2 === 0 }));
    }
    default: return [];
  }
}

export function applyTransform(t: SymmetryTransform, x: number, y: number): { x: number; y: number } {
  return { x: t.a * x + t.c * y + t.e, y: t.b * x + t.d * y + t.f };
}

/** `m` after `n`. */
export function multiply(m: Linear, n: Linear): Linear {
  return {
    a: m.a * n.a + m.c * n.b,
    b: m.b * n.a + m.d * n.b,
    c: m.a * n.c + m.c * n.d,
    d: m.b * n.c + m.d * n.d,
  };
}

/**
 * The ways each tip's footprint maps onto itself in its own frame; the round
 * one is handled apart, and an image or a splatter's strewn dots have none. (A
 * fan's bristles are a pixel or so off their mirror image, too little to see,
 * while the seam of laying them twice shows.)
 */
const FOOTPRINT_SYMMETRIES: Partial<Record<TipShape, readonly Linear[]>> = {
  flat: [IDENTITY, FLIP_X, FLIP_Y, HALF_TURN],
  calligraphy: [IDENTITY, FLIP_X, FLIP_Y, HALF_TURN],
  chisel: [IDENTITY, HALF_TURN],
  fan: [IDENTITY, FLIP_X],
};
const SAME_SHAPE = 0.02;

/**
 * Whether a tip drawn under `m` and under `n` at the same spot covers the
 * same pixels. Copies that do are laid once: on a mirror line the second
 * would only darken a translucent stroke. A tip that comes out turned or
 * mirrored there is a different dab, and both belong to the picture.
 */
export function sameFootprint(shape: TipShape, m: Linear, n: Linear): boolean {
  const close = (p: number, q: number) => Math.abs(p - q) < SAME_SHAPE;
  if (shape === 'round') {
    // A disc stays a disc however it is turned; what a lean or squash made of it is an ellipse, m·mᵀ.
    return close(m.a * m.a + m.c * m.c, n.a * n.a + n.c * n.c)
      && close(m.a * m.b + m.c * m.d, n.a * n.b + n.c * n.d)
      && close(m.b * m.b + m.d * m.d, n.b * n.b + n.d * n.d);
  }
  return (FOOTPRINT_SYMMETRIES[shape] ?? [IDENTITY]).some(g => {
    const k = multiply(n, g);
    return close(m.a, k.a) && close(m.b, k.b) && close(m.c, k.c) && close(m.d, k.d);
  });
}

interface Rect { x: number; y: number; w: number; h: number }

/**
 * What each copy touched since it was last asked, kept apart: the copies lie
 * all over the document, so one box around them would be most of it on every
 * frame, however little each of them grew.
 */
export class CopyRegions {
  private _boxes: { x0: number; y0: number; x1: number; y1: number }[] = [];

  add(copy: number, x: number, y: number, reach: number) {
    const b = this._boxes[copy];
    if (!b) {
      this._boxes[copy] = { x0: x - reach, y0: y - reach, x1: x + reach, y1: y + reach };
      return;
    }
    if (x - reach < b.x0) b.x0 = x - reach;
    if (y - reach < b.y0) b.y0 = y - reach;
    if (x + reach > b.x1) b.x1 = x + reach;
    if (y + reach > b.y1) b.y1 = y + reach;
  }

  clear() {
    this._boxes = [];
  }

  /** The regions in whole pixels of the document, which may overlap; a single box where that is no more work. */
  take(docWidth: number, docHeight: number): Rect[] {
    const rects: Rect[] = [];
    let area = 0, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const b of this._boxes) {
      if (!b) continue;
      const x = Math.max(0, Math.floor(b.x0)), y = Math.max(0, Math.floor(b.y0));
      const w = Math.min(docWidth, Math.ceil(b.x1)) - x, h = Math.min(docHeight, Math.ceil(b.y1)) - y;
      if (w <= 0 || h <= 0) continue;
      rects.push({ x, y, w, h });
      area += w * h;
      x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x + w); y1 = Math.max(y1, y + h);
    }
    this.clear();
    return rects.length > 1 && area >= (x1 - x0) * (y1 - y0) ? [{ x: x0, y: y0, w: x1 - x0, h: y1 - y0 }] : rects;
  }
}
