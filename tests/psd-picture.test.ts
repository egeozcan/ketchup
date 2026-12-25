import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readPsd } from '../src/engine/psd/index.ts';
import { Out } from './abr-writer.ts';
import { installStreams } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { SRGB_CURVE, adobeRgb, dotGain, formula, gamma, inLanguages, profile, srgb, table } from './psd-profiles.ts';
import { opened, openedFlat, planOf } from './psd-opened.ts';
import { MODE, channelsOf, painted, plain, psdFile, type Compression, type PsdSpec, type Rect } from './psd-writer.ts';

// The picture of the whole that a PSD has besides its layers, whether that is
// what these make, and the colours of both.

beforeEach(() => {
  installStreams();
  installPixelCanvas();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const W = 40, H = 30, PAGE: Rect = [0, 0, W, H];
const page = { width: W, height: H };
type At = (x: number, y: number) => readonly number[];
const picture = (at: At) => channelsOf(PAGE, at);
/** Some colours over all of the page. */
const opaque: At = (x, y) => [x * 6, y * 8, (x * y) % 256];
/** Black that fades away to the right over a page of nothing, with a red square. */
const shadow: At = x => (x < 8 ? [255, 0, 0, 255] : [0, 0, 0, Math.max(0, 128 - (x - 8) * 4)]);
/** As Photoshop stores what is see-through. */
const overWhite = (at: At, most = 255): At => (x, y) => {
  const pixel = at(x, y), a = pixel.at(-1)!;
  return [...pixel.slice(0, -1).map(v => Math.round(v * a / most + most - a)), a];
};
const layer = (at: At) => painted('All', PAGE, (x, y) => (at(x, y).length > 3 ? at(x, y) : [...at(x, y), 255]));
const expectNear = (found: ArrayLike<number>, wanted: ArrayLike<number>, by: number) => {
  let most = 0;
  for (let i = 0; i < wanted.length; i++) most = Math.max(most, Math.abs(found[i] - wanted[i]));
  expect(most).toBeLessThanOrEqual(by);
};

describe("the file's own picture", () => {
  it('comes back byte for byte where it is opaque, however it is packed', async () => {
    for (const pictureCompression of [0, 1, 2, 3] as Compression[]) {
      for (const isLarge of [false, true]) {
        const file = await openedFlat({ ...page, picture: picture(opaque), pictureCompression, isLarge });
        const wanted = channelsOf(PAGE, (x, y) => [...opaque(x, y), 255]), pixels = file.pixels('Test');
        for (let i = 0; i < W * H; i++) expect([...pixels.slice(i * 4, i * 4 + 4)]).toEqual(wanted.map(px => px[i]));
        expect(file.layers).toHaveLength(1);
        expect([file.looks, file.becomes, file.also]).toEqual([[], [], []]);
      }
    }
  });

  it.each([8, 16] as const)('gets its transparency back, of which Photoshop stores it on white (%s bits)', async depth => {
    const most = depth === 16 ? 65535 : 255, deep: At = (x, y) => shadow(x, y).map(v => v * most / 255);
    const spec: PsdSpec = { ...page, depth, layers: [layer(deep)], isNegative: true, picture: picture(overWhite(deep, most)) };
    const file = await openedFlat(spec), stored = picture(overWhite(shadow));
    for (const x of [8, 20, 30]) expect(file.pixel('Test', x, 5)).toEqual(x === 40 ? [0, 0, 0, 0] : [0, 0, 0, shadow(x, 5)[3]]);
    expect(file.pixel('Test', 3, 3)).toEqual([255, 0, 0, 255]);
    const saved = (await file.plan.saved())!;
    expect([saved.width, saved.height]).toEqual([W, H]);
    for (let i = 0; i < W * H; i++) expectNear([...saved.data.slice(i * 4, i * 4 + 3)], [0, 1, 2].map(c => stored[c][i]), 1);
    expect(file.result.picture!.data).toEqual(saved.data);
    // And so the layers are what the file shows.
    expect((await file.plan.layers()).matches).toBe(true);
  });

  it('is taken as it is where it is not over white, as some programs write it', async () => {
    const spec: PsdSpec = { ...page, layers: [layer(shadow)], isNegative: true, picture: picture(shadow) }, file = await openedFlat(spec);
    expect(file.pixel('Test', 20, 5)).toEqual([0, 0, 0, 80]);
    expect((await file.plan.layers()).matches).toBe(true);
    // Without a look at it before too.
    const plan = await readPsd(await psdFile(spec));
    expect((await plan.flat()).picture!.data).toEqual((await plan.saved())!.data);
  });

  const extra: At = (x, y) => [...opaque(x, y), 128], ids = (...all: number[]) => all.reduce((o, id) => o.u32(id), new Out()).parts;
  const names = (...all: string[]) => all.reduce((o, name) => o.unicode(name), new Out()).parts;
  const display = (...kinds: number[]) => kinds.reduce((o, kind) => o.zeros(10).u16(100).u8(kind), new Out().u32(1)).parts;

  it.each<[string, Partial<PsdSpec>, boolean]>([
    ['the number of layers', { isNegative: true, resources: { 1045: names('Sky') } }, true], ['a block', { blocks: { Mtrn: [] }, resources: { 1045: names('Sky') } }, true],
    ['the first of the numbers of its channels', { resources: { 1053: ids(0), 1045: names('Transparency') } }, true], ['a channel without a name', {}, true],
    ['the number of layers, in 16 bits', { depth: 16, isNegative: true, resources: { 1045: names('Sky') } }, true], ['a block, in 16 bits', { depth: 16, blocks: { Mt16: [] }, resources: { 1045: names('Sky') } }, true],
    ['the number of layers, in 32 bits', { depth: 32, isNegative: true, resources: { 1045: names('Sky') } }, true], ['a block, in 32 bits', { depth: 32, blocks: { Mt32: [] }, resources: { 1045: names('Sky') } }, true],
    ['nothing, as it is a saved selection', { resources: { 1045: names('Sky'), 1053: ids(7) } }, false], ['nothing, as it has an old name', { resources: { 1006: new Out().pascal('Sky').parts } }, false],
  ])('says by %s that a channel is its transparency', async (_, more, isSo) => {
    const most = more.depth === 32 ? 1 : more.depth === 16 ? 65535 : 255, deep: At = (x, y) => extra(x, y).map(v => v / 255 * most);
    const file = await openedFlat({ ...page, layers: [layer((x, y) => opaque(x, y).map(v => v / 255 * most).concat(most))], picture: picture(deep), ...more });
    expect(file.pixel('Test', 1, 1)[3]).toBe(isSo ? 128 : 255);
    expect(file.also.includes("Saved selections aren't kept")).toBe(!isSo);
  });

  it('names spot colours, and saved selections beside its transparency', async () => {
    const five: At = (x, y) => [...extra(x, y), 0, 0];
    const file = await openedFlat({ ...page, isNegative: true, layers: [layer(opaque)], picture: picture(five), resources: { 1045: names('light teal', 'Sky'), 1077: display(2, 0) } });
    expect(file.looks).toEqual(['Spot colour “light teal” is missing']);
    expect(file.also).toEqual(["Saved selections aren't kept"]);
    const two = await openedFlat({ ...page, picture: picture((x, y) => [...opaque(x, y), 9, 9]), resources: { 1045: names('Gold', 'Silver'), 1077: display(2, 2) } });
    expect(two.looks).toEqual(['Spot colours “Gold” and “Silver” are missing']);
    expect(two.pixel('Test', 1, 1)[3]).toBe(255);
  });

  it("isn't there where Photoshop says it is none", async () => {
    const without = { 1057: [0, 0, 0, 1, 0] }, file = await opened({ ...page, layers: [layer(opaque)], picture: picture(() => [255, 255, 255]), resources: without });
    expect(file.plan.hasPicture).toBe(false);
    expect(file.result.matches).toBeNull();
    expect(await file.plan.saved()).toBeNull();
    await expect(file.plan.flat()).rejects.toThrow('no picture');
    // Without layers it is all there is.
    expect((await planOf({ ...page, picture: picture(opaque), resources: without })).hasPicture).toBe(true);
  });
});

describe('the picture of the layers', () => {
  it('is compared with that', async () => {
    const same = await opened({ ...page, layers: [layer(opaque)], picture: picture(opaque) }), other = await opened({ ...page, layers: [layer(opaque)], picture: picture((x, y) => opaque(x, y).map(v => (v + 40) % 256)) });
    expect([same.result.matches, other.result.matches]).toEqual([true, false]);
    // A few pixels far off are not the same either, less than one of 200 are.
    const off = (count: number) => picture((x, y) => (y * W + x < count ? [0, 0, 200] : [100, 100, 100]));
    expect((await opened({ ...page, layers: [plain('All', PAGE, [100, 100, 100])], picture: off(6) })).result.matches).toBe(true);
    expect((await opened({ ...page, layers: [plain('All', PAGE, [100, 100, 100])], picture: off(7) })).result.matches).toBe(false);
  });

  it('is on white, and small for a large page', async () => {
    const { result } = await opened({ ...page, layers: [layer(shadow)] }), stored = picture(overWhite(shadow));
    for (let i = 0; i < W * H; i++) expectNear(result.picture!.data.slice(i * 4, i * 4 + 3), [0, 1, 2].map(c => stored[c][i]), 1);
    const large = await opened({ width: 2000, height: 1000, layers: [plain('All', [0, 0, 2000, 1000], [1, 2, 3])], picture: [1, 2, 3].map(v => new Uint8Array(2_000_000).fill(v)) });
    expect([large.result.picture!.width, large.result.picture!.height]).toEqual([640, 320]);
    expect(large.result.matches).toBe(true);
  });

  it('makes the picture in the list of projects', async () => {
    const { contents } = (await opened({ ...page, layers: [layer(opaque)] })).result;
    expect(contents.meta).toEqual({ name: 'Test' });
    expect(contents.state).toMatchObject({ canvasWidth: W, canvasHeight: H });
    if (contents.thumbnailRef) expect(contents.blobs.has(contents.thumbnailRef)).toBe(true);
  });
});

describe('colour profiles', () => {
  const read = async (icc: readonly number[], colour: number[], mode = MODE.rgb) => {
    const file = await opened({ ...page, mode, layers: [plain('All', PAGE, colour)], resources: { 1039: icc } });
    return { pixel: file.pixel('All', 0, 0).slice(0, 3), looks: file.looks, file };
  };

  it('of curves are converted from, within a level of what others make of them', async () => {
    // By LittleCMS, relative to white.
    const adobe: [number[], number[]][] = [[[100, 150, 200], [66, 151, 203]], [[200, 100, 50], [227, 100, 42]], [[0, 255, 0], [0, 255, 0]], [[128, 128, 128], [129, 129, 129]], [[30, 60, 20], [0, 57, 7]]];
    for (const [colour, wanted] of adobe) {
      for (const curve of [gamma(2.19921875), table(v => v ** 2.19921875), formula(0, 2.19921875)]) expectNear((await read(adobeRgb(curve), colour)).pixel, wanted, 1);
    }
    expect((await read(adobeRgb(), [1, 2, 3])).looks).toEqual([]);
    const grey = await read(dotGain(gamma(1.8)), [128], MODE.grey);
    expectNear(grey.pixel, [147, 147, 147], 1);
    const file = await opened({ ...page, mode: MODE.grey, layers: [plain('All', PAGE, [128])], resources: { 1039: dotGain(gamma(1.8)) }, picture: [new Array(W * H).fill(128)] });
    expect(file.result.matches).toBe(true);
  });

  it('that change no colour by more than two levels are as good as none', async () => {
    const same = [[1, 2, 3], [100, 150, 200], [255, 0, 128]];
    for (const icc of [srgb(), srgb(table(v => (v >= 0.04045 ? ((v + 0.055) / 1.055) ** 2.4 : v / 12.92), 1024)), srgb(formula(4, ...SRGB_CURVE, 0, 0))]) {
      for (const colour of same) expect(await read(icc, colour)).toMatchObject({ pixel: colour, looks: [] });
    }
    expect((await read(srgb(gamma(2.2)), [10, 10, 10])).pixel).not.toEqual([10, 10, 10]);
  });

  it('of tables, for another kind of colour, cut short or too large are named, and the colours left', async () => {
    const named = (name: string) => [`The file's colour profile ${name}can't be read here, so colours may be a shade off`];
    const tables = profile('RGB ', { desc: inLanguages('Press “X”'.replace(/[“”]/g, "'")), A2B0: [1, 2, 3, 4] });
    expect(await read(tables, [9, 99, 199])).toMatchObject({ pixel: [9, 99, 199], looks: named("“Press 'X'” ") });
    expect(await read(adobeRgb().slice(0, 300), [9, 99, 199])).toMatchObject({ pixel: [9, 99, 199], looks: [expect.stringContaining("can't be read here")] });
    expect(await read([1, 2, 3], [9, 99, 199])).toMatchObject({ pixel: [9, 99, 199], looks: named('') });
    expect((await read(profile('CMYK', {}), [9, 99, 199])).looks).toEqual(named(''));
    // One for print says nothing that isn't said of all files for print.
    const print = await read(profile('CMYK', { A2B0: [1, 2, 3, 4] }), [255, 255, 255, 255], MODE.cmyk);
    expect(print.looks).toEqual(['Colours are approximate: this is a file for print']);
  });

  it('are why soft edges differ, where nothing else is', async () => {
    const white = [255, 255, 255].map(v => new Array(W * H).fill(v)), spec: PsdSpec = { ...page, layers: [layer(opaque)], picture: white, resources: { 1039: adobeRgb() } };
    expect((await opened(spec)).looks).toEqual(['Colours were converted from Adobe RGB (1998), so soft edges are a shade off']);
    expect((await planOf(spec)).certain).toBe(false);
    expect((await openedFlat(spec)).looks).toEqual([]);
  });
});
