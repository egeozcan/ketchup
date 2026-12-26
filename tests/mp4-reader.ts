// Reads what an MP4 says of itself, as far as the tests ask, straight from the
// format's definition (ISO/IEC 14496-12) and without anything of the writer's.

const CONTAINERS = ['moov', 'trak', 'edts', 'mdia', 'minf', 'dinf', 'stbl'];

export interface Box { type: string; start: number; end: number; body: number; children: Box[] }

export function boxesOf(view: DataView, start = 0, end = view.byteLength): Box[] {
  const boxes: Box[] = [];
  for (let at = start; at < end;) {
    const type = String.fromCharCode(...new Uint8Array(view.buffer, view.byteOffset + at + 4, 4)), size = view.getUint32(at);
    const isLarge = size === 1, length = isLarge ? Number(view.getBigUint64(at + 8)) : size, body = at + (isLarge ? 16 : 8);
    if (length < body - at || (at + length > end && type !== 'mdat')) throw new Error(`${type} at ${at} is ${length} long`);
    boxes.push({ type, start: at, end: at + length, body, children: CONTAINERS.includes(type) ? boxesOf(view, body, at + length) : [] });
    at += length;
  }
  return boxes;
}

export function readMp4(file: Uint8Array) {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength), top = boxesOf(view);
  const find = (path: string): Box | undefined => {
    let boxes = top, box: Box | undefined;
    for (const type of path.split('/')) {
      box = boxes.find(b => b.type === type);
      boxes = box?.children ?? [];
    }
    return box;
  };
  const text = (at: number, length: number) => String.fromCharCode(...file.subarray(at, at + length));
  const table = (type: string, size = 4): number[][] => {
    const box = find(`moov/trak/mdia/minf/stbl/${type}`)!, at = box.body + 4, n = view.getUint32(at);
    if (at + 4 + n * size !== box.end) throw new Error(`${type} has ${n} entries in ${box.end - at - 4} bytes`);
    return Array.from({ length: n }, (_, i) => Array.from({ length: size / 4 }, (_, k) => view.getUint32(at + 4 + i * size + 4 * k)));
  };
  const each = (type: string) => table(type, 8).flatMap(([count, value]) => Array<number>(count).fill(value));

  const mdhd = find('moov/trak/mdia/mdhd')!, tkhd = find('moov/trak/tkhd')!, stsz = find('moov/trak/mdia/minf/stbl/stsz')!, stsd = find('moov/trak/mdia/minf/stbl/stsd')!;
  const timescale = view.getUint32(mdhd.body + 12), sizes = Array.from({ length: view.getUint32(stsz.body + 8) }, (_, i) => view.getUint32(stsz.body + 12 + 4 * i));
  if (stsz.body + 12 + 4 * sizes.length !== stsz.end) throw new Error('stsz has another length');
  const isLarge = !find('moov/trak/mdia/minf/stbl/stco');
  const chunks = isLarge ? table('co64', 8).map(([high, low]) => high * 2 ** 32 + low) : table('stco').map(([offset]) => offset);
  // Where each sample is: `stsc` says from which chunk on how many lie in each.
  const runs = table('stsc', 12), offsets: number[] = [];
  chunks.forEach((chunk, i) => {
    const [, together] = runs.filter(([first]) => first <= i + 1).pop()!;
    for (let k = 0, at = chunk; k < together; k++) {
      offsets.push(at);
      at += sizes[offsets.length - 1];
    }
  });
  const lasts = each('stts'), later = find('moov/trak/mdia/minf/stbl/ctts') ? each('ctts') : lasts.map(() => 0);
  const elst = find('moov/trak/edts/elst'), begins = elst ? view.getUint32(elst.body + 12) : 0;
  let decoded = 0;
  const samples = sizes.map((size, i) => {
    const shown = decoded + later[i] - begins;
    if (later[i] < 0 || decoded > decoded + later[i]) throw new Error('A sample is shown before it is decoded');
    decoded += lasts[i];
    return { offset: offsets[i], size, at: shown / timescale };
  });
  if (offsets.length !== sizes.length || lasts.length !== sizes.length || later.length !== sizes.length) throw new Error('The tables disagree on how many samples there are');

  // The one description of the samples, and the boxes in it.
  const entry = stsd.body + 8, inEntry = boxesOf(view, entry + 86, entry + view.getUint32(entry)), configOf = (type: string) => {
    const box = inEntry.find(b => b.type === type);
    return box && [...file.subarray(box.body, box.end)];
  };
  const mdat = top.find(b => b.type === 'mdat')!;
  return {
    top: top.map(b => b.type), isLarge, samples, mdat: { from: mdat.body, to: mdat.end },
    /** In seconds. */
    lengths: { movie: view.getUint32(find('moov/mvhd')!.body + 16) / view.getUint32(find('moov/mvhd')!.body + 12), track: view.getUint32(tkhd.body + 20) / view.getUint32(find('moov/mvhd')!.body + 12), media: view.getUint32(mdhd.body + 16) / timescale },
    size: [view.getUint32(tkhd.end - 8) / 65536, view.getUint32(tkhd.end - 4) / 65536], codedSize: [view.getUint16(entry + 32), view.getUint16(entry + 34)],
    codec: text(entry + 4, 4), brands: text(top[0].body, 4) + text(top[0].body + 8, top[0].end - top[0].body - 8),
    avcC: configOf('avcC'), vpcC: configOf('vpcC'), colr: configOf('colr'),
    keys: table('stss').map(([n]) => n - 1), isEdited: !!elst,
  };
}
