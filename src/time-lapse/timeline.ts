// When what is on screen in a film of a recording. In seconds of the film but
// for what is called `ms`, which is as it was drawn.

import type { RecordHead } from '../storage/types.js';

/** A film begins with its first picture and ends with the last... */
const OPENING = 0.5, END = 2;
/** ...or, one that is shorter than five seconds, with as much of them as those have in one of five. */
const OPENING_SHARE = OPENING / 5, END_SHARE = END / 5;
/** What a page that comes in in the middle takes, as drawn. */
const FIRST_PICTURE_MS = 600;

export interface Timeline {
  length: number;
  /** When each record begins; each goes on until the next, and the last until the end does. */
  starts: number[];
  /** When the finished drawing comes. */
  end: number;
}

/** What the first picture of a record takes: nothing where the page doesn't change, or where the film opens with it. */
export const firstPictureMs = ({ begins }: Pick<RecordHead, 'begins'>, isFirst: boolean): number => (isFirst || begins === 'on' ? 0 : FIRST_PICTURE_MS);

/** The film of so many seconds, or, with null, as slow as it was drawn: it is never slower than that. */
export function timeline(records: readonly Pick<RecordHead, 'begins' | 'ms'>[], seconds: number | null): Timeline {
  const drawn = records.map((record, i) => firstPictureMs(record, i === 0) + record.ms), all = drawn.reduce((sum, ms) => sum + ms, 0);
  const asDrawn = OPENING + all / 1000 + END, length = Math.min(seconds ?? asDrawn, asDrawn);
  const opening = Math.min(OPENING, length * OPENING_SHARE), end = all === 0 ? opening : length - Math.min(END, length * END_SHARE);
  let ms = 0;
  const starts = drawn.map(own => {
    const start = opening + (all === 0 ? 0 : ms / all * (end - opening));
    ms += own;
    return start;
  });
  return { length, starts, end };
}
