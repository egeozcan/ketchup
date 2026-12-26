import { describe, expect, it } from 'vitest';
import { srgbToOklab } from '../src/engine/ink-model.ts';
import { STRIP, coloursOf, samplesOf, stripsOf } from '../src/engine/palette-from-picture.ts';
import { rgbOf, rgbOfHsv, hexOf } from '../src/utils/colour.ts';

type Rgba = readonly [number, number, number, number];
/** A picture by what is in the middle of each pixel. */
function picture(width: number, height: number, at: (x: number, y: number) => Rgba) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(at(x + 0.5, y + 0.5).map(Math.round), (y * width + x) * 4);
  return { width, height, data };
}
/** What is painted over something with an edge as a browser smooths it: `out` is how far outside of it a pixel is. */
function over(ground: Rgba, paint: Rgba, out: number): Rgba {
  const share = Math.max(0, Math.min(1, 0.5 - out)), alpha = share * paint[3] + (1 - share) * ground[3];
  return [0, 1, 2].map(k => (alpha ? (share * paint[3] * paint[k] + (1 - share) * ground[3] * ground[k]) / alpha : 0)).concat(alpha) as unknown as Rgba;
}
const paint = (hex: string, alpha = 255): Rgba => [...rgbOf(hex), alpha];
/** Taken as the app does: all strips on one canvas. */
function samplesIn({ width, height, data }: ReturnType<typeof picture>) {
  const strips = stripsOf(height), taken = new Uint8ClampedArray(strips.length * STRIP * width * 4);
  strips.forEach(({ top, rows }, i) => taken.set(data.subarray(top * width * 4, (top + rows) * width * 4), i * STRIP * width * 4));
  return samplesOf(width, strips, taken);
}
const found = (p: ReturnType<typeof picture>) => coloursOf(samplesIn(p));
const lab = (hex: string) => { const [r, g, b] = rgbOf(hex), { L, a, b: c } = srgbToOklab(r / 255, g / 255, b / 255); return [L, a, c]; };
const apart = (p: string, q: string) => Math.hypot(...lab(p).map((n, i) => n - lab(q)[i]));

const WHITE = paint('#ffffff'), BLACK = paint('#000000'), NOTHING: Rgba = [0, 0, 0, 0];

describe('the colours of a picture', () => {
  const FLAT = ['#ffcc33', '#4499dd', '#dd5544'];
  const discs = (outline: number) => (x: number, y: number): Rgba => FLAT.reduce<Rgba>((ground, hex, i) => {
    const out = Math.hypot(x - 60.3 - i * 75, y - 70.8 - (i % 2) * 60) - 32;
    return over(outline ? over(ground, BLACK, out - outline) : ground, paint(hex), out);
  }, WHITE);

  it.each([0, 3])('are those of a flat drawing exactly, not the mixtures at its edges, with outlines of %d px', outline => {
    expect(found(picture(280, 200, discs(outline)))).toEqual([...(outline ? ['#000000'] : []), '#ffffff', '#dd5544', '#ffcc33', '#4499dd']);
  });

  it.each([2, 3, 6])('of line art in lines of %d px are ink and paper, not greys', wide => {
    const lines = (x: number, y: number) => over(WHITE, BLACK, Math.abs((Math.hypot(x + 60, y + 90) % 40) - 20) - wide / 2);
    expect(found(picture(300, 220, lines))).toEqual(['#000000', '#ffffff']);
  });

  it('of soft paint have what stands for it, none of which is taken for flat, by at least four beside its paper', () => {
    const soft = found(picture(256, 256, (x, y) => {
      const share = Math.max(0, 1 - Math.hypot(x - 128, y - 128) / 110);
      return [255 - 200 * share, 255 - 120 * share, 255 - 20 * share, 255];
    }));
    expect(soft).toContain('#ffffff');
    expect(soft.length).toBeGreaterThanOrEqual(5);
    expect(soft.length).toBeLessThanOrEqual(16);
    // From faint to its fullest there is something near.
    for (const share of [0.25, 0.5, 0.75]) expect(Math.min(...soft.map(hex => apart(hex, hexOf(255 - 200 * share, 255 - 120 * share, 255 - 20 * share))))).toBeLessThan(0.05);
  });

  it('of a flat sky over shaded hills are the sky as it is, and the hills\' shades', () => {
    const colours = found(picture(240, 240, (x, y) => (y < 90 ? paint('#87ceeb') : [40 + x / 4, 90 + y / 3, 30 + (x + y) / 12, 255])));
    expect(colours).toContain('#87ceeb');
    expect(colours).toHaveLength(16);
  });

  it('of a page with nothing on it are the page\'s; of nothing at all there are none', () => {
    expect(found(picture(90, 70, () => WHITE))).toEqual(['#ffffff']);
    expect(found(picture(90, 70, () => NOTHING))).toEqual([]);
    expect(found(picture(1, 1, () => paint('#12ab34')))).toEqual(['#12ab34']);
  });

  it('have a single dot, on a page and without one', () => {
    const dot = (ground: Rgba) => picture(400, 300, (x, y) => over(ground, paint('#cc2277'), Math.hypot(x - 200, y - 150) - 9));
    expect(found(dot(WHITE))).toEqual(['#ffffff', '#cc2277']);
    expect(found(dot(NOTHING))).toEqual(['#cc2277']);
  });

  it('are those of the opaque pixels, or of the half see-through ones where hardly any are opaque', () => {
    const glazed = (opaque: number) => picture(200, 100, (x, y) => (y < opaque ? paint('#3355aa') : x < 100 ? paint('#aa3355', 160) : NOTHING));
    expect(found(glazed(30))).toEqual(['#3355aa']);
    expect(found(glazed(0))).toEqual(['#aa3355']);
    expect(found(glazed(1))).toContain('#aa3355');
  });

  it('are one where nobody can tell two apart, that of which there is more', () => {
    const alike = picture(200, 100, (x, y) => (y > 90 ? WHITE : x < 120 ? paint('#4070c0') : paint('#4171c0')));
    expect(found(alike)).toEqual(['#ffffff', '#4070c0']);
  });

  it('are in the order of the ring, with the greys before them from black to white', () => {
    const hexes = [0, 60, 120, 200, 280, 340].map(h => hexOf(...rgbOfHsv({ h, s: 0.8, v: 0.8 }))), greys = ['#111111', '#808080', '#eeeeee'], all = [...hexes, ...greys];
    const stripes = picture(360, 90, x => paint(all[(Math.floor(x / 40) * 4) % 9]));
    expect(found(stripes)).toEqual([...greys, ...hexes]);
  });

  it('are at most sixteen of a photo, or four more than its flat ones, and always the same, in little time', () => {
    const photo = picture(1100, 800, (x, y) => [128 + 127 * Math.sin(x / 71 + y / 190), 128 + 127 * Math.sin(y / 53), 128 + 127 * Math.cos(x / 97 - y / 31), 255]), samples = samplesIn(photo);
    expect(new Set(samples.colours).size).toBeGreaterThan(50_000);
    const began = performance.now(), colours = coloursOf(samples);
    expect(performance.now() - began).toBeLessThan(1500);
    expect([colours.length, coloursOf(samples)]).toEqual([16, colours]);
    const many = Array.from({ length: 15 }, (_, i) => hexOf(...rgbOfHsv({ h: i * 24, s: 1, v: 0.9 })));
    const both = found(picture(300, 200, (x, y) => (y < 100 ? paint(many[Math.floor(x / 20)]) : [x * 0.8, y, 255 - x * 0.8, 255])));
    expect(both).toEqual(expect.arrayContaining(many));
    expect(both.length).toBeGreaterThan(16);
    expect(both.length).toBeLessThanOrEqual(19);
  });
});

describe('taking them', () => {
  it('looks at three rows in 64 places at the most, whatever the size, and at all of a small one', () => {
    const strips = stripsOf(5000);
    expect([strips.length, new Set(strips.map(({ rows }) => rows)), strips[0], strips.at(-1)]).toEqual([64, new Set([3]), { top: 38, rows: 3, y: 39 }, { top: 4959, rows: 3, y: 4960 }]);
    expect(stripsOf(3)).toEqual([{ top: 0, rows: 2, y: 0 }, { top: 0, rows: 3, y: 1 }, { top: 1, rows: 2, y: 2 }]);
    expect(stripsOf(1)).toEqual([{ top: 0, rows: 1, y: 0 }]);
    expect(samplesOf(3000, strips, new Uint8ClampedArray(3000 * 64 * STRIP * 4)).count).toBe(64 * 1024);
  });

  it('has each pixel with the eight around it, and none where the picture ends', () => {
    const { colours, count } = samplesIn(picture(3, 2, (x, y) => [Math.floor(x), Math.floor(y), 7, 255])), of = (x: number, y: number) => (x << 16) | (y << 8) | 7;
    expect(count).toBe(6);
    expect([...colours.slice(4 * 9, 5 * 9)]).toEqual([of(1, 1), of(0, 0), of(1, 0), of(2, 0), of(0, 1), of(2, 1), -1, -1, -1]);
    expect([...colours.slice(0, 9)]).toEqual([of(0, 0), -1, -1, -1, -1, of(1, 0), -1, of(0, 1), of(1, 1)]);
  });
});
