import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Rng } from '../src/engine/rng.ts';
import { StorageQuotaError } from '../src/storage/errors.ts';
import type { MockBackend } from '../src/storage/testing/mock-backend.ts';
import { Film } from '../src/time-lapse/film.ts';
import type { Choice, Way } from '../src/time-lapse/shorten.ts';
import { installStreams } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { inHand } from './selection-editor.ts';
import { W, apart, picture } from './stack-editor.ts';
import { hasColour, offBy, recordedEditor, recorderOf, seen, settled, stored, type RecordedEditor } from './time-lapse-editor.ts';

// Records of the drawing that is being recorded are made smaller: whatever is
// undone, redone, drawn, stored or opened again after that, the recording ends
// with the drawing and has nothing in it that was undone.

beforeEach(() => {
  installStreams();
  installPixelCanvas({ matrices: true });
});
let open: RecordedEditor[] = [];
function close(s: RecordedEditor) {
  s.app._recorder?.end();
  s.app._keeper.rest();
  clearTimeout(s.app._saveTimer);
  s.app._saveTimer = s.app._recorder = s.app._currentProject = null;
}
afterEach(() => {
  open.forEach(close);
  open = [];
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

const atOnce = async () => {};
const header = (s: RecordedEditor) => s.backend.timeLapses!.header(s.project.id);

/** Has records end after so many frames. */
function shortRecords(s: RecordedEditor, frames: number) {
  vi.spyOn(recorderOf(s), '_isFull').mockImplementation(((head: { frames: number }) => head.frames > frames) as never);
}

async function begun(frames = 2) {
  const s = await recordedEditor('paper a', { active: 'a', tool: 'pencil' });
  open.push(s);
  shortRecords(s, frames);
  // A step, as nothing is stored before there is one, beside where the others paint.
  s.fill(100, 0, 8, 8, [9, 9, 9, 255]);
  await settled(s);
  await s.save();
  return s;
}

/** A step of its own colour, on pixels that are halved without being mixed with others. */
const colourOf = (i: number) => [40 + 40 * (i % 5), 40 + 40 * (Math.floor(i / 5) % 5), 250, 255];
function step(s: RecordedEditor, i: number) {
  s.fill(8 * (i % 12), 8 * (Math.floor(i / 12) % 8), 8, 8, colourOf(i) as [number, number, number, number]);
}

async function reloaded(s: RecordedEditor, frames = 2) {
  close(s);
  open = open.filter(other => other !== s);
  const editor = inHand(await s.reload(), { tool: 'pencil', live: true });
  const next = { ...s, ...editor, ctx: () => editor.app._buildContextValue() } as RecordedEditor;
  next.canvas.composite();
  await recorderOf(next)._opened;
  shortRecords(next, frames);
  open.push(next);
  return next;
}

/** So many steps, each recorded and all stored. */
async function draw(s: RecordedEditor, from: number, to: number) {
  for (let i = from; i < to; i++) {
    step(s, i);
    await settled(s);
  }
  await s.save();
}

/** Which steps' colours are anywhere in what is stored. */
async function shown(s: RecordedEditor): Promise<number[]> {
  const all = await stored(s.backend, s.project.id);
  return Array.from({ length: 24 }, (_, i) => i).filter(i => all.some(frame => hasColour(frame, colourOf(i), 5)));
}

/** How far what is recorded ends from the drawing, which a halved record has at half its size. */
function lastIsOff(s: RecordedEditor): number {
  const { width, data } = recorderOf(s)._last;
  if (width === W) return offBy(s);
  expect(width).toBe(W / 2);
  const whole = seen(picture(s));
  return apart(seen(data), Uint8ClampedArray.from(data, (_, i) => {
    const at = 4 * (2 * Math.floor((i >> 2) / width) * W + 2 * ((i >> 2) % width)) + i % 4;
    return (whole[at] + whole[at + 4] + whole[at + 4 * W] + whole[at + 4 * W + 4]) / 4;
  }));
}

const upTo = (n: number) => Array.from({ length: n }, (_, i) => i);
const kinds = (s: RecordedEditor) => recorderOf(s)._records.map(({ n, detail, begins }: any) => `${n} ${detail} ${begins}`);

describe('records of the drawing that is recorded', () => {
  it('are made smaller here and in storage at once, and it goes on as if nothing had been', async () => {
    const s = await begun(), recorder = recorderOf(s);
    await draw(s, 0, 7);
    const before = await header(s), n = before!.records.length;
    expect(n).toBe(4);
    const freed = await recorder.shorten([{ n: 1, way: 'half' }, { n: 2, way: 'picture' }], atOnce);
    const after = await header(s);
    expect(before!.bytes - after!.bytes).toBe(freed);
    expect(after).toMatchObject({ revision: before!.revision + 1, records: recorder._records, steps: recorder._marks });
    expect(kinds(s)).toEqual(['1 half start', '2 picture on', '3 full start', '4 full on']);
    // Nothing of that is written once more, and the next step goes on in the newest record.
    const write = vi.spyOn(s.backend.timeLapses!, 'write');
    await recorder.store(recorder.standing());
    expect(write).not.toHaveBeenCalled();
    await draw(s, 7, 8);
    expect(await header(s)).toMatchObject({ revision: before!.revision + 2, records: [{ detail: 'half' }, { detail: 'picture' }, { frames: 3 }, { frames: 3 }] });
    expect(lastIsOff(s)).toBeLessThanOrEqual(4);
    expect((await stored(s.backend, s.project.id)).at(-1)!.data).toEqual(recorder._last.data);
  });

  it('stay as they are where they are the newest, here or in storage, or another tab has changed the recording', async () => {
    const s = await begun(), recorder = recorderOf(s), { timeLapses } = s.backend, write = vi.spyOn(timeLapses!, 'write');
    const shorten = (n: number, way: Way = 'half') => recorder.shorten([{ n, way }] as Choice[], atOnce), counts = () => recorder._records.map(({ frames }: any) => frames);
    await draw(s, 0, 4);
    expect(counts()).toEqual([3, 3]);
    write.mockClear();
    expect(await shorten(2)).toBeNull();
    expect(await shorten(9)).toBeNull();
    // The next one isn't stored yet.
    step(s, 4);
    await settled(s);
    expect(counts()).toEqual([3, 3, 2]);
    expect(await shorten(2)).toBeNull();
    await s.save();
    // The next ones are undone here, and not yet there.
    for (let i = 0; i < 3; i++) s.canvas.undo();
    write.mockClear();
    expect(counts()).toEqual([3]);
    expect(await shorten(1)).toBeNull();
    expect(write).not.toHaveBeenCalled();
    for (let i = 0; i < 3; i++) s.canvas.redo();
    await settled(s);
    await s.save();
    const { revision, ...now } = (await header(s))!;
    await timeLapses!.write({ header: { ...now, revision: revision + 1 }, from: revision, cut: [], add: [] });
    write.mockClear();
    expect(await shorten(1)).toBeNull();
    expect(write).not.toHaveBeenCalled();
    expect(kinds(s)[0]).toBe('1 full start');
  });

  it('have what is undone cut off, one at half its size like any other, and of a picture all', async () => {
    const s = await begun(3);
    await draw(s, 0, 9);
    const recorder = recorderOf(s);
    expect(recorder._records.map(({ frames }: any) => frames)).toEqual([4, 4, 4]);
    await recorder.shorten([{ n: 1, way: 'picture' }, { n: 2, way: 'half' }], atOnce);
    for (let i = 0; i < 4; i++) s.canvas.undo();
    await settled(s);
    await s.save();
    // Into the middle of the one that was halved: the page has to be taken whole for the next.
    expect(recorder._records.map(({ n, frames, detail }: any) => [n, frames, detail])).toEqual([[1, 1, 'picture'], [2, 3, 'half']]);
    expect(await shown(s)).toEqual(upTo(5));
    step(s, 20);
    await settled(s);
    await s.save();
    expect(kinds(s)).toEqual(['1 picture start', '2 half start', '3 full start']);
    expect(await shown(s)).toEqual([...upTo(5), 20]);
    expect(lastIsOff(s)).toBeLessThanOrEqual(4);
    // Back to where there is nothing but the picture before: what stands is recorded with it anew.
    for (let i = 0; i < 4; i++) s.canvas.undo();
    await settled(s);
    await s.save();
    expect(await shown(s)).toEqual(upTo(2));
    expect(lastIsOff(s)).toBeLessThanOrEqual(4);
  });

  it('are what another tab finds that had recorded them, and that goes on from it', async () => {
    const s = await begun(), recorder = recorderOf(s);
    await draw(s, 0, 6);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    // Another tab gives room: as `RecordingKeeper` does with the recordings of others.
    const { RecordingKeeper, Taken } = await import('../src/time-lapse/keeper.ts');
    const other = new RecordingKeeper({ store: s.backend.timeLapses, projects: () => s.backend.projects.list(), openProject: null, recorder: null, isBusy: () => false, lost: () => {} }), taken = new Taken();
    expect(await other.giveRoom(1, null, taken)).toBe(true);
    expect((await header(s))!.records[0].detail).toBe('picture');
    step(s, 6);
    await settled(s);
    await Promise.all([recorder.shorten([{ n: 2, way: 'half' }], atOnce), s.save()]);
    await settled(s);
    step(s, 7);
    await settled(s);
    await s.save();
    // What wasn't stored yet is one moment in the film; nothing is lost of what is.
    expect((await header(s))!).toMatchObject({ records: recorder._records });
    expect((await header(s))!.records[0].detail).toBe('picture');
    expect(await shown(s)).toEqual(expect.arrayContaining([4, 5, 6, 7]));
    expect((await stored(s.backend, s.project.id)).at(-1)!.data).toEqual(recorderOf(s)._last.data);
    expect(lastIsOff(s)).toBeLessThanOrEqual(4);
  });

  it('are read anew if steps in them are undone in the very moment that they are stored', async () => {
    const s = await begun(), recorder = recorderOf(s), store = s.backend.timeLapses!;
    await draw(s, 0, 6);
    const write = store.write.bind(store);
    vi.spyOn(store, 'write').mockImplementationOnce(async change => {
      for (let i = 0; i < 5; i++) s.canvas.undo();
      return write(change);
    });
    expect(await recorder.shorten([{ n: 1, way: 'half' }], atOnce)).toBeGreaterThan(0);
    await settled(s);
    await s.save();
    expect(await shown(s)).toEqual([0]);
    expect(lastIsOff(s)).toBeLessThanOrEqual(4);
  });

  it('stay as they were where that can’t be stored', async () => {
    const s = await begun(), recorder = recorderOf(s);
    await draw(s, 0, 5);
    vi.spyOn(s.backend.timeLapses!, 'write').mockRejectedValueOnce(new Error('No'));
    await expect(recorder.shorten([{ n: 1, way: 'picture' }], atOnce)).rejects.toThrow('No');
    expect(kinds(s)[0]).toBe('1 full start');
    // What comes next is stored as ever.
    await draw(s, 5, 6);
    expect(await shown(s)).toEqual(upTo(6));
  });

  it('are lost whole, the oldest first, where storage is too full for a smaller one, which is said, and all others stay', async () => {
    const s = await begun(), recorder = recorderOf(s), store = s.backend.timeLapses!, write = store.write.bind(store);
    await draw(s, 0, 5);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    // As Chromium does it where the browser allows less than there is by now: what is to go goes, and nothing can be put in its place.
    vi.spyOn(store, 'write').mockImplementation(async change => {
      if (change.add.length === 0) return write(change);
      await write({ ...change, header: (await header(s))!, add: [] });
      throw new StorageQuotaError('full');
    });
    // It takes more than one may.
    recorder._records[0].bytes = 200e6;
    await s.app._keeper._keep();
    expect(kinds(s)).toEqual(['2 full start', '3 full on']);
    expect(await header(s)).toMatchObject({ records: recorder._records });
    expect(s.app._notice).toBe('Storage is full, so this drawing\'s time-lapse was shortened.');
    vi.mocked(store.write).mockRestore();
    await draw(s, 5, 6);
    expect(lastIsOff(s)).toBeLessThanOrEqual(4);
    const film = new Film(recorder.source(), { seconds: 15, background: 255, last: null, show: () => {} });
    await film.seek(film.length);
    expect(film.isDamaged).toBe(false);
    film.close();
  });

  it.each(Array.from({ length: 12 }, (_, i) => i + 1))('end with the drawing, and have nothing that is undone, whatever comes when (%i)', async seed => {
    const rng = new Rng(seed), often = (share: number) => rng.next() < share;
    let s = await begun(), made = 0;
    /** The steps that stand, by number, and those that can be redone. */
    let done: number[] = [], undone: number[] = [];
    for (let turn = 0; turn < 40; turn++) {
      const what = rng.next();
      if (what < 0.45 && made < 24) {
        step(s, made);
        done.push(made++);
        undone = [];
      } else if (what < 0.6 && done.length) {
        for (let i = 0; i < 1 + rng.next() * 4 && done.length; i++) {
          s.canvas.undo();
          undone.push(done.pop()!);
        }
      } else if (what < 0.68 && undone.length) {
        s.canvas.redo();
        done.push(undone.pop()!);
      } else if (what < 0.9) {
        const recorder = recorderOf(s), older = recorder._records.slice(0, -1), record = older[Math.floor(rng.next() * older.length)];
        if (record) await recorder.shorten([{ n: record.n, way: { full: often(0.7) ? 'half' : 'picture', half: 'picture', picture: 'gone' }[record.detail as string] }], atOnce);
      } else if (what < 0.95) {
        await settled(s);
        await s.save();
        s = await reloaded(s);
      }
      if (often(0.6)) await settled(s);
      if (often(0.4)) await s.save();
    }
    await settled(s);
    expect(lastIsOff(s)).toBeLessThanOrEqual(4);
    await s.save();
    // (What was recorded after a save had begun comes by itself, a moment later.)
    await s.app._storeTimeLapse();
    const seen = await shown(s), all = await stored(s.backend, s.project.id);
    expect(seen.filter(i => !done.includes(i))).toEqual([]);
    expect(done.filter(i => !seen.includes(i))).toEqual([]);
    expect(all.at(-1)!.data).toEqual(recorderOf(s)._last.data);
    expect(await header(s)).toMatchObject({ bytes: all.length ? expect.any(Number) : 0, records: recorderOf(s)._records });
    // And a film of it can be watched to its end.
    const film = new Film(recorderOf(s).source(), { seconds: 15, background: 255, last: null, show: () => {} });
    await film.seek(film.length);
    expect(film.isDamaged).toBe(false);
    film.close();
  }, 20_000);
});
