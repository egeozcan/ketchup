import { Out } from './abr-writer.ts';

// Colour profiles as programs write them into files.

const fixed = (o: Out, v: number) => o.i32(Math.round(v * 65536));
const xyz = (...values: number[]) => values.reduce(fixed, new Out().raw('XYZ ').u32(0)).parts;
const gamma = (v: number) => new Out().raw('curv').u32(0).u32(1).u16(Math.round(v * 256)).parts;
export const table = (at: (v: number) => number, count = 256) => {
  const o = new Out().raw('curv').u32(0).u32(count);
  for (let i = 0; i < count; i++) o.u16(Math.round(at(i / (count - 1)) * 65535));
  return o.parts;
};
/** Of one of the five kinds of formula. */
export const formula = (kind: number, ...values: number[]) => values.reduce(fixed, new Out().raw('para').u32(0).u16(kind).u16(0)).parts;
const described = (name: string) => new Out().raw('desc').u32(0).u32(name.length + 1).raw(name).zeros(1).parts;
export const inLanguages = (name: string) => new Out().raw('mluc').u32(0).u32(1).u32(12).raw('enUS').u32(name.length * 2).u32(28).bytes([...name].flatMap(c => [0, c.charCodeAt(0)])).parts;

export function profile(space: string, tags: Readonly<Record<string, readonly number[]>>): number[] {
  const all = Object.entries(tags), head = new Out(), body = new Out();
  head.u32(all.length);
  let at = 128 + 4 + all.length * 12;
  for (const [tag, bytes] of all) {
    head.raw(tag).u32(at).u32(bytes.length);
    body.bytes(bytes).zeros(-bytes.length & 3);
    at += bytes.length + (-bytes.length & 3);
  }
  return new Out().zeros(16).raw(space).zeros(108).bytes(head.parts).bytes(body.parts).parts;
}

const matrixProfile = (name: string, curve: readonly number[], [r, g, b]: number[][]) => profile('RGB ', {
  desc: described(name), rXYZ: xyz(...r), gXYZ: xyz(...g), bXYZ: xyz(...b), rTRC: curve, gTRC: curve, bTRC: curve,
});

export const adobeRgb = (curve: readonly number[] = gamma(2.19921875)) => (
  matrixProfile('Adobe RGB (1998)', curve, [[0.60974, 0.31111, 0.01947], [0.20528, 0.62567, 0.06087], [0.14919, 0.06322, 0.74457]]));
export const SRGB_CURVE = [2.4, 1 / 1.055, 0.055 / 1.055, 1 / 12.92, 0.04045];
/** With this curve in place of sRGB's own. */
export const srgb = (curve: readonly number[] = formula(3, ...SRGB_CURVE)) => (
  matrixProfile('sRGB IEC61966-2.1', curve, [[0.43607, 0.22249, 0.01392], [0.38515, 0.71687, 0.09708], [0.14307, 0.06061, 0.7141]]));

/** Greys that a press makes darker than they are written, as Photoshop's Dot Gain 20%. */
export const dotGain = (curve: readonly number[] = table(v => v ** 1.6 * 0.9 + v * 0.1)) => profile('GRAY', { desc: described('Dot Gain 20%'), kTRC: curve });
export { gamma };
