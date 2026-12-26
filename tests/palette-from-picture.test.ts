import { describe, expect, it, vi } from 'vitest';
import { srgbToOklab } from '../src/engine/ink-model.ts';
import { coloursOf, takeSamples } from '../src/engine/palette-from-picture.ts';
import { rgbOf, rgbOfHsv, hexOf } from '../src/utils/colour.ts';
import { Slices } from '../src/utils/slices.ts';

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
const rowsOf = ({ width, data }: ReturnType<typeof picture>) => (y: number, rows: number) => data.slice(y * width * 4, (y + rows) * width * 4);
async function found(p: ReturnType<typeof picture>) {
  return coloursOf((await takeSamples(p, rowsOf(p), new Slices({ inOneGo: true })))!);
}
const lab = (hex: string) => { const [r, g, b] = rgbOf(hex), { L, a, b: c } = srgbToOklab(r / 255, g / 255, b / 255); return [L, a, c]; };
const apart = (p: string, q: string) => Math.hypot(...lab(p).map((n, i) => n - lab(q)[i]));

const WHITE = paint('#ffffff'), BLACK = paint('#000000'), NOTHING: Rgba = [0, 0, 0, 0];

describe('the colours of a picture', () => {
  const FLAT = ['#ffcc33', '#4499dd', '#dd5544'];
  const discs = (outline: number) => (x: number, y: number): Rgba => FLAT.reduce<Rgba>((ground, hex, i) => {
    const out = Math.hypot(x - 60.3 - i * 75, y - 70.8 - (i % 2) * 60) - 32;
    return over(outline ? over(ground, BLACK, out - outline) : ground, paint(hex), out);
  }, WHITE);

  it.each([0, 3])('are those of a flat drawing exactly, not the mixtures at its edges, with outlines of %d px', async outline => {
    expect(await found(picture(280, 200, discs(outline)))).toEqual([...(outline ? ['#000000'] : []), '#ffffff', '#dd5544', '#ffcc33', '#4499dd']);
  });

  it.each([2, 3, 6])('of line art in lines of %d px are ink and paper, not greys', async wide => {
    const lines = (x: number, y: number) => over(WHITE, BLACK, Math.abs((Math.hypot(x + 60, y + 90) % 40) - 20) - wide / 2);
    expect(await found(picture(300, 220, lines))).toEqual(['#000000', '#ffffff']);
  });

  it('of soft paint have what stands for it, none of which is taken for flat, by at least four beside its paper', async () => {
    const soft = await found(picture(256, 256, (x, y) => {
      const share = Math.max(0, 1 - Math.hypot(x - 128, y - 128) / 110);
      return [255 - 200 * share, 255 - 120 * share, 255 - 20 * share, 255];
    }));
    expect(soft).toContain('#ffffff');
    expect(soft.length).toBeGreaterThanOrEqual(5);
    expect(soft.length).toBeLessThanOrEqual(16);
    // From faint to its fullest there is something near.
    for (const share of [0.25, 0.5, 0.75]) expect(Math.min(...soft.map(hex => apart(hex, hexOf(255 - 200 * share, 255 - 120 * share, 255 - 20 * share))))).toBeLessThan(0.05);
  });

  it('of a flat sky over shaded hills are the sky as it is, and the hills\' shades', async () => {
    const colours = await found(picture(240, 240, (x, y) => (y < 90 ? paint('#87ceeb') : [40 + x / 4, 90 + y / 3, 30 + (x + y) / 12, 255])));
    expect(colours).toContain('#87ceeb');
    expect(colours).toHaveLength(16);
  });

  it('of a page with nothing on it are the page\'s; of nothing at all there are none', async () => {
    expect(await found(picture(90, 70, () => WHITE))).toEqual(['#ffffff']);
    expect(await found(picture(90, 70, () => NOTHING))).toEqual([]);
    expect(await found(picture(1, 1, () => paint('#12ab34')))).toEqual(['#12ab34']);
  });

  it('have a single dot, on a page and without one', async () => {
    const dot = (ground: Rgba) => picture(400, 300, (x, y) => over(ground, paint('#cc2277'), Math.hypot(x - 200, y - 150) - 9));
    expect(await found(dot(WHITE))).toEqual(['#ffffff', '#cc2277']);
    expect(await found(dot(NOTHING))).toEqual(['#cc2277']);
  });

  it('are those of the opaque pixels, or of the half see-through ones where hardly any are opaque', async () => {
    const glazed = (opaque: number) => picture(200, 100, (x, y) => (y < opaque ? paint('#3355aa') : x < 100 ? paint('#aa3355', 160) : NOTHING));
    expect(await found(glazed(30))).toEqual(['#3355aa']);
    expect(await found(glazed(0))).toEqual(['#aa3355']);
    expect(await found(glazed(1))).toContain('#aa3355');
  });

  it('are one where nobody can tell two apart, that of which there is more', async () => {
    const alike = picture(200, 100, (x, y) => (y > 90 ? WHITE : x < 120 ? paint('#4070c0') : paint('#4171c0')));
    expect(await found(alike)).toEqual(['#ffffff', '#4070c0']);
  });

  it('are in the order of the ring, with the greys before them from black to white', async () => {
    const hexes = [0, 60, 120, 200, 280, 340].map(h => hexOf(...rgbOfHsv({ h, s: 0.8, v: 0.8 }))), greys = ['#111111', '#808080', '#eeeeee'], all = [...hexes, ...greys];
    const stripes = picture(360, 90, x => paint(all[(Math.floor(x / 40) * 4) % 9]));
    expect(await found(stripes)).toEqual([...greys, ...hexes]);
  });

  it('are at most sixteen of a photo, or four more than its flat ones, and always the same, in little time', async () => {
    const photo = picture(1100, 800, (x, y) => [128 + 127 * Math.sin(x / 71 + y / 190), 128 + 127 * Math.sin(y / 53), 128 + 127 * Math.cos(x / 97 - y / 31), 255]), samples = (await takeSamples(photo, rowsOf(photo), new Slices({ inOneGo: true })))!;
    expect(new Set(samples.colours).size).toBeGreaterThan(50_000);
    const began = performance.now(), colours = coloursOf(samples);
    expect(performance.now() - began).toBeLessThan(1500);
    expect([colours.length, coloursOf(samples)]).toEqual([16, colours]);
    const many = Array.from({ length: 15 }, (_, i) => hexOf(...rgbOfHsv({ h: i * 24, s: 1, v: 0.9 })));
    const both = await found(picture(300, 200, (x, y) => (y < 100 ? paint(many[Math.floor(x / 20)]) : [x * 0.8, y, 255 - x * 0.8, 255])));
    expect(both).toEqual(expect.arrayContaining(many));
    expect(both.length).toBeGreaterThan(16);
    expect(both.length).toBeLessThanOrEqual(19);
  });
});

describe('taking them', () => {
  it('reads three rows at a time, and no more than 64 times, whatever the size', async () => {
    const read = vi.fn((_y: number, rows: number) => new Uint8ClampedArray(3000 * rows * 4).fill(255));
    const samples = (await takeSamples({ width: 3000, height: 5000 }, read, new Slices({ inOneGo: true })))!;
    expect([read.mock.calls.length, new Set(read.mock.calls.map(([, rows]) => rows)), samples.count]).toEqual([64, new Set([3]), 64 * 1024]);
    read.mock.calls.forEach(([y]) => expect(y).toBeLessThanOrEqual(4997));
    read.mockClear();
    await takeSamples({ width: 3000, height: 2 }, read, new Slices({ inOneGo: true }));
    expect(read.mock.calls).toEqual([[0, 2], [0, 2]]);
  });

  it('ends where the picture has become another', async () => {
    const read = vi.fn((_y: number, rows: number) => new Uint8ClampedArray(10 * rows * 4)), isCurrent = vi.fn(() => read.mock.calls.length < 3);
    expect(await takeSamples({ width: 10, height: 10 }, read, new Slices(), isCurrent)).toBeNull();
    expect(read).toHaveBeenCalledTimes(3);
  });
});
