// src/utils/opening-mark.ts

const keyOf = (projectId: string) => `ketchup-opening:${projectId}`;
const readMark = (projectId: string) => {
  try {
    return localStorage.getItem(keyOf(projectId));
  } catch {
    return null;
  }
};
const writeMark = (projectId: string, value: 'under way' | 'told') => {
  try {
    localStorage.setItem(keyOf(projectId), value);
  } catch { /* No storage, or none left: then a start doesn't know of it. */ }
};

/**
 * Says of a project that it is being opened, in localStorage, for as long as
 * that takes: one that is there afterwards was left by a page that ended in the
 * middle of it, which a browser may do that has no more memory. A page that is
 * left or in the background ends for other reasons, so there is none then.
 */
export class OpeningMark {
  private _ended = false;

  constructor(private _projectId: string) {
    window.addEventListener('pagehide', this._remove);
    document.addEventListener('visibilitychange', this._onVisibilityChange);
    this._onVisibilityChange();
  }

  private _onVisibilityChange = () => {
    if (document.hidden) this._remove();
    else writeMark(this._projectId, 'under way');
  };

  private _remove = () => forgetOpening(this._projectId);

  /** The project is on the screen, or won't be. (Once: the mark may be another opening's by the next time.) */
  end() {
    if (this._ended) return;
    this._ended = true;
    window.removeEventListener('pagehide', this._remove);
    document.removeEventListener('visibilitychange', this._onVisibilityChange);
    this._remove();
  }
}

/** Whether an opening of the project hasn't ended: it is under way in some tab, or ended one. */
export const openingIsMarked = (projectId: string) => readMark(projectId) !== null;

/** Whether the person has been told of the opening that ended the page; `tellOfOpening` says that they are. */
export const openingWasTold = (projectId: string) => readMark(projectId) === 'told';
export const tellOfOpening = (projectId: string) => writeMark(projectId, 'told');

export function forgetOpening(projectId: string) {
  try {
    localStorage.removeItem(keyOf(projectId));
  } catch { /* There is none either. */ }
}
