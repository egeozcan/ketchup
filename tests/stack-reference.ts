import type { AdjustmentLayer, Layer, LayerMask, PixelLayer } from '../src/types.ts';
import { ADJUSTMENTS } from '../src/engine/adjustments.ts';

// What a stack looks like, by the definition in
// docs/plans/2026-12-24-layer-stack-plan.md §3.2, with the filters of
// docs/plans/2026-12-27-smudge-liquify-gradients-filters-plan.md §5.1, in
// floating point, slowly and with nothing of what the app uses: the blend modes
// are the W3C's text (Compositing and Blending Level 1), and the tree is worked
// out anew.

/** Straight colour and alpha, 0 to 1. */
type Pixel = [number, number, number, number];
type Rgb = [number, number, number];

const lum = ([r, g, b]: Rgb) => 0.3 * r + 0.59 * g + 0.11 * b;
const sat = (c: Rgb) => Math.max(...c) - Math.min(...c);
function clipColor(c: Rgb): Rgb {
  const l = lum(c), n = Math.min(...c), x = Math.max(...c);
  if (n < 0) c = c.map(v => l + (v - l) * l / (l - n)) as Rgb;
  if (x > 1) c = c.map(v => l + (v - l) * (1 - l) / (x - l)) as Rgb;
  return c;
}
const setLum = (c: Rgb, l: number) => clipColor(c.map(v => v + l - lum(c)) as Rgb);
const setSat = (c: Rgb, s: number): Rgb => (sat(c) === 0 ? [0, 0, 0] : c.map(v => (v - Math.min(...c)) * s / sat(c)) as Rgb);

const SEPARABLE: Record<string, (cb: number, cs: number) => number> = {
  normal: (_, cs) => cs,
  multiply: (cb, cs) => cb * cs,
  screen: (cb, cs) => cb + cs - cb * cs,
  overlay: (cb, cs) => SEPARABLE['hard-light'](cs, cb),
  darken: Math.min,
  lighten: Math.max,
  'color-dodge': (cb, cs) => (cb === 0 ? 0 : cs === 1 ? 1 : Math.min(1, cb / (1 - cs))),
  'color-burn': (cb, cs) => (cb === 1 ? 1 : cs === 0 ? 0 : 1 - Math.min(1, (1 - cb) / cs)),
  'hard-light': (cb, cs) => (cs <= 0.5 ? cb * 2 * cs : SEPARABLE.screen(cb, 2 * cs - 1)),
  'soft-light': (cb, cs) => (cs <= 0.5
    ? cb - (1 - 2 * cs) * cb * (1 - cb)
    : cb + (2 * cs - 1) * ((cb <= 0.25 ? ((16 * cb - 12) * cb + 4) * cb : Math.sqrt(cb)) - cb)),
  difference: (cb, cs) => Math.abs(cb - cs),
  exclusion: (cb, cs) => cb + cs - 2 * cb * cs,
};
const WHOLE: Record<string, (cb: Rgb, cs: Rgb) => Rgb> = {
  hue: (cb, cs) => setLum(setSat(cs, sat(cb)), lum(cb)),
  saturation: (cb, cs) => setLum(setSat(cb, sat(cs)), lum(cb)),
  color: (cb, cs) => setLum(cs, lum(cb)),
  luminosity: (cb, cs) => setLum(cb, lum(cs)),
};
const blend = (mode: string, cb: Rgb, cs: Rgb): Rgb => (
  mode in WHOLE ? WHOLE[mode](cb, cs) : cb.map((v, i) => SEPARABLE[mode](v, cs[i])) as Rgb);

const mix = (a: number, b: number, share: number) => a + (b - a) * share;

// ── Filters ─────────────────────────────────────────────────

/** A picture, row by row. */
export type Picture = readonly Pixel[];
interface Page { w: number; h: number }

/** The place on a row of `side` that shows at any place of a row that goes on mirrored beyond both ends. */
export function mirrored(place: number, side: number): number {
  const at = ((place % (2 * side)) + 2 * side) % (2 * side);
  return at < side ? at : 2 * side - 1 - at;
}

/** The sum of `values` around each pixel by the weights of a bell with this deviation, along both ways, as far as it has any height. */
function bell(values: readonly number[], { w, h }: Page, deviation: number): number[] {
  const far = Math.ceil(6 * deviation), weights = Array.from({ length: 2 * far + 1 }, (_, i) => Math.exp(-((i - far) ** 2) / (2 * deviation * deviation)));
  const all = weights.reduce((sum, weight) => sum + weight, 0);
  const along = (values: readonly number[], side: number, step: number, at: (i: number) => [place: number, start: number]) => values.map((_, i) => {
    const [place, start] = at(i);
    return weights.reduce((sum, weight, k) => sum + weight * values[start + mirrored(place + k - far, side) * step], 0) / all;
  });
  return along(along(values, w, 1, i => [i % w, i - i % w]), h, w, i => [Math.floor(i / w), i % w]);
}

/** What `averaged` makes of premultiplied colour and coverage, as pixels again; with the outline kept those of `below`, coloured by it. */
function averaging(below: Picture, averaged: (values: readonly number[]) => number[], keepOutline: boolean): Picture {
  const alphas = averaged(below.map(pixel => pixel[3])), channels = [0, 1, 2].map(c => averaged(below.map(pixel => pixel[c] * pixel[3])));
  return below.map((own, i) => {
    if (keepOutline && alphas[i] < 0.25 / 255) return own;
    const colour = channels.map(channel => (alphas[i] > 0 ? channel[i] / alphas[i] : 0));
    return [...colour, keepOutline ? own[3] : alphas[i]] as Pixel;
  });
}

type Numbers = Record<'radius' | 'amount' | 'size', number> & { keepOutline: boolean };
const FILTERS: Record<string, (below: Picture, page: Page, settings: Numbers) => Picture> = {
  blur: (below, page, { radius, keepOutline }) => averaging(below, values => bell(values, page, radius), keepOutline),
  sharpen(below, page, { radius, amount }) {
    const around = averaging(below, values => bell(values, page, radius), false);
    return below.map((own, i) => [...own.slice(0, 3).map((v, c) => Math.max(0, Math.min(1, v + amount / 100 * (v - around[i][c])))), own[3]] as Pixel);
  },
  pixelate(below, { w, h }, { size, keepOutline }) {
    const cells = new Map<number, number[]>(), cellOf = (i: number) => Math.floor(Math.floor(i / w) / size) * w * h + Math.floor((i % w) / size);
    below.forEach((_, i) => cells.set(cellOf(i), [...cells.get(cellOf(i)) ?? [], i]));
    return averaging(below, values => {
      const means = new Map([...cells].map(([cell, of]) => [cell, of.reduce((sum, i) => sum + values[i], 0) / of.length]));
      return values.map((_, i) => means.get(cellOf(i))!);
    }, keepOutline);
  },
};

// ── The stack ───────────────────────────────────────────────

interface Run { layer: Layer; filters: AdjustmentLayer[]; clipped: Run[] }

/** The picture of `layers`. `at` gives a layer's pixels, `through` how much of each its mask lets through. */
export function referencePicture(layers: readonly Layer[], page: Page, at: (canvas: HTMLCanvasElement) => Picture, through: (mask: LayerMask) => readonly number[]): Picture {
  const kindOf = new Map(layers.map(layer => [layer.id, layer.kind]));
  const parentOf = (layer: Layer) => (layer.parent !== undefined && kindOf.get(layer.parent) === 'group' ? layer.parent : null);
  const inside = (parent: string | null) => layers.filter(layer => parentOf(layer) === parent);
  const isFilter = (layer: Layer) => layer.kind === 'adjustment' && ADJUSTMENTS.get(layer.adjustment.type)?.isFilter;
  /** Each base with what is clipped to it, and each of all these with the filters that are for it alone. */
  const runs = (parent: string | null) => {
    const found: Run[] = [];
    let below: Run | undefined;
    for (const layer of inside(parent)) {
      const last = found.at(-1), run: Run = { layer, filters: [], clipped: [] };
      if (layer.clipped && isFilter(layer) && below) {
        below.filters.push(layer as AdjustmentLayer);
        continue;
      }
      if (layer.clipped && !isFilter(layer) && last && last.layer.kind !== 'adjustment') last.clipped.push(run);
      else found.push(run);
      if (layer.kind !== 'adjustment') below = run;
    }
    return found;
  };
  const m = ({ mask }: Layer): ((i: number) => number) => {
    const shares = mask?.enabled ? through(mask) : null;
    return i => (shares ? shares[i] : 1);
  };
  const colourOf = (pixel: Pixel) => pixel.slice(0, 3) as Rgb;
  const recolour = (below: Pixel, colour: Rgb, share: number): Pixel => [...colourOf(below).map((v, i) => mix(v, colour[i], share)), below[3]] as Pixel;
  /** One becomes the other, coverage too. */
  const become = (d: Pixel, c: Pixel, share: number): Pixel => {
    const alpha = mix(d[3], c[3], share);
    return [...[0, 1, 2].map(i => (alpha ? mix(d[i] * d[3], c[i] * c[3], share) / alpha : 0)), alpha] as Pixel;
  };
  /** One lies over the other, `share` of it. */
  const lay = (d: Pixel, s: Pixel, mode: string, share: number): Pixel => {
    const as = s[3] * share, alpha = as + d[3] * (1 - as), mixed = blend(mode, colourOf(d), colourOf(s));
    return [...[0, 1, 2].map(i => (alpha ? (as * mix(s[i], mixed[i], d[3]) + (1 - as) * d[3] * d[i]) / alpha : 0)), alpha] as Pixel;
  };
  const adjust = (below: Picture, layer: AdjustmentLayer): Picture => {
    const { adjustment: { type, settings }, blendMode: mode, opacity } = layer, kind = ADJUSTMENTS.get(type)!, k = m(layer), filter = FILTERS[type];
    if (filter) {
      const sound = kind.normalize(settings) as Numbers, made = filter(below, page, sound), hasEdges = type !== 'sharpen' && !sound.keepOutline;
      return below.map((b, i) => {
        const share = opacity * k(i);
        if (mode === 'normal') return become(b, made[i], share);
        return hasEdges ? lay(b, made[i], mode, share) : recolour(b, blend(mode, colourOf(b), colourOf(made[i])), share);
      });
    }
    const bytes = Uint8ClampedArray.from(below.flatMap(pixel => [...colourOf(pixel).map(v => v * 255), 255]));
    kind.compile!(settings)(bytes, { x: 0, y: 0, w: page.w, scale: 1 });
    return below.map((b, i) => recolour(b, blend(mode, colourOf(b), [...bytes.subarray(i * 4, i * 4 + 3)].map(v => v / 255) as Rgb), opacity * k(i)));
  };
  const nothing: Picture = Array.from({ length: page.w * page.h }, () => [0, 0, 0, 0]);
  const own = ({ layer, filters }: Run): Picture => {
    const picture = layer.kind === 'group' ? list(layer.id, nothing) : at((layer as PixelLayer).canvas), k = m(layer);
    return filters.filter(filter => filter.visible).reduce(adjust, picture.map((pixel, i) => [pixel[0], pixel[1], pixel[2], pixel[3] * k(i)] as Pixel));
  };
  const list = (parent: string | null, below: Picture): Picture => runs(parent).reduce((d, run) => {
    const { layer, filters, clipped } = run;
    if (!layer.visible) return d;
    if (layer.kind === 'adjustment') return adjust(d, layer);
    const over = clipped.filter(on => on.layer.visible), w = layer.opacity;
    if (layer.blendMode === 'pass-through' && !over.length && !filters.some(filter => filter.visible)) {
      const c = list(layer.id, d), k = m(layer);
      return d.map((pixel, i) => become(pixel, c[i], w * k(i)));
    }
    let s = own(run);
    for (const { layer: on, ...rest } of over) {
      if (on.kind === 'adjustment') s = adjust(s, on);
      else {
        const t = own({ layer: on, ...rest }), mode = on.blendMode === 'pass-through' ? 'normal' : on.blendMode;
        s = s.map((pixel, i) => recolour(pixel, blend(mode, colourOf(pixel), colourOf(t[i])), t[i][3] * on.opacity));
      }
    }
    return d.map((pixel, i) => lay(pixel, s[i], layer.blendMode === 'pass-through' ? 'normal' : layer.blendMode, w));
  }, below);
  return list(null, nothing);
}
