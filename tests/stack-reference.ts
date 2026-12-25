import type { AdjustmentLayer, Layer, LayerMask, PixelLayer } from '../src/types.ts';
import { ADJUSTMENTS } from '../src/engine/adjustments.ts';

// What a stack looks like, by the definition in
// docs/plans/2026-12-24-layer-stack-plan.md §3.2, in floating point, slowly and
// with nothing of what the app uses: the blend modes are the W3C's text
// (Compositing and Blending Level 1), and the tree is worked out anew.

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

/** The picture of `layers` at one pixel. `adjusted` runs an adjustment on a colour. */
export function referencePixel(layers: readonly Layer[], at: (canvas: HTMLCanvasElement) => Pixel, through: (mask: LayerMask) => number): Pixel {
  const kindOf = new Map(layers.map(layer => [layer.id, layer.kind]));
  const parentOf = (layer: Layer) => (layer.parent !== undefined && kindOf.get(layer.parent) === 'group' ? layer.parent : null);
  const inside = (parent: string | null) => layers.filter(layer => parentOf(layer) === parent);
  /** Each base with what is clipped to it. */
  const runs = (parent: string | null) => {
    const found: { layer: Layer; clipped: Layer[] }[] = [];
    for (const layer of inside(parent)) {
      const last = found.at(-1);
      if (layer.clipped && last && last.layer.kind !== 'adjustment') last.clipped.push(layer);
      else found.push({ layer, clipped: [] });
    }
    return found;
  };
  const m = ({ mask }: Layer) => (mask?.enabled ? through(mask) : 1);
  const recolour = (below: Pixel, colour: Rgb, share: number): Pixel => [...below.slice(0, 3).map((v, i) => mix(v, colour[i], share)), below[3]] as Pixel;
  const adjust = (below: Pixel, layer: AdjustmentLayer): Pixel => {
    const cb = below.slice(0, 3) as Rgb, bytes = Uint8ClampedArray.from([...cb.map(v => v * 255), 255]);
    ADJUSTMENTS.get(layer.adjustment.type)!.compile(layer.adjustment.settings)(bytes);
    const adjusted = [...bytes.slice(0, 3)].map(v => v / 255) as Rgb;
    return recolour(below, blend(layer.blendMode, cb, adjusted), layer.opacity * m(layer));
  };
  const own = (layer: Layer): Pixel => {
    const pixel = layer.kind === 'group' ? list(layer.id, [0, 0, 0, 0]) : at((layer as PixelLayer).canvas);
    return [pixel[0], pixel[1], pixel[2], pixel[3] * m(layer)];
  };
  const list = (parent: string | null, below: Pixel): Pixel => runs(parent).reduce<Pixel>((d, { layer, clipped }) => {
    if (!layer.visible) return d;
    if (layer.kind === 'adjustment') return adjust(d, layer);
    const over = clipped.filter(on => on.visible), w = layer.opacity;
    if (layer.blendMode === 'pass-through' && !over.length) {
      const c = list(layer.id, d), share = w * m(layer), alpha = mix(d[3], c[3], share);
      return [...[0, 1, 2].map(i => (alpha ? mix(d[i] * d[3], c[i] * c[3], share) / alpha : 0)), alpha] as Pixel;
    }
    let s = own(layer);
    for (const on of over) {
      if (on.kind === 'adjustment') s = adjust(s, on);
      else {
        const t = own(on), mode = on.blendMode === 'pass-through' ? 'normal' : on.blendMode;
        s = recolour(s, blend(mode, s.slice(0, 3) as Rgb, t.slice(0, 3) as Rgb), t[3] * on.opacity);
      }
    }
    const mode = layer.blendMode === 'pass-through' ? 'normal' : layer.blendMode, as = s[3] * w, alpha = as + d[3] * (1 - as);
    const mixed = blend(mode, d.slice(0, 3) as Rgb, s.slice(0, 3) as Rgb);
    return [...[0, 1, 2].map(i => (alpha ? (as * mix(s[i], mixed[i], d[3]) + (1 - as) * d[3] * d[i]) / alpha : 0)), alpha] as Pixel;
  }, below);
  return list(null, [0, 0, 0, 0]);
}
