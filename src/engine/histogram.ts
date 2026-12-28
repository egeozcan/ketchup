import { brightnessOf, type Channel } from './adjustments.js';

/** How much of a picture has each value, 0 to 255: in one colour, in all three together, or as its brightness. */
export type Histogram = Readonly<Record<Channel | 'brightness', Float64Array>>;

/** Counts the values of straight RGBA. A pixel that is half see-through counts half. */
export function histogramOf(rgba: Uint8ClampedArray): Histogram {
  const [rgb, red, green, blue, brightness] = Array.from({ length: 5 }, () => new Float64Array(256));
  for (let i = 0; i < rgba.length; i += 4) {
    const share = rgba[i + 3] / 255;
    red[rgba[i]] += share;
    green[rgba[i + 1]] += share;
    blue[rgba[i + 2]] += share;
    brightness[brightnessOf(rgba[i], rgba[i + 1], rgba[i + 2])] += share;
  }
  for (let v = 0; v < 256; v++) rgb[v] = red[v] + green[v] + blue[v];
  return { rgb, red, green, blue, brightness };
}

/**
 * The outline of one as an SVG path, in a box 256 wide and 100 high. By the
 * square root, and as high as the highest but for black and white, which are
 * cut off there: else a page of white paper would leave the rest flat.
 */
export function histogramPath(counts: Float64Array): string {
  const highest = (of: Float64Array) => of.reduce((a, b) => Math.max(a, b), 0), most = highest(counts.subarray(1, -1)) || highest(counts);
  if (!most) return '';
  const tops = Array.from(counts, (count, v) => `L${v} ${(100 - 100 * Math.sqrt(Math.min(1, count / most))).toFixed(1)}h1`);
  return `M0 100${tops.join('')}L256 100z`;
}
