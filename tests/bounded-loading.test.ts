import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Mask } from '../src/engine/mask.ts';
import { ellipsePoints, rasterise } from '../src/engine/mask-ops.ts';
import { StorageNotFoundError } from '../src/storage/errors.ts';
import { MockBackend } from '../src/storage/testing/mock-backend.ts';
import { createBlobRef, type BlobRef, type SerializedLayer } from '../src/storage/types.ts';
import { isPixelLayer, type Layer, type PixelLayer } from '../src/types.ts';
import * as helpers from '../src/utils/canvas-helpers.ts';
import { DECODING_LIMIT, Decoding } from '../src/utils/decoding.ts';
import * as maskCodec from '../src/utils/mask-codec.ts';
import { deserializeLayers, serializeLayerFromImageData, serializeLayerMask } from '../src/utils/storage-serialization.ts';
import { covers } from './editor.ts';
import { installStreams, makeGroup } from './helpers.ts';
import { installPixelCanvas, limitCanvases } from './pixel-canvas.ts';

// How the layers of a stored project are decoded: as many at a time as there
// is room for, each image once, and with nothing left of a load that fails.

const MB = 1024 * 1024;
let backend: MockBackend;

beforeEach(async () => {
  installStreams();
  installPixelCanvas();
  backend = new MockBackend();
  await backend.init();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const record = (id: string, imageBlobRef: BlobRef, rest: Partial<SerializedLayer> = {}): SerializedLayer => (
  { id, name: id, visible: true, opacity: 1, blendMode: 'normal', alphaLocked: false, imageBlobRef, ...rest });
const pixelsOf = (layer: Layer) => {
  const { canvas } = layer as PixelLayer;
  return [...canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data];
};
const oval = (w: number, h: number) => rasterise(w, h, ellipsePoints({ x: 1, y: 1, w: w - 2, h: h - 2 }), true);

/** Has decodes wait until they are let on, and says how much is under way. */
function heldDecodes() {
  const says = { underWay: 0, most: 0, order: [] as string[] };
  let waiting: (() => void)[] = [];
  const decode = async <T>(name: string, bytes: number, result: () => T) => {
    says.order.push(name);
    says.underWay += bytes;
    says.most = Math.max(says.most, says.underWay);
    await new Promise<void>(go => { waiting.push(go); });
    says.underWay -= bytes;
    return result();
  };
  /** Lets on all there are, the last first, until none come any more. */
  const finish = async () => {
    for (await flush(); waiting.length; await flush()) {
      const now = waiting;
      waiting = [];
      for (const go of now.reverse()) go();
    }
  };
  return { says, decode, finish };
}

describe('what is decoded at a time', () => {
  it('is no more than 256 MB of images', async () => {
    const { says, decode, finish } = heldDecodes();
    const side = 4096;
    vi.spyOn(backend.blobs, 'get').mockImplementation(async ref => ({ ref }) as unknown as Blob);
    vi.spyOn(helpers, 'blobToCanvas').mockImplementation(((blob: { ref: string }) => (
      decode(blob.ref, side * side * 4, () => document.createElement('canvas')))) as never);
    const names = Array.from({ length: 11 }, (_, i) => `image ${i}`);
    const load = deserializeLayers(names.map(name => record(name, createBlobRef(name))), side, side, backend.blobs);
    await finish();
    const { layers } = await load;
    expect(says.most).toBe(DECODING_LIMIT);
    expect(says.order).toEqual(names);
    expect(layers.map(l => l.id)).toEqual(names);
  });

  it('is no more than that with masks of the largest document, and never nothing', async () => {
    const { says, decode, finish } = heldDecodes();
    const side = 16384, blocks = (side / 1024) ** 2;
    vi.spyOn(backend.blobs, 'get').mockImplementation(async ref => ({ ref }) as unknown as Blob);
    const image = vi.spyOn(helpers, 'blobToCanvas').mockImplementation((() => (
      decode('image', side * side * 4, () => document.createElement('canvas')))) as never);
    vi.spyOn(maskCodec, 'decodeMask').mockImplementation(() => decode('block', MB, () => Mask.rect(1024, 1024, { x: 0, y: 0, w: 1024, h: 1024 })));
    const mask = {
      outside: 0 as const, enabled: true, linked: true, width: side, height: side,
      blocks: Array.from({ length: blocks }, (_, i) => ({ id: `${i}`, width: 1024, height: 1024, bytes: MB, blobRef: createBlobRef(`${i}`) })),
    };
    const load = deserializeLayers([
      record('a', createBlobRef('a'), { mask: { ...mask } }), record('b', createBlobRef('b'), { mask: { ...mask } }),
    ], side, side, backend.blobs);
    await finish();
    const { layers } = await load;
    // An image of the largest document alone is over it.
    expect(image).toHaveBeenCalledTimes(2);
    expect(says.most).toBe(side * side * 4);
    expect(says.order).toHaveLength(2 + 2 * blocks);
    expect(layers.every(l => l.mask!.mask.tiles.every(t => t === 255))).toBe(true);
  });

  it('gives the same layers when each has to wait for the one before', async () => {
    const w = 300, h = 20;
    const painted = (n: number) => new ImageData(Uint8ClampedArray.from({ length: w * h * 4 }, (_, i) => (i % 4 === 3 ? 200 : (i * n) % 251)), w, h);
    const patch = async (x: number, n: number): Promise<NonNullable<SerializedLayer['patches']>[number]> => (
      { x, y: 2, width: 3, height: 3, blobRef: await backend.blobs.put(await helpers.imageDataToBlob(new ImageData(new Uint8ClampedArray(36).fill(n), 3, 3))) });
    const mask = { mask: oval(w, h), outside: 255 as const, enabled: true, linked: false };
    const records: SerializedLayer[] = [
      { ...await serializeLayerFromImageData({ id: 'a', name: 'a', visible: true, opacity: 1 }, painted(3), backend.blobs), patches: [await patch(1, 9), await patch(2, 77)] },
      { ...await serializeLayerFromImageData({ id: 'b', name: 'b', visible: true, opacity: 1 }, painted(7), backend.blobs), mask: await serializeLayerMask(mask, backend.blobs) },
    ];
    const once = await deserializeLayers(records, w, h, backend.blobs);
    // As if each were as large as all there is room for.
    const run = Decoding.prototype.run;
    vi.spyOn(Decoding.prototype, 'run').mockImplementation(function (this: Decoding, _bytes: number, decode: () => Promise<unknown>) {
      return run.call(this, DECODING_LIMIT, decode);
    } as never);
    const { layers } = await deserializeLayers(records, w, h, backend.blobs);
    expect(layers.map(pixelsOf)).toEqual(once.layers.map(pixelsOf));
    expect(pixelsOf(layers[0]).slice((2 * w + 1) * 4, (2 * w + 6) * 4)).toEqual([
      9, 9, 9, 9, ...Array(12).fill(77), ...pixelsOf(layers[0]).slice((2 * w + 5) * 4, (2 * w + 6) * 4)]);
    expect(covers(layers[1].mask!.mask)).toBe(covers(mask.mask));
  });

  it('is told of, layer by layer', async () => {
    const { imageBlobRef } = await serializeLayerFromImageData({ id: 'a', name: 'a', visible: true, opacity: 1 }, new ImageData(4, 4), backend.blobs);
    const seen: [number, number][] = [];
    await deserializeLayers([record('a', imageBlobRef), makeGroup('g') as SerializedLayer, record('c', imageBlobRef)], 4, 4, backend.blobs, {
      onProgress: (done, total) => seen.push([done, total]),
    });
    expect(seen).toEqual([[1, 3], [2, 3], [3, 3]]);
  });
});

describe('an image that several layers name', () => {
  it('is decoded once, and not laid on a canvas where nothing is on it', async () => {
    const blank = await backend.blobs.put(await helpers.imageDataToBlob(new ImageData(6, 5)));
    const get = vi.spyOn(backend.blobs, 'get'), decode = vi.spyOn(helpers, 'blobToCanvas');
    const { layers } = await deserializeLayers([record('a', blank), record('b', blank), record('c', blank)], 6, 5, backend.blobs);
    expect(get).toHaveBeenCalledTimes(1);
    expect(decode).toHaveBeenCalledTimes(1);
    const canvases = layers.filter(isPixelLayer).map(l => l.canvas);
    expect(new Set(canvases).size).toBe(3);
    for (const canvas of canvases) {
      expect([canvas.width, canvas.height]).toEqual([6, 5]);
      expect(canvas.getContext('2d')!.getImageData(0, 0, 6, 5).data.some(Boolean)).toBe(false);
    }
  });

  it('is not taken for a blank one that has a pixel, or a layer that has a patch', async () => {
    const dot = new ImageData(6, 5);
    dot.data.set([1, 2, 3, 1], (4 * 6 + 5) * 4);
    const image = await backend.blobs.put(await helpers.imageDataToBlob(dot));
    const patch = { x: 0, y: 0, width: 1, height: 1, blobRef: await backend.blobs.put(await helpers.imageDataToBlob(new ImageData(new Uint8ClampedArray([9, 9, 9, 9]), 1, 1))) };
    const { layers } = await deserializeLayers([record('a', image), record('b', image, { patches: [patch] })], 6, 5, backend.blobs);
    const patched = [...dot.data];
    patched.splice(0, 4, 9, 9, 9, 9);
    expect(layers.map(pixelsOf)).toEqual([[...dot.data], patched]);
  });

  it('touches no canvas with nothing on it', async () => {
    const put = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ putImageData: put } as never);
    await helpers.blobToCanvas(await helpers.imageDataToBlob(new ImageData(6, 5)), 6, 5);
    expect(put).not.toHaveBeenCalled();
  });
});

describe('a strict load', () => {
  const quiet = () => vi.spyOn(console, 'error').mockImplementation(() => {});
  const load = (records: SerializedLayer[], strict: boolean) => deserializeLayers(records, 40, 40, backend.blobs, { strict });
  let image: BlobRef;
  beforeEach(async () => { image = await backend.blobs.put(await helpers.imageDataToBlob(new ImageData(40, 40))); });

  it('fails for a layer without an image, which the ordinary one leaves out', async () => {
    const { imageBlobRef: _, ...rest } = record('b', image);
    expect(await load([record('a', image), rest], false)).toMatchObject({ missing: true, layers: [{ id: 'a' }] });
    await expect(load([record('a', image), rest], true)).rejects.toThrow('layer without an image');
  });

  it('fails for a lost block of a mask, which the ordinary one takes for what is outside', async () => {
    quiet();
    const stored = await serializeLayerMask({ mask: oval(40, 40), outside: 0, enabled: true, linked: true }, backend.blobs);
    await backend.blobs.delete(stored.blocks[0]!.blobRef!);
    const records = [record('a', image, { mask: stored })];
    const ordinary = await load(records, false);
    expect(ordinary.maskLost).toBe(true);
    expect(covers(ordinary.layers[0].mask!.mask)).toBe(covers(Mask.tiles(40, 40, [0])));
    await expect(load(records, true)).rejects.toBeInstanceOf(StorageNotFoundError);
  });

  it('fails for a mask of another size', async () => {
    quiet();
    const stored = await serializeLayerMask({ mask: oval(40, 30), outside: 0, enabled: true, linked: true }, backend.blobs);
    const records = [record('a', image, { mask: stored })];
    expect((await load(records, false)).maskLost).toBe(true);
    await expect(load(records, true)).rejects.toThrow('invalid layer mask');
  });
});

describe('a load that comes to nothing leaves none of its canvases', () => {
  const side = 32, bytes = side * side * 4;
  const image = async (n: number) => {
    const data = new Uint8ClampedArray(bytes).fill(200);
    data[0] = n;
    return backend.blobs.put(await helpers.imageDataToBlob(new ImageData(data, side, side)));
  };

  it('where one of them can\u2019t be decoded, once those under way have ended', async () => {
    const canvases = limitCanvases(Infinity);
    const good = await image(1), bad = await backend.blobs.put(new Blob([(await backend.blobs.get(good)).slice(0, 40)]));
    let release!: () => void;
    const get = backend.blobs.get.bind(backend.blobs);
    vi.spyOn(backend.blobs, 'get').mockImplementation(async ref => {
      if (ref === good) await new Promise<void>(resolve => { release = resolve; });
      return get(ref);
    });
    let ended = false;
    const load = deserializeLayers([record('a', good), record('b', bad), record('c', good)], side, side, backend.blobs).finally(() => { ended = true; });
    load.catch(() => undefined);
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    for (let i = 0; i < 20; i++) await new Promise(resolve => setTimeout(resolve, 0));
    expect(ended).toBe(false);
    release();
    await expect(load).rejects.toBeInstanceOf(helpers.PixelDecodeError);
    expect(canvases.taken()).toBe(0);
  });

  it('where the browser has no room for the next', async () => {
    const canvases = limitCanvases(2.5 * bytes);
    await expect(deserializeLayers([record('a', await image(1)), record('b', await image(2)), record('c', await image(3))], side, side, backend.blobs))
      .rejects.toBeInstanceOf(RangeError);
    expect(canvases.refused).toBeGreaterThan(0);
    expect(canvases.taken()).toBe(0);
  });

  it('where there is no room for all that share an image', async () => {
    const canvases = limitCanvases(2.5 * bytes), shared = await image(1);
    await expect(deserializeLayers([record('a', shared), record('b', shared), record('c', shared)], side, side, backend.blobs)).rejects.toBeInstanceOf(RangeError);
    expect(canvases.taken()).toBe(0);
  });

  it('where it is called off between two layers, and nothing more is read', async () => {
    const canvases = limitCanvases(Infinity), called = new AbortController();
    const run = Decoding.prototype.run;
    vi.spyOn(Decoding.prototype, 'run').mockImplementation(function (this: Decoding, _bytes: number, decode: () => Promise<unknown>) {
      return run.call(this, DECODING_LIMIT, decode);
    } as never);
    const records = [record('a', await image(1)), record('b', await image(2)), record('c', await image(3))];
    const get = vi.spyOn(backend.blobs, 'get');
    await expect(deserializeLayers(records, side, side, backend.blobs, {
      signal: called.signal, onProgress: () => called.abort(),
    })).rejects.toMatchObject({ name: 'AbortError' });
    expect(get.mock.calls.length).toBeLessThan(3);
    expect(canvases.taken()).toBe(0);
  });
});

describe('stored bytes', () => {
  it('are inflated in pieces, small ones where a piece would come to much', async () => {
    const sizes = async (length: number, value: (i: number) => number) => {
      const read: number[] = [], bytes = Uint8Array.from({ length }, (_, i) => value(i));
      const blob = await helpers.deflate([bytes]), slice = blob.slice.bind(blob);
      blob.slice = (...args) => {
        const part = slice(...args);
        read.push(part.size);
        return part;
      };
      const back = await helpers.inflate(blob, length);
      expect(back.every((b, i) => b === bytes[i])).toBe(true);
      expect(read.reduce((a, b) => a + b, 0)).toBe(blob.size);
      return read;
    };
    let seed = 1;
    const noise = await sizes(700_000, () => (seed = (seed * 48271) % 2147483647) & 255);
    expect(noise.length).toBeGreaterThan(2);
    expect(Math.max(...noise)).toBe(256 * 1024);
    // Nothing but zeros: a few KB that come to 16 MB.
    expect((await sizes(16 * MB, () => 0)).length).toBeGreaterThanOrEqual(4);
  });
});
