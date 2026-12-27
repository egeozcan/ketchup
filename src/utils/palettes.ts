// Palettes: named lists of colours that are the person's own, the same for all
// drawings, and an editor's hold on them.

import { StorageQuotaError } from '../storage/errors.js';
import { Patience } from '../storage/timely-store.js';
import type { Palette, PaletteColour, PaletteStore } from '../storage/types.js';
import { parseHex } from './colour.js';
import { freeName } from './free-name.js';
import { generateUUID } from './uuid.js';

/** So many can there be, and so many colours in each. */
export const MAX_PALETTES = 64;
export const MAX_COLOURS = 1024;
const MAX_NAME_LENGTH = 64;

/** The one that is always there and always the same, today's and every day's eighteen. */
export const BASIC: Palette = {
  id: 'basic', name: 'Basic', changed: 0,
  colours: [
    '#000000', '#ffffff', '#ff0000', '#ff6600', '#ffcc00',
    '#33cc33', '#0099ff', '#6633ff', '#cc33cc', '#996633',
    '#ff9999', '#ffcc99', '#ffff99', '#99ff99', '#99ccff',
    '#cc99ff', '#cccccc', '#666666',
  ].map(hex => ({ hex })),
};

export const TOO_MANY_PALETTES = `There can be ${MAX_PALETTES} palettes. Delete one you no longer need.`;
export const PALETTE_FULL = `A palette can have ${MAX_COLOURS} colours.`;
export const NO_ROOM_FOR_PALETTES = 'There is no room in this browser for more palettes. Delete some you no longer need.';
export const PALETTES_NOT_STORED = "This couldn't be stored in this browser.";

export const countColours = (n: number): string => `${n} ${n === 1 ? 'colour' : 'colours'}`;

// ── Whatever is given as one ──────────────────────────────────

/** A name on one line, of the length there can be; empty where there is none. */
export function cleanName(text: unknown): string {
  if (typeof text !== 'string') return '';
  return text.replace(/[\s\p{Cc}]+/gu, ' ').trim().slice(0, MAX_NAME_LENGTH).replace(/[\ud800-\udbff]$/, '').trim();
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/** The colours of a list, each given as such or with a name; what is none is left out, and what is too much. */
export function normalizeColours(given: readonly unknown[]): PaletteColour[] {
  const colours: PaletteColour[] = [];
  for (const value of given) {
    if (colours.length === MAX_COLOURS) break;
    const { hex: text, name: called } = isObject(value) ? value : { hex: value, name: undefined };
    const hex = typeof text === 'string' ? parseHex(text) : null, name = cleanName(called);
    if (hex) colours.push(name ? { hex, name } : { hex });
  }
  return colours;
}

/** A stored palette, or one from a file; null for what is none. */
export function normalizePalette(value: unknown): Palette | null {
  if (!isObject(value) || !Array.isArray(value.colours)) return null;
  const { id, name, colours, changed } = value;
  if (typeof id !== 'string' || !id || id.length > 64 || id === BASIC.id) return null;
  return {
    id, name: cleanName(name) || 'Palette', colours: normalizeColours(colours), changed: typeof changed === 'number' && changed > 0 && Number.isFinite(changed) ? changed : 0,
  };
}

/** A new palette, whose name none of those there are has. */
export function newPalette(name: string, colours: readonly PaletteColour[], beside: readonly Palette[]): Palette {
  return { id: generateUUID(), name: freePaletteName(name, beside), colours, changed: Date.now() };
}

export const freePaletteName = (name: string, beside: readonly Palette[]): string => freeName(name, [BASIC, ...beside].map(palette => palette.name));

/** Whether both have the same colours in the same order, called the same. */
export const sameColours = ({ colours: a }: Pick<Palette, 'colours'>, { colours: b }: Pick<Palette, 'colours'>): boolean => (
  a.length === b.length && a.every(({ hex, name }, i) => hex === b[i].hex && name === b[i].name));

/**
 * What of these comes in beside those that are here, from a backup: each whose
 * colours no palette here has, whatever it is called by now. It keeps its id
 * and its name, unless there is one here that has it.
 */
export function missingPalettes(given: readonly Palette[], here: readonly Palette[]): Palette[] {
  const missing: Palette[] = [], ids = new Set(here.map(({ id }) => id));
  for (const palette of given) {
    if (here.some(other => sameColours(palette, other))) continue;
    missing.push({ ...palette, id: ids.has(palette.id) ? generateUUID() : palette.id, name: freePaletteName(palette.name, [...here, ...missing]) });
    ids.add(palette.id);
  }
  return missing;
}

/** As a list shows them. */
export const byName = (palettes: readonly Palette[]): Palette[] => (
  [...palettes].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) || (a.id < b.id ? -1 : 1)));

/** The one with this id; Basic without one, where it is gone, and while they haven't been read. */
export const openPalette = (palettes: readonly Palette[] | null, id?: string): Palette => palettes?.find(palette => palette.id === id) ?? BASIC;

/** A list with what is at `from` at `to` instead. */
export function moved<T>(list: readonly T[], from: number, to: number): T[] {
  const others = list.filter((_, i) => i !== from);
  return [...others.slice(0, to), list[from], ...others.slice(to)];
}

// ── Those of an editor ────────────────────────────────────────

/**
 * The palettes that an editor has: read as they are first asked for, and
 * changed here at once, then in storage, one change after the other. What
 * can't be stored is taken back.
 */
export class PaletteShelf {
  private _list: readonly Palette[] | null = null;
  private _reading: Promise<void> | null = null;
  private _storing: Promise<unknown> = Promise.resolve();
  /** As storage had them last, as far as that is known. */
  private _stored: readonly Palette[] = [];
  /** It can be a host's. */
  private _patience = new Patience('palettes');
  /** Counts the changes made here. */
  private _changes = 0;

  /**
   * @param _store as soon as there is one
   * @param _onChange told of each other list; `isNews` unless it was only read, or given by the host
   */
  constructor(private _store: Promise<PaletteStore>, private _onChange: (isNews: boolean) => void) {}

  /** In the order of storage; null until they have been read. */
  get list(): readonly Palette[] | null {
    return this._list;
  }

  load(): Promise<void> {
    return this._reading ??= this._read().then(found => {
      if (this._list === null) this._set(found, false);
    });
  }

  /** Those in storage, as they are now. Fails where they can't be read. */
  stored(): Promise<Palette[]> {
    return this._inTurn(async store => (await store.list()).map(normalizePalette).filter(palette => palette !== null));
  }

  private async _read(): Promise<readonly Palette[]> {
    try {
      this._stored = await this.stored();
    } catch (err) {
      console.error('Could not read the palettes:', err);
    }
    return this._stored;
  }

  private _set(list: readonly Palette[], isNews: boolean) {
    this._list = list;
    this._onChange(isNews);
  }

  /** Something else may have changed them, or a change couldn't be stored. Those that are what they were stay the very same. */
  async reread(): Promise<void> {
    if (this._list === null) return;
    const changes = this._changes, found = await this._read();
    // Changed here meanwhile: once that is stored.
    if (changes !== this._changes) return this.reread();
    const before = this._list, list = found.map(palette => (
      before.find(({ id, name, changed }) => id === palette.id && name === palette.name && changed === palette.changed) ?? palette));
    if (list.length !== before.length || list.some(palette => !before.includes(palette))) this._set(list, true);
  }

  /** Adds palettes, or puts them in the place of those with their ids. Gives why that couldn't be, for people. */
  async put(palettes: readonly Palette[]): Promise<string | null> {
    if (this._list === null) await this.load();
    const before = this._list!, own = new Map(palettes.map(palette => [palette.id, palette])), known = new Set(before.map(({ id }) => id));
    const added = palettes.filter(({ id }) => !known.has(id));
    if (added.length && before.length + added.length > MAX_PALETTES) return TOO_MANY_PALETTES;
    return this._change([...before.map(palette => own.get(palette.id) ?? palette), ...added], store => store.put(palettes));
  }

  async delete(id: string): Promise<string | null> {
    if (this._list === null) await this.load();
    return this._change(this._list!.filter(palette => palette.id !== id), store => store.delete([id]));
  }

  /** Has these, as a host gives them, in place of all there are. One that has the name of one there stays that one. */
  replace(given: readonly { name: string; colours: readonly string[] }[]) {
    const before = this._list ?? [], list: Palette[] = [];
    for (const { name: called, colours } of given.slice(0, MAX_PALETTES)) {
      const palette = newPalette(cleanName(called) || 'Palette', normalizeColours(colours), list);
      const known = before.find(({ name }) => name === palette.name), isSame = known?.colours.map(({ hex }) => hex).join() === palette.colours.map(({ hex }) => hex).join();
      list.push(isSame ? known! : { ...palette, id: known?.id ?? palette.id });
    }
    void this._change(list, async store => {
      const kept = new Set(list.map(({ id }) => id));
      await store.delete((await store.list()).map(({ id }) => id).filter(id => !kept.has(id)));
      await store.put(list);
    }, false);
  }

  private async _change(list: readonly Palette[], store: (store: PaletteStore) => Promise<void>, isNews = true): Promise<string | null> {
    this._changes++;
    this._set(list, isNews);
    try {
      await this._inTurn(store);
      this._stored = list;
      return null;
    } catch (err) {
      console.error('Could not store the palettes:', err);
      await this.reread();
      return err instanceof StorageQuotaError ? NO_ROOM_FOR_PALETTES : PALETTES_NOT_STORED;
    }
  }

  private _inTurn<T>(run: (store: PaletteStore) => Promise<T>): Promise<T> {
    const turn = this._storing.then(async () => {
      const store = await this._store;
      return this._patience.ask(() => run(store));
    });
    this._storing = turn.catch(() => {});
    return turn;
  }
}
