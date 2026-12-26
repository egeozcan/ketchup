// Where in a recording the drawing's history stands. What stands in it is what
// the steps that stand have made: undoing one cuts its frames off.

import type { FramePlace, ProjectStateRecord, RecordHead, StepMark, TimeLapseHeader, TimeLapseStore } from '../storage/types.js';
import { bytesOf, framesIn, sizeOf } from './frame.js';

/** The name in a recording's marks of the step whose history entry has this key. (Older builds stored none, only an index.) */
export const stepName = (key: string | number): string => (typeof key === 'number' ? `#${key}` : key.slice(0, 8));

/** The one that marks a picture that no step was applied to. */
export const NO_STEP = '';

/** The names of the steps on both sides of where history stands, oldest first, without those that only select something. */
export interface HistorySteps {
  applied: string[];
  redo: string[];
  /** Whether a recorder is only beginning to follow it: steps may have been lost since the marks were made. */
  starting: boolean;
}

export interface HistoryPlace {
  /** The first frame that goes, if there is one there; with frame 0 all of the record does. */
  cut: FramePlace | null;
  /** The marks that stay. */
  marks: StepMark[];
  /** The steps to be recorded. */
  add: string[];
  /** Whether the page has to be compared whole for that, as others than those may have changed it. */
  whole: boolean;
}

/** Asked at every change of history, and as a recorder starts. */
export function placeOf(marks: StepMark[], { applied, redo, starting }: HistorySteps): HistoryPlace {
  const known = new Map(marks.map(({ step }, i) => [step, i])), at = (step: string) => known.get(step) ?? -1;
  // On the newest applied step that is marked...
  let newest = applied.length - 1;
  while (newest >= 0 && !known.has(applied[newest])) newest--;
  let on = newest < 0 ? -1 : at(applied[newest]);
  if (on < 0) {
    // ...or before the first redoable one: what came before that has fallen
    // out of history, or was nothing...
    on = redo.length > 0 ? at(redo[0]) - 1 : -1;
    // ...or on the last, which fell out too, unless history isn't what it was.
    if (on < 0 && !starting && marks.length > 0 && !redo.includes(marks[marks.length - 1].step)) on = marks.length - 1;
  }
  let stands = on;
  while (stands >= 0 && marks[stands].last === undefined) stands--;
  if (stands < 0) {
    // It isn't known what the steps there are now followed.
    const undone = on >= 0 ? marks[on] : marks.find(({ step }) => step === redo.find(step => known.has(step)));
    return { cut: undone ? { n: undone.n, frame: undone.first } : null, marks: [], add: applied, whole: true };
  }
  const { n, last } = marks[stands], again = marks.slice(stands + 1, on + 1).map(({ step }) => step);
  return {
    cut: { n, frame: last! + 1 },
    marks: marks.slice(0, stands + 1),
    add: [...again, ...applied.slice(newest + 1)],
    whole: again.some(step => !applied.includes(step)),
  };
}

/**
 * The records of a stored recording as far as the drawing stored beside it
 * goes. There can be more, of steps that were undone since, where the write
 * that was to cut them off failed; and less than the header says, where the
 * page went while storage was full.
 */
export async function standingPart(store: TimeLapseStore, { projectId, records, steps }: TimeLapseHeader, state: Pick<ProjectStateRecord, 'historyKeys' | 'historyIndex'> | null): Promise<RecordHead[]> {
  const keys = (state?.historyKeys ?? []).map(stepName), next = (state?.historyIndex ?? -1) + 1;
  // Steps that only selected something are in there too. They have no marks,
  // and one that stands first of those to redo has the frames cut off at the
  // next that has one: the same place.
  const { cut } = placeOf(steps, { applied: keys.slice(0, next), redo: keys.slice(next), starting: true });
  if (!cut) return records;
  const standing = records.filter(({ n }) => n < cut.n), parted = records.find(({ n }) => n === cut.n);
  if (!parted || cut.frame === 0) return standing;
  if (cut.frame >= parted.frames) return [...standing, parted];
  const found = await store.record(projectId, cut.n);
  const frames = (await Promise.all((found?.rows ?? []).map(bytesOf))).flatMap(row => framesIn(row).frames).slice(0, cut.frame);
  if (!found || frames.length === 0) return standing;
  return [...standing, { ...found.head, frames: frames.length, bytes: sizeOf(frames), ms: frames.slice(1).reduce((sum, { ms }) => sum + ms, 0) }];
}
