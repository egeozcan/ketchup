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
}

export const NO_SYMMETRY: Readonly<SymmetrySettings> = { mode: 'off', slices: DEFAULT_SLICES, mirrorSlices: true, centre: null };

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
  };
}

/** Settings for a document whose content went where `move` says and is now docWidth × docHeight. The middle stays the middle. */
export function moveSymmetry(
  s: SymmetrySettings, move: (p: { x: number; y: number }) => { x: number; y: number }, docWidth: number, docHeight: number,
): SymmetrySettings {
  if (!s?.centre) return s;
  return { ...s, centre: clampCentre(move(s.centre), docWidth, docHeight) };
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
 * mirror lines always stands upright.
 */
export function symmetryTransforms(s: SymmetrySettings, docWidth: number, docHeight: number): SymmetryTransform[] {
  let linear: Linear[];
  switch (s.mode) {
    case 'horizontal': linear = [IDENTITY, FLIP_X]; break;
    case 'vertical': linear = [IDENTITY, FLIP_Y]; break;
    case 'four': linear = [IDENTITY, FLIP_X, FLIP_Y, HALF_TURN]; break;
    case 'kaleidoscope': {
      linear = Array.from({ length: s.slices }, (_, i) => {
        const t = (i * 2 * Math.PI) / s.slices;
        const cos = exact(Math.cos(t)), sin = exact(Math.sin(t));
        return { a: cos, b: sin, c: -sin, d: cos };
      });
      if (s.mirrorSlices) linear.push(...linear.map(m => multiply(m, FLIP_X)));
      break;
    }
    default: linear = [IDENTITY];
  }
  const centre = symmetryCentre(s, docWidth, docHeight);
  return linear.map(m => about(centre, m));
}

/** Directions (radians) of the guide lines from the centre outward; `strong` ones divide the slices, the rest are the mirror inside each. */
export function symmetryRays(s: SymmetrySettings): { angle: number; strong: boolean }[] {
  const up = -Math.PI / 2;
  switch (s.mode) {
    case 'horizontal': return [up, -up].map(angle => ({ angle, strong: true }));
    case 'vertical': return [0, Math.PI].map(angle => ({ angle, strong: true }));
    case 'four': return [up, 0, -up, Math.PI].map(angle => ({ angle, strong: true }));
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

/** The ways each tip's footprint maps onto itself in its own frame; round-looking tips are handled apart, an image has none. */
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
  if (shape === 'round' || shape === 'splatter') {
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
