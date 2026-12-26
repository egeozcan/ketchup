// Writes videos as MP4 files (ISO/IEC 14496-12 and -15; for VP9 the VP Codec
// ISO Media File Format Binding): one track, with all that says what is where
// before the pictures themselves, so that a film can begin while it still
// loads.

/** The frames that are shown each second; the clock of the file counts 90000ths of one. */
export const FRAME_RATE = 30;
const TIMESCALE = 90_000, TICKS = TIMESCALE / FRAME_RATE;
/** How many frames lie together for whoever reads the file: those of a second. */
const FRAMES_TOGETHER = FRAME_RATE;
/** How much is collected before it is given to the browser to keep, which needn't have it in memory. */
const BLOB_BYTES = 8 * 1024 * 1024;

/** An encoded frame. */
export interface Mp4Sample {
  size: number;
  /** Which one of the film it is: encoders may give them in another order than they are shown in. */
  frame: number;
  /** Whether it can be shown without any other. */
  isKey: boolean;
}

export interface Mp4Track {
  width: number;
  height: number;
  /** As WebCodecs calls it: `avc1.…` or `vp09.…`. */
  codec: string;
  /** What a decoder of H.264 has to know first (`avcC`). */
  description?: Uint8Array;
  /** How many frames the film has. */
  frames: number;
  /** In the order in which they lie in the file, which is that of decoding. */
  samples: readonly Mp4Sample[];
}

type Bytes = Uint8Array<ArrayBuffer>;

const text = (value: string): Bytes => new TextEncoder().encode(value);
const bytes = (...values: number[]): Bytes => Uint8Array.from(values);
const zeros = (length: number): Bytes => new Uint8Array(length);
const u16 = (...values: number[]): Bytes => bytes(...values.flatMap(value => [value >> 8, value]));

function u32(values: readonly number[]): Bytes {
  const all = zeros(4 * values.length), view = new DataView(all.buffer);
  values.forEach((value, i) => view.setUint32(4 * i, value));
  return all;
}

const u64 = (values: readonly number[]): Bytes => u32(values.flatMap(value => [Math.floor(value / 2 ** 32), value % 2 ** 32]));

function joined(parts: readonly Uint8Array[]): Bytes {
  const all = zeros(parts.reduce((sum, { length }) => sum + length, 0));
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
}

function box(type: string, ...parts: Uint8Array[]): Bytes {
  const body = joined(parts);
  return joined([u32([8 + body.length]), text(type), body]);
}

/** A box that has a version and flags. */
const fullBox = (type: string, version: number, flags: number, ...parts: Uint8Array[]): Bytes => box(type, u32([version * 2 ** 24 + flags]), ...parts);

/** A list whose length stands before it. */
const list = (entries: readonly (readonly number[])[]): Bytes => u32([entries.length, ...entries.flat()]);

/** Values that follow each other, as how often each comes. */
function runs(values: readonly number[]): [count: number, value: number][] {
  const all: [number, number][] = [];
  for (const value of values) {
    const last = all[all.length - 1];
    if (last && last[1] === value) last[0]++;
    else all.push([1, value]);
  }
  return all;
}

/** Neither turned nor scaled. */
const AS_IT_IS = u32([0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000]);
const LANGUAGE_UNKNOWN = 0x55c4;

/** What kind of video it is, and its colours: BT.709 in the limited range (`i420.ts`). */
function sampleEntry({ width, height, codec, description }: Mp4Track): Bytes {
  const isAvc = codec.startsWith('avc1'), [, profile, level, depth] = codec.split('.').map(Number);
  // (4:2:0, whose colours are those of four pixels each.)
  const config = isAvc ? box('avcC', description!) : fullBox('vpcC', 1, 0, bytes(profile, level, depth << 4 | 1 << 1, 1, 1, 1), u16(0));
  return box(
    isAvc ? 'avc1' : 'vp09', zeros(6), u16(1), zeros(16), u16(width, height), u32([72 << 16, 72 << 16, 0]), u16(1), zeros(32), u16(24, 0xffff),
    config, box('colr', text('nclx'), u16(1, 1, 1), bytes(0)), box('pasp', u32([1, 1])),
  );
}

/** All of the file that is before the encoded frames, which have to follow end to end. */
export function mp4Header(track: Mp4Track): Bytes {
  const { width, height, codec, frames, samples } = track, isAvc = codec.startsWith('avc1');
  const data = samples.reduce((sum, { size }) => sum + size, 0), isLarge = data > 2 ** 32 - 2 ** 24;
  // Decoded one after the other. Frames that an encoder has left out make those before them stay for longer.
  const shown = samples.map(({ frame }) => frame).sort((a, b) => a - b), lasts = shown.map((frame, i) => ((shown[i + 1] ?? frames) - frame) * TICKS);
  const duration = lasts.reduce((sum, ticks) => sum + ticks, 0);
  // No frame can be shown before it is decoded: where the order is another all are shown later, by as much as it takes, and the film begins there.
  const early = samples.map(({ frame }, i) => (frame - shown[i]) * TICKS), delay = -early.reduce((least, ticks) => Math.min(least, ticks), 0);
  const keys = samples.flatMap(({ isKey }, i) => (isKey ? [i + 1] : []));
  const whole = Math.floor(samples.length / FRAMES_TOGETHER), rest = samples.length % FRAMES_TOGETHER;
  const together = [...(whole ? [[1, FRAMES_TOGETHER, 1]] : []), ...(rest ? [[whole + 1, rest, 1]] : [])];
  const header = (start: number): Bytes => {
    const offsets: number[] = [];
    let offset = start;
    samples.forEach(({ size }, i) => {
      if (i % FRAMES_TOGETHER === 0) offsets.push(offset);
      offset += size;
    });
    const table = box(
      'stbl', fullBox('stsd', 0, 0, u32([1]), sampleEntry(track)), fullBox('stts', 0, 0, list(runs(lasts))),
      ...(delay ? [fullBox('ctts', 0, 0, list(runs(early.map(ticks => ticks + delay))))] : []),
      fullBox('stss', 0, 0, list(keys.map(key => [key]))), fullBox('stsc', 0, 0, list(together)), fullBox('stsz', 0, 0, u32([0, samples.length, ...samples.map(({ size }) => size)])),
      isLarge ? fullBox('co64', 0, 0, u32([offsets.length]), u64(offsets)) : fullBox('stco', 0, 0, u32([offsets.length, ...offsets])),
    );
    const media = box(
      'mdia', fullBox('mdhd', 0, 0, u32([0, 0, TIMESCALE, duration]), u16(LANGUAGE_UNKNOWN, 0)), fullBox('hdlr', 0, 0, zeros(4), text('vide'), zeros(12), text('Video\0')),
      box('minf', fullBox('vmhd', 0, 1, zeros(8)), box('dinf', fullBox('dref', 0, 0, u32([1]), fullBox('url ', 0, 1))), table),
    );
    return joined([
      box('ftyp', text('isom'), u32([512]), text(isAvc ? 'isomiso2avc1mp41' : 'isomiso2mp41')),
      box(
        'moov', fullBox('mvhd', 0, 0, u32([0, 0, TIMESCALE, duration, 0x10000]), u16(0x100), zeros(10), AS_IT_IS, zeros(24), u32([2])),
        box(
          'trak', fullBox('tkhd', 0, 3, u32([0, 0, 1, 0, duration]), zeros(16), AS_IT_IS, u32([width * 0x10000, height * 0x10000])),
          ...(delay ? [box('edts', fullBox('elst', 0, 0, u32([1, duration, delay, 0x10000])))] : []), media,
        ),
      ),
      isLarge ? joined([u32([1]), text('mdat'), u64([data + 16])]) : joined([u32([data + 8]), text('mdat')]),
    ]);
  };
  // As long wherever they begin.
  return header(header(0).length);
}

/** Takes in the encoded frames of a film one by one, and makes the file of them. */
export class Mp4File {
  private _samples: Mp4Sample[] = [];
  private _blobs: Blob[] = [];
  private _collected: Bytes[] = [];
  private _bytes = 0;

  get isEmpty(): boolean {
    return this._samples.length === 0;
  }

  add(data: Bytes, frame: number, isKey: boolean) {
    this._samples.push({ size: data.length, frame, isKey });
    this._collected.push(data);
    this._bytes += data.length;
    if (this._bytes < BLOB_BYTES) return;
    this._blobs.push(new Blob(this._collected));
    this._collected = [];
    this._bytes = 0;
  }

  finish(track: Omit<Mp4Track, 'samples'>): Blob {
    return new Blob([mp4Header({ ...track, samples: this._samples }), ...this._blobs, ...this._collected], { type: 'video/mp4' });
  }
}
