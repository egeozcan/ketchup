import { afterEach, beforeEach, describe, expect, it, vi, onTestFinished } from 'vitest';
import { StorageError, StorageQuotaError } from '../src/storage/errors.ts';
import { Patience } from '../src/storage/timely-store.ts';
import { LocalPaletteStore, MAX_CHARACTERS, PALETTE_KEY } from '../src/storage/local-palettes.ts';
import { MemoryPaletteStore } from '../src/storage/memory/index.ts';
import type { Palette, PaletteStore } from '../src/storage/types.ts';
import {
  BASIC, MAX_COLOURS, MAX_PALETTES, NO_ROOM_FOR_PALETTES, PALETTES_NOT_STORED, PaletteShelf, TOO_MANY_PALETTES,
  byName, cleanName, moved, newPalette, normalizeColours, normalizePalette, openPalette, sameColours,
} from '../src/utils/palettes.ts';

const palette = (name: string, hexes: string[] = ['#112233'], more: Partial<Palette> = {}): Palette => ({ id: `id-${name}`, name, colours: hexes.map(hex => ({ hex })), changed: 1, ...more });

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); });

describe('what is given as a palette', () => {
  it('is one with an id, a name on one line and colours of six digits, whatever else there is', () => {
    expect(normalizePalette({
      id: 'a', name: '  Sun\n set\u0000 ', extra: 1, changed: 7,
      colours: ['#FFF', { hex: '12AB34', name: ' Sea\tgreen ' }, null, 7, 'red', { hex: '#12' }, {}, { hex: '#000000', name: 5 }],
    })).toEqual({ id: 'a', name: 'Sun set', changed: 7, colours: [{ hex: '#ffffff' }, { hex: '#12ab34', name: 'Sea green' }, { hex: '#000000' }] });
    expect(normalizePalette({ id: 'a', colours: [], changed: 'x' })).toEqual({ id: 'a', name: 'Palette', colours: [], changed: 0 });
    for (const none of [null, 7, 'x', [], {}, { id: 'a' }, { colours: [] }, { id: '', colours: [] }, { id: 7, colours: [] }, { id: BASIC.id, colours: [] }, { id: 'x'.repeat(65), colours: [] }]) {
      expect(normalizePalette(none)).toBeNull();
    }
  });

  it('has no more colours than there can be, and no longer names, which end in a whole letter', () => {
    expect(normalizeColours(Array(MAX_COLOURS + 5).fill('#123456'))).toHaveLength(MAX_COLOURS);
    expect(cleanName('x'.repeat(80))).toHaveLength(64);
    expect(cleanName(`${'x'.repeat(63)}\u{1f600}`)).toBe('x'.repeat(63));
    expect(cleanName(undefined)).toBe('');
  });

  it('gets a name that none has, not Basic\'s either', () => {
    expect(newPalette('Basic', [], []).name).toBe('Basic 2');
    expect(newPalette('sunset', [], [palette('Sunset'), palette('Sunset 2')]).name).toBe('sunset 3');
  });

  it('is listed by name, and is Basic while there is no such one', () => {
    const all = [palette('ten 10'), palette('Zebra'), palette('Ten 9'), palette('\u00c4pfel')];
    expect(byName(all).map(({ name }) => name)).toEqual(['\u00c4pfel', 'Ten 9', 'ten 10', 'Zebra']);
    expect([openPalette(null, 'id-Zebra'), openPalette(all, 'gone'), openPalette(all), openPalette(all, 'id-Zebra')]).toEqual([BASIC, BASIC, BASIC, all[1]]);
  });

  it('has things put elsewhere in a list', () => {
    expect([moved([1, 2, 3, 4], 0, 2), moved([1, 2, 3, 4], 3, 0), moved([1, 2, 3, 4], 1, 1), moved([1, 2, 3, 4], 0, 3)]).toEqual([[2, 3, 1, 4], [4, 1, 2, 3], [1, 2, 3, 4], [2, 3, 4, 1]]);
  });

  it('is the same as another by its colours and what they are called', () => {
    const a = { colours: [{ hex: '#000000', name: 'Ink' }, { hex: '#ffffff' }] };
    expect(sameColours(a, structuredClone(a))).toBe(true);
    expect([sameColours(a, { colours: [{ hex: '#000000' }, { hex: '#ffffff' }] }), sameColours(a, { colours: [a.colours[0]] }), sameColours(a, { colours: [...a.colours].reverse() })]).toEqual([false, false, false]);
  });
});

/** As a browser has it whose storage takes so many characters. */
function holds(most: number) {
  const { setItem } = Storage.prototype;
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
    let taken = key.length + value.length;
    for (let i = 0; i < this.length; i++) if (this.key(i) !== key) taken += this.key(i)!.length + this.getItem(this.key(i)!)!.length;
    if (taken > most) throw new DOMException('full', 'QuotaExceededError');
    setItem.call(this, key, value);
  });
}

describe('palettes in localStorage', () => {
  const store = new LocalPaletteStore(), a = palette('A', ['#000000', '#ffffff']), b = palette('B', [], { colours: [{ hex: '#ff0000', name: 'R\u00f6t' }] });
  const names = async () => (await store.list()).map(({ name }) => name).sort();

  it('have a key each, and come back as they were', async () => {
    localStorage.setItem('ketchup-colours', '{}');
    await store.put([a, b]);
    expect(Object.keys(localStorage).sort()).toEqual(['ketchup-colours', `${PALETTE_KEY}id-A`, `${PALETTE_KEY}id-B`]);
    expect((await store.list()).sort((p, q) => (p.name < q.name ? -1 : 1))).toEqual([a, b]);
    await store.put([{ ...a, name: 'A2' }]);
    expect(await names()).toEqual(['A2', 'B']);
    await store.delete(['id-A', 'gone']);
    expect(await names()).toEqual(['B']);
    expect(localStorage.getItem('ketchup-colours')).toBe('{}');
  });

  it('leave a damaged one out', async () => {
    await store.put([a]);
    localStorage.setItem(`${PALETTE_KEY}bad`, '{"name":');
    localStorage.setItem(`${PALETTE_KEY}none`, 'null');
    localStorage.setItem(`${PALETTE_KEY}other`, '[7]');
    const shelf = new PaletteShelf(Promise.resolve(store), () => {});
    await shelf.load();
    expect(shelf.list).toEqual([a]);
  });

  it('are stored all or none where that is full, and those there were stay', async () => {
    await store.put([a]);
    const large = palette('L', Array(400).fill('#123456')), changed = { ...a, name: 'Another A' };
    holds(3000);
    await expect(store.put([changed, b, large])).rejects.toBeInstanceOf(StorageQuotaError);
    expect(await store.list()).toEqual([a]);
    await store.put([changed, b]);
    expect(await names()).toEqual(['Another A', 'B']);
  });

  it('take no more than their share of it', async () => {
    const colours = Array(MAX_COLOURS).fill({ hex: '#123456', name: 'x'.repeat(64) }), size = JSON.stringify(colours).length;
    const many = Array.from({ length: Math.ceil(MAX_CHARACTERS / size) }, (_, i) => palette(`${i}`, [], { colours }));
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {});
    await expect(store.put(many)).rejects.toBeInstanceOf(StorageQuotaError);
    expect(set).not.toHaveBeenCalled();
    await store.put(many.slice(0, -2));
    expect(set).toHaveBeenCalledTimes(many.length - 2);
  });

  it('are refused where a site mayn\'t store anything', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('no', 'SecurityError'); });
    const error = await store.put([a]).catch(err => err);
    expect([error instanceof StorageError, error instanceof StorageQuotaError]).toEqual([true, false]);
    vi.stubGlobal('localStorage', undefined);
    try {
      await expect(store.put([a])).rejects.toBeInstanceOf(StorageError);
      const shelf = new PaletteShelf(Promise.resolve(store), () => {});
      await shelf.load();
      expect(shelf.list).toEqual([]);
      expect(await shelf.put([a])).toBe(PALETTES_NOT_STORED);
      expect(shelf.list).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('an editor\'s palettes', () => {
  const a = palette('A'), b = palette('B');
  async function shelfOf(...palettes: Palette[]) {
    const store = new MemoryPaletteStore(), told: boolean[] = [];
    await store.put(palettes);
    const shelf = new PaletteShelf(Promise.resolve(store), isNews => told.push(isNews));
    return { store, told, shelf, names: () => shelf.list?.map(({ name }) => name) };
  }

  it('are read once, as they are first asked for', async () => {
    const { store, shelf, told } = await shelfOf(a), list = vi.spyOn(store, 'list');
    expect([shelf.list, list.mock.calls.length]).toEqual([null, 0]);
    await Promise.all([shelf.load(), shelf.load()]);
    await shelf.load();
    expect([shelf.list, list.mock.calls.length, told]).toEqual([[a], 1, [false]]);
  });

  it('are changed at once, and in storage one after the other', async () => {
    const { store, shelf, names, told } = await shelfOf(a), waiting: (() => void)[] = [], put = store.put.bind(store);
    await shelf.load();
    vi.spyOn(store, 'put').mockImplementation(async palettes => { await new Promise<void>(resolve => { waiting.push(resolve); }); await put(palettes); });
    const first = shelf.put([{ ...a, name: 'A1' }]), second = shelf.put([{ ...a, name: 'A2' }, b]);
    expect([names(), told]).toEqual([['A2', 'B'], [false, true, true]]);
    await vi.waitFor(() => expect(waiting).toHaveLength(1));
    waiting[0]();
    expect(await first).toBeNull();
    await vi.waitFor(() => expect(waiting).toHaveLength(2));
    waiting[1]();
    expect(await second).toBeNull();
    expect((await store.list()).map(({ name }) => name)).toEqual(['A2', 'B']);
    expect(await shelf.delete('id-B')).toBeNull();
    expect([names(), (await store.list()).length]).toEqual([['A2'], 1]);
  });

  it('don\'t wait for ever for a store that doesn\'t answer, and are what they were where it can\'t be asked what it has', async () => {
    const { store, shelf, names } = await shelfOf(a), { seconds } = Patience, silent = () => new Promise<never>(() => {});
    onTestFinished(() => { Patience.seconds = seconds; });
    Patience.seconds = 0.05;
    await shelf.load();
    vi.spyOn(store, 'put').mockImplementation(silent);
    vi.spyOn(store, 'list').mockImplementation(silent);
    const changes = [shelf.put([b]), shelf.put([{ ...a, name: 'A2' }])];
    expect(names()).toEqual(['A2', 'B']);
    expect(await Promise.all(changes)).toEqual([PALETTES_NOT_STORED, PALETTES_NOT_STORED]);
    expect(names()).toEqual(['A']);
    const other = new PaletteShelf(Promise.resolve(store), () => {});
    await other.load();
    expect(other.list).toEqual([]);
  });

  it('are what is stored again where a change can\'t be, which is said', async () => {
    const { store, shelf, names } = await shelfOf(a);
    await shelf.load();
    const [kept] = shelf.list!;
    vi.spyOn(store, 'put').mockRejectedValueOnce(new StorageQuotaError('full')).mockRejectedValueOnce(new Error('no'));
    expect(await shelf.put([b])).toBe(NO_ROOM_FOR_PALETTES);
    expect(names()).toEqual(['A']);
    expect(shelf.list![0]).toBe(kept);
    expect(await shelf.put([b])).toBe(PALETTES_NOT_STORED);
    expect(await shelf.put([b])).toBeNull();
    expect(names()).toEqual(['A', 'B']);
  });

  it('are at most so many, of which each can still be changed', async () => {
    const all = Array.from({ length: MAX_PALETTES }, (_, i) => palette(`P${i}`)), { shelf, store } = await shelfOf(...all.slice(1));
    expect(await shelf.put([all[0], b])).toBe(TOO_MANY_PALETTES);
    expect(shelf.list).toHaveLength(MAX_PALETTES - 1);
    expect(await shelf.put([all[0]])).toBeNull();
    expect(await shelf.put([b])).toBe(TOO_MANY_PALETTES);
    expect(await shelf.put([{ ...all[5], name: 'Other' }])).toBeNull();
    expect(await store.list()).toHaveLength(MAX_PALETTES);
  });

  it('follow another tab, but for what is changed here meanwhile', async () => {
    const { store, shelf, names, told } = await shelfOf(a, b);
    await shelf.reread();
    // Not asked for yet.
    expect([shelf.list, told]).toEqual([null, []]);
    await shelf.load();
    const [first, second] = shelf.list!;
    await shelf.reread();
    expect(told).toEqual([false]);
    await store.put([{ ...a, name: 'A from there', changed: 2 }]);
    const rereading = shelf.reread();
    await shelf.put([{ ...second, colours: [], changed: 3 }]);
    await rereading;
    expect(names()).toEqual(['A from there', 'B']);
    expect(shelf.list![1].colours).toEqual([]);
    expect(shelf.list![0]).not.toBe(first);
  });

  it('are those of a host once it gives them, before there is storage too', async () => {
    const store = new MemoryPaletteStore();
    await store.put([a, b]);
    let open!: (store: PaletteStore) => void;
    const told: boolean[] = [], shelf = new PaletteShelf(new Promise(resolve => { open = resolve; }), isNews => told.push(isNews));
    shelf.replace([{ name: 'Brand', colours: ['#ABC', 'nothing', '112233'] }, { name: 'Brand', colours: [] }, { name: ' ', colours: [] }]);
    const loading = shelf.load(), given = shelf.list!;
    expect(given.map(({ name, colours }) => [name, colours])).toEqual([['Brand', [{ hex: '#aabbcc' }, { hex: '#112233' }]], ['Brand 2', []], ['Palette', []]]);
    open(store);
    await loading;
    await vi.waitFor(async () => expect((await store.list()).map(({ name }) => name)).toEqual(['Brand', 'Brand 2', 'Palette']));
    expect([shelf.list, told]).toEqual([given, [false]]);
    // The same again are the very ones, and one of that name with others stays that one.
    shelf.replace([{ name: 'Brand', colours: ['#aabbcc', '#112233'] }, { name: 'Brand 2', colours: ['#000'] }]);
    expect(shelf.list![0]).toBe(given[0]);
    expect([shelf.list![1].id, shelf.list![1].colours]).toEqual([given[1].id, [{ hex: '#000000' }]]);
    expect(told).toEqual([false, false]);
  });
});
