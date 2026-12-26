// The records of a recording as blobs, each with its frames end to end: as a
// file has them, and for whoever may play them once storage has them no more.

import type { RecordHead } from '../storage/types.js';
import type { Slices } from '../utils/slices.js';
import type { FilmSource } from './film.js';
import { bytesOf, framesIn, sizeOf, type PackedFrame } from './frame.js';

export interface RecordBlob {
  /** It says what is in the blob, which can be less than was recorded. */
  head: RecordHead;
  blob: Blob;
}

/**
 * All that is there of the records, read one after another, no further than
 * their heads say. One of which nothing is there is left out, and one that
 * can't be read if `lose` doesn't throw.
 */
export async function recordBlobs({ records, record }: FilmSource, slices: Slices, lose: (error: unknown) => void = error => { throw error; }): Promise<RecordBlob[]> {
  const made: RecordBlob[] = [];
  for (const { n, frames: most } of records) {
    try {
      const found = await record(n), frames: PackedFrame[] = [], parts: Uint8Array<ArrayBuffer>[] = [];
      for (const row of found?.rows ?? []) {
        await slices.pause();
        const bytes = await bytesOf(row), own = framesIn(bytes).frames.slice(0, most - frames.length);
        parts.push(bytes.subarray(0, sizeOf(own)));
        frames.push(...own);
      }
      if (!found || frames.length === 0) continue;
      made.push({ head: { ...found.head, ...measuresOf(frames) }, blob: new Blob(parts, { type: 'application/octet-stream' }) });
    } catch (error) {
      lose(error);
    }
  }
  return made;
}

/** What the head of a record with these frames says of them. */
export const measuresOf = (frames: readonly PackedFrame[]): Pick<RecordHead, 'frames' | 'bytes' | 'ms'> => ({
  frames: frames.length, bytes: sizeOf(frames), ms: frames.slice(1).reduce((sum, { ms }) => sum + ms, 0),
});

/** The recording as it is now, whatever becomes of it: its records in blobs, which the browser can keep on disk. */
export async function heldSource(source: FilmSource, slices: Slices): Promise<FilmSource> {
  const held = new Map((await recordBlobs(source, slices)).map(({ head, blob }) => [head.n, { head, rows: [blob] }]));
  return { records: [...held.values()].map(({ head }) => head), record: async n => held.get(n) ?? null };
}
