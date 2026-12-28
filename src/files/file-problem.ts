import { NoInflateError } from '../utils/canvas-helpers.js';
import { MAX_DOCUMENT_SIDE } from '../utils/document-transform.js';
import { formatFileSize } from '../utils/export-image.js';
import { StorageError, StorageQuotaError } from '../storage/errors.js';

/** What can't be opened, saved or stored, in a sentence for people. */
export class FileProblem extends Error {
  override name = 'FileProblem';
}

export const UNKNOWN_KIND = "Ketchup can't open this kind of file";
export const DAMAGED = "This file is damaged and can't be opened.";
export const NEWER_VERSION = 'This file was made by a newer Ketchup. Reload Ketchup to update it, then open the file again.';
export const NOT_READ = "The file couldn't be read to the end. Is it still there?";
export const TOO_OLD_BROWSER = 'This browser is too old to open this file.';
export const TOO_LARGE_HERE = 'This project is too large for this device.';
export const TOO_LARGE_FOR_A_FILE = 'This project is too large for a file.';
export const TOO_LARGE_FOR_PSD = 'This drawing is too large for a PSD.';
export const NOT_WRITTEN = "This project couldn't be saved as a file.";
export const NOT_STORED = "The project couldn't be stored in this browser.";
export const NOT_OPENED = "This file couldn't be opened.";
export const UNREADABLE_PICTURE = "This browser can't read this picture.";
export const NOT_COPIED = "This project couldn't be read, so there is no file of it.";
export const NOTHING_TO_COPY = "This project is damaged: none of its layers can be read.";
export const NO_MEMORY_FOR_COPY = "There isn't enough memory to make the file.";
export const NOTHING_TO_BACK_UP = 'None of your projects can be read, so there is no backup of them.';
export const NO_BACKUP = "The backup couldn't be made.";
export const BRUSHES_UNREAD = "Your brushes can't be read now, so they aren't in the file.";
export const PALETTES_UNREAD = "Your palettes can't be read now, so they aren't in the file.";
export const GRADIENTS_UNREAD = "Your gradients can't be read now, so they aren't in the file.";
export const GRADIENTS_NOT_STORED = "They couldn't be stored in this browser.";
export const STORAGE_FULL = 'Storage is full.';
export const PROJECT_DAMAGED = 'It is damaged: none of its layers can be read.';
export const IS_A_BACKUP = 'This is a backup of several projects, not a single one.';
export const NO_VIDEO_ENCODER = "This browser can't make videos. Chrome, Edge, Safari 16.4 or later, and Firefox on a computer can.";
export const VIDEO_NOT_FINISHED = "The video couldn't be finished. Try again.";
export const NOTHING_RECORDED = 'Nothing of this drawing is recorded.';
export const TIME_LAPSE_NOT_DELETED = "The time-lapse couldn't be deleted. Try again.";
/** Of a project that came from a file, whose drawing is there. */
export const NO_ROOM_FOR_TIME_LAPSE = 'There was no room for its time-lapse.';

export const NOTHING_IN_PSD = 'There is nothing in this file that Ketchup can read.';
/** Why a PSD with layers can only be opened as one picture, as is `tooManyLayers`. */
export const LAYERS_DAMAGED = 'The list of its layers is damaged';

/** Of a PSD in a kind of colour that isn't read: "Lab colour". */
export const noSuchColour = (kind: string): string => `Ketchup can't open pictures in ${kind}.`;
export const tooManyLayers = (count: number, most: number): string => `It has ${count} layers, and Ketchup keeps at most ${most}`;

/** Of a project that opened all the same: it paints round, or without its texture. */
export const BRUSH_NOT_ADDED = "This project's brush couldn't be added, so a plain one takes its place.";

export const brushUnread = (names: readonly string[]): string => (
  `The brush ${listed(names.map(quoted))} in this file couldn't be read, so a plain one takes its place.`);

/** What of a backup can't be had: "The projects "Cat" and "Dog" are damaged and can't be restored." */
export const cannotBeRestored = (names: readonly string[]): string => `The ${ofThese('project', names)} damaged and can't be restored.`;
/** What isn't in a backup that is made. */
export const notInFile = (what: 'project' | 'brush', names: readonly string[]): string => (
  `The ${ofThese(what, names)} not in the file, as ${names.length > 1 ? 'they' : 'it'} can't be read.`);
export const incompleteInFile = (names: readonly string[]): string => (
  `Part of the ${these('project', names)} can't be read. The file has the rest.`);
export const noRoomInFile = (names: readonly string[]): string => `A file holds no more than this. The ${ofThese('project', names)} not in it.`;
export const brushesNotRestored = (names: readonly string[]): string => (
  `The ${ofThese('brush', names)} not restored, as ${names.length > 1 ? 'their' : 'its'} tip or texture is damaged or takes too much room.`);

/** "brushes "Dry ink" and "Chalk"". */
const these = (what: 'project' | 'brush', names: readonly string[]): string => (
  `${what}${names.length > 1 ? (what === 'brush' ? 'es' : 's') : ''} ${listed(names.map(quoted))}`);
/** "brushes "Dry ink" and "Chalk" are". */
const ofThese = (what: 'project' | 'brush', names: readonly string[]): string => `${these(what, names)} ${names.length > 1 ? 'are' : 'is'}`;

/** Says before it begins that there may not be room for a restore. */
export const mayNotFit = (needed: number, free: number): string => `These need ${formatFileSize(needed)}; about ${formatFileSize(free)} are free.`;

/** `parts` as `describeParts` lists them. */
export const partsDamaged = (parts: string): string => `Part of this file is damaged: ${parts}.`;

/** `features` in the words of the newer Ketchup that has them. */
export const withoutFeatures = (features: readonly string[]): string => (
  `This file was made by a newer Ketchup. Without the update these are missing: ${listed(features)}.`);

/** What is asked before a project is opened that is more than this device was made for. */
export const veryLarge = (layers: number, width: number, height: number): string => (
  `This project is very large (${layers} ${layers === 1 ? 'layer' : 'layers'} of ${width} \u00d7 ${height}). It may be slow or not open at all on this device.`);

export const pictureTooLarge = (width: number, height: number): string => (
  `This picture is too large: it has ${width} \u00d7 ${height} pixels, and a side can have ${MAX_DOCUMENT_SIDE}.`);

/** `missing` in bytes, where the file says enough to know. */
export function incomplete(missing: number | null): string {
  return `This file is incomplete${missing === null ? '' : `: ${formatFileSize(missing)} of it are missing`}. Copy or download it again.`;
}

export function tooLarge(bytes: number): string {
  return `This project is too large: its layers would take ${formatFileSize(bytes)}.`;
}

export function noRoom(bytes: number): string {
  return `There isn't enough room in this browser for this project (${formatFileSize(bytes)}). `
    + 'Delete a project you no longer need and try again.';
}

/** Of something that comes from a file, named as in a sentence, where time-lapses could make room for it. */
export const noRoomFor = (what: string, bytes: number): string => `There isn't enough room in this browser for ${what} (${formatFileSize(bytes)}).`;
/** What those of other drawings take, and that they can go. */
export const timeLapsesCanGo = (bytes: number): string => (
  `The time-lapses of your other drawings take ${formatFileSize(bytes)}. Make room by shortening or deleting the oldest of them? The drawings themselves stay.`);

const MAX_SHOWN_NAME = 60;
const MAX_LISTED = 20;

/** A name as a sentence has it: in quotes, cut where it is long, and on one line. */
export function quoted(name: string): string {
  const line = name.replace(/\s+/g, ' ').trim();
  const letters = [...line];
  return `\u201c${letters.length > MAX_SHOWN_NAME ? `${letters.slice(0, MAX_SHOWN_NAME).join('')}\u2026` : line}\u201d`;
}

/** "a", "a and b", "a, b and c"; past `MAX_LISTED` it says how many more there are. */
export function listed(parts: readonly string[]): string {
  const shown = parts.length > MAX_LISTED ? [...parts.slice(0, MAX_LISTED), `${parts.length - MAX_LISTED} more`] : parts;
  return shown.length < 2 ? shown.join('') : `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`;
}

/** Errors of a `Blob` that can no longer be read: its file changed, moved or went away with its disk. */
export const isReadError = (error: unknown): boolean => (
  error instanceof DOMException && (error.name === 'NotReadableError' || error.name === 'NotFoundError'));

/**
 * What to throw for whatever went wrong while a file was read, checked, stored
 * or opened: a problem in words for people, with the error as its `cause`.
 * Only once `signal` is aborted is it the error as it came, which nobody is
 * told of. `size` is what was to be stored.
 */
export function asFileProblem(error: unknown, { signal, size = 0 }: { signal?: AbortSignal; size?: number } = {}): unknown {
  if (error instanceof FileProblem || signal?.aborted) return error;
  const message = error instanceof StorageQuotaError ? noRoom(size)
    : error instanceof NoInflateError ? TOO_OLD_BROWSER
    : isReadError(error) ? NOT_READ
    : error instanceof RangeError ? TOO_LARGE_HERE
    : error instanceof StorageError ? NOT_STORED
    : NOT_OPENED;
  if (message === NOT_OPENED || message === NOT_STORED) console.error(message, error);
  return Object.assign(new FileProblem(message), { cause: error });
}

/** Why there is no file of a project, or no backup, for people. */
export function whyNotSaved(error: unknown, isBackup = false): string {
  if (error instanceof FileProblem) return isBackup || error.message !== DAMAGED ? error.message : NOTHING_TO_COPY;
  console.error('Could not make a file:', error);
  return error instanceof RangeError ? NO_MEMORY_FOR_COPY
    : isBackup ? NO_BACKUP
    : error instanceof StorageError || isReadError(error) ? NOT_COPIED : NOT_WRITTEN;
}
