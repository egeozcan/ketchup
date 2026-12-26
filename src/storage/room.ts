// What to do where storage is full: something else gives its room, again and
// again until what is to be stored fits or nothing is left to give.

import { StorageQuotaError } from './errors.js';

/** Makes room for so many bytes, as far as it can; false if there was none to make. */
export type MakeRoom = (bytes: number) => Promise<boolean>;

/** About what the frames of one record come to at least (`recorder.ts`), which one drawing can give. More where that wasn't enough: often only a few KB are lacking, and what is cut never comes back. */
const LEAST_ROOM = 250e3;

/** How much room to make for `size` bytes, or about that, where there was too little `rounds` times: browsers don't say how much is lacking, nor count as we do. */
export const roomFor = (size: number, rounds: number): number => 2 ** rounds * Math.max(LEAST_ROOM, 2 * size);

/** Runs `store`, and again each time that room was made for the `size` it says by then. */
export async function withRoom<T>(store: () => Promise<T>, size: () => number, makeRoom: MakeRoom | undefined): Promise<T> {
  for (let rounds = 0;; rounds++) {
    try {
      return await store();
    } catch (error) {
      if (!(error instanceof StorageQuotaError) || !await makeRoom?.(roomFor(size(), rounds))) throw error;
    }
  }
}
