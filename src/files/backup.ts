// All projects, the brush library, the palettes and the gradients in one file,
// and out of it again: each project, and each brush, whole or not at all.

import type { BrushLibrary } from '../engine/brush-library.js';
import { StorageClosedError, StorageNotFoundError, StorageQuotaError } from '../storage/errors.js';
import { withRoom, type MakeRoom } from '../storage/room.js';
import type { Palette, ProjectMeta, StorageBackend } from '../storage/types.js';
import { freeName } from '../utils/free-name.js';
import { addProjectIfRoom, libraryContents, noBrushes, storedSize, withoutRecording, type LibraryContents, type ProjectContents } from '../utils/project-contents.js';
import { missingGradients, type GradientPreset, type GradientShelf } from '../utils/gradients.js';
import { missingPalettes, type PaletteShelf } from '../utils/palettes.js';
import { Slices, type SliceOptions } from '../utils/slices.js';
import { checkContents, whatIsLost, withoutParts } from './check-contents.js';
import {
  DAMAGED, FileProblem, GRADIENTS_NOT_STORED, NOTHING_TO_BACK_UP, NOT_READ, NOT_STORED, PROJECT_DAMAGED, STORAGE_FULL, TOO_OLD_BROWSER, asFileProblem, quoted,
} from './file-problem.js';
import { writeBackup, type BackupProject, type KetchupBackup, type WrittenBackup } from './ketchup-file.js';

export interface BackupSource {
  /** All there are, the one changed last first. */
  projects: readonly ProjectMeta[];
  /** One of them as it was stored last. */
  read: (project: ProjectMeta) => Promise<ProjectContents>;
  library: BrushLibrary | undefined;
  palettes?: PaletteShelf;
  gradients?: GradientShelf;
}

export interface Backup extends WrittenBackup {
  /** The library couldn't be read at all, so whether there are brushes isn't known. */
  lacksBrushes: boolean;
  /** As little is known of the palettes, or the gradients. */
  lacksPalettes: boolean;
  lacksGradients: boolean;
}

/** Everything in one file. What can't be read of it is left out and named; `onProgress` is told in projects. */
export async function makeBackup({ projects, read, library, palettes: paletteShelf, gradients: gradientShelf }: BackupSource, options: SliceOptions = {}): Promise<Backup> {
  const slices = new Slices(options), found: ProjectContents[] = [], unread: string[] = [];
  /** Whether to go on without what couldn't be read. */
  const goesOn = (error: unknown) => {
    options.signal?.throwIfAborted();
    if (error instanceof StorageClosedError) throw error;
    console.error('Could not read something for a backup:', error);
  };
  for (const [i, project] of projects.entries()) {
    slices.progress(i, projects.length);
    await slices.pause();
    try {
      found.push(await read(project));
    } catch (error) {
      if (error instanceof StorageNotFoundError) continue; // deleted since
      goesOn(error);
      unread.push(project.name);
    }
  }
  slices.progress(projects.length, projects.length);
  let brushes: LibraryContents = { brushes: noBrushes(), blobs: new Map(), unread: [] }, lacksBrushes = false;
  try {
    // Anew, as it is empty here if it couldn't be read as the app started.
    await library?.load();
    if (library) brushes = await libraryContents(library, options);
  } catch (error) {
    goesOn(error);
    lacksBrushes = true;
  }
  let palettes: Palette[] = [], lacksPalettes = false;
  try {
    palettes = await paletteShelf?.stored() ?? [];
  } catch (error) {
    goesOn(error);
    lacksPalettes = true;
  }
  let gradients: readonly GradientPreset[] = [], lacksGradients = false;
  try {
    gradients = gradientShelf?.stored() ?? [];
  } catch (error) {
    goesOn(error);
    lacksGradients = true;
  }
  const written = await writeBackup(found, { ...brushes, palettes, gradients }, options);
  if (written.projects + written.brushes + written.palettes + written.gradients === 0) throw new FileProblem(NOTHING_TO_BACK_UP);
  return { ...written, unread: [...unread, ...written.unread], lacksBrushes, lacksPalettes, lacksGradients };
}

export interface RestoreChoice {
  projects: readonly BackupProject[];
  brushes: boolean;
  palettes?: boolean;
  gradients?: boolean;
}

export interface RestoredProject {
  id: string;
  thumbnail: Blob | null;
  /** The one it has here. */
  name: string;
  /** What of it was damaged, as a sentence. */
  damage: string | null;
  /** There was only room for the drawing. */
  lacksTimeLapse: boolean;
}

/** What came of restoring from a backup. */
export interface Restored {
  /** How many projects there were to be. */
  wanted: number;
  projects: RestoredProject[];
  /** Those that can't be, and why. */
  failed: { name: string; thumbnail: Blob | null; why: string }[];
  /** How many brushes were added; null if they weren't to be. */
  brushes: number | null;
  brushesLeftOut: string[];
  /** As many palettes, and gradients, as were added; null if they weren't to be, or why they couldn't be, for people. */
  palettes: number | string | null;
  gradients: number | string | null;
  /** Why it ended before all was done. */
  ended: string | null;
  /** It was called off before all was done. */
  isCancelled: boolean;
}

export const countOf = (projects: number): string => `${projects} ${projects === 1 ? 'project' : 'projects'}`;
/** "brushes, palettes and gradients". */
export const listed = (parts: readonly string[]): string => parts.join(', ').replace(/, (?=[^,]*$)/, ' and ');
/** "2 brushes and 1 palette added to yours", of what was to be; empty if nothing was. */
export function ownAdded({ brushes, palettes, gradients }: Pick<Restored, 'brushes' | 'palettes' | 'gradients'>): string {
  const count = (n: number | string | null, one: string, several: string) => (typeof n === 'number' ? [`${n || 'no'} ${n === 1 ? one : several}`] : []);
  const parts = [...count(brushes, 'brush', 'brushes'), ...count(palettes, 'palette', 'palettes'), ...count(gradients, 'gradient', 'gradients')];
  return parts.length ? `${listed(parts).replace(/^n/, 'N')} added to yours` : '';
}

/** What came of it, in a line. */
export function summaryOf(restored: Restored): string {
  const { wanted, projects: { length } } = restored;
  return wanted ? `${length < wanted ? `${length} of ` : ''}${countOf(wanted)} restored` : ownAdded(restored) || 'Nothing was restored';
}

export interface RestoreOptions {
  signal?: AbortSignal;
  /** Told what is being done, and how much of all that is done, 0 to 1. */
  onStep?: (what: string, share: number) => void;
  /** Gives what makes room for something, named as in a sentence, that takes so many bytes, where there is none. */
  makeRoom?: (what: string, size: number) => MakeRoom;
}

/** What is to be restored takes in the file, and so about in storage. */
export function sizeOfChoice({ blobs }: KetchupBackup, { projects, brushes }: RestoreChoice): number {
  const own = brushes ? [...blobs.values()] : [];
  return [...own, ...projects].reduce((sum, { size }) => sum + size, 0);
}

/** How many bytes the browser has room for by its own rough reckoning; null where it doesn't say. */
export async function roomInStorage(): Promise<number | null> {
  try {
    const { quota, usage } = await navigator.storage.estimate();
    return quota === undefined || usage === undefined ? null : Math.max(0, quota - usage);
  } catch {
    return null;
  }
}

/** Problems that whatever comes next would have as well. */
const ENDS_ALL: readonly string[] = [NOT_READ, NOT_STORED, TOO_OLD_BROWSER];

/**
 * Adds what was chosen of a backup: the brushes, palettes and gradients first, then one
 * project after another, each checked like one that is opened and stored in one step. A
 * project keeps its id and dates, unless there is one with that id here, which
 * it then comes in beside, as a copy, and its name, if none here has that.
 * Nothing that is here is changed. It never fails: what is done by the time it
 * has to end stays, and is told.
 */
export async function restoreBackup(
  backup: KetchupBackup, choice: RestoreChoice,
  { backend, library, palettes, gradients }: { backend: StorageBackend; library: BrushLibrary | undefined; palettes?: PaletteShelf; gradients?: GradientShelf },
  { signal, onStep, makeRoom }: RestoreOptions = {},
): Promise<Restored> {
  const { projects } = choice, all = sizeOfChoice(backup, choice) || 1;
  const result: Restored = {
    wanted: projects.length, projects: [], failed: [], brushes: null, brushesLeftOut: [], palettes: null, gradients: null, ended: null, isCancelled: false,
  };
  let done = 0;
  try {
    if (choice.brushes && library) {
      const step = 'Restoring your brushes', size = sizeOfChoice(backup, { projects: [], brushes: true });
      result.brushes = 0;
      onStep?.(step, 0);
      // Anew, as it would take those that are here for missing if it couldn't be read before.
      await library.load();
      const leftOut = await withRoom(() => {
        // Those that are in by now aren't missing the next time.
        const before = result.brushes!;
        return library.restore(backup.brushes, backup.blobs, {
          signal,
          onProgress: (added, missing) => {
            result.brushes = before + added;
            onStep?.(step, size / all * (before + added) / (before + missing));
          },
        });
      }, () => size, makeRoom?.('your brushes', size));
      result.brushesLeftOut = [...new Set([...backup.leftOut, ...leftOut])];
      done = size;
    }
    if (choice.palettes && palettes) {
      signal?.throwIfAborted();
      await palettes.load();
      const missing = missingPalettes(backup.palettes, palettes.list!);
      result.palettes = await palettes.put(missing) ?? missing.length;
    }
    if (choice.gradients && gradients) {
      signal?.throwIfAborted();
      const missing = missingGradients(backup.gradients, gradients.list);
      result.gradients = gradients.add(missing, GRADIENTS_NOT_STORED) ?? missing.length;
    }
    const names = (await backend.projects.list()).map(({ name }) => name);
    for (const [i, project] of projects.entries()) {
      signal?.throwIfAborted();
      const { name } = project.meta, step = `Restoring ${quoted(name)} (${i + 1} of ${projects.length})`;
      const tell = (share: number) => onStep?.(step, (done + project.size * share) / all);
      tell(0);
      try {
        const toCome = projects.slice(i + 1).map(({ meta }) => meta.name);
        result.projects.push(await restoreProject(project, backend, { names, toCome, makeRoom }, signal, tell));
      } catch (error) {
        signal?.throwIfAborted();
        const { message, cause } = asFileProblem(error, { size: project.size }) as FileProblem;
        if (cause instanceof StorageQuotaError || ENDS_ALL.includes(message)) throw error;
        result.failed.push({ name, thumbnail: project.thumbnail, why: message === DAMAGED ? PROJECT_DAMAGED : message });
      }
      done += project.size;
    }
  } catch (error) {
    result.isCancelled = signal?.aborted === true;
    if (!result.isCancelled) result.ended = error instanceof StorageQuotaError ? STORAGE_FULL : (asFileProblem(error) as FileProblem).message;
  }
  return result;
}

/** How much of the work on a project is checking it. */
const CHECKING_SHARE = 0.8;

async function restoreProject(
  project: BackupProject, backend: StorageBackend, { names, toCome, makeRoom }: Pick<RestoreOptions, 'makeRoom'> & { names: string[]; toCome: readonly string[] },
  signal: AbortSignal | undefined, tell: (share: number) => void,
): Promise<RestoredProject> {
  const contents = await project.read({ signal });
  const damaged = await checkContents(contents, { signal, onProgress: (done, total) => tell(CHECKING_SHARE * done / total) });
  const sound = damaged.length ? await withoutParts(contents, damaged) : contents;
  const { name: own, updatedAt } = sound.meta;
  // The lists have only the name to tell projects apart by. It mustn't get one that the next would lose by that.
  const name = freeName(own, names) === own ? own : freeName(own, [...names, ...toCome]);
  // Without a part it isn't the one in the file any more, and that list tells them apart by when they were changed.
  const meta = { ...sound.meta, name, updatedAt: damaged.length ? Date.now() : updatedAt };
  const { project: { id }, lacksTimeLapse } = await addProjectIfRoom(
    backend, { ...sound, meta }, { signal, makeRoom: makeRoom?.(quoted(name), storedSize(withoutRecording(sound))) });
  names.push(name);
  return { id, thumbnail: project.thumbnail, name, damage: damaged.length ? whatIsLost(damaged, 'is') : null, lacksTimeLapse };
}
