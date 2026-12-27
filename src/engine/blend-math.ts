import type { BlendMode, BrushBlendMode } from './types.js';

/**
 * Photoshop-style blend modes on straight (not premultiplied) RGB, after the
 * W3C Compositing and Blending spec's formulas. Canvas blend modes can't be
 * used where alpha has to stay (a layer whose alpha is locked, the base of a
 * clipped one): they weigh the source's own colour into semi-transparent
 * pixels, which then no longer keep their colour (white Multiply over
 * half-transparent black would turn it grey).
 */

type Rgb = [number, number, number];
/** Those of brushes and of layers. */
type Mode = BrushBlendMode | BlendMode;

const lum = (r: number, g: number, b: number) => 0.3 * r + 0.59 * g + 0.11 * b;
const sat = (r: number, g: number, b: number) => Math.max(r, g, b) - Math.min(r, g, b);

/** Scratch for the non-separable modes, so a pixel allocates nothing. */
const tmp = new Float64Array(3);

/** `(r, g, b)` moved to luminosity `l` and clipped into 0..1 (the spec's SetLum), into `out`. */
function setLum(r: number, g: number, b: number, l: number, out: Float64Array) {
  const d = l - lum(r, g, b);
  r += d; g += d; b += d;
  const lu = lum(r, g, b);
  const n = Math.min(r, g, b);
  const x = Math.max(r, g, b);
  if (n < 0) {
    const k = lu / (lu - n);
    r = lu + (r - lu) * k; g = lu + (g - lu) * k; b = lu + (b - lu) * k;
  }
  if (x > 1) {
    const k = (1 - lu) / (x - lu);
    r = lu + (r - lu) * k; g = lu + (g - lu) * k; b = lu + (b - lu) * k;
  }
  out[0] = r; out[1] = g; out[2] = b;
}

/** `(r, g, b)` scaled to saturation `s` (the spec's SetSat: the least channel to 0, the most to `s`), into `out`. */
function setSat(r: number, g: number, b: number, s: number, out: Float64Array) {
  const min = Math.min(r, g, b);
  const max = Math.max(r, g, b);
  if (max > min) {
    const k = s / (max - min);
    out[0] = (r - min) * k; out[1] = (g - min) * k; out[2] = (b - min) * k;
  } else {
    out[0] = 0; out[1] = 0; out[2] = 0;
  }
}

/** One channel of a separable mode, backdrop `b` and source `s` in 0..1. */
function separable(mode: Mode, b: number, s: number): number {
  switch (mode) {
    case 'multiply': return b * s;
    case 'screen': return b + s - b * s;
    case 'overlay': return b <= 0.5 ? 2 * b * s : 1 - 2 * (1 - b) * (1 - s);
    case 'darken': return Math.min(b, s);
    case 'lighten': return Math.max(b, s);
    case 'color-dodge': return b === 0 ? 0 : s >= 1 ? 1 : Math.min(1, b / (1 - s));
    case 'hard-light': return s <= 0.5 ? 2 * b * s : 1 - 2 * (1 - b) * (1 - s);
    case 'soft-light': {
      if (s <= 0.5) return b - (1 - 2 * s) * b * (1 - b);
      const d = b <= 0.25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b);
      return b + (2 * s - 1) * (d - b);
    }
    case 'difference': return Math.abs(b - s);
    case 'exclusion': return b + s - 2 * b * s;
    case 'color-burn': return b >= 1 ? 1 : s <= 0 ? 0 : 1 - Math.min(1, (1 - b) / s);
    default: return s;
  }
}

/** The colour `mode` makes of source (sr, sg, sb) over backdrop (br, bg, bb), straight RGB in 0..1, into `out`. Allocates nothing. */
function blendInto(mode: Mode, br: number, bg: number, bb: number, sr: number, sg: number, sb: number, out: Float64Array) {
  switch (mode) {
    case 'hue':
      setSat(sr, sg, sb, sat(br, bg, bb), tmp);
      setLum(tmp[0], tmp[1], tmp[2], lum(br, bg, bb), out);
      return;
    case 'saturation':
      setSat(br, bg, bb, sat(sr, sg, sb), tmp);
      setLum(tmp[0], tmp[1], tmp[2], lum(br, bg, bb), out);
      return;
    case 'color':
      setLum(sr, sg, sb, lum(br, bg, bb), out);
      return;
    case 'luminosity':
      setLum(br, bg, bb, lum(sr, sg, sb), out);
      return;
    default:
      out[0] = separable(mode, br, sr);
      out[1] = separable(mode, bg, sg);
      out[2] = separable(mode, bb, sb);
  }
}

/** A byte as a share of 255. */
const SHARE = Float64Array.from({ length: 256 }, (_, byte) => byte / 255);

/** What a separable mode makes of every two bytes, `backdrop << 8 | source`: half a megabyte and a millisecond, once for each mode in use. */
const tables = new Map<Mode, Float64Array>();
function tableOf(mode: Mode): Float64Array {
  let table = tables.get(mode);
  if (!table) tables.set(mode, table = Float64Array.from({ length: 256 * 256 }, (_, i) => separable(mode, SHARE[i >> 8], SHARE[i & 255])));
  return table;
}
const NON_SEPARABLE: ReadonlySet<Mode> = new Set<Mode>(['hue', 'saturation', 'color', 'luminosity']);

/** The colour `mode` makes of source `s` over backdrop `b` (both straight RGB, 0..1). */
export function blendColor(mode: Mode, b: Rgb, s: Rgb): Rgb {
  const out = new Float64Array(3);
  blendInto(mode, b[0], b[1], b[2], s[0], s[1], s[2], out);
  return [out[0], out[1], out[2]];
}

/**
 * Blend a stroke into a region of an alpha-locked layer, or a layer into the
 * one it is clipped to, in place: each pixel's colour becomes the source's
 * blend over it, weighted by the source's coverage (its alpha times
 * `opacity`), and its alpha is left exactly as it was. Pixels with no coverage
 * or no alpha are not touched. Both images are straight RGBA of the same size.
 */
export function blendKeepingAlpha(dst: ImageData, src: ImageData, opacity: number, mode: Mode) {
  const d = dst.data;
  const s = src.data;
  const table = NON_SEPARABLE.has(mode) ? null : tableOf(mode);
  const out = new Float64Array(3);
  for (let i = 0; i < d.length; i += 4) {
    const cover = SHARE[s[i + 3]] * opacity;
    if (cover <= 0 || d[i + 3] === 0) continue;
    const r = d[i], g = d[i + 1], b = d[i + 2], sr = s[i], sg = s[i + 1], sb = s[i + 2];
    if (table) {
      out[0] = table[r << 8 | sr];
      out[1] = table[g << 8 | sg];
      out[2] = table[b << 8 | sb];
    } else {
      blendInto(mode, SHARE[r], SHARE[g], SHARE[b], SHARE[sr], SHARE[sg], SHARE[sb], out);
    }
    d[i] = Math.round(255 * (cover * out[0] + (1 - cover) * SHARE[r]));
    d[i + 1] = Math.round(255 * (cover * out[1] + (1 - cover) * SHARE[g]));
    d[i + 2] = Math.round(255 * (cover * out[2] + (1 - cover) * SHARE[b]));
  }
}

/**
 * Has pixels become others in place, wholly or as much as `opacity` and the
 * alpha of `cover` say: their coverage, too. All are straight RGBA of the same
 * size, and mixed as the canvas has them, premultiplied.
 */
export function mixInto(dst: Uint8ClampedArray, src: Uint8ClampedArray, opacity: number, cover: Uint8ClampedArray | null) {
  for (let i = 0; i < dst.length; i += 4) {
    const share = cover ? SHARE[cover[i + 3]] * opacity : opacity;
    if (share <= 0) continue;
    const under = dst[i + 3] * (1 - share), over = src[i + 3] * share, alpha = under + over;
    // (One that is to become the other altogether does, to the byte.)
    const a = share === 1 ? 0 : under / alpha, b = 1 - a;
    dst[i + 3] = alpha;
    if (alpha === 0) continue;
    dst[i] = dst[i] * a + src[i] * b;
    dst[i + 1] = dst[i + 1] * a + src[i + 1] * b;
    dst[i + 2] = dst[i + 2] * a + src[i + 2] * b;
  }
}

/**
 * Lays pixels over others in place as a layer in `mode` lies over a drawing,
 * as much of them as `opacity` and the alpha of `cover` say: a canvas's own
 * modes, for pixels that are in memory. It takes no coverage away.
 */
export function blendOver(dst: Uint8ClampedArray, src: Uint8ClampedArray, opacity: number, cover: Uint8ClampedArray | null, mode: Mode) {
  const table = NON_SEPARABLE.has(mode) ? null : tableOf(mode), out = new Float64Array(3);
  for (let i = 0; i < dst.length; i += 4) {
    const over = SHARE[src[i + 3]] * (cover ? SHARE[cover[i + 3]] : 1) * opacity;
    if (over <= 0) continue;
    const under = SHARE[dst[i + 3]], alpha = under + over - under * over;
    const r = dst[i], g = dst[i + 1], b = dst[i + 2], sr = src[i], sg = src[i + 1], sb = src[i + 2];
    if (table) {
      out[0] = table[r << 8 | sr];
      out[1] = table[g << 8 | sg];
      out[2] = table[b << 8 | sb];
    } else {
      blendInto(mode, SHARE[r], SHARE[g], SHARE[b], SHARE[sr], SHARE[sg], SHARE[sb], out);
    }
    const kept = (1 - over) * under / alpha, own = over * (1 - under) / alpha, blended = 255 * over * under / alpha;
    dst[i] = kept * r + own * sr + blended * out[0];
    dst[i + 1] = kept * g + own * sg + blended * out[1];
    dst[i + 2] = kept * b + own * sb + blended * out[2];
    dst[i + 3] = 255 * alpha;
  }
}
