import { readPsd as readWithAgPsd, type Layer as AgLayer } from 'ag-psd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ADJUSTMENTS, isFilter, type Adjustment, type Curve } from '../src/engine/adjustments.ts';
import { mostPacked, packRow, packRun, unpackRow } from '../src/engine/adobe/packbits.ts';
import { baseOf, isShown, itemOf, passesThrough, stackTree } from '../src/engine/layer-tree.ts';
import { Mask, greyMask } from '../src/engine/mask.ts';
import { psdLacks } from '../src/engine/psd/adjustment-blocks.ts';
import { onWhite } from '../src/engine/psd/compare.ts';
import { readProfile, srgbProfile } from '../src/engine/psd/icc.ts';
import { psdNotes, writePsd, type PsdDrawing } from '../src/engine/psd/index.ts';
import { DIVIDER } from '../src/engine/psd/layers.ts';
import { readStructure, RESOURCE } from '../src/engine/psd/read.ts';
import { Rng } from '../src/engine/rng.ts';
import { placed } from '../src/engine/stack-draft.ts';
import { renderStack } from '../src/engine/stack-renderer.ts';
import { liveSource } from '../src/engine/stack-source.ts';
import { BLEND_MODE_LABELS, type BlendMode } from '../src/engine/types.ts';
import { isPixelLayer, type AdjustmentLayer, type Layer, type LayerMask } from '../src/types.ts';
import { hexOf } from '../src/utils/colour.ts';
import { Slices } from '../src/utils/slices.ts';
import { installStreams, makeAdjustment, makeCanvas, makeGroup, makeLayer, readBlob } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { opened, openedFlat, type Opened } from './psd-opened.ts';
import { textOf } from './stack-text.ts';

// PSDs as they are written here: read again by our own reader, and by the
// library that most web pages read theirs with, `ag-psd`.

const W = 24, H = 16, MODES = Object.keys(BLEND_MODE_LABELS) as BlendMode[];

let rng = new Rng(1);
const upTo = (n: number) => Math.floor(rng.next() * n);
const within = (from: number, to: number) => from + upTo(to - from + 1);
const pick = <T,>(from: readonly T[]): T => from[upTo(from.length)];
const chance = (share: number) => rng.next() < share;

beforeEach(() => {
  installStreams();
  installPixelCanvas();
  // Never smaller than the pixels as they are, so these are what is stored.
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done, type) => done(new Blob([new Uint8Array(1 << 14)], { type })));
  rng = new Rng(1);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A layer with these pixels, of so many in a row, at a place. */
function layerOf(name: string, x: number, y: number, w: number, h: number, at: (x: number, y: number) => number[], more: Partial<Layer> = {}, width = W, height = H): Layer {
  const layer = makeLayer(width, height, { id: name, name }), image = new ImageData(Math.max(1, w), Math.max(1, h));
  for (let i = 0; i < w * h; i++) image.data.set(at(i % w, Math.floor(i / w)), i * 4);
  if (w && h) layer.canvas.getContext('2d')!.putImageData(image, x, y);
  return { ...layer, ...more } as Layer;
}
const plain = (name: string, colour: number[], more: Partial<Layer> = {}) => layerOf(name, 0, 0, W, H, () => colour, more);
/** Noise of clear, opaque and see-through pixels, in runs and without. */
function noise(name: string, more: Partial<Layer> = {}): Layer {
  const x = upTo(W), y = upTo(H), w = upTo(W - x + 1), h = upTo(H - y + 1);
  let colour = [0, 0, 0, 0];
  return layerOf(name, x, y, w, h, () => {
    if (chance(0.4)) colour = [upTo(256), upTo(256), upTo(256), pick([0, 255, 255, upTo(256)])];
    return colour;
  }, more);
}
const covering = (rest: Partial<LayerMask> = {}): LayerMask => {
  const outside = pick([0, 255] as const), bytes = new Uint8Array(W * H).fill(outside), x = upTo(W), y = upTo(H);
  for (let i = 0; i < W * H; i++) if (i % W >= x && i >= y * W && chance(0.7)) bytes[i] = pick([0, 255, upTo(256)]);
  return { mask: greyMask(bytes, W, H), outside, enabled: chance(0.8), linked: chance(0.7), ...rest };
};

const curve = (): Curve => Array.from({ length: within(2, 14) }, () => upTo(256)).filter((v, i, all) => all.indexOf(v) === i).sort((a, b) => a - b).map(v => [v, upTo(256)] as const);
const range = () => ({ black: upTo(120), gamma: within(10, 999) / 100, white: within(130, 255), outBlack: upTo(256), outWhite: upTo(256) });
const triple = () => [within(-100, 100), within(-100, 100), within(-100, 100)];
/** Settings of each kind, as anyone could have made them. */
const SETTINGS: Record<string, () => unknown> = {
  'brightness-contrast': () => ({ brightness: within(-100, 100), contrast: within(-100, 100) }),
  levels: () => ({ rgb: range(), ...(chance(0.5) ? { red: range(), blue: range() } : {}) }),
  curves: () => ({ rgb: curve(), ...(chance(0.5) ? { green: curve() } : {}) }),
  'hue-saturation': () => ({
    hue: within(-180, 180), saturation: within(-100, 100), lightness: within(-100, 100), colorize: chance(0.4), lightnessFirst: true,
    tint: { hue: within(0, 359), saturation: within(0, 100), lightness: within(-100, 100) },
  }),
  'color-balance': () => ({ shadows: triple(), midtones: triple(), highlights: triple(), keepBrightness: chance(0.5) }),
  invert: () => ({}),
  posterize: () => ({ levels: within(2, 255) }),
  threshold: () => ({ level: within(1, 255) }),
  'gradient-map': () => ({
    stops: Array.from({ length: within(2, 9) }, () => ({ at: upTo(4097) / 4096, colour: hexOf(upTo(256), upTo(256), upTo(256)), alpha: 1 })), reverse: chance(0.4),
  }),
  noise: () => ({ amount: within(0, 100), colour: chance(0.5) }),
  blur: () => ({ radius: pick([0.5, 2, 9]), keepOutline: chance(0.4) }),
  sharpen: () => ({ amount: within(1, 300), radius: pick([0.5, 2]) }),
  pixelate: () => ({ size: pick([2, 3, 8]), keepOutline: chance(0.4) }),
};
/** Those that a PSD has as layers. */
const LAYERS = [...ADJUSTMENTS.keys()].filter(type => !psdLacks(type)), FILTERS = [...ADJUSTMENTS.keys()].filter(psdLacks);
function adjustment(type = pick(LAYERS)): Adjustment {
  return { type, settings: ADJUSTMENTS.get(type)!.normalize(SETTINGS[type]()) } as Adjustment;
}

/** Layers of every kind in groups, clipped and masked; groups clipped too where `clipsGroups`, and with filters where `hasFilters`. */
function anyStack(clipsGroups: boolean, hasFilters = false): Layer[] {
  const layers: Layer[] = [];
  const add = (parent: string | undefined, depth: number) => {
    for (let i = 0, count = within(depth ? 0 : 2, 3); i < count; i++) {
      const id = parent === undefined ? `${i}` : `${parent}.${i}`, kind = pick([...(depth < 3 ? ['pixels', 'pixels', 'group', 'adjustment'] : ['pixels']), ...(hasFilters ? ['filter', 'filter'] : [])]);
      const rest = {
        name: `${pick(['Ink', 'Πόλη', '影', 'Été'])} ${id}`, ...(parent === undefined ? {} : { parent }), visible: chance(0.85), opacity: pick([1, 1, upTo(101) / 100]),
        blendMode: pick(['normal', 'normal', ...MODES] as const), ...(chance(0.35) ? { mask: covering() } : {}), ...(chance(kind === 'filter' ? 0.7 : 0.35) && (clipsGroups || kind !== 'group') ? { clipped: true } : {}),
      };
      if (kind === 'group') {
        add(id, depth + 1);
        layers.push(makeGroup(id, { ...rest, ...(chance(0.3) ? { closed: true } : {}), blendMode: pick(['pass-through', rest.blendMode]) }));
      } else {
        layers.push(kind === 'pixels' ? { ...noise(id, { ...rest, alphaLocked: chance(0.3) }), id } as Layer : makeAdjustment(id, adjustment(kind === 'filter' ? pick(FILTERS) : undefined), rest));
      }
    }
  };
  add(undefined, 0);
  return layers;
}

const written = async (layers: readonly Layer[], more: Partial<PsdDrawing> = {}): Promise<Blob> => (await writePsd({ width: W, height: H, layers, ...more }))!;
const structure = async (file: Blob) => readStructure(file, new Slices());
const bytesOf = async (file: Blob) => new Uint8Array(await readBlob(file));

/** The picture of a stack, see-through. */
function picture(layers: readonly Layer[], width = W, height = H): ImageData {
  const canvas = makeCanvas(width, height), ctx = canvas.getContext('2d')!;
  for (let y = 0; y < height; y += 512) for (let x = 0; x < width; x += 512) {
    renderStack(ctx, stackTree(layers), { x, y, w: Math.min(512, width - x), h: Math.min(512, height - y) }, liveSource(width, height, null, layers));
  }
  return ctx.getImageData(0, 0, width, height);
}
/** How far two pictures are apart: colours weighed by how opaque they are, and that itself. */
function apart(a: ImageData, b: ImageData): number {
  let most = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    const [own, other] = [a.data[i + 3], b.data[i + 3]];
    most = Math.max(most, Math.abs(own - other));
    for (let c = i; c < i + 3; c++) most = Math.max(most, Math.abs(a.data[c] * own - b.data[c] * other) / 255);
  }
  return most;
}
const pixels = (layer: Layer): ImageData => {
  if (!isPixelLayer(layer)) throw new Error(`${layer.name} has no pixels`);
  return layer.canvas.getContext('2d')!.getImageData(0, 0, layer.canvas.width, layer.canvas.height);
};
/** Its pixels but for the colour of those that don't show. */
const seen = (layer: Layer) => pixels(layer).data.map((v, i, all) => (all[i | 3] ? v : 0));

/** That a file has these layers, all of them, as they are. */
function expectSame(file: Opened, layers: readonly Layer[]) {
  expect(textOf(file.layers, 'name')).toBe(textOf(layers, 'name'));
  for (const layer of layers) {
    const read = file.layer(layer.name), what = layer.name;
    // One that something is clipped to isn't passed through, whatever it is set to.
    const mode = layer.blendMode === 'pass-through' && !passesThrough(itemOf(layers, layer.id)!) ? 'normal' : layer.blendMode;
    expect([read.kind, read.visible, read.opacity, read.blendMode], what).toEqual([layer.kind, layer.visible, layer.opacity, mode]);
    if (layer.kind === 'group') expect(!!(read as typeof layer).closed, what).toBe(!!layer.closed);
    if (layer.kind === 'adjustment') expect((read as typeof layer).adjustment, what).toEqual(layer.adjustment);
    if (isPixelLayer(layer)) {
      expect((read as typeof layer).alphaLocked, what).toBe(layer.alphaLocked);
      expect(seen(read), what).toEqual(seen(layer));
    }
    expect(!!read.mask, what).toBe(!!layer.mask);
    if (!layer.mask) continue;
    const { mask, ...rest } = layer.mask, { mask: own, ...others } = read.mask!;
    expect(others, what).toEqual(rest);
    expect(own.read(0, 0, W, H), what).toEqual(mask.read(0, 0, W, H));
  }
}

/** How the layers stand by what `ag-psd` says, in the form of `textOf`. */
const textByAgPsd = (layers: readonly AgLayer[]): string => layers.map(layer => (
  (layer.clipping ? '+' : ' ') + layer.name + (layer.children ? `[${textByAgPsd(layer.children)}]` : ''))).join('').trim();
/** Pixels at a place of a page, without the colour of those that don't show. */
function onPage({ data, width, height }: { data: ArrayLike<number>; width: number; height: number }, left: number, top: number): Uint8ClampedArray {
  const page = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < width * height; i++) if (data[i * 4 + 3]) for (let c = 0; c < 4; c++) page[((Math.floor(i / width) + top) * W + i % width + left) * 4 + c] = data[i * 4 + c];
  return page;
}

describe('packed rows', () => {
  it('hold what was packed, whatever that is, and take no more than was said', () => {
    for (let n = 0; n < 400; n++) {
      const length = within(1, 400), row = new Uint8Array(length);
      for (let i = 0; i < length;) {
        const run = pick([1, 1, 2, 3, 130, 127, 128, 129]), v = upTo(256);
        for (let k = 0; k < run && i < length; k++) row[i++] = v;
      }
      const out = new Uint8Array(mostPacked(length) + 3), end = packRow(row, length, out, 3);
      expect(end - 3).toBeLessThanOrEqual(mostPacked(length));
      const back = new Uint8Array(length);
      unpackRow(out.subarray(3, end), back);
      expect(back).toEqual(row);
    }
  });

  it('hold a run of any length', () => {
    for (const length of [1, 2, 3, 127, 128, 129, 130, 256, 257, 1000]) {
      const out = new Uint8Array(mostPacked(length)), end = packRun(9, length, out, 0), back = new Uint8Array(length);
      unpackRow(out.subarray(0, end), back);
      expect([...new Set(back)]).toEqual([9]);
    }
    expect(packRun(9, 0, new Uint8Array(4), 0)).toBe(0);
  });
});

describe('a PSD that Ketchup writes', () => {
  // (In parts with a seed each, since every stack takes a while.)
  it.each([1, 2, 3, 4, 5, 6])('has the layers of any drawing as they are (%i)', async seed => {
    rng = new Rng(seed);
    for (let n = 0; n < 8; n++) {
      const layers = anyStack(false), file = await opened(await written(layers));
      expectSame(file, layers);
      expect(apart(picture(file.layers), picture(layers))).toBeLessThanOrEqual(2);
      expect(file.result.matches).not.toBe(false);
    }
  });

  it.each([1, 2, 3, 4])('is the same drawing to look at with groups clipped too, which no file has (%i)', async seed => {
    rng = new Rng(seed);
    for (let n = 0; n < 12; n++) {
      const layers = anyStack(true), blob = await written(layers), file = await opened(blob);
      expect(apart(picture(file.layers), picture(layers))).toBeLessThanOrEqual(2);
      const records = (await structure(blob)).records;
      expect(records.filter(({ clipped, blocks }) => clipped && blocks.has('lsct'))).toEqual([]);
    }
  });

  it.each([1, 2, 3])('shows every filter that shows in its picture, and has it in its layers or names it (%i)', async seed => {
    rng = new Rng(seed);
    /** Those that are in the picture of a clipped group. */
    let worked = 0;
    for (let n = 0; n < 40; n++) {
      const layers = [noise('Paper'), ...anyStack(true, true)], blob = await written(layers), file = await opened(blob), notes = psdNotes(layers).filter(note => note.includes('filter')).join(' ');
      expect(apart(pixels((await openedFlat(blob)).layers[0]), picture(layers))).toBeLessThanOrEqual(1);
      const isNamed = (layer: Layer) => isFilter(layer) && notes.includes(`“${layer.name}”`);
      // Clipped are those that are, and passed through the groups that were, whatever goes.
      const as = layers.map(layer => (
        layer.kind === 'group' && !passesThrough(itemOf(layers, layer.id)!) && layer.blendMode === 'pass-through' ? { ...layer, blendMode: 'normal' as const } : layer
      )).map(layer => placed(layer, layer.parent, baseOf(layers, layer.id) !== null)).filter(layer => !isNamed(layer));
      expect(apart(picture(file.layers), picture(as))).toBeLessThanOrEqual(2);
      worked += as.filter(layer => isFilter(layer) && isShown(layers, layer.id)).length;
    }
    expect(worked).toBeGreaterThan(0);
  });

  it.each([1, 2, 3])('is that to another reader too (%i)', async seed => {
    rng = new Rng(seed);
    for (let n = 0; n < 8; n++) {
      const layers = anyStack(false), blob = await written(layers), psd = readWithAgPsd(await readBlob(blob), { useImageData: true, skipThumbnail: true });
      expect(textByAgPsd(psd.children!)).toBe(textOf(layers, 'name'));
      const all = new Map(layers.map(layer => [layer.name, layer]));
      const check = (theirs: readonly AgLayer[]) => {
        for (const read of theirs) {
          const layer = all.get(read.name!)!, what = read.name;
          expect([!read.hidden, Math.round(read.opacity! * 100)], what).toEqual([layer.visible, Math.round(layer.opacity * 100)]);
          if (layer.kind !== 'group' || passesThrough(itemOf(layers, layer.id)!)) expect(read.blendMode, what).toBe(layer.blendMode.replace('-', ' ').replace('color-', 'color '));
          if (layer.kind === 'group') expect(read.opened, what).toBe(!layer.closed);
          if (layer.kind === 'adjustment') expect(read.adjustment?.type, what).toBe(layer.adjustment.type.replace('-', '/').replace('brightness/contrast', 'levels').replace('color/balance', 'color balance').replace('gradient/map', 'gradient map'));
          if (isPixelLayer(layer)) {
            expect(!!read.transparencyProtected, what).toBe(layer.alphaLocked);
            expect(read.imageData ? onPage(read.imageData, read.left!, read.top!) : new ImageData(W, H).data, what).toEqual(seen(layer));
          }
          expect(!!read.mask, what).toBe(!!layer.mask);
          if (layer.mask) {
            const { mask, outside, enabled, linked } = layer.mask, { left = 0, top = 0, right = 0, bottom = 0, imageData } = read.mask!;
            expect([read.mask!.defaultColor, !read.mask!.disabled, !!read.mask!.positionRelativeToLayer], what).toEqual([outside, enabled, !linked]);
            const coverage = Uint8Array.from({ length: W * H }, (_, i) => {
              const x = i % W - left, y = Math.floor(i / W) - top;
              return imageData && x >= 0 && y >= 0 && x < right - left && y < bottom - top ? imageData.data[(y * (right - left) + x) * 4] : outside;
            });
            expect(coverage, what).toEqual(mask.read(0, 0, W, H));
          }
          check(read.children ?? []);
        }
      };
      check(psd.children!);
      // Its own picture is what an export shows: on white, and with the see-through one beside it.
      const shown = picture(layers), { data } = psd.imageData!, theirs = new ImageData(new Uint8ClampedArray(data), W, H);
      expect(apart(theirs, shown)).toBeLessThanOrEqual(1);
      expect(apart(onWhite(theirs), onWhite(shown))).toBeLessThanOrEqual(1);
      expect(apart(pixels((await openedFlat(blob)).layers[0]), shown)).toBeLessThanOrEqual(1);
    }
  });

  it("gives a group's mode in both places where one stands, and only in the group's own that it is passed through", async () => {
    const inside = (id: string) => ({ ...plain(id, [1, 2, 3, 255]), parent: id[0] });
    const layers = [
      inside('m1'), makeGroup('m', { blendMode: 'multiply' }), inside('n1'), makeGroup('n', { blendMode: 'normal' }), inside('p1'), makeGroup('p'),
      inside('c1'), makeGroup('c'), plain('on it', [9, 9, 9, 255], { clipped: true }), inside('h1'), makeGroup('h', { closed: true }), plain('off', [9, 9, 9, 255], { clipped: true, visible: false }),
    ];
    const { records } = await structure(await written(layers)), text = (bytes: Uint8Array) => String.fromCharCode(...bytes);
    const dividers = records.flatMap(({ name, mode, blocks }) => {
      const block = blocks.get('lsct');
      return block ? [[name, new DataView(block.buffer, block.byteOffset).getUint32(0), mode, ...(block.length > 4 ? [text(block.subarray(4, 12))] : [])]] : [];
    });
    expect(dividers.filter(([, kind]) => kind !== DIVIDER.end)).toEqual([
      ['m', 1, 'mul ', '8BIMmul '], ['n', 1, 'norm', '8BIMnorm'], ['p', 1, 'norm', '8BIMpass'],
      // Something shown is clipped to the one, and something hidden to the other.
      ['c', 1, 'norm', '8BIMnorm'], ['h', 2, 'norm', '8BIMpass'],
    ]);
    expect(dividers.filter(([, kind]) => kind === DIVIDER.end)).toEqual(Array(5).fill(['</Layer group>', 3, 'norm']));
  });

  it('keeps an adjustment that only Photoshop has byte for byte, and leaves out what nothing is known of', async () => {
    const block = Uint8Array.from({ length: 300 }, (_, i) => i * 7), settings = { block: btoa(String.fromCharCode(...block)) };
    const layers = [
      plain('Paper', [200, 100, 50, 255]), makeAdjustment('Vibrance', { type: 'psd:vibA', settings }), makeAdjustment('From the future', { type: 'sepia', settings: {} }),
      makeAdjustment('Not one', { type: 'psd:lfx2', settings }), makeAdjustment('Damaged', { type: 'psd:vibA', settings: { block: '%' } }), plain('Ink', [0, 0, 0, 90]),
    ];
    const blob = await written(layers), file = await opened(blob), { records } = await structure(blob);
    expect(file.stack).toBe('Paper Vibrance Ink');
    expect(records[1].blocks.get('vibA')).toEqual(block);
    expect((file.layer('Vibrance') as AdjustmentLayer).adjustment).toEqual({ type: 'psd:vibA', settings });
  });

  it('has brightness and contrast as levels, and as those numbers again while the levels are what came of them', async () => {
    const layers = [plain('Paper', [200, 100, 50, 255]), makeAdjustment('Bright', { type: 'brightness-contrast', settings: { brightness: -20, contrast: 35 } })];
    const blob = await written(layers), bytes = await bytesOf(blob), { records } = await structure(blob);
    expect((await opened(blob)).layer('Bright')).toMatchObject({ adjustment: { type: 'brightness-contrast', settings: { brightness: -20, contrast: 35 } } });
    expect([...records[1].blocks.keys()]).toEqual(expect.arrayContaining(['levl', 'CgEd']));
    // Another program that makes the black 9 and leaves the name as it is.
    const at = String.fromCharCode(...bytes).indexOf('8BIMlevl') + 12;
    bytes.set([0, 9], at + 2);
    expect((await opened(new Blob([bytes]))).layer('Bright')).toMatchObject({ adjustment: { type: 'levels', settings: { rgb: { black: 9 } } } });
  });

  it('names layers in any script, as long as Photoshop lets them be', async () => {
    const names = ['Ωμέγα', '日本の絵', 'Zoë’s “Ñandú” Åß', 'Smile 😀🎨', 'a'.repeat(300), `${'b'.repeat(254)}😀`, ''];
    const layers = names.map((name, i) => ({ ...plain(name, [i, i, i, 255]), id: `${i}` })), blob = await written(layers), file = await opened(blob);
    const wanted = [...names.slice(0, 4), 'a'.repeat(255), 'b'.repeat(254)];
    expect(file.layers.slice(0, 6).map(({ name }) => name)).toEqual(wanted);
    const psd = readWithAgPsd(await readBlob(blob), { useImageData: true, skipThumbnail: true });
    expect(psd.children!.map(({ name }) => name)).toEqual([...wanted, '']);
    // For programs that don't read the other: what Macs had letters for.
    const bytes = await bytesOf(blob), short = (name: number[]) => String.fromCharCode(...bytes).includes(String.fromCharCode(name.length, ...name));
    expect(short([63, 63, 63, 63])).toBe(true);
    expect(short([...'Zo'].map(c => c.charCodeAt(0)).concat(0x91, 0xd5, 0x73, 0x20, 0xd2, 0x84))).toBe(false);
    expect(String.fromCharCode(...bytes)).toContain('Zo\x91\xd5s \xd2\x84and\x9c\xd3 \x81\xa7');
  });

  it('has empty layers, empty groups and blank pages', async () => {
    const empty = (name: string, more: Partial<Layer> = {}) => layerOf(name, 0, 0, 0, 0, () => [], more);
    const layers = [empty('Blank'), makeGroup('Nothing'), empty('In'), makeGroup('Out'), empty('Masked', { mask: covering({ mask: Mask.tiles(W, H, [0]), outside: 0 }) })];
    layers[2] = { ...layers[2], parent: 'Out' } as Layer;
    const blob = await written(layers), file = await opened(blob);
    expectSame(file, layers);
    expect(pixels((await openedFlat(blob)).layers[0]).data.every(v => v === 0)).toBe(true);
    const { header, records, saysSeeThrough } = await structure(blob);
    expect([header.channels, saysSeeThrough, records.length]).toEqual([4, true, 7]);
    expect(records[0]).toMatchObject({ left: 0, top: 0, right: 0, bottom: 0 });
    const alone = await opened(await written([empty('Only')]));
    expect([alone.stack, alone.width, alone.height]).toEqual(['Only', W, H]);
  });

  it('takes no more of the page than there is something on, and three channels where nothing shows through', async () => {
    const paper = plain('Paper', [250, 250, 250, 255]), spot = layerOf('Spot', 5, 3, 7, 4, (x, y) => [x * 30, y * 50, 9, x === 6 && y === 3 ? 0 : 200]);
    const { header, records, saysSeeThrough } = await structure(await written([paper, spot]));
    expect([header, saysSeeThrough]).toEqual([{ isLarge: false, channels: 3, width: W, height: H, depth: 8, mode: 'rgb' }, false]);
    expect(records[1]).toMatchObject({ left: 5, top: 3, right: 12, bottom: 7 });
    // Beside a mask that stays where it is when the layer is moved it begins at the corner.
    const unlinked = await structure(await written([paper, { ...spot, mask: covering({ linked: false }) } as Layer]));
    expect(unlinked.records[1]).toMatchObject({ left: 0, top: 0, right: 12, bottom: 7 });
  });

  it('puts what is read in parts together again, whatever is on each', async () => {
    const [width, height] = [700, 1100], dots = (name: string, places: readonly [number, number, number, number][], more: Partial<Layer> = {}): Layer => {
      const layer = makeLayer(width, height, { id: name, name });
      for (const [x, y, w, h] of places) {
        const image = new ImageData(w, h);
        for (let i = 0; i < w * h; i++) image.data.set([i * 7, i >> 3, 200, 255 - i % 3 * 80], i * 4);
        layer.canvas.getContext('2d')!.putImageData(image, x, y);
      }
      return { ...layer, ...more } as Layer;
    };
    const bytes = new Uint8Array(width * height), mask: LayerMask = { mask: greyMask(bytes.map((_, i) => (i % width > 300 && i > 200 * width ? i % 251 : 0)), width, height), outside: 0, enabled: true, linked: false };
    const layers = [
      dots('First and last', [[600, 10, 60, 5], [20, 1000, 9, 30]]), dots('In the middle', [[300, 500, 40, 3]]), dots('All over', [[0, 373, 700, 3], [100, 747, 2, 2]], { mask }), dots('Below', [[699, 1099, 1, 1]]),
    ];
    const blob = await written(layers, { width, height }), file = await opened(blob);
    // (There are millions of them, which would take `toEqual` many seconds.)
    const areSame = (a: Uint8ClampedArray | Uint8Array, b: ArrayLike<number>) => a.length === b.length && a.every((v, i) => v === b[i]);
    for (const layer of layers) expect(areSame(seen(file.layer(layer.name)), seen(layer)), layer.name).toBe(true);
    expect(areSame(file.mask('All over').read(0, 0, width, height), mask.mask.read(0, 0, width, height))).toBe(true);
    expect((await structure(blob)).records.map(({ left, top, right, bottom }) => [left, top, right, bottom])).toEqual([[20, 10, 660, 1030], [300, 500, 340, 503], [0, 0, 700, 749], [699, 1099, 700, 1100]]);
    expect(apart(pixels((await openedFlat(blob)).layers[0]), picture(layers, width, height))).toBeLessThanOrEqual(1);
  });

  it('has what is live on a layer, as it will be', async () => {
    const paper = plain('Paper', [250, 250, 250, 255]), ink = layerOf('Ink', 2, 2, 4, 4, () => [200, 0, 0, 255], { opacity: 0.5 });
    const live = { of: (layer: Layer) => (layer.id !== 'Ink' ? null : { pixels: {
      key: 'moved', region: null, draw: (ctx: CanvasRenderingContext2D) => { ctx.fillStyle = '#0000c8'; ctx.fillRect(10, 8, 3, 2); },
    } }) };
    const file = await opened(await written([paper, ink], { live }));
    expect([file.pixel('Ink', 3, 3), file.pixel('Ink', 10, 8), file.pixel('Ink', 13, 8)]).toEqual([[200, 0, 0, 255], [0, 0, 200, 255], [0, 0, 0, 0]]);
    expect(file.layer('Ink').opacity).toBeCloseTo(0.5);
    expect(file.shown(11, 9)[2]).toBe(225);
    expect(file.result.matches).toBe(true);
  });

  it('says that it is in sRGB, at 72 pixels per inch, and shows a small picture', async () => {
    const size = { width: 400, height: 100 }, layer = layerOf('Red', 0, 0, 400, 100, () => [200, 0, 0, 255], {}, 400, 100);
    let small: ImageData | undefined;
    vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementation(function (this: HTMLCanvasElement, done, type, quality) {
      if (type === 'image/jpeg') small = this.getContext('2d')!.getImageData(0, 0, this.width, this.height);
      done(new Blob([new Uint8Array(77).fill(quality! * 10)], { type }));
    });
    const blob = await written([layer], size), { resources } = await structure(blob);
    expect([small!.width, small!.height, ...small!.data.slice(0, 4)]).toEqual([160, 40, 200, 0, 0, 255]);
    expect(readProfile(resources.get(RESOURCE.icc)!)).toBe('srgb');
    expect([...resources.get(RESOURCE.resolution)!.subarray(0, 6)]).toEqual([0, 72, 0, 0, 0, 1]);
    const psd = readWithAgPsd(await readBlob(blob), { useImageData: true, useRawThumbnail: true });
    expect(psd.imageResources).toMatchObject({ thumbnailRaw: { width: 160, height: 40 }, resolutionInfo: { horizontalResolution: 72, horizontalResolutionUnit: 'PPI' } });
    expect(psd.imageResources!.thumbnailRaw!.data).toHaveLength(77);
    // Where the browser makes no JPEG there is none.
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementation(done => done(null));
    expect((await structure(await written([layer], size))).resources.has(RESOURCE.thumbnail)).toBe(false);
  });

  it('is of what sRGB is to others', () => {
    const profile = srgbProfile();
    expect(readProfile(profile)).toBe('srgb');
    expect(new DataView(profile.buffer).getUint32(0)).toBe(profile.length);
  });
});

describe('writing', () => {
  const some = () => [plain('Paper', [250, 250, 250, 255]), plain('Ink', [0, 0, 0, 90])];

  it('says how far it is, and stops when it is called off', async () => {
    const steps: number[] = [], stop = new AbortController();
    await writePsd({ width: W, height: H, layers: some() }, { onProgress: (done, total) => steps.push(done / total) });
    expect(steps.at(-1)).toBe(1);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
    const writing = writePsd({ width: W, height: H, layers: some() }, { signal: stop.signal, onProgress: () => stop.abort() });
    await expect(writing).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('gives nothing of a drawing that was changed before all was read', async () => {
    let left = 2;
    expect(await writePsd({ width: W, height: H, layers: some(), isCurrent: () => left-- > 0 })).toBeNull();
  });

  it('refuses what would be larger than the format holds', async () => {
    // As if every row took as much as it can say.
    const layers = Array.from({ length: 40 }, (_, i) => ({ ...plain('Paper', [250, 250, 250, 255]), id: `${i}` }));
    const slice = Uint8Array.prototype.slice;
    vi.spyOn(Uint8Array.prototype, 'slice').mockImplementation(function (this: Uint8Array, ...args) {
      const made = slice.apply(this, args);
      return Object.defineProperty(made, 'length', { value: 20_000_000 });
    });
    await expect(writePsd({ width: W, height: H, layers })).rejects.toThrow('This drawing is too large for a PSD.');
  });
});
