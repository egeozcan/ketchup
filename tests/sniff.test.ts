import { beforeEach, describe, expect, it, vi } from 'vitest';
import { pictureSize, storedImageSize } from '../src/files/sniff.ts';
import { imageDataToBlob } from '../src/utils/canvas-helpers.ts';
import { installStreams } from './helpers.ts';
import { png } from './pictures.ts';

// A picture's size by its first bytes, for each kind that says it.

beforeEach(installStreams);

const text = (s: string) => [...s].map(c => c.charCodeAt(0));
const big = (n: number, bytes = 4) => Array.from({ length: bytes }, (_, i) => Math.floor(n / 256 ** (bytes - 1 - i)) & 255);
const little = (n: number, bytes = 4) => big(n, bytes).reverse();
const of = (...bytes: (number | number[] | Uint8Array)[]) => new Blob([Uint8Array.from(bytes.flatMap(b => (typeof b === 'number' ? [b] : [...b])))]);
const riff = (kind: string, ...data: number[][]) => of(text('RIFF'), little(100), text('WEBP'), text(kind), little(50), ...data, Array(20).fill(0));
const box = (type: string, ...inside: number[][]) => [...big(8 + inside.flat().length), ...text(type), ...inside.flat()];
const ispe = (w: number, h: number) => box('ispe', big(0), big(w), big(h));
const avif = (...props: number[][]) => of(box('ftyp', text('avif'), big(0)), box('meta', big(0), box('hdlr', big(1)), box('iprp', box('ipco', ...props), box('ipma', big(0)))), box('mdat', big(7)));
const jpeg = (...segments: number[][]) => of([0xff, 0xd8], ...segments, [0xff, 0xda, 0, 2]);
const frame = (marker: number, w: number, h: number) => [0xff, marker, ...big(17, 2), 8, ...big(h, 2), ...big(w, 2), 3, ...Array(9).fill(0)];
const segment = (marker: number, length: number) => [0xff, marker, ...big(length + 2, 2), ...Array(length).fill(0xff)];

describe('pictureSize', () => {
  it.each<[string, Blob, string, number, number]>([
    ['a PNG', png(23000, 7, null), 'png', 23000, 7],
    ['a GIF', of(text('GIF89a'), little(300, 2), little(200, 2), 0, 0, 0), 'gif', 300, 200],
    ['a WebP', riff('VP8 ', [0, 0, 0, 0x9d, 1, 0x2a], little(0x4000 | 640, 2), little(480, 2)), 'webp', 640, 480],
    ['a lossless WebP', riff('VP8L', [0x2f], little((640 - 1) | ((480 - 1) << 14))), 'webp', 640, 480],
    ['an extended WebP', riff('VP8X', [0, 0, 0, 0], little(69999, 3), little(9, 3)), 'webp', 70000, 10],
    ['a BMP', of(text('BM'), Array(12).fill(0), little(40), little(300), little(2 ** 32 - 200), Array(8).fill(0)), 'bmp', 300, 200],
    ['an old BMP', of(text('BM'), Array(12).fill(0), little(12), little(300, 2), little(200, 2), Array(8).fill(0)), 'bmp', 300, 200],
    ['a JPEG', jpeg(segment(0xe0, 14), frame(0xc0, 640, 480)), 'jpeg', 640, 480],
    ['a progressive JPEG with a table before it and padding', jpeg(segment(0xc4, 30), [0xff, 0xff, 0xff], frame(0xc2, 20000, 480)), 'jpeg', 20000, 480],
    ['a JPEG behind a camera\u2019s megabyte', jpeg(...Array.from({ length: 16 }, () => segment(0xe1, 65533)), frame(0xc1, 640, 480)), 'jpeg', 640, 480],
    ['an AVIF', avif(ispe(4000, 3000)), 'avif', 4000, 3000],
    ['an AVIF of tiles', avif(ispe(512, 512), box('pixi', big(0)), ispe(4000, 3000), ispe(300, 200)), 'avif', 4000, 3000],
  ])('knows %s', async (_what, blob, kind, width, height) => {
    expect(await pictureSize(blob)).toEqual({ kind, width, height });
  });

  it.each<[string, Blob]>([
    ['nothing', new Blob()], ['three bytes', of(text('GIF'))], ['text', new Blob(['<svg xmlns="http://www.w3.org/2000/svg"/>'])],
    ['a PNG cut short', png(5, 5, null).slice(0, 20)], ['a PNG without a side', png(0, 5, null)], ['a GIF cut short', of(text('GIF89a'))],
    ['a WebP cut short', riff('VP8X').slice(0, 28)], ['a BMP cut short', of(text('BM'), [0])],
    ['a JPEG without a frame', jpeg(segment(0xe0, 14))], ['a JPEG cut short', jpeg(frame(0xc0, 640, 480)).slice(0, 8)],
    ['a JPEG of nothing but filling', of([0xff, 0xd8, 0xff], Array(1e5).fill(0xff))],
    ['an AVIF without a size', avif()], ['an AVIF cut short', avif(ispe(4000, 3000)).slice(0, 60)],
    ['an AVIF whose box is larger than the file', of(big(1000), text('ftyp'), big(0))], ['one whose box has no size', of(big(4), text('ftyp'), big(0), big(0))],
  ])('says nothing of %s', async (_what, blob) => {
    expect(await pictureSize(blob)).toBeNull();
  });

  it('takes a box that goes to the end, or says its size in 64 bits', async () => {
    const meta = box('meta', big(0), box('iprp', box('ipco', ispe(40, 30))));
    expect(await pictureSize(of(box('ftyp', text('avif')), big(0), meta.slice(4)))).toMatchObject({ width: 40, height: 30 });
    expect(await pictureSize(of(box('ftyp', text('avif')), big(1), text('free'), big(20, 8), big(0), meta))).toMatchObject({ width: 40, height: 30 });
  });

  it('gives up on a file made to be looked through for ever', async () => {
    const slice = vi.spyOn(Blob.prototype, 'slice');
    expect(await pictureSize(of(box('ftyp'), ...Array.from({ length: 5000 }, () => box('free'))))).toBeNull();
    expect(slice.mock.calls.length).toBeLessThan(100);
    slice.mockRestore();
    // As deep as a megabyte allows.
    let deep = ispe(1, 1);
    for (let i = 0; i < 2000; i++) deep = box(i % 2 ? 'iprp' : 'ipco', deep);
    expect(await pictureSize(of(box('ftyp'), box('meta', big(0), deep)))).toBeNull();
  });
});

describe('storedImageSize', () => {
  it('knows what layers are stored as, and nothing else', async () => {
    expect(await storedImageSize(await imageDataToBlob(new ImageData(30, 20)))).toEqual({ width: 30, height: 20 });
    expect(await storedImageSize(png(30, 20))).toMatchObject({ width: 30, height: 20 });
    expect(await storedImageSize(png(16385, 20, null))).toBeNull();
    expect(await storedImageSize(of(text('GIF89a'), little(300, 2), little(200, 2), 0, 0, 0))).toBeNull();
    expect(await storedImageSize(new Blob())).toBeNull();
  });
});
