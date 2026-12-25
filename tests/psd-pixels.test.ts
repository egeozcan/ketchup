import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FileProblem } from '../src/files/file-problem.ts';
import { installStreams } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { opened, openedFlat, planOf } from './psd-opened.ts';
import { MODE, channelsOf, painted, plain, type Compression, type LayerSpec, type PsdSpec, type Rect } from './psd-writer.ts';

// What the pixels of a PSD come to: its layers' in every way they can be
// packed, its own picture, and both on a page that is smaller than the file's.

beforeEach(() => {
  installStreams();
  installPixelCanvas();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const COMPRESSIONS: Compression[] = [0, 1, 2, 3];
const W = 23, H = 11, PAGE: Rect = [0, 0, W, H];
/** Colours and an alpha that are another in each pixel, 0 to 255. */
const each = (x: number, y: number) => [x * 11, y * 23, (x * y) % 256, 40 + x * 5 + y * 9];
const near = (found: number[], wanted: number[]) => found.forEach((v, i) => expect(Math.abs(v - wanted[i]), `${found} for ${wanted}`).toBeLessThanOrEqual(1));

describe('channels', () => {
  it.each([false, true])('are read however they are packed, in the large format too (%s)', async isLarge => {
    const layers = COMPRESSIONS.map(compression => ({ ...painted(`as ${compression}`, [3, 2, 20, 9], each), compression }));
    const file = await opened({ width: W, height: H, layers, isLarge });
    for (const { name } of layers) {
      const pixels = file.pixels(name!);
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const isIn = x >= 3 && x < 20 && y >= 2 && y < 9;
          expect([...pixels.slice((y * W + x) * 4, (y * W + x) * 4 + 4)], `${name} at ${x}, ${y}`).toEqual(isIn ? each(x, y) : [0, 0, 0, 0]);
        }
      }
    }
    expect(file.looks).toEqual([]);
  });

  it.each(COMPRESSIONS)('of 16 bits are rounded to 8 (%s)', async compression => {
    const at = (x: number, y: number) => [x * 2900, y * 6000 + 77, 65535 - x * y * 100, 65535 - x * 1000];
    const file = await opened({ width: W, height: H, depth: 16, layers: [{ ...painted('a', PAGE, at), compression }] });
    for (const [x, y] of [[0, 0], [5, 3], [22, 10], [13, 1]]) expect(file.pixel('a', x, y)).toEqual(at(x, y).map(v => Math.round(v / 257)));
    expect(file.also).toEqual(['16 bits per colour become 8']);
    expect(file.looks).toEqual([]);
  });

  it.each(COMPRESSIONS)('of 32 bits are light, cut off at white (%s)', async compression => {
    const at = (x: number) => [x / 22, 0.18, x ? 1.5 : -2, x === 3 ? NaN : 1];
    const file = await opened({ width: W, height: H, depth: 32, layers: [{ ...painted('a', PAGE, at), compression }] });
    expect(file.pixel('a', 0, 0)).toEqual([0, 118, 0, 255]);
    expect(file.pixel('a', 11, 5)).toEqual([188, 118, 255, 255]);
    expect(file.pixel('a', 22, 10)).toEqual([255, 118, 255, 255]);
    expect(file.pixel('a', 3, 0)[3]).toBe(0);
    expect(file.looks).toEqual([expect.stringContaining('This file has 32 bits per colour')]);
  });

  it('of a layer that is partly off the page are read from there on', async () => {
    const at = (x: number, y: number) => [x + 40, y + 40, 7, 255];
    const layers = COMPRESSIONS.map(compression => ({ ...painted(`as ${compression}`, [-9, -7, W + 5, H + 4], at), compression }));
    const file = await opened({ width: W, height: H, layers: [...layers, plain('off', [-20, 0, -4, 9], [1, 2, 3])] });
    for (const { name } of layers) {
      expect(file.pixel(name!, 0, 0)).toEqual([40, 40, 7, 255]);
      expect(file.pixel(name!, 22, 10)).toEqual([62, 50, 7, 255]);
    }
    expect(file.pixels('off').every(v => v === 0)).toBe(true);
    expect(file.also).toEqual(["“off”, “as 3”, “as 2”, “as 1” and “as 0” reach beyond the page; that part isn't kept"]);
  });

  it('that are wider than what is read at a time come in several strips', async () => {
    // A PNG, which large ones are stored as, isn't one here that can be read again.
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, done) { done(this.width > 256 ? null : new Blob(['png'])); });
    const at = (x: number, y: number) => [x % 251, y, (x + y) % 256, 255];
    // All four are of the same pixels, over a million, which are made only once.
    const layer = painted('', [0, 0, 9000, 130], at), { [-1]: alpha, 0: red, 1: green, 2: blue } = layer.channels!;
    const file = await opened({ width: 9000, height: 130, layers: COMPRESSIONS.map(compression => ({ ...layer, name: `as ${compression}`, compression })) });
    for (const compression of COMPRESSIONS) {
      const pixels = file.pixels(`as ${compression}`);
      let wrong = Math.abs(pixels.length - 9000 * 130 * 4);
      [red, green, blue, alpha].forEach((channel, c) => {
        for (let i = 0; i < channel.length; i++) if (pixels[i * 4 + c] !== channel[i]) wrong++;
      });
      expect(wrong, `as ${compression}`).toBe(0);
    }
  }, 20_000);

  it('without one for alpha are opaque, and without one of a colour have none of it', async () => {
    const { channels } = painted('', PAGE, each), { [-1]: _alpha, ...colours } = channels!, { 1: _green, ...some } = channels!;
    const file = await opened({ width: W, height: H, layers: [{ name: 'Background', rect: PAGE, channels: colours }, { name: 'no green', rect: PAGE, channels: some }] });
    expect(file.pixel('Background', 4, 5)).toEqual([44, 115, 20, 255]);
    expect(file.pixel('no green', 4, 5)).toEqual([44, 0, 20, 105]);
  });
});

describe('kinds of colour', () => {
  const layers = (values: number[], alpha = 255): LayerSpec[] => [plain('a', PAGE, values, alpha)];
  const open = (mode: number, values: number[], more: Partial<PsdSpec> = {}) => opened({ width: W, height: H, mode, layers: layers(values), ...more });

  it('grey and duotone are greys', async () => {
    for (const mode of [MODE.grey, MODE.duotone]) {
      const file = await open(mode, [93]);
      expect(file.pixel('a', 3, 3)).toEqual([93, 93, 93, 255]);
      expect(file.looks).toEqual([]);
    }
  });

  it('a grey layer keeps its alpha out of its colours', async () => {
    const file = await opened({ width: W, height: H, mode: MODE.grey, layers: layers([93], 40) });
    expect(file.pixel('a', 3, 3)).toEqual([93, 93, 93, 40]);
  });

  it('inks are near, and that is said', async () => {
    const colours: [number[], number[]][] = [
      [[255, 255, 255, 255], [255, 255, 255]], [[255, 255, 255, 0], [44, 46, 53]], [[0, 255, 255, 255], [0, 185, 242]], [[255, 0, 0, 255], [255, 46, 23]],
    ];
    for (const depth of [8, 16] as const) {
      for (const [inks, wanted] of colours) {
        const file = await open(MODE.cmyk, inks.map(v => (depth === 16 ? v * 257 : v)), { depth, layers: [plain('a', PAGE, inks.map(v => (depth === 16 ? v * 257 : v)), depth === 16 ? 65535 : 255)] });
        near(file.pixel('a', 0, 0), [...wanted, 255]);
        expect(file.looks).toEqual(['Colours are approximate: this is a file for print']);
      }
    }
  });

  it.each([['Lab colour', MODE.lab], ['multichannel colour', MODE.multichannel]])('%s is refused', async (what, mode) => {
    await expect(planOf({ width: W, height: H, mode, picture: [[], [], []], layers: layers([1, 2, 3]) })).rejects.toThrow(new FileProblem(`Ketchup can't open pictures in ${what}.`));
  });

  it('a table of colours has one that is see-through', async () => {
    const palette = Array.from({ length: 768 }, (_, i) => (i * 7) % 256), index = channelsOf(PAGE, (x, y) => [x + y * W]);
    const file = await openedFlat({ width: W, height: H, mode: MODE.indexed, palette, picture: index, resources: { 1047: [0, 5] } });
    expect(file.plan.layerCount).toBe(0);
    expect(file.pixel('Test', 6, 0)).toEqual([42, (256 + 6) * 7 % 256, (512 + 6) * 7 % 256, 255]);
    expect(file.pixel('Test', 5, 0)[3]).toBe(0);
    expect(file.shown(5, 0)).toEqual([255, 255, 255]);
  });

  it('a bitmap is black where it is set', async () => {
    const file = await openedFlat({ width: W, height: H, depth: 1, mode: MODE.bitmap, picture: channelsOf(PAGE, (x, y) => [(x + y) % 3 === 0 ? 1 : 0]) });
    expect(file.pixel('Test', 0, 0)).toEqual([0, 0, 0, 255]);
    expect(file.pixel('Test', 22, 10)).toEqual([255, 255, 255, 255]);
    expect(file.pixel('Test', 20, 1)).toEqual([0, 0, 0, 255]);
  });
});
