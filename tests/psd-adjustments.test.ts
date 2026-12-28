import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { adjustmentLabel, compileAdjustment, curveThrough, type Adjustment, type Curve } from '../src/engine/adjustments.ts';
import { Out, bool, long, obj, settings, text, type V } from './abr-writer.ts';
import { installStreams } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { opened } from './psd-opened.ts';
import { MODE, plain, type Bytes, type PsdSpec, type Rect } from './psd-writer.ts';
import { adobeRgb, dotGain } from './psd-profiles.ts';

// Photoshop's adjustments as those of Ketchup, by their numbers.

beforeEach(() => {
  installStreams();
  installPixelCanvas();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type Blocks = Readonly<Record<string, Bytes>>;

/** The adjustment that a layer with these blocks becomes, or null if none, and what is said of it. */
async function read(blocks: Blocks, more: Partial<PsdSpec> = {}) {
  const { mode = MODE.rgb } = more, colour = { [MODE.grey]: [100], [MODE.cmyk]: [255, 100, 100, 200] }[mode] ?? [100, 120, 140];
  const file = await opened({ width: 4, height: 4, layers: [plain('Paper', [0, 0, 4, 4], colour), { name: 'Warm', blocks }], ...more });
  const layer = file.layers.find(({ name }) => name === 'Warm');
  return { adjustment: layer?.kind === 'adjustment' ? layer.adjustment : null, looks: file.looks, also: file.also, file };
}
const settingsIn = async (blocks: Blocks, more?: Partial<PsdSpec>) => (await read(blocks, more)).adjustment!.settings as any;

/** What an adjustment makes of a level of grey. */
function levelsBy(adjustment: Adjustment): number[] {
  const greys = Uint8ClampedArray.from({ length: 1024 }, (_, i) => (i % 4 === 3 ? 255 : i >> 2));
  compileAdjustment(adjustment)?.(greys, { x: 0, y: 0, w: 256, scale: 1 });
  return Array.from({ length: 256 }, (_, v) => greys[v * 4]);
}

const levels = (...ranges: number[][]) => {
  const o = new Out().u16(2);
  for (let i = 0; i < 29; i++) for (const v of ranges[i] ?? [0, 255, 0, 255, 100]) o.u16(v);
  return o.parts;
};
const FULL = { black: 0, white: 255, gamma: 1, outBlack: 0, outWhite: 255 };

/** Points as [input, output]; written with a bit for each channel, or numbers in the part behind. */
const curves = (channels: Record<number, Curve>, isNewer = false) => {
  const o = new Out().u8(0), points = (curve: Curve) => {
    o.u16(curve.length);
    for (const [x, y] of curve) o.u16(y).u16(x);
  };
  const all = Object.entries(channels);
  if (!isNewer) {
    o.u16(1).u32(all.reduce((bits, [channel]) => bits | 1 << Number(channel), 0));
    for (const [, curve] of all) points(curve);
    return o.parts;
  }
  o.u16(4).u32(1);
  points([[0, 255], [255, 0]]);
  o.raw('Crv ').u16(4).u32(all.length);
  for (const [channel, curve] of all) points((o.u16(Number(channel)), curve));
  return o.parts;
};

const hue = (all: number[], { colorize = 0, tint = [0, 25, 0], ranges = [] as number[][] } = {}) => {
  const o = new Out().u16(2).u8(colorize).u8(0);
  for (const v of [...tint, ...all]) o.i16(v);
  for (let i = 0; i < 6; i++) for (const v of [0, 0, 0, 0, ...(ranges[i] ?? [0, 0, 0])]) o.i16(v);
  return o.parts;
};
const brightness = (items: Record<string, V>) => [0, 0, 0, 16, ...settings('null', items).slice(4)];

describe('numbers', () => {
  it('Levels', async () => {
    const { adjustment, looks, also } = await read({ levl: levels([10, 240, 5, 250, 120], [0, 255, 0, 200, 50], [0, 255, 0, 255, 100], [20, 255, 0, 255, 999]) });
    expect(adjustment).toEqual({ type: 'levels', settings: {
      rgb: { black: 10, white: 240, gamma: 1.2, outBlack: 5, outWhite: 250 }, red: { ...FULL, outWhite: 200, gamma: 0.5 }, green: FULL, blue: { ...FULL, black: 20, gamma: 9.99 },
    } });
    expect([looks, also]).toEqual([[], []]);
    expect((await settingsIn({ levl: levels([300, 1, 999, 0, 0]) })).rgb).toEqual({ black: 254, white: 255, gamma: 0.1, outBlack: 255, outWhite: 0 });
  });

  it('Curves, with the older list and the newer one behind it', async () => {
    const bent: Curve = [[0, 10], [100, 150], [255, 240]], red: Curve = [[0, 0], [128, 100], [255, 255]], straight = [[0, 0], [255, 255]];
    for (const isNewer of [false, true]) {
      expect(await settingsIn({ curv: curves({ 0: bent, 1: red }, isNewer) })).toEqual({ rgb: bent, red, green: straight, blue: straight });
      expect(await settingsIn({ curv: curves({ 3: red }, isNewer) })).toEqual({ rgb: straight, red: straight, green: straight, blue: red });
    }
  });

  it('Curves of more points than one has here, and drawn by hand', async () => {
    const many: Curve = Array.from({ length: 19 }, (_, i) => [i * 14, Math.round(127 + 100 * Math.sin(i / 3))]), through = curveThrough(many);
    const wave = Array.from({ length: 256 }, (_, v) => Math.round(127 + 90 * Math.sin(v / 40)));
    for (const [block, wanted] of [
      [curves({ 0: many }), Array.from({ length: 256 }, (_, v) => through(v))], [new Out().u8(1).u16(1).u32(1).bytes(wave).parts, wave],
    ] as const) {
      const { adjustment } = await read({ curv: block });
      expect((adjustment!.settings as any).rgb.length).toBeLessThanOrEqual(16);
      levelsBy(adjustment!).forEach((v, i) => expect(Math.abs(v - wanted[i]), `at ${i}`).toBeLessThanOrEqual(4));
    }
  });

  it('Invert', async () => {
    expect(await read({ nvrt: [] })).toMatchObject({ adjustment: { type: 'invert' }, looks: [], also: [] });
  });

  it('Hue and saturation change the lightness first', async () => {
    expect((await read({ 'hue2': hue([-30, 20, 40]) })).adjustment).toEqual({
      type: 'hue-saturation', settings: { hue: -30, saturation: 20, lightness: 40, colorize: false, tint: { hue: 0, saturation: 25, lightness: 0 }, lightnessFirst: true },
    });
    expect((await settingsIn({ 'hue ': hue([0, 0, 0], { colorize: 1, tint: [200, 60, -10] }) }))).toMatchObject({ colorize: true, tint: { hue: -160, saturation: 60, lightness: -10 } });
    const white = Uint8ClampedArray.from([200, 40, 40, 255]);
    compileAdjustment((await read({ hue2: hue([0, 0, 100]) })).adjustment!)!(white, { x: 0, y: 0, w: 1, scale: 1 });
    expect([...white]).toEqual([255, 255, 255, 255]);
  });

  it('what hue and saturation does in single colours is named', async () => {
    const ranges = [[10, 0, 0], [0, 0, 0], [0, 5, 0], [0, 0, 7]];
    expect((await read({ hue2: hue([0, 0, 0], { ranges: ranges.slice(0, 2) }) })).looks).toEqual(['What “Warm” changes in the reds alone is missing']);
    expect((await read({ hue2: hue([0, 0, 0], { ranges }) })).looks).toEqual(['What “Warm” changes in the reds, greens and cyans alone is missing']);
    expect((await read({ hue2: hue([0, 0, 0], { ranges, colorize: 1 }) })).looks).toEqual([]);
  });

  it('Colour balance, which may look different', async () => {
    const o = new Out();
    for (const v of [-10, 20, 30, 1, 2, 3, -100, 100, 0]) o.i16(v);
    expect(await read({ blnc: [...o.parts, 1, 0] })).toMatchObject({
      adjustment: { type: 'color-balance', settings: { shadows: [-10, 20, 30], midtones: [1, 2, 3], highlights: [-100, 100, 0], keepBrightness: true } },
      looks: ['Colour balance in “Warm” may look different'],
    });
    expect((await settingsIn({ blnc: [...o.parts, 0, 0] })).keepBrightness).toBe(false);
  });

  it('Exposure, as Curves', async () => {
    const exposure = (by: number, offset: number, gamma: number) => {
      const view = new DataView(new ArrayBuffer(12));
      [by, offset, gamma].forEach((v, i) => view.setFloat32(i * 4, v));
      return [0, 1, ...new Uint8Array(view.buffer)];
    };
    const { adjustment, looks } = await read({ expA: exposure(1, 0, 1) });
    expect(adjustment!.type).toBe('curves');
    expect(looks).toEqual([]);
    // Twice the light is 2 ** (1 / 2.2) of the number.
    levelsBy(adjustment!).forEach((v, i) => expect(Math.abs(v - Math.min(255, i * 2 ** (1 / 2.2)))).toBeLessThanOrEqual(3));
    expect(levelsBy((await read({ expA: exposure(0, 0, 1) })).adjustment!)).toEqual(Array.from({ length: 256 }, (_, v) => v));
    expect(levelsBy((await read({ expA: exposure(0, 0, 2) })).adjustment!)[64]).toBeGreaterThan(120);
    expect((await read({ expA: exposure(NaN, NaN, NaN) })).adjustment!.type).toBe('curves');
  });

  it('Brightness and contrast of the older kind, as Levels', async () => {
    const older = (b: number, c: number) => new Out().i16(b).i16(c).u16(127).u8(0).parts;
    expect((await read({ brit: older(30, 0) })).adjustment).toMatchObject({ type: 'levels', settings: { rgb: { ...FULL, outBlack: 30, white: 225 }, red: FULL } });
    expect((await read({ brit: older(-30, 0) })).adjustment).toMatchObject({ settings: { rgb: { ...FULL, black: 30, outWhite: 225 } } });
    const halved = levelsBy((await read({ brit: older(0, -50) })).adjustment!), doubled = levelsBy((await read({ brit: older(0, 50) })).adjustment!);
    for (let v = 0; v < 256; v++) {
      expect(Math.abs(halved[v] - (127 + (v - 127) / 2))).toBeLessThanOrEqual(1);
      expect(Math.abs(doubled[v] - Math.max(0, Math.min(255, 127 + (v - 127) * 2)))).toBeLessThanOrEqual(2);
    }
    // The newer block says so too, and then holds.
    const legacy = await read({ CgEd: brightness({ Brgh: long(30), Cntr: long(0), useLegacy: bool(true) }), brit: older(0, 0) });
    expect(legacy).toMatchObject({ adjustment: { type: 'levels', settings: { rgb: { outBlack: 30 } } }, looks: [] });
  });

  it('Brightness and contrast of the newer kind, as Curves that are only near', async () => {
    const newer = (b: number, c: number) => ({ CgEd: brightness({ Vrsn: long(1), Brgh: long(b), Cntr: long(c), useLegacy: bool(false) }) });
    const { adjustment, looks } = await read(newer(60, 0));
    expect(adjustment!.type).toBe('curves');
    expect(looks).toEqual(['Brightness and contrast in “Warm” are only near']);
    const brighter = levelsBy(adjustment!), steeper = levelsBy((await read(newer(0, 60))).adjustment!);
    expect([brighter[0], brighter[255], steeper[0], steeper[255]]).toEqual([0, 255, 0, 255]);
    expect(brighter[128]).toBeGreaterThan(150);
    expect(steeper[50]).toBeLessThan(45);
    expect(steeper[205]).toBeGreaterThan(210);
    expect(levelsBy((await read(newer(0, 0))).adjustment!)).toEqual(Array.from({ length: 256 }, (_, v) => v));
  });

  it('Brightness and contrast that Ketchup wrote come back as they were, unless they were changed since', async () => {
    const { brightnessAsLevels } = await import('../src/engine/psd/adjustments.ts');
    for (const [b, c] of [[20, -30], [-55, 80], [0, 0], [100, 100], [-100, -100]]) {
      const { rgb } = brightnessAsLevels(b, c), own = levels([rgb.black, rgb.white, rgb.outBlack, rgb.outWhite, 100]);
      const block = brightness({ presetKind: long(1), presetFileName: text(`Ketchup brightness ${b}, contrast ${c}`) });
      expect((await read({ levl: own, CgEd: block })).adjustment).toEqual({ type: 'brightness-contrast', settings: { brightness: b, contrast: c } });
      // It is a line here too, so the levels do the same.
      const wanted = levelsBy({ type: 'brightness-contrast', settings: { brightness: b, contrast: c } });
      if (Math.abs(c) < 100) levelsBy((await read({ levl: own })).adjustment!).forEach((v, i) => expect(Math.abs(v - wanted[i]), `${b}, ${c} at ${i}`).toBeLessThanOrEqual(3));
      expect((await read({ levl: levels([rgb.black, rgb.white, rgb.outBlack, rgb.outWhite, 101]), CgEd: block })).adjustment!.type).toBe('levels');
    }
  });
});

/** A stop's place of 4096, its colour (by default of RGB) and the middle of the way to it, in per cent. */
type StopIn = [at: number, numbers: number[], middle?: number, space?: number];
const gradient = (stops: StopIn[], { version = 1, reverse = 0, mixes = '', smooth = 0, noise = 0 } = {}) => {
  const o = new Out().u16(version).u8(reverse).u8(1);
  if (mixes) o.raw(mixes);
  o.u32(3).u16(65).u16(66).u16(0).u16(stops.length);
  for (const [at, numbers, middle = 50, space = 0] of stops) {
    o.u32(at).u32(middle).u16(space);
    for (let i = 0; i < 4; i++) o.u16(numbers[i] ?? 0);
    o.u16(0);
  }
  o.u16(2).u32(0).u32(50).u16(255).u32(4096).u32(50).u16(255).u16(2).u16(smooth).u16(32).u16(noise);
  return o.u32(0).u16(0).u16(0).u32(2048).u16(3).raw('\0'.repeat(18)).parts;
};
const RED = [65535, 0, 0], WHITE = [65535, 65535, 65535], full = (...rgb: number[]) => rgb.map(v => v * 257);

describe('Posterise, Threshold and Gradient map', () => {
  it('have their numbers, within what there can be', async () => {
    const short = (v: number) => new Out().u16(v).u16(0).parts;
    expect(await read({ post: short(7) })).toMatchObject({ adjustment: { type: 'posterize', settings: { levels: 7 } }, looks: [], also: [] });
    expect(await read({ thrs: short(90) })).toMatchObject({ adjustment: { type: 'threshold', settings: { level: 90 } }, looks: [], also: [] });
    expect([await settingsIn({ post: short(1) }), await settingsIn({ post: short(999) }), await settingsIn({ thrs: short(0) }), await settingsIn({ thrs: short(256) })])
      .toEqual([{ levels: 2 }, { levels: 255 }, { level: 1 }, { level: 255 }]);
  });

  it('a gradient has its stops in their order, and one for each middle that is elsewhere', async () => {
    const { adjustment, looks, also } = await read({ grdm: gradient([[4096, WHITE, 25], [0, RED, 80], [2048, full(10, 20, 30)]], { reverse: 1 }) });
    expect(adjustment).toEqual({ type: 'gradient-map', settings: { reverse: true, stops: [
      { at: 0, colour: '#ff0000', alpha: 1 }, { at: 0.5, colour: '#0a141e', alpha: 1 }, { at: 0.625, colour: '#858a8f', alpha: 1 }, { at: 1, colour: '#ffffff', alpha: 1 },
    ] } });
    expect([looks, also]).toEqual([[], []]);
    expect((await settingsIn({ grdm: gradient([[900, RED]]) })).stops).toHaveLength(2);
  });

  it('a gradient may have other kinds of colours, and mix them in other ways, which is only near', async () => {
    const colours = await settingsIn({ grdm: gradient([[0, [65535 / 3, 65535, 65535], 50, 1], [1000, [65535, 65535, 65535, 65535], 50, 2], [2000, [10000, 0, 0], 50, 7], [3000, [2500], 50, 8], [4000, [1, 2, 3], 50, 99]]) });
    expect(colours.stops.map(({ colour }: { colour: string }) => colour)).toEqual(['#00ff00', '#ffffff', '#ffffff', '#bfbfbf', '#000000']);
    const stops: StopIn[] = [[0, RED], [4096, WHITE]];
    for (const [mixes, looks] of [['Gcls', []], ['Perc', ['Gradient map in “Warm” is only near']], ['Lnr ', ['Gradient map in “Warm” is only near']]] as const) {
      expect(await read({ grdm: gradient(stops, { version: 3, mixes }) })).toMatchObject({ adjustment: { settings: { stops: [{ colour: '#ff0000' }, { colour: '#ffffff' }] } }, looks });
    }
  });

  it('a gradient of noise is kept as it came', async () => {
    const block = gradient([[0, RED], [4096, WHITE]], { noise: 1 }), { adjustment, looks } = await read({ grdm: block });
    expect(adjustment).toMatchObject({ type: 'psd:grdm' });
    expect(adjustmentLabel(adjustment!)).toBe('Gradient map, from Photoshop');
    expect(looks).toEqual(['“Warm” changes nothing: Ketchup has no “Gradient map of noise”']);
    expect((await read({ grdm: block }, { mode: MODE.cmyk })).looks).toContain('“Warm” is missing: Ketchup has no “Gradient map of noise”');
  });

  it('smoothness is told of only where the picture differs', async () => {
    const page: Rect = [0, 0, 4, 4], blocks = { grdm: gradient([[0, RED], [4096, WHITE]], { smooth: 4096 }) };
    const open = (level: number) => opened({ width: 4, height: 4, layers: [plain('Paper', page, [100, 100, 100]), { name: 'Warm', blocks }], picture: [255, level, level].map(v => Array(16).fill(v)) });
    expect((await open(100)).looks).toEqual([]);
    expect((await open(120)).looks).toEqual([
      'The colours of the gradient map “Warm” can be a shade off between those that are set, as Photoshop smooths the way from one to the next']);
  });
});

describe('those that Ketchup lacks', () => {
  it.each([
    ['vibA', 'Vibrance'], ['blwh', 'Black and white'], ['phfl', 'Photo filter'], ['mixr', 'Channel mixer'], ['clrL', 'Colour lookup'], ['selc', 'Selective colour'],
  ])('%s is there without effect, with its block', async (key, name) => {
    const { adjustment, looks, file } = await read({ [key]: [1, 2, 250, 0] });
    expect(adjustment).toEqual({ type: `psd:${key}`, settings: { block: btoa('\x01\x02\xfa\0') } });
    expect(adjustmentLabel(adjustment!)).toBe(`${name}, from Photoshop`);
    expect(looks).toEqual([`“Warm” changes nothing: Ketchup has no “${name}”`]);
    expect(file.shown(0, 0)).toEqual([100, 120, 140]);
  });

  it("aren't there at all where the block is too large or the file for print", async () => {
    const said = ['“Warm” is missing: Ketchup has no “Vibrance”'];
    expect(await read({ vibA: new Uint8Array(65 * 1024) })).toMatchObject({ adjustment: null, looks: said });
    const print = await read({ vibA: [0, 128] }, { mode: MODE.cmyk });
    expect(print.adjustment).toBeNull();
    expect(print.looks).toContain(said[0]);
  });
});

describe("one that can't be kept", () => {
  const vibA = new Uint8Array(65 * 1024), page: Rect = [0, 0, 4, 4];

  it.each([
    ['too large', {}, { vibA }],
    ['for print', { mode: MODE.cmyk }, { vibA: [0, 128] }],
    ['damaged', {}, { levl: [0] }],
  ] as [string, Partial<PsdSpec>, Blocks][])('is left out where it is clipped, and costs no other layer (%s)', async (_, more, blocks) => {
    const colour = more.mode === MODE.cmyk ? [255, 100, 100, 200] : [100, 120, 140];
    for (const flags of [0, 2]) {
      const file = await opened({ width: 4, height: 4, ...more, layers: [
        plain('Paper', page, colour), plain('Base', [0, 0, 2, 4], colour), { name: 'Warm', clipped: true, flags, blocks }, { ...plain('Over', page, colour), clipped: true },
        { name: 'Group', groupMode: 'norm', children: [plain('Inside', page, colour), { name: 'Warm', clipped: true, flags, blocks }] },
      ] });
      expect(file.layers.map(({ name, clipped }) => [name, !!clipped])).toEqual([['Paper', false], ['Base', false], ['Over', true], ['Inside', false], ['Group', false]]);
      expect(file.looks.join()).toContain('“Warm”');
    }
  });

  it("is left out where it is clipped to one that can't be kept either", async () => {
    const file = await opened({ width: 4, height: 4, layers: [
      plain('Paper', page, [100, 120, 140]), { name: 'Low', blocks: { vibA } }, { name: 'Warm', clipped: true, blocks: { vibA } }, { ...plain('Over', page, [1, 2, 3]), clipped: true }] });
    expect(file.layers.map(({ name }) => name)).toEqual(['Paper', 'Over']);
  });
});

describe('damage', () => {
  it.each(['levl', 'curv', 'hue2', 'blnc', 'expA', 'brit', 'CgEd', 'post', 'thrs', 'grdm'])('of %s is named, and it is left out', async key => {
    // (A lone byte gets another behind it, which would be enough for two of them.)
    expect(await read({ [key]: ['post', 'thrs'].includes(key) ? [] : [0] })).toMatchObject({ adjustment: null, looks: ['The layer “Warm” is damaged, and part of it is missing'] });
  });

  it('of points without number stays within limits', async () => {
    expect((await read({ curv: new Out().u8(0).u16(4).u32(0xffffffff).u16(0xffff).parts })).adjustment).toBeNull();
    for (const [letters, stops] of [[0xffffffff, 2], [1, 0xffff], [1, 0]]) {
      expect((await read({ grdm: new Out().u16(1).u16(0).u32(letters).u16(0).u16(stops).raw('\0'.repeat(99)).parts })).adjustment).toBeNull();
    }
  });
});

describe('in files of other colours', () => {
  const bent: Curve = [[0, 30], [255, 200]];

  it('grey has the numbers of its one channel', async () => {
    const grey = { mode: MODE.grey };
    expect((await read({ levl: levels([1, 2, 3, 4, 100], [10, 240, 0, 255, 100]) }, grey))).toMatchObject({ adjustment: { type: 'levels', settings: { rgb: { black: 10, white: 240 }, red: FULL } }, looks: [], also: [] });
    expect((await settingsIn({ curv: curves({ 1: bent }) }, grey))).toMatchObject({ rgb: bent, red: [[0, 0], [255, 255]] });
  });

  it('grey with a profile gets them as Curves, by way of that', async () => {
    const resources = { 1039: dotGain() }, open = (blocks: Blocks) => read(blocks, { mode: MODE.grey, resources });
    for (const blocks of [{ levl: levels([], [10, 240, 0, 255, 130]) }, { curv: curves({ 1: bent }) }, { nvrt: [] }] as Blocks[]) {
      const { adjustment, looks, also, file } = await open(blocks);
      expect(adjustment!.type).toBe('curves');
      expect(looks).toEqual([]);
      expect(also).toEqual(['“Warm” becomes Curves']);
      // What was changed in the file's numbers and then converted.
      const plainly = (await read(blocks, { mode: MODE.grey })).adjustment!, changed = levelsBy(plainly)[100];
      const [wanted] = (await opened({ width: 4, height: 4, mode: MODE.grey, resources, layers: [plain('Paper', [0, 0, 4, 4], [changed])] })).shown(0, 0);
      expect(Math.abs(file.shown(0, 0)[0] - wanted), Object.keys(blocks)[0]).toBeLessThanOrEqual(2);
      expect(Math.abs(changed - wanted)).toBeGreaterThan(4);
    }
  });

  it('grey with a profile keeps steps, by way of that: a threshold as one, and others as a gradient map', async () => {
    const resources = { 1039: dotGain() }, ways: [Blocks, string, string[]][] = [
      [{ thrs: [0, 100] }, 'threshold', []], [{ post: [0, 5] }, 'gradient-map', ['“Warm” becomes a Gradient map']],
      [{ grdm: gradient([[0, full(200, 200, 200)], [1600, full(20, 40, 10)], [1600, full(90, 90, 90)], [4096, WHITE]]) }, 'gradient-map', []],
    ];
    const shownBy = async (blocks: Blocks, level: number, more: Partial<PsdSpec>) => (
      (await opened({ width: 4, height: 4, mode: MODE.grey, layers: [plain('Paper', [0, 0, 4, 4], [level]), { name: 'Warm', blocks }], ...more })).shown(0, 0)[0]);
    for (const [blocks, type, says] of ways) {
      const { adjustment, looks, also } = await read(blocks, { mode: MODE.grey, resources });
      expect([adjustment!.type, looks, also]).toEqual([type, [], says]);
      for (const level of [0, 30, 95, 99, 100, 101, 110, 170, 255]) {
        const changed = await shownBy(blocks, level, {}), [wanted] = (await opened({ width: 4, height: 4, mode: MODE.grey, resources, layers: [plain('Paper', [0, 0, 4, 4], [changed])] })).shown(0, 0);
        expect(Math.abs(await shownBy(blocks, level, { resources }) - wanted), `${type} of ${level}`).toBeLessThanOrEqual(2);
      }
    }
  });

  it('a gradient map has its colours as greys in one of greys, and converted from a profile', async () => {
    const stops = async (more: Partial<PsdSpec>) => (await settingsIn({ grdm: gradient([[0, RED], [4096, full(0, 200, 100)]]) }, more)).stops.map(({ colour }: { colour: string }) => colour);
    expect(await stops({ mode: MODE.grey })).toEqual(['#4d4d4d', '#818181']);
    const adobe = { resources: { 1039: adobeRgb() } }, file = await opened({ width: 4, height: 4, ...adobe, layers: [plain('Paper', [0, 0, 4, 4], [0, 200, 100])] });
    expect((await stops(adobe))[1]).toBe(`#${file.shown(0, 0).map(v => v.toString(16).padStart(2, '0')).join('')}`);
    expect((await read({ grdm: gradient([[0, RED], [4096, WHITE]], { smooth: 4096, version: 3, mixes: 'Perc' }) }, adobe)).looks).toEqual(['Gradient map in “Warm” was made for Adobe RGB (1998) and is only near']);
    expect((await read({ post: [0, 4] }, { mode: MODE.cmyk })).looks).toContain('Posterise in “Warm” was made for print colours and is only near');
  });

  it('those with a profile, for print and of 32 bits are only near, and named with why', async () => {
    const adobe = { resources: { 1039: adobeRgb() } };
    expect((await read({ curv: curves({ 0: bent }) }, adobe)).looks).toEqual(['Curves in “Warm” were made for Adobe RGB (1998) and are only near']);
    expect((await read({ nvrt: [] }, adobe)).looks).toEqual(['Invert in “Warm” was made for Adobe RGB (1998) and is only near']);
    const print = await read({ levl: levels([10, 240, 0, 255, 100], [1, 255, 0, 255, 100], [2, 255, 0, 255, 100], [3, 255, 0, 255, 100], [99, 255, 0, 255, 100]) }, { mode: MODE.cmyk });
    expect(print.looks).toEqual(['Colours are approximate: this is a file for print', 'Levels in “Warm” were made for print colours and are only near']);
    expect(print.adjustment).toMatchObject({ settings: { rgb: { black: 10 }, red: { black: 1 }, green: { black: 2 }, blue: { black: 3 } } });
    expect((await read({ levl: levels() }, { depth: 32 })).looks).toContain('Levels in “Warm” were made for 32 bits and are only near');
  });
});
