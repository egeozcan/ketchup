// The first bytes of pictures and other files, put together by hand.

export const text = (s: string) => [...s].map(c => c.charCodeAt(0));
export const big = (n: number, bytes = 4) => Array.from({ length: bytes }, (_, i) => Math.floor(n / 256 ** (bytes - 1 - i)) & 255);
export const little = (n: number, bytes = 4) => big(n, bytes).reverse();
export const of = (...bytes: (number | number[] | Uint8Array)[]) => new Blob([Uint8Array.from(bytes.flatMap(b => (typeof b === 'number' ? [b] : [...b])))]);
export const riff = (kind: string, ...data: number[][]) => of(text('RIFF'), little(100), text('WEBP'), text(kind), little(50), ...data, Array(20).fill(0));
export const box = (type: string, ...inside: number[][]) => [...big(8 + inside.flat().length), ...text(type), ...inside.flat()];
export const ispe = (w: number, h: number) => box('ispe', big(0), big(w), big(h));
export const avif = (...props: number[][]) => of(box('ftyp', text('avif'), big(0)), box('meta', big(0), box('hdlr', big(1)), box('iprp', box('ipco', ...props), box('ipma', big(0)))), box('mdat', big(7)));
export const jpeg = (...segments: number[][]) => of([0xff, 0xd8], ...segments, [0xff, 0xda, 0, 2]);
export const frame = (marker: number, w: number, h: number) => [0xff, marker, ...big(17, 2), 8, ...big(h, 2), ...big(w, 2), 3, ...Array(9).fill(0)];
export const segment = (marker: number, length: number) => [0xff, marker, ...big(length + 2, 2), ...Array(length).fill(0xff)];
