// Colours as they are kept, six hex digits, as bytes, and as hue, saturation
// and brightness; and the ring and the square that these are picked in.

/** Red, green and blue, 0 to 255. */
export type Rgb = readonly [number, number, number];

/** Hue in degrees, 0 to 360, and saturation and brightness, 0 to 1: real numbers, as whole ones can't name every colour. */
export interface Hsv {
  h: number;
  s: number;
  v: number;
}

export const hexOf = (...rgb: Rgb): string => `#${rgb.map(n => n.toString(16).padStart(2, '0')).join('')}`;

/** `hex`: # and six digits. */
export const rgbOf = (hex: string): Rgb => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16)) as unknown as Rgb;

/** The grey that is as bright as this one is dark: what the eraser paints on a mask, say. */
export function oppositeGrey(grey: string): string {
  const opposite = 255 - parseInt(grey.slice(1, 3), 16);
  return hexOf(opposite, opposite, opposite);
}

/** What was typed as a colour, # and six digits, with three of them each doubled; null where it is none. */
export function parseHex(text: string): string | null {
  const digits = /^\s*#?((?:[\da-f]{3}){1,2})\s*$/i.exec(text)?.[1].toLowerCase();
  if (!digits) return null;
  return `#${digits.length === 3 ? [...digits].map(d => d + d).join('') : digits}`;
}

/** How little of a primary colour, by its place from red on (5, 3, 1), a hue has: 0 where it has all of it, 1 where none. */
function lack(primary: number, h: number): number {
  const k = (primary + h / 60) % 6;
  return Math.max(0, Math.min(k, 4 - k, 1));
}

const byteOf = (v: number, s: number, lacks: number): number => Math.round(255 * v * (1 - s * lacks));

export const rgbOfHsv = ({ h, s, v }: Hsv): Rgb => [byteOf(v, s, lack(5, h)), byteOf(v, s, lack(3, h)), byteOf(v, s, lack(1, h))];

/** Every colour comes back from these to the byte. What it hasn't got is that of `like`: a grey no hue, black no saturation either. */
export function hsvOfRgb([r, g, b]: Rgb, like: Hsv = { h: 0, s: 0, v: 0 }): Hsv {
  const most = Math.max(r, g, b), range = most - Math.min(r, g, b), v = most / 255;
  if (most === 0) return { h: like.h, s: like.s, v };
  if (range === 0) return { h: like.h, s: 0, v };
  const sixth = most === r ? (g - b) / range : most === g ? 2 + (b - r) / range : 4 + (r - g) / range;
  return { h: ((sixth * 60) + 360) % 360, s: range / most, v };
}

/** Of a colour without a hue. */
export function greyName(hex: string): 'Black' | 'White' | 'Grey' | null {
  const [r, g, b] = rgbOf(hex);
  if (r !== g || g !== b) return null;
  return r === 0 ? 'Black' : r === 255 ? 'White' : 'Grey';
}

/** Up to which degree a hue is called that. */
const HUES: readonly [number, string][] = [
  [14, 'red'], [42, 'orange'], [68, 'yellow'], [90, 'lime'], [158, 'green'], [195, 'turquoise'], [248, 'blue'], [290, 'purple'], [345, 'pink'], [360, 'red'],
];

export const hueName = (h: number): string => HUES.find(([to]) => h <= to)![1];

/** What a colour is roughly called, for who can't see it: "Light blue". */
export function colourName(hex: string): string {
  const grey = greyName(hex), [r] = rgbOf(hex);
  if (grey) return grey === 'Grey' ? `${r < 90 ? 'Dark grey' : r > 180 ? 'Light grey' : 'Grey'}` : grey;
  const { h, s, v } = hsvOfRgb(rgbOf(hex)), shade = v < 0.55 ? 'dark ' : s < 0.45 && v > 0.75 ? 'light ' : '';
  // (Dark orange is what people call brown.)
  const name = h > 14 && h <= 42 && v < 0.7 ? 'brown' : shade + hueName(h);
  return name[0].toUpperCase() + name.slice(1);
}

/** Whether black shows on it better than white. */
export function isLight(hex: string): boolean {
  const [r, g, b] = rgbOf(hex);
  return 0.299 * r + 0.587 * g + 0.114 * b > 140;
}

// ── The square ────────────────────────────────────────────────

/** Saturation, from left to right, and brightness, from the bottom up, that a pixel of a square of `n` × `n` stands for: its edges are 0 and 1 exactly. A place beside it is that of the pixel nearest to it. */
export function squareAt(x: number, y: number, n: number): Pick<Hsv, 's' | 'v'> {
  const share = (at: number) => Math.min(n - 1, Math.max(0, at)) / (n - 1);
  return { s: share(x), v: 1 - share(y) };
}

/** Fills the pixels (RGBA) of a square with the very colours that are picked on them. */
export function fillSquare(data: Uint8ClampedArray, n: number, h: number) {
  const lacks = [lack(5, h), lack(3, h), lack(1, h)];
  for (let y = 0, at = 0; y < n; y++) {
    const { v } = squareAt(0, y, n);
    for (let x = 0; x < n; x++) {
      const { s } = squareAt(x, 0, n);
      data[at++] = byteOf(v, s, lacks[0]);
      data[at++] = byteOf(v, s, lacks[1]);
      data[at++] = byteOf(v, s, lacks[2]);
      data[at++] = 255;
    }
  }
}

// ── The ring ──────────────────────────────────────────────────

/** The hue that a pixel of a picture of `n` × `n` stands for: clockwise from the top, where red is. */
export function ringAt(x: number, y: number, n: number): number {
  return (Math.atan2(x + 0.5 - n / 2, n / 2 - y - 0.5) * 180 / Math.PI + 360) % 360;
}

/** Fills the pixels of such a picture that are in a ring of these radii with their hues at their fullest, smoothed at its edges; the others are see-through. */
export function fillRing(data: Uint8ClampedArray, n: number, inner: number, outer: number) {
  for (let y = 0, at = 0; y < n; y++) {
    for (let x = 0; x < n; x++, at += 4) {
      const r = Math.hypot(x + 0.5 - n / 2, y + 0.5 - n / 2), alpha = Math.min(1, outer - r + 0.5) * Math.min(1, r - inner + 0.5);
      if (outer - r + 0.5 <= 0 || r - inner + 0.5 <= 0) continue;
      const [red, green, blue] = rgbOfHsv({ h: ringAt(x, y, n), s: 1, v: 1 });
      data[at] = red;
      data[at + 1] = green;
      data[at + 2] = blue;
      data[at + 3] = Math.round(255 * alpha);
    }
  }
}
