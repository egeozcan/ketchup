import { FileProblem } from '../files/file-problem.js';

const NOT_LOADED = "This part of Ketchup couldn't be loaded. Check your connection and try again, or reload Ketchup.";

/** A part of the app isn't there: `isUpdated` if only a reload brings it, else it may be the next time. */
export class NotLoaded extends FileProblem {
  constructor(message: string, readonly isUpdated: boolean, readonly cause: unknown) {
    super(message);
  }
}

/**
 * Loads a part of the app that isn't loaded with it: the only way to one, as
 * it may not be there. A window that is open while Ketchup is updated
 * (`isUpdated`) can load nothing more, since the files of its build are gone
 * by then, from the server too; else the connection is. Either is a
 * `NotLoaded` that says what to do; `purpose` is what the part is for.
 */
export async function loadPart<T>(load: () => Promise<T>, { purpose, isUpdated }: { purpose: string; isUpdated: boolean }): Promise<T> {
  try {
    return await load();
  } catch (cause) {
    console.error('Could not load a part of the app:', cause);
    throw new NotLoaded(isUpdated ? `Ketchup was updated. Reload it to ${purpose}.` : NOT_LOADED, isUpdated, cause);
  }
}
