// Palettes in the browser's localStorage, each under a key of its own. (A store
// for them in the database would take a new version of that, which the builds
// that are out there refuse to open: too much for lists of a few hundred
// bytes.)

import { StorageError, StorageQuotaError } from './errors.js';
import type { Palette, PaletteStore } from './types.js';

/** What the key of one begins with; its id follows. */
export const PALETTE_KEY = 'ketchup-palette:';

/** What all of them may take, in characters: less than a third of what browsers give a site for everything. */
export const MAX_CHARACTERS = 1_500_000;

const isQuotaError = (err: unknown) => err instanceof DOMException && ['QuotaExceededError', 'NS_ERROR_DOM_QUOTA_REACHED'].includes(err.name);

/** Other tabs hear of each change by the window's `storage` event, of a key that is written whole or not at all. */
export class LocalPaletteStore implements PaletteStore {
  /** Those stored, as they are, by their keys. */
  private _stored(): Map<string, string> {
    const stored = new Map<string, string>();
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)!;
      if (key.startsWith(PALETTE_KEY)) stored.set(key, localStorage.getItem(key)!);
    }
    return stored;
  }

  async list(): Promise<Palette[]> {
    const found: Palette[] = [];
    for (const [key, json] of this._stored()) {
      try {
        found.push({ ...JSON.parse(json), id: key.slice(PALETTE_KEY.length) });
      } catch { /* damaged: the others are as good as before */ }
    }
    return found;
  }

  async put(palettes: readonly Palette[]): Promise<void> {
    let before = new Map<string, string>();
    const own = new Map(palettes.map(({ id, ...palette }) => [PALETTE_KEY + id, JSON.stringify(palette)])), written: string[] = [];
    try {
      before = this._stored();
      const all = new Map([...before, ...own]);
      if ([...all].reduce((sum, [key, json]) => sum + key.length + json.length, 0) > MAX_CHARACTERS) throw new StorageQuotaError('Too many palettes');
      for (const [key, json] of own) {
        localStorage.setItem(key, json);
        written.push(key);
      }
    } catch (err) {
      // All or none. (First they all go, or there might not be the room for what was there.)
      for (const key of written) this._undo(() => localStorage.removeItem(key));
      for (const key of written) if (before.has(key)) this._undo(() => localStorage.setItem(key, before.get(key)!));
      if (err instanceof StorageError) throw err;
      throw isQuotaError(err) ? new StorageQuotaError('localStorage is full', err) : new StorageError('Could not write to localStorage', err);
    }
  }

  private _undo(step: () => void) {
    try {
      step();
    } catch { /* blocked, so nothing was written either */ }
  }

  async delete(ids: readonly string[]): Promise<void> {
    try {
      for (const id of ids) localStorage.removeItem(PALETTE_KEY + id);
    } catch (err) {
      throw new StorageError('Could not write to localStorage', err);
    }
  }
}
