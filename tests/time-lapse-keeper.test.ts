import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Film } from '../src/time-lapse/film.ts';
import { RecordingKeeper, Taken, type KeeperHost } from '../src/time-lapse/keeper.ts';
import { roomFor, withRoom } from '../src/storage/room.ts';
import { StorageQuotaError } from '../src/storage/errors.ts';
import type { RecordHead } from '../src/storage/types.ts';
import { LimitedBackend, record, recordedDrawing, whatIsLeft, type Pretended } from './full-storage.ts';
import { installStreams } from './helpers.ts';

beforeEach(installStreams);
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const MB = 1e6;
/** Storage with these recordings, those changed longest ago first, and what keeps them. */
async function storage(recordings: Record<string, Pretended>, host: Partial<KeeperHost> = {}) {
  const backend = new LimitedBackend(), ids: Record<string, string> = {};
  let updatedAt = 1;
  for (const [name, pretended] of Object.entries(recordings)) ids[name] = await recordedDrawing(backend, name, { ...pretended, updatedAt: updatedAt++ });
  const keeper = new RecordingKeeper({ store: backend.timeLapses, projects: () => backend.projects.list(), openProject: null, recorder: null, isBusy: () => false, lost: () => {}, ...host });
  const keep = () => (keeper as any)._keep() as Promise<void>;
  return { backend, ids, keeper, keep, left: () => whatIsLeft(backend), total: () => keeper.total() };
}
const allows = (quota: number | undefined) => vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { storage: { estimate: async () => ({ quota }) } }));
const of = (count: number, megabytes: number): Pretended => ({ records: Array(count).fill(megabytes * MB) });

/** Storage that has more in it than the browser allows by now: it refuses all that would put something, but for deleting what that says first, as Chromium has it. Gives whose recordings that was tried with. */
function overfull({ timeLapses }: LimitedBackend) {
  const write = timeLapses.write.bind(timeLapses), tried: string[] = [];
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(timeLapses, 'write').mockImplementation(async change => {
    tried.push(change.header.projectId);
    const stored = (await timeLapses.header(change.header.projectId))!;
    await write({ ...change, header: stored, add: [] });
    throw new StorageQuotaError('full');
  });
  return tried;
}

describe('all recordings together', () => {
  it('are left alone up to what they may take, and brought a little below that where they take more', async () => {
    allows(2e9);
    const s = await storage({ Old: of(3, 60), New: of(4, 80) });
    await s.keep();
    expect(await s.left()).toEqual({ Old: 'fff', New: 'ffff' });
    allows(1.9e9);
    await s.keep();
    // 475 MB, less a twentieth of that.
    expect(await s.left()).toEqual({ Old: 'hff', New: 'ffff' });
    expect(await s.total()).toBeLessThan(0.95 * 475 * MB);
  });

  it('lose sharpness in every other drawing before any loses more than that, those changed longest ago first', async () => {
    allows(0.4e9);
    const s = await storage({ Old: of(3, 10), Open: of(4, 80), New: of(2, 10) });
    const { store, projects } = { store: s.backend.timeLapses, projects: () => s.backend.projects.list() }, order: string[] = [], write = store.write.bind(store);
    vi.spyOn(store, 'write').mockImplementation(async change => {
      const isWritten = await write(change), left = await s.left();
      order.push(`${left.Old} ${left.New}`);
      return isWritten;
    });
    const keeper = new RecordingKeeper({ store, projects, openProject: s.ids.Open, recorder: null, isBusy: () => false, lost: () => {} });
    await (keeper as any)._keep();
    expect(order).toEqual(['hff ff', 'hhf ff', 'hhf hf', 'phf hf', 'ppf hf', 'ppf pf', 'pf pf']);
    // The open drawing's isn't touched, even if that alone is too much.
    expect(await s.left()).toEqual({ Old: 'pf', Open: 'ffff', New: 'pf' });
  });

  it('are what is stored of drawings: what others have left is deleted, and what somebody said of one stays', async () => {
    const s = await storage({ Old: { ...of(2, 1), on: true } });
    await record(s.backend, 'gone', of(3, 400));
    await s.keep();
    expect(await s.left()).toEqual({ Old: 'ff' });
    expect([await s.keeper.total(), await s.keeper.others()]).toEqual([2 * MB, { bytes: 2 * MB, drawings: 1 }]);
    await s.keeper.deleteOthers();
    expect(await s.backend.timeLapses.header(s.ids.Old)).toMatchObject({ on: true, records: [], bytes: 0 });
    expect([await s.keeper.total(), await s.keeper.others()]).toEqual([0, { bytes: 0, drawings: 0 }]);
  });

  it('aren’t taken for left over where their drawing is only just made', async () => {
    const s = await storage({}), { timeLapses } = s.backend, read = timeLapses.headers.bind(timeLapses);
    vi.spyOn(timeLapses, 'headers').mockImplementationOnce(async () => {
      await recordedDrawing(s.backend, 'Another tab’s', of(2, 1));
      return read();
    });
    await s.keep();
    expect(await s.left()).toEqual({ 'Another tab’s': 'ff' });
  });

  it('go whole from the first on that can’t be made smaller, where the browser gives less room than they have', async () => {
    allows(0.4e9);
    const lost = vi.fn<KeeperHost['lost']>(), s = await storage({ Old: of(3, 10), Mid: of(2, 10), Open: of(4, 20), New: of(2, 10) }, { lost }), tried = overfull(s.backend);
    await s.keep();
    // 150 MB, of which 95 may stay.
    expect(await s.left()).toEqual({ New: 'ff' });
    expect(lost.mock.calls.map(([taken]) => taken.say(null))).toEqual(['Storage is full, so the time-lapses of 3 older drawings were deleted.']);
    expect(new Set(tried)).toEqual(new Set([s.ids.Old, s.ids.Mid, s.ids.Open]));
    expect(await s.total()).toBe(20 * MB);
  });

  it('leave one alone that another tab changes meanwhile', async () => {
    allows(0.4e9);
    const s = await storage({ Old: of(2, 80), New: of(2, 80) }), { timeLapses } = s.backend, write = timeLapses.write.bind(timeLapses);
    vi.spyOn(timeLapses, 'write').mockImplementationOnce(async change => {
      const { revision, ...now } = (await timeLapses.header(s.ids.Old))!;
      await write({ header: { ...now, revision: revision + 1, on: false }, from: revision, cut: [], add: [] });
      return write(change);
    });
    await s.keep();
    expect(await s.left()).toEqual({ Old: 'ff', New: 'pf' });
    expect(await timeLapses.header(s.ids.Old)).toMatchObject({ on: false });
  });

  it('are looked at once the page is idle, again as the open one has grown by 10 MB, and not at every step', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const heads: Partial<RecordHead>[] = [{ bytes: 1 * MB }], recorder = { isOpen: true, projectId: 'open', heads } as any;
    let isBusy = true;
    const s = await storage({}, { recorder }), headers = vi.spyOn(s.backend.timeLapses, 'headers');
    const keeper = new RecordingKeeper({ store: s.backend.timeLapses, projects: async () => [], openProject: 'open', recorder, isBusy: () => isBusy, lost: () => {} });
    const looks = async (ms: number) => {
      headers.mockClear();
      keeper.look();
      await vi.advanceTimersByTimeAsync(ms);
      return headers.mock.calls.length > 0;
    };
    expect(await looks(2900)).toBe(false);
    // Somebody draws.
    expect(await looks(5000)).toBe(false);
    // Between two strokes it doesn't begin either, only once nobody has drawn for a second.
    for (let i = 0; i < 5; i++) {
      isBusy = false;
      expect(await looks(800)).toBe(false);
      isBusy = true;
      expect(await looks(200)).toBe(false);
    }
    isBusy = false;
    expect(await looks(1100)).toBe(true);
    heads.push({ bytes: 5 * MB });
    expect(await looks(5000)).toBe(false);
    heads.push({ bytes: 5 * MB });
    expect(await looks(5000)).toBe(true);
    // Undone, it grows from there.
    heads.length = 1;
    expect(await looks(5000)).toBe(false);
    heads.push({ bytes: 10 * MB });
    expect(await looks(5000)).toBe(true);
    // Others have come, out of a backup.
    headers.mockClear();
    keeper.lookAnew();
    await vi.advanceTimersByTimeAsync(5000);
    expect(headers).toHaveBeenCalled();
    // Called off, nothing comes of it.
    heads.push({ bytes: 10 * MB });
    headers.mockClear();
    keeper.look();
    keeper.rest();
    await vi.advanceTimersByTimeAsync(5000);
    expect(headers).not.toHaveBeenCalled();
  });

  it('have the open one made shorter first where that alone is too long, step by step', async () => {
    const heads = Array.from({ length: 22 }, (_, i): RecordHead => ({ n: i + 1, w: 8, h: 8, begins: 'on', frames: 3, bytes: 5 * MB, ms: 1, detail: 'full' }));
    const shorten = vi.fn(async ([{ n }]: { n: number; way: string }[]) => {
      Object.assign(heads[n - 1], { detail: 'half', bytes: 2 * MB });
      return 3 * MB;
    });
    const s = await storage({}, { recorder: { isOpen: true, projectId: 'open', heads, shorten } as any });
    await s.keep();
    expect(shorten.mock.calls.map(([choices]) => choices)).toEqual([1, 2, 3, 4, 5].map(n => [{ n, way: 'half' }]));
    // Something came between.
    Object.assign(heads[9], { bytes: 100 * MB });
    shorten.mockClear().mockResolvedValue(null as never);
    await s.keep();
    expect(shorten).toHaveBeenCalledTimes(1);
  });

  it('have the open one lose its oldest part whole where storage is too full for a smaller one, more of them only if it has to be, and say so', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    // What the browser takes only once so many records are gone.
    for (const [least, asked, own] of [
      [0, [[1, 'half']], null], [1, [[1, 'half'], [1, 'gone']], 'shortened'], [3, [[1, 'half'], [1, 'gone'], [1, 2, 'gone'], [1, 2, 3, 'gone']], 'shortened'],
      [9, [[1, 'half'], [1, 'gone'], [1, 2, 'gone'], [1, 2, 3, 'gone'], 'all'], 'deleted'],
    ] as const) {
      const heads = Array.from({ length: 4 }, (_, i) => ({ n: i + 1, bytes: 26 * MB, detail: 'full' })) as RecordHead[], calls: unknown[] = [], lost = vi.fn<KeeperHost['lost']>();
      const recorder = {
        isOpen: true, projectId: 'open', heads,
        shorten: async (choices: { n: number; way: string }[]) => {
          calls.push([...choices.map(({ n }) => n), choices[0].way]);
          if (choices.filter(({ way }) => way === 'gone').length < least) throw new StorageQuotaError('full');
          heads.length = 0;
          heads.push({ n: 9, bytes: MB, detail: 'full' } as RecordHead);
        },
        deleteAll: async () => { calls.push('all'); },
        store: async () => {},
      };
      const s = await storage({}, { recorder: recorder as any, lost });
      await s.keep();
      expect([calls, lost.mock.calls.map(([taken]) => taken.own)]).toEqual([asked, [own]]);
      expect(lost.mock.calls[0][0].say(null)).toBe(own && `Storage is full, so this drawing's time-lapse was ${own}.`);
    }
  });
});

describe('room that recordings give', () => {
  const give = async (s: Awaited<ReturnType<typeof storage>>, megabytes: number, own: string | null = null) => {
    const taken = new Taken(), came = await s.keeper.giveRoom(megabytes * MB, own, taken);
    return [came, await s.left(), taken.say('your drawing')];
  };

  it('is no more than it takes, first of what is left of older parts but a picture, the drawing changed longest ago first', async () => {
    const s = await storage({ Old: of(3, 20), New: of(3, 20) });
    expect(await give(s, 16)).toEqual([true, { Old: 'pff', New: 'fff' }, 'Storage is full. To make room for your drawing, the time-lapse of an older drawing was shortened.']);
    expect(await give(s, 32)).toEqual([true, { Old: 'ppf', New: 'pff' }, 'Storage is full. To make room for your drawing, the time-lapses of 2 older drawings were shortened.']);
  });

  it('is all of them only if that wasn’t enough, and says what became of each once', async () => {
    const s = await storage({ Old: of(2, 20), Mid: { ...of(1, 20), on: false }, New: of(3, 20) }), taken = new Taken();
    const giveAgain = async (megabytes: number) => [await s.keeper.giveRoom(megabytes * MB, null, taken), await s.left(), taken.say('your drawing')];
    expect(await giveAgain(500)).toEqual([true, { Old: 'pf', Mid: 'f', New: 'ppf' }, 'Storage is full. To make room for your drawing, the time-lapses of 2 older drawings were shortened.']);
    expect(await giveAgain(30)).toEqual([true, { Old: '', Mid: '', New: 'ppf' }, 'Storage is full. To make room for your drawing, the time-lapse of an older drawing was shortened and those of 2 others were deleted.']);
    expect(await s.backend.timeLapses.header(s.ids.Mid)).toMatchObject({ on: false, records: [] });
    expect(await giveAgain(1)).toEqual([true, { Old: '', Mid: '', New: '' }, 'Storage is full. To make room for your drawing, the time-lapses of 3 older drawings were deleted.']);
    expect((await giveAgain(500))[0]).toBe(false);
  });

  it('is only at last that of the drawing that needs it, be it the open one or one of which a copy is, and never that of the open one where that isn’t said', async () => {
    const copied = await storage({ Copied: of(3, 20), New: of(2, 20) });
    expect(await give(copied, 16, copied.ids.Copied)).toMatchObject([true, { Copied: 'fff', New: 'pf' }, expect.stringContaining('of an older drawing')]);
    const s = await storage({ Open: of(3, 20), New: of(2, 20) });
    const keeper = new RecordingKeeper({ store: s.backend.timeLapses, projects: () => s.backend.projects.list(), openProject: s.ids.Open, recorder: null, isBusy: () => false, lost: () => {} }), t = { ...s, keeper };
    expect(await give(t, 500, s.ids.Open)).toEqual([true, { Open: 'fff', New: 'pf' }, 'Storage is full. To make room for your drawing, the time-lapse of an older drawing was shortened.']);
    expect(await give(t, 500, s.ids.Open)).toEqual([true, { Open: 'fff', New: '' }, 'Storage is full. To make room for your drawing, the time-lapse of an older drawing was deleted.']);
    expect(await give(t, 500)).toEqual([false, { Open: 'fff', New: '' }, null]);
    expect(await give(t, 30, s.ids.Open)).toEqual([true, { Open: 'ppf', New: '' }, "Storage is full. To make room for your drawing, this drawing's time-lapse was shortened."]);
    expect(await give(t, 30, s.ids.Open)).toEqual([true, { Open: '', New: '' }, "Storage is full. To make room for your drawing, this drawing's time-lapse was deleted."]);
  });

  it('says all of it in one sentence', () => {
    const taken = new Taken();
    for (const id of 'abc') taken.shortened.add(id);
    taken.deleted.add('d');
    taken.own = 'deleted';
    expect(taken.say('the copy', 'the time-lapse of “Fox”')).toBe(
      'Storage is full. To make room for the copy, the time-lapses of 3 older drawings were shortened, that of another was deleted and the time-lapse of “Fox” was deleted.');
  });

  it('has what is left of drawings that are gone first, and says nothing of that', async () => {
    const s = await storage({ Old: of(3, 20) });
    await record(s.backend, 'gone', of(1, 1));
    expect(await give(s, 16)).toEqual([true, { Old: 'fff' }, null]);
    expect((await give(s, 16))[1]).toEqual({ Old: 'pff' });
  });

  it('comes of deleting alone where nothing can be put any more', async () => {
    const s = await storage({ Old: of(1, 20), New: of(2, 20) }), { timeLapses } = s.backend;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(timeLapses, 'write').mockRejectedValue(new StorageQuotaError('full'));
    expect(await give(s, 50)).toEqual([true, {}, 'Storage is full. To make room for your drawing, the time-lapses of 2 older drawings were deleted.']);
  });

  it('comes of whole recordings from the first on that can’t be made smaller for want of room, which is said', async () => {
    const s = await storage({ Old: of(3, 20), Mid: of(3, 20), New: of(3, 20) }), tried = overfull(s.backend);
    expect(await give(s, 16)).toEqual([true, { Mid: 'fff', New: 'fff' }, 'Storage is full. To make room for your drawing, the time-lapse of an older drawing was deleted.']);
    // The others weren't even tried, or all would have lost their frames without a word.
    expect(new Set(tried)).toEqual(new Set([s.ids.Old]));
    expect(await give(s, 70)).toEqual([true, {}, 'Storage is full. To make room for your drawing, the time-lapses of 2 older drawings were deleted.']);
  });

  it('comes of the others where one can’t be read', async () => {
    const s = await storage({ Old: of(2, 20), New: of(2, 20) }), { timeLapses } = s.backend, read = timeLapses.record.bind(timeLapses);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(timeLapses, 'record').mockImplementation((id, n) => (id === s.ids.Old ? Promise.reject(new DOMException('', 'UnknownError')) : read(id, n)));
    expect((await give(s, 16)).slice(0, 2)).toEqual([true, { Old: 'ff', New: 'pf' }]);
  });

  it('leaves films that play to their end', async () => {
    const s = await storage({ Old: of(4, 20) }), { timeLapses } = s.backend;
    const last = async () => {
      const { records } = (await timeLapses.header(s.ids.Old))!;
      const film = new Film({ records, record: n => timeLapses.record(s.ids.Old, n) }, { seconds: 15, background: 255, last: null, show: () => {} });
      await film.seek(film.length);
      const { isDamaged, picture } = film;
      film.close();
      return { isDamaged, data: [...picture.data] };
    }, before = await last();
    expect(before.isDamaged).toBe(false);
    await give(s, 50);
    expect([await s.left(), await last()]).toEqual([{ Old: 'pppf' }, before]);
  });
});

describe('what is to be stored where storage is full', () => {
  it('is stored again each time that there is more room, for twice as much as the time before', async () => {
    expect([roomFor(0, 0), roomFor(8e6, 0), roomFor(50e6, 0), roomFor(50e6, 2)]).toEqual([250e3, 16e6, 100e6, 400e6]);
    const makeRoom = vi.fn(async (bytes: number) => bytes < 400e6), store = vi.fn(async () => { throw new StorageQuotaError('full'); });
    await expect(withRoom(store, () => 50e6, makeRoom)).rejects.toThrow(StorageQuotaError);
    expect(makeRoom.mock.calls).toEqual([[100e6], [200e6], [400e6]]);
    expect(store).toHaveBeenCalledTimes(3);
    // Nothing else is a reason to make any, and without anything to make it there is none.
    makeRoom.mockClear();
    await expect(withRoom(async () => { throw new Error('No'); }, () => 1, makeRoom)).rejects.toThrow('No');
    await expect(withRoom(store, () => 1, undefined)).rejects.toThrow(StorageQuotaError);
    expect(makeRoom).not.toHaveBeenCalled();
    expect(await withRoom(async () => 'stored', () => 1, makeRoom)).toBe('stored');
  });
});
