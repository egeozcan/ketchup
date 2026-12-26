import { describe, expect, it } from 'vitest';
import { FRAME_RATE, Mp4File, mp4Header, type Mp4Track } from '../src/time-lapse/video/mp4.ts';
import { readMp4 } from './mp4-reader.ts';

const AVCC = Uint8Array.of(1, 100, 0, 40, 255, 225, 0, 0, 1, 0, 0);
const track = (frames: number, over: Partial<Mp4Track> = {}): Mp4Track => ({
  width: 1080, height: 1350, codec: 'avc1.640028', description: AVCC, frames,
  samples: Array.from({ length: frames }, (_, frame) => ({ size: 100 + frame, frame, isKey: frame % 60 === 0 })), ...over,
});
/** The header alone says all but what is in the frames. */
const read = (of: Mp4Track) => readMp4(mp4Header(of));

describe('an MP4', () => {
  it('says how large it is, how long, and of which codec', () => {
    const file = read(track(95));
    expect(file.top).toEqual(['ftyp', 'moov', 'mdat']);
    expect([file.brands, file.codec, file.avcC, file.vpcC]).toEqual(['isomisomiso2avc1mp41', 'avc1', [...AVCC], undefined]);
    expect([file.size, file.codedSize]).toEqual([[1080, 1350], [1080, 1350]]);
    expect(file.lengths).toEqual({ movie: 95 / 30, track: 95 / 30, media: 95 / 30 });
    // BT.709 three times, not in the full range.
    expect(file.colr).toEqual([...new TextEncoder().encode('nclx'), 0, 1, 0, 1, 0, 1, 0]);
  });

  it('says of VP9 which profile, level and depth it has', () => {
    const file = read(track(3, { codec: 'vp09.00.40.08', description: undefined }));
    // Version 1; profile 0, level 4.0, 8 bits of 4:2:0 in the limited range, BT.709; no more to say.
    expect([file.codec, file.vpcC, file.avcC]).toEqual(['vp09', [1, 0, 0, 0, 0, 40, 0x82, 1, 1, 1, 0, 0], undefined]);
    expect(file.brands).toBe('isomisomiso2mp41');
  });

  it('has each frame where it says, at its time, for as many as there may be', () => {
    for (const frames of [1, 29, 30, 31, 60, 95]) {
      const of = track(frames), file = read(of);
      expect(file.samples.map(({ size }) => size)).toEqual(of.samples.map(({ size }) => size));
      expect(file.samples.map(({ at }) => at)).toEqual(of.samples.map((_, i) => i / FRAME_RATE));
      let offset = mp4Header(of).length;
      expect(file.mdat.from).toBe(offset);
      for (const sample of file.samples) {
        expect(sample.offset).toBe(offset);
        offset += sample.size;
      }
      expect(file.mdat.to).toBe(offset);
      expect(file.keys).toEqual(frames > 60 ? [0, 60] : [0]);
      expect(file.isEdited).toBe(false);
    }
  });

  it('begins with the first frame at 0 where they are decoded in another order', () => {
    // As with frames that take from those on both sides of them: 0 3 1 2 6 4 5 …
    const order = [0, 3, 1, 2, 6, 4, 5, 7], of = track(8, { samples: order.map(frame => ({ size: 10, frame, isKey: frame === 0 })) }), file = read(of);
    expect(file.samples.map(({ at }) => at * FRAME_RATE)).toEqual(order.map(n => expect.closeTo(n, 9)));
    expect(file.isEdited).toBe(true);
    expect(file.lengths.movie).toBe(8 / 30);
  });

  it('shows the frame before for longer where an encoder left one out', () => {
    const file = read(track(6, { samples: [0, 1, 4].map(frame => ({ size: 10, frame, isKey: frame === 0 })) }));
    expect(file.samples.map(({ at }) => at * FRAME_RATE)).toEqual([0, 1, 4]);
    expect(file.lengths.media).toBe(6 / 30);
  });

  it('can be larger than 4 GB', () => {
    const size = 100_000_000, of = track(95, { samples: track(95).samples.map(sample => ({ ...sample, size })) }), file = read(of), from = mp4Header(of).length;
    expect(file.isLarge).toBe(true);
    expect(file.samples.map(({ offset }) => offset)).toEqual(of.samples.map((_, i) => from + i * size));
    expect(file.mdat).toEqual({ from, to: from + 95 * size });
    // Just below it there is no need for that.
    expect(read(track(1, { samples: [{ size: 2 ** 32 - 2 ** 24, frame: 0, isKey: true }] })).isLarge).toBe(false);
    expect(read(track(1, { samples: [{ size: 2 ** 32 - 2 ** 24 + 1, frame: 0, isKey: true }] })).isLarge).toBe(true);
  });

  it('has the frames themselves after that, however many blobs they were kept in', async () => {
    const file = new Mp4File(), sizes = [3_000_000, 6_000_000, 10, 9_000_000, 20];
    expect(file.isEmpty).toBe(true);
    sizes.forEach((size, i) => file.add(new Uint8Array(size).fill(i + 1), i, i === 0));
    expect(file.isEmpty).toBe(false);
    const { samples, ...of } = track(sizes.length), blob = file.finish(of), bytes = new Uint8Array(await blob.arrayBuffer()), read = readMp4(bytes);
    expect(blob.type).toBe('video/mp4');
    expect(bytes.length).toBe(read.mdat.to);
    read.samples.forEach(({ offset, size }, i) => {
      expect(size).toBe(sizes[i]);
      expect([bytes[offset], bytes[offset + size - 1]]).toEqual([i + 1, i + 1]);
    });
  });
});
