import { expect } from 'vitest';
import type { StorageBackend } from '../src/storage/types.ts';
import type { FilmSource } from '../src/time-lapse/film.ts';
import { bytesOf, framesIn, readFrame, type Frame } from '../src/time-lapse/frame.ts';
import { applyPatch, newPicture, type Picture } from '../src/time-lapse/picture-codec.ts';
import type { TimeLapseRecorder } from '../src/time-lapse/recorder.ts';
import { Slices } from '../src/utils/slices.ts';
import { apart, picture, stackEditor } from './stack-editor.ts';
import { finish } from './time-lapse-recording.ts';

// The real app and canvas with a recorder, whose recording is played from what
// is stored.

type Recorded = { app: any; canvas: any };

/** Has another tab set whether new drawings are recorded, which the person knows of. */
export function switchRecording(record: boolean) {
  localStorage.setItem('ketchup-time-lapse', JSON.stringify({ record, told: true }));
  window.dispatchEvent(new StorageEvent('storage', { key: 'ketchup-time-lapse' }));
}

/** The recorder of an editor that isn't on a page, where updates and openings see to it. */
export function recorderOf({ app, canvas }: Recorded): any {
  canvas.newTrace = app._newTrace;
  app._syncRecorder();
  return app._recorder as TimeLapseRecorder;
}

/** An editor with a stack of layers (`stackEditor`) that is stored and recorded. */
export async function recordedEditor(...args: Parameters<typeof stackEditor>) {
  switchRecording(true);
  const s = await stackEditor(...args);
  recorderOf(s);
  return s;
}

export type RecordedEditor = Awaited<ReturnType<typeof recordedEditor>>;

/** Everything there is to record, recorded. */
export async function settled(s: Recorded) {
  const recorder = recorderOf(s);
  await recorder._opened;
  // Longer than half a second only where the machine is busy.
  for (let i = 0; i < 20 && recorder._waits; i++) {
    recorder._isTouched ||= recorder._waits;
    await recorder.settle();
  }
  expect(recorder._waits).toBe(false);
  // (It plays what is stored only once there is something to compare with that.)
  if (!recorder._last && recorder._newest) await recorder._findLast(new Slices());
  return recorder;
}

/** How far the recorded picture is from the drawing in the value that is furthest off. The page is small enough to be recorded as it is. */
export function offBy(s: Recorded): number {
  return apart(seen(recorderOf(s)._last.data), seen(picture(s)));
}

/** A picture's values as much as there is to see of them. */
export function seen(data: Uint8ClampedArray): Uint8ClampedArray {
  return data.map((value, i) => (i % 4 === 3 ? value : value * data[i | 3] / 255));
}

export interface Played extends Frame {
  n: number;
  frame: number;
  ms: number;
  /** The picture with it, and how large that is. */
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/** All frames that are stored of a project's recording, with the picture after each. */
export async function stored(backend: StorageBackend, projectId: string): Promise<Played[]> {
  const store = backend.timeLapses!, header = await store.header(projectId), played: Played[] = [];
  let picture: Picture | null = null, wasWhole = false;
  for (const { n, w, h, begins, frames, detail } of header?.records ?? []) {
    const { rows } = (await store.record(projectId, n))!, before = picture;
    picture = newPicture(w, h);
    const packed = [];
    for (const row of rows) packed.push(...framesIn(await bytesOf(row)).frames);
    expect(packed.length, `frames of record ${n}`).toBe(frames);
    for (const [i, one] of packed.entries()) {
      const frame: Frame = await readFrame(one, picture);
      for (const patch of frame.patches) finish(applyPatch(picture, patch));
      // (Once one of the two is made smaller they are only about the same.)
      if (i === 0 && begins === 'on' && wasWhole && detail === 'full') {
        // (Not by `toEqual`, which takes seconds for a page.)
        const { data } = picture, was = before!.data;
        expect(data.length === was.length && data.every((value, at) => value === was[at]), `record ${n} goes on from the picture`).toBe(true);
      }
      played.push({ ...frame, n, frame: i, ms: one.ms, data: picture.data.slice(), width: w, height: h });
    }
    wasWhole = detail === 'full';
  }
  return played;
}

/** Each frame of these records, by its place, its time and its bytes. */
export async function tapeOf({ records, record }: FilmSource): Promise<string[]> {
  const all: string[] = [];
  for (const { n, w, h, begins, frames, detail } of records) {
    const { rows } = (await record(n))!, own = (await Promise.all(rows.map(bytesOf))).flatMap(row => framesIn(row).frames).slice(0, frames);
    expect(own, `frames of record ${n}`).toHaveLength(frames);
    all.push(...own.map(({ ms, body }, i) => `${n}/${i} ${i ? '' : `${w}x${h} ${begins} ${detail} `}${ms} ms ${body.length} ${body.reduce((sum, value) => (sum * 31 + value) % 1e9, 7)}`));
  }
  return all;
}

/** What whoever plays the recording gets now, stored or not. */
export const taped = (s: Recorded): Promise<string[]> => tapeOf(recorderOf(s).source());

/** Whether it stands among steps that were recorded together, of which some are undone: only since then there is a recording that ends there. */
export function isPartWay(s: Recorded): boolean {
  const { _undone: undone, _marks: marks } = recorderOf(s);
  return !undone.isEmpty && undone.after !== (marks.at(-1)?.step ?? null);
}

/** Whether a pixel of about this colour is anywhere in a picture. */
export const hasColour = ({ data }: { data: Uint8ClampedArray }, [r, g, b]: number[], off = 12) => {
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] > 40 && Math.abs(data[i] - r) <= off && Math.abs(data[i + 1] - g) <= off && Math.abs(data[i + 2] - b) <= off) return true;
  }
  return false;
};

/** Everything there is to record, recorded; the recorder. */
export async function recorded(s: { app: any }) {
  const recorder = s.app._recorder;
  expect(recorder).toBeTruthy();
  await recorder._opened;
  for (let i = 0; i < 20 && recorder._waits; i++) {
    recorder._isTouched ||= recorder._waits;
    await recorder.settle();
  }
  expect(recorder._waits).toBe(false);
  return recorder;
}

/** The pixels that `draw` of the whole app painted, by `n`, in each frame that is stored of a drawing: `[1, 2]` has those of the first two steps. */
export async function film(backend: StorageBackend, id: string) {
  const frames = await stored(backend, id);
  return frames.map(({ data }) => {
    const painted: number[] = [];
    for (let n = 1; n < 100; n++) if (data[4 * n] !== 255 && data[4 * n + 3] > 0 && data[4 * n + 2] > 250) painted.push(n);
    return painted;
  });
}
