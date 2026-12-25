import { afterEach, describe, expect, it, vi } from 'vitest';
import { MASK_TILE_BYTES, Mask } from '../src/engine/mask.ts';
import { combine, ellipsePoints, invert, rasterise } from '../src/engine/mask-ops.ts';
import { installStreams, readBlob } from './helpers.ts';

type Codec = typeof import('../src/utils/mask-codec.ts') & Pick<typeof import('../src/utils/canvas-helpers.ts'), 'PixelDecodeError'>;

/** A fresh copy of the modules, so that nothing is known yet of what the browser can compress or of masks encoded before. */
async function fresh(): Promise<Codec> {
  vi.resetModules();
  const { PixelDecodeError } = await import('../src/utils/canvas-helpers.ts');
  return { ...await import('../src/utils/mask-codec.ts'), PixelDecodeError };
}

const W = 900, H = 700;
/** Soft edges, an empty middle, tiles that are empty and full and some that share an array. */
const sample = () => combine(Mask.rect(W, H, { x: 10, y: 10, w: 800, h: 680 }), rasterise(W, H, ellipsePoints({ x: 300, y: 300, w: 180, h: 150 }), true), 'subtract');
const same = (a: Mask, b: Mask) => {
  const [p, q] = [a, b].map(m => m.read(0, 0, m.width, m.height));
  return a.width === b.width && a.height === b.height && p.every((v, i) => v === q[i]);
};

const HEADER = 28;
const header = async (blob: Blob) => new DataView(await readBlob(blob.slice(0, HEADER)));
/** The blob with numbers of its header replaced: magic, version, tile side, width, height, data tiles, deflated. */
async function altered(blob: Blob, numbers: Record<number, number>, body = blob.slice(HEADER)) {
  const head = await header(blob);
  for (const [i, n] of Object.entries(numbers)) head.setUint32(Number(i) * 4, n);
  return new Blob([head.buffer as ArrayBuffer, body]);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('stored masks', () => {
  it('come back exactly, with tiles that share an array still sharing it', async () => {
    installStreams();
    const { encodeMask, decodeMask } = await fresh();
    for (const mask of [sample(), invert(sample()), combine(sample(), sample(), 'subtract')]) {
      const stored = await encodeMask(mask);
      expect(stored).toMatchObject({ width: W, height: H, bytes: mask.bytes });
      expect(stored.rect).toBeUndefined();
      const back = await decodeMask(stored);
      expect(same(back, mask)).toBe(true);
      expect(back.bounds).toEqual(mask.bounds);
      expect(back.bytes).toBe(mask.bytes);
    }
    expect(sample().bytes).toBeLessThan(sample().tiles.filter(t => typeof t !== 'number').length * MASK_TILE_BYTES);
  });

  it('are small: a header, and the rest deflated', async () => {
    installStreams();
    const { encodeMask } = await fresh();
    const mask = sample(), { blob } = await encodeMask(mask);
    const head = await header(blob!);
    expect(Array.from({ length: 7 }, (_, i) => head.getUint32(i * 4))).toEqual([0x4b54434d, 1, 256, W, H, mask.bytes / MASK_TILE_BYTES, 1]);
    expect(blob!.size).toBeLessThan(6000);
  });

  it('need no blob when they are a rectangle', async () => {
    const { encodeMask, decodeMask } = await fresh();
    const rect = { x: 5, y: 250, w: 600, h: 300 };
    const stored = await encodeMask(Mask.rect(W, H, rect));
    expect(stored).toEqual({ id: expect.any(String), width: W, height: H, bytes: Mask.rect(W, H, rect).bytes, rect });
    expect(same(await decodeMask(stored), Mask.rect(W, H, rect))).toBe(true);
  });

  it('are encoded once and keep their id, also across a load', async () => {
    installStreams();
    const { encodeMask, decodeMask } = await fresh();
    const mask = sample();
    const [first, second] = await Promise.all([encodeMask(mask), encodeMask(mask)]);
    expect(second).toBe(first);
    expect((await encodeMask(sample())).id).not.toBe(first.id);
    const deflating = vi.fn();
    vi.stubGlobal('CompressionStream', deflating);
    const again = await encodeMask(await decodeMask(first));
    expect(again).toEqual(first);
    expect(again.blob).toBe(first.blob);
    expect(deflating).not.toHaveBeenCalled();
  });

  it('are tried again after a failure', async () => {
    installStreams();
    const { encodeMask } = await fresh();
    await encodeMask(sample()); // the browser is known to compress now
    const Real = CompressionStream;
    vi.stubGlobal('CompressionStream', class { constructor() { throw new Error('out of memory'); } });
    const mask = sample();
    await expect(encodeMask(mask)).rejects.toThrow('out of memory');
    vi.stubGlobal('CompressionStream', Real);
    expect((await encodeMask(mask)).blob).toBeDefined();
  });

  it('are written as they are where the browser can\'t compress', async () => {
    installStreams();
    vi.stubGlobal('CompressionStream', undefined);
    const { encodeMask, decodeMask, PixelDecodeError } = await fresh();
    const mask = sample();
    const stored = await encodeMask(mask);
    expect(stored.blob!.size).toBe(HEADER + mask.tiles.length * 4 + mask.bytes);
    expect((await header(stored.blob!)).getUint32(24)).toBe(0);
    vi.stubGlobal('DecompressionStream', undefined);
    expect(same(await decodeMask(stored), mask)).toBe(true);
    await expect(decodeMask({ ...stored, blob: stored.blob!.slice(0, -1) })).rejects.toBeInstanceOf(PixelDecodeError);
  });

  it('can be read with tiles of another size', async () => {
    installStreams();
    const { encodeMask, decodeMask } = await fresh();
    const mask = sample(), side = 100;
    const stored = await encodeMask(mask);
    // 9 × 7 tiles, each with bytes of its own.
    const table = new DataView(new ArrayBuffer(63 * 4));
    const tiles = Array.from({ length: 63 }, (_, i) => {
      table.setUint32(i * 4, 2 + i);
      return mask.read((i % 9) * side, Math.floor(i / 9) * side, side, side);
    });
    const blob = await altered(stored.blob!, { 2: side, 5: 63, 6: 0 }, new Blob([table.buffer, ...tiles] as BlobPart[]));
    const back = await decodeMask({ ...stored, blob });
    expect(same(back, mask)).toBe(true);
    expect(back.tiles.filter(t => typeof t === 'number').length).toBe(mask.tiles.filter(t => typeof t === 'number').length);
  });

  it('can have tiles as large as the mask, but none larger', async () => {
    installStreams();
    const { encodeMask, decodeMask, PixelDecodeError } = await fresh();
    const mask = rasterise(1024, 1024, ellipsePoints({ x: 10, y: 10, w: 1000, h: 900 }), true), stored = await encodeMask(mask);
    const inOne = async (side: number) => altered(stored.blob!, { 2: side, 5: 1, 6: 0 }, new Blob([
      new Uint8Array([0, 0, 0, 2]), mask.read(0, 0, side, side)] as BlobPart[]));
    expect(same(await decodeMask({ ...stored, blob: await inOne(1024) }), mask)).toBe(true);
    await expect(decodeMask({ ...stored, blob: await inOne(4096) })).rejects.toBeInstanceOf(PixelDecodeError);
  });

  it('are refused when they make no sense', async () => {
    installStreams();
    const { encodeMask, decodeMask, checkMask, PixelDecodeError } = await fresh();
    const stored = await encodeMask(sample()), blob = stored.blob!;
    const broken: Record<string, Blob | undefined> = {
      'no blob': undefined,
      'an empty one': new Blob([]),
      'half a header': blob.slice(0, 20),
      'another format': await altered(blob, { 0: 0x4b544348 }),
      'a later version': await altered(blob, { 1: 2 }),
      'no tile size': await altered(blob, { 2: 0 }),
      'a tile size asking for gigabytes': await altered(blob, { 2: 1 }),
      'another width': await altered(blob, { 3: W + 1 }),
      'no height': await altered(blob, { 4: 0 }),
      'more data tiles than places': await altered(blob, { 5: 13 }),
      'fewer data tiles than are named': await altered(blob, { 5: 1 }),
      'a truncated body': blob.slice(0, blob.size - 40),
      'a body that isn\'t deflate': await altered(blob, {}, new Blob([new Uint8Array(200).fill(255)])),
      'a tile that isn\'t there': await altered(blob, { 5: 1, 6: 0 }, new Blob([new Uint8Array(12 * 4).fill(9), new Uint8Array(MASK_TILE_BYTES)])),
    };
    for (const [what, bad] of Object.entries(broken)) {
      await expect(decodeMask({ ...stored, blob: bad }), what).rejects.toBeInstanceOf(PixelDecodeError);
      await expect(checkMask({ ...stored, blob: bad }), what).rejects.toBeInstanceOf(PixelDecodeError);
    }
    for (const rect of [{ x: 0, y: 0, w: W + 1, h: 5 }, { x: -1, y: 0, w: 5, h: 5 }, { x: 0, y: 0, w: 0, h: 5 }, { x: 0.5, y: 0, w: 5, h: 5 }, { x: 0, y: 0, w: NaN, h: 5 }]) {
      await expect(decodeMask({ ...stored, rect })).rejects.toBeInstanceOf(PixelDecodeError);
      await expect(checkMask({ ...stored, rect })).rejects.toBeInstanceOf(PixelDecodeError);
    }
    await expect(decodeMask({ ...stored, width: 20000, height: 5, rect: { x: 0, y: 0, w: 1, h: 1 } })).rejects.toBeInstanceOf(PixelDecodeError);
  });

  it('can be checked without being kept, deflated or not', async () => {
    for (const deflated of [true, false]) {
      vi.unstubAllGlobals();
      if (deflated) installStreams();
      else vi.stubGlobal('CompressionStream', undefined);
      const { encodeMask, checkMask } = await fresh();
      for (const mask of [sample(), Mask.rect(W, H, { x: 5, y: 6, w: 7, h: 8 })]) await checkMask(await encodeMask(mask));
    }
  });

  it('that can\'t be read from storage fail as that, not as broken', async () => {
    installStreams();
    const { encodeMask, decodeMask } = await fresh();
    const stored = await encodeMask(sample());
    const gone = new DOMException('gone', 'NotReadableError');
    vi.spyOn(stored.blob!, 'slice').mockImplementation(() => ({ arrayBuffer: async () => { throw gone; } }) as unknown as Blob);
    await expect(decodeMask(stored)).rejects.toBe(gone);
  });
});
