import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readPsd } from '../src/engine/psd/index.ts';
import { Rng } from '../src/engine/rng.ts';
import { giveSurface, takeSurface } from '../src/engine/stack-renderer.ts';
import { FileProblem } from '../src/files/file-problem.ts';
import { isPixelLayer, type PixelLayer } from '../src/types.ts';
import { deflate } from '../src/utils/canvas-helpers.ts';
import { Out, bool, doub, obj, settings } from './abr-writer.ts';
import { installStreams, readBlob } from './helpers.ts';
import { installPixelCanvas, limitCanvases } from './pixel-canvas.ts';
import { layersOf, opened, openedFlat, planOf } from './psd-opened.ts';
import { box, channelsOf, joined, outline, painted, plain, psdFile, rgbc, writePsd, type LayerSpec, type PsdSpec, type Rect } from './psd-writer.ts';

// PSDs that are damaged or made to do harm: what is whole of them opens, or
// they are refused in a sentence, but nothing goes on for ever.

beforeEach(() => {
  installStreams();
  installPixelCanvas();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const W = 20, H = 14, PAGE: Rect = [0, 0, W, H], page = { width: W, height: H };
const each = (x: number, y: number) => [x * 12, y * 18, 99, 200];
const picture = channelsOf(PAGE, (x, y) => each(x, y).slice(0, 3));
/** With something of everything. */
const everything = (more: Partial<PsdSpec> = {}): PsdSpec => ({
  ...page, picture, resources: { 1005: [1, 44, 0, 0], 1032: new Out().u32(1).zeros(8).u32(1).zeros(5).parts, 1045: new Out().unicode('A').parts },
  layers: [
    { ...painted('Raw', PAGE, each), compression: 0 }, { ...painted('Packed', [2, 2, 15, 9], each), mask: { rect: [3, 3, 9, 9], px: new Array(36).fill(80), feather: 2, density: 200 } },
    { name: 'Group', children: [{ ...painted('Zip', PAGE, each), compression: 2 }, { ...painted('Predicted', PAGE, each), compression: 3 }], blocks: { vmsk: outline(W, H, [box(1, 1, 9, 9)]) } },
    { name: 'Shape', blocks: { SoCo: settings('null', { 'Clr ': rgbc(1, 2, 3) }), vmsk: outline(W, H, [box(1, 1, 9, 9)]) } },
    { name: 'Curves', blocks: { curv: new Out().u8(0).u16(1).u32(1).u16(2).u16(0).u16(0).u16(255).u16(255).parts } },
    { ...plain('Shadow', [0, 0, 4, 4], [1, 2, 3], 9), blocks: { lfx2: [0, 0, 0, 0, ...settings('null', { DrSh: obj('DrSh', { enab: bool(true), Opct: doub(75) }) })] } },
  ], ...more,
});

const pixelsOf = ({ canvas }: PixelLayer) => canvas.getContext('2d')!.getImageData(0, 0, W, H).data;

/** Opens it in both ways, as far as that goes. */
async function tried(file: Blob) {
  let plan;
  try {
    plan = await readPsd(file);
  } catch (err) {
    expect(err).toBeInstanceOf(FileProblem);
    expect((err as Error).message).toMatch(/\.$/);
    return null;
  }
  const { layerCount, hasPicture } = plan, results = [...(layerCount ? [await plan.layers()] : []), ...(hasPicture ? [await plan.flat()] : [])];
  expect(results.length).toBeGreaterThan(0);
  for (const { contents } of results) expect((await layersOf(contents)).length).toBe(contents.state.layers.length);
  return plan;
}

describe('a file that was cut short or changed', () => {
  it.each([false, true])('opens as far as it goes, or is refused (large: %s)', async isLarge => {
    const whole = await writePsd(everything({ isLarge }));
    expect((await tried(new Blob([whole as BlobPart])))!.layerCount).toBe(8);
    let some = 0;
    for (let length = 0; length < whole.length; length += Math.max(1, Math.floor(whole.length / 160))) if (await tried(new Blob([whole.slice(0, length)]))) some++;
    expect(some).toBeGreaterThan(80);
  }, 20_000);

  it.each([8, 16, 32] as const)('with single bytes changed does so too (%s bits)', async depth => {
    const rng = new Rng(depth), most = { 8: 1, 16: 257, 32: 1 / 255 }[depth], deep = (layer: LayerSpec): LayerSpec => ({
      ...layer, ...(layer.children ? { children: layer.children.map(deep) } : {}),
      ...(layer.channels ? { channels: Object.fromEntries(Object.entries(layer.channels).map(([id, px]) => [id, Array.from(px, v => v * most)])) } : {}),
    });
    const spec = everything({ depth, picture: picture.map(px => px.map(v => v * most)) }), whole = await writePsd({ ...spec, layers: spec.layers!.map(deep) });
    let named = 0;
    for (let i = 0; i < 160; i++) {
      const changed = whole.slice();
      for (let k = 0; k <= i % 3; k++) changed[Math.floor(rng.next() * changed.length)] = i % 2 ? 255 : Math.floor(rng.next() * 256);
      if ((await tried(new Blob([changed])))?.notes.looks.some(line => line.includes('damaged'))) named++;
    }
    expect(named).toBeGreaterThan(0);
  }, 20_000);

  it('keeps what of a layer is whole, and names it', async () => {
    for (const compression of [0, 1, 2, 3] as const) {
      const whole = painted('Half', PAGE, () => [9, 8, 7, 200]), sound = await writePsd({ ...page, layers: [{ ...whole, compression: 0 }] });
      expect(sound.length).toBeGreaterThan(0);
      const cutAt = 2 + H * W / 2, data = compression === 0 ? new Array(cutAt).fill(200) : compression === 1 ? [0, 1, ...new Array(H).fill([0, 2]).flat(), ...new Array(H / 2).fill([257 - W, 200]).flat()]
        : [0, compression, ...new Uint8Array(await readBlob(await deflate([new Uint8Array(W * H / 2).fill(200)])))];
      const file = await opened({ ...page, layers: [{ ...whole, compression: 1, data: { [-1]: compression === 0 ? [0, 0, ...data.slice(2)] : data } }], picture });
      expect(file.looks).toEqual(['The layer “Half” is damaged, and part of it is missing']);
      expect(file.pixel('Half', 0, 0), `as ${compression}`).toEqual([9, 8, 7, 200]);
      expect(file.pixel('Half', 0, H - 1)[3]).toBe(0);
    }
  });

  it('is named by its layer where its settings, a mask or a way of packing are damaged', async () => {
    const said = ['The layer “A” is damaged, and part of it is missing'], layer = plain('A', PAGE, [1, 2, 3]);
    const mask = { rect: PAGE, px: new Array(W * H).fill(255) };
    for (const damaged of [{ ...layer, mask, data: { [-2]: [0, 1, 0, 9] } }, { ...layer, data: { 1: [0, 7, 1, 2, 3] } }, { ...layer, blocks: { curv: [0] } }] as LayerSpec[]) expect((await opened({ ...page, layers: [plain('Paper', PAGE, [1, 2, 3]), damaged] })).looks).toEqual(said);
  });

  it('is only its picture where the list of its layers is damaged, and says why', async () => {
    const whole = await writePsd(everything()), text = Array.from(whole, c => String.fromCharCode(c)).join(''), at = text.indexOf('8BIMnorm', text.indexOf('8BIMnorm') + 1);
    whole[at] = 0;
    const plan = (await tried(new Blob([whole as BlobPart])))!;
    expect(plan).toMatchObject({ layerCount: 0, whyFlat: 'The list of its layers is damaged', hasPicture: true, certain: true });
    await expect(plan.layers()).rejects.toThrow();
    const none = await writePsd(everything({ picture: undefined, resources: { 1057: [0, 0, 0, 1, 0] } }));
    none[Array.from(none, c => String.fromCharCode(c)).join('').indexOf('8BIMnorm')] = 0;
    await expect(readPsd(new Blob([none as BlobPart]))).rejects.toThrow(new FileProblem('The list of its layers is damaged.'));
  });

  it('is called incomplete where it ends too early', async () => {
    const cut = 'The file is incomplete, and its end is missing: copy or download it again', refused = new FileProblem('This file is incomplete. Copy or download it again.');
    const layers = [plain('A', PAGE, [1, 2, 3]), plain('B', PAGE, [1, 2, 3])], whole = await writePsd({ ...page, layers, picture });
    const records = Array.from(whole, c => String.fromCharCode(c)).join('').lastIndexOf('8BIMluni');
    // In its header, its resources and its records there is nothing to open yet.
    for (const length of [20, 28, 32, records - 60, records + 4]) await expect(readPsd(new Blob([whole.slice(0, length)])), `${length} bytes`).rejects.toEqual(refused);
    const { looks, layers: [, last] } = await opened(new Blob([whole.slice(0, records + 200)]));
    expect(last.name).toBe('B');
    expect(looks).toEqual([cut, expect.stringMatching(/^The layer.+ damaged/)]);
    for (const pictureCompression of [0, 1] as const) {
      const flat = await writePsd({ ...page, picture, pictureCompression });
      expect((await openedFlat(new Blob([flat.slice(0, -30)]))).looks).toEqual([cut]);
    }
  });

  it('is said of its picture', async () => {
    const whole = await writePsd({ ...page, picture, pictureCompression: 1 });
    // To PackBits this is nothing at all, where its last rows were.
    whole.fill(128, -W);
    expect((await openedFlat(new Blob([whole as BlobPart]))).looks).toEqual(['The picture in the file is damaged, and part of it is missing']);
    const raw = await writePsd({ ...page, picture, pictureCompression: 0 }), file = await openedFlat(new Blob([raw.slice(0, -W * H)]));
    expect(file.pixel('Test', 3, 3)).toEqual([36, 54, 0, 255]);
    expect(await file.plan.saved()).toBeNull();
    const layered = await opened(new Blob([(await writePsd(everything({ pictureCompression: 0 }))).slice(0, -50)]));
    expect(layered.result.matches).toBeNull();
  });

  it.each([
    ['nothing', {}, 26], ['a side of 0', { width: 0 }], ['a side beyond the format', { width: 300_001, isLarge: true }], ['a kind of colour that there is none of', { mode: 5 }], ['no channels', { channels: 0 }], ['too many channels', { channels: 101 }],
  ] as [string, Partial<PsdSpec>, number?][])('with %s is refused', async (_, more, length) => {
    const bytes = await writePsd({ ...page, picture, ...more, ...(more.width === undefined ? {} : { picture: undefined }) });
    await expect(readPsd(new Blob([bytes.slice(0, length)]))).rejects.toBeInstanceOf(FileProblem);
  });
});

describe('a file made to do harm', () => {
  const timed = async <T>(run: () => Promise<T>, most = 1500): Promise<T> => {
    const start = performance.now(), result = await run();
    expect(performance.now() - start).toBeLessThan(most);
    return result;
  };

  it('of PackBits that say nothing for ever', async () => {
    const nothing = new Uint8Array(2 + H * 2 + H * 65535).fill(128);
    nothing.set([0, 1, ...new Array(H * 2).fill(255)]);
    const file = await timed(() => opened({ ...page, layers: [{ ...plain('A', PAGE, [1, 2, 3]), data: { [-1]: nothing } }] }));
    expect(file.looks).toEqual(['The layer “A” is damaged, and part of it is missing']);
  });

  it('of a ZIP that grows', async () => {
    const zeros = new Uint8Array(1024 * 1024), bomb = new Uint8Array(await readBlob(await deflate(new Array(64).fill(zeros))));
    const file = await timed(() => opened({ ...page, layers: [{ ...plain('A', PAGE, [1, 2, 3], 200), data: { 0: [0, 2, ...bomb] } }] }));
    expect(file.pixel('A', 3, 3)).toEqual([0, 2, 3, 200]);
    expect(file.looks).toEqual([]);
  });

  it.each([0, 1, 2] as const)('of a page that is far larger than what there is of its picture (%s)', async pictureCompression => {
    const bytes = await writePsd({ ...page, layers: [plain('A', PAGE, [1, 2, 3])], picture, pictureCompression, isLarge: true }), side = new Out().u32(200_000).u32(200_000).parts;
    bytes.set(side, 14);
    const plan = await readPsd(new Blob([bytes as BlobPart]));
    expect(await timed(() => plan.saved(), 200)).toBeNull();
  });

  it('of more layers than there can be, in the file or here', async () => {
    const bytes = await writePsd({ ...page, layers: [{ name: 'A' }], picture }), text = Array.from(bytes, c => String.fromCharCode(c)).join('');
    const count = text.indexOf('8BIMnorm') - 16 - 2 - 2;
    expect([bytes[count], bytes[count + 1]]).toEqual([0, 1]);
    bytes.set([127, 255], count);
    expect(await timed(() => readPsd(new Blob([bytes as BlobPart])))).toMatchObject({ layerCount: 0, whyFlat: 'The list of its layers is damaged', hasPicture: true });
    const many = (count: number) => planOf({ ...page, layers: Array.from({ length: count }, () => ({ name: 'A' })), picture });
    expect(await many(1000)).toMatchObject({ layerCount: 1000, whyFlat: null });
    expect(await many(1001)).toMatchObject({ layerCount: 0, whyFlat: 'It has 1001 layers, and Ketchup keeps at most 1000', hasPicture: true });
  });

  it('of thousands of groups in each other', async () => {
    const end = { name: '</Layer group>', blocks: { lsct: [0, 0, 0, 3] } }, start = { name: 'G', blocks: { lsct: [0, 0, 0, 1] } }, deep = 3900;
    const file = await timed(() => opened({ ...page, layers: [...new Array(deep).fill(end), plain('A', PAGE, [1, 2, 3], 200), ...new Array(deep).fill(start)] }), 6000);
    expect(file.layers).toHaveLength(11);
    expect(file.pixel('A', 1, 1)).toEqual([1, 2, 3, 200]);
  }, 10_000);

  it('of rectangles that no page has', async () => {
    const huge: Rect = [-(2 ** 31), -(2 ** 31), 2 ** 31 - 1, 2 ** 31 - 1], large: Rect = [-100_000, -100_000, 199_999, 199_999];
    const layer = (name: string, rect: Rect): LayerSpec => ({ name, rect, channels: { [-1]: [], 0: [], 1: [], 2: [] }, data: { [-1]: [0, 0], 0: [0, 0], 1: [0, 0], 2: [0, 0] } });
    const file = await timed(() => opened({ ...page, layers: [layer('Huge', huge), layer('Large', large), { ...plain('Mask', PAGE, [1, 2, 3], 200), mask: { rect: huge, px: [] }, data: { [-2]: [0, 0] } }] }));
    expect(file.looks).toEqual([expect.stringMatching(/^The layers “.+”, “.+” and “.+” are damaged, and parts of them are missing$/)]);
    expect(file.pixels('Huge').every(v => v === 0)).toBe(true);
  });

  it('of a layer whose blocks are too large, or go beyond it', async () => {
    const file = await timed(() => opened({ ...page, layers: [{ ...plain('A', PAGE, [1, 2, 3], 200), blocks: { SoCo: new Uint8Array(4 * 1024 * 1024 + 2), lfx2: new Uint8Array(4 * 1024 * 1024 + 2) } }] }), 4000);
    // One that is too large counts as one that can't be read, and the pixels are there.
    expect(file.pixel('A', 1, 1)).toEqual([1, 2, 3, 200]);
    expect(file.looks).toEqual(["Effects on “A” can't be read, and are missing if there are any"]);
  });

  it('of settings within settings for ever', async () => {
    const o = new Out().u32(16);
    for (let i = 0; i < 5000; i++) o.unicode('', true).u32(0).raw('null').u32(1).u32(0).raw('Clr ').raw('Objc');
    const file = await timed(() => opened({ ...page, layers: [{ name: 'A', blocks: { SoCo: o.parts } }, { name: 'B', blocks: { CgEd: o.parts } }] }));
    expect(file.looks[0]).toBe('The layer “B” is damaged, and part of it is missing');
  });
});

describe('what goes wrong besides', () => {
  it('is no damage: a file that is gone fails as such', async () => {
    const file = await psdFile(everything()), plan = await readPsd(file), gone = new DOMException('It is gone.', 'NotReadableError');
    vi.spyOn(Blob.prototype, 'slice').mockImplementation(() => ({ arrayBuffer: () => Promise.reject(gone) }) as Blob);
    await expect(plan.layers()).rejects.toBe(gone);
    await expect(plan.flat()).rejects.toBe(gone);
    await expect(readPsd(file)).rejects.toBe(gone);
  });

  // The drawing that is open meanwhile may have taken nearly all that a page is given.
  it('takes no canvas for a layer, and leaves none behind', async () => {
    const plan = await planOf(everything());
    // (Those by which a stack is drawn are square, and kept for the next.)
    const canvases = limitCanvases(Infinity, ({ width, height }) => width !== height), { picture, matches } = await plan.layers();
    expect(picture!.data).toHaveLength(W * H * 4);
    expect(matches).not.toBeNull();
    // The small picture in lists is all, with what that is made of.
    expect(canvases.most).toBe(2 * W * H * 4);
    expect(canvases.live()).toEqual([]);
  });

  it('nor does it fail without the room for a single one, but gives no pictures', async () => {
    const plan = await planOf(everything()), usual = await plan.layers(), canvases = limitCanvases(0), taken: ReturnType<typeof takeSurface>[] = [];
    // Those that were kept from other pictures would do.
    for (const kind of ['drawn', 'read'] as const) expect(() => { for (let i = 0; i < 99; i++) taken.push(takeSurface({ w: 1, h: 1 }, kind)); }).toThrow(RangeError);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { contents, picture, matches, isUnexplained, notes, scale } = await plan.layers();
    expect(canvases.refused).toBeGreaterThan(2);
    expect({ picture, matches, isUnexplained, scale, thumbnailRef: contents.thumbnailRef }).toEqual({ picture: null, matches: null, isUnexplained: false, scale: 1, thumbnailRef: null });
    expect(notes).toEqual(usual.notes);
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockRestore();
    installPixelCanvas();
    taken.forEach(giveSurface);
    const [layers, before] = [await layersOf(contents), await layersOf(usual.contents)];
    expect(layers.map(({ name }) => name)).toEqual(before.map(({ name }) => name));
    expect(layers.filter(isPixelLayer).map(pixelsOf)).toEqual(before.filter(isPixelLayer).map(pixelsOf));
  });

  it('is called off when that is asked for, and can be begun again', async () => {
    const file = await psdFile(everything()), stopped = () => {
      const stop = new AbortController();
      stop.abort();
      return stop.signal;
    };
    await expect(readPsd(file, { signal: stopped() })).rejects.toMatchObject({ name: 'AbortError' });
    const plan = await readPsd(file);
    await expect(plan.saved({ signal: stopped() })).rejects.toMatchObject({ name: 'AbortError' });
    await expect(plan.flat({ signal: stopped() })).rejects.toMatchObject({ name: 'AbortError' });
    await expect(plan.layers({ signal: stopped() })).rejects.toMatchObject({ name: 'AbortError' });
    const stop = new AbortController(), steps: number[][] = [];
    await expect(plan.layers({ signal: stop.signal, onProgress: (done, total) => {
      steps.push([done, total]);
      if (done === 3) stop.abort();
    } })).rejects.toMatchObject({ name: 'AbortError' });
    expect(steps).toEqual([[0, 8], [1, 8], [2, 8], [3, 8]]);
    expect(await plan.saved()).not.toBeNull();
    expect((await plan.layers()).contents.state.layers).toHaveLength(8);
    expect((await plan.flat()).contents.state.layers).toHaveLength(1);
  });
});
