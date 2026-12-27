import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clockTime, spokenTime, TimeLapseDialog, type TimeLapseViewing } from '../src/components/time-lapse-dialog.ts';
import { Film, type FilmSource } from '../src/time-lapse/film.ts';
import type { Picture } from '../src/time-lapse/picture-codec.ts';
import type { TimeLapseSettings } from '../src/time-lapse/settings.ts';
import type { MadeVideo } from '../src/time-lapse/video/make-video.ts';
import { FileProblem, NO_VIDEO_ENCODER, VIDEO_NOT_FINISHED } from '../src/files/file-problem.ts';
import * as helpers from '../src/utils/canvas-helpers.ts';
import { NotLoaded } from '../src/utils/load-part.ts';
import { installStreams, polyfillModalDialogs } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { Recording, pathAlong, type Colour } from './time-lapse-recording.ts';

const WHITE: Colour = [255, 255, 255, 255], RED: Colour = [200, 30, 20, 255], NOTHING: Colour = [0, 0, 0, 0];
const SETTINGS: TimeLapseSettings = { record: true, told: true, seconds: 30, background: 'white' };

/** The time that the page has, which goes on only frame by frame. */
let now = 0;
let frames = new Map<number, FrameRequestCallback>();
const dialogs: TimeLapseDialog[] = [];
beforeEach(() => {
  installStreams();
  installPixelCanvas();
  polyfillModalDialogs();
  now = 1000;
  frames = new Map();
  let id = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => { frames.set(++id, run); return id; });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => { frames.delete(id); });
});
afterEach(() => {
  for (const dialog of dialogs.splice(0)) dialog.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Strokes across a page, of so many seconds together. */
async function drawn(seconds: number, page: Colour = WHITE) {
  const recording = new Recording();
  await recording.begin('start', 20, 16, () => page);
  for (let i = 0; i < 4; i++) {
    await recording.frame({ x: 0, y: 0, w: 20, h: 16 }, (_x, y, was) => (y >> 1 === 2 * i ? RED : was), { strokes: [pathAlong([[0, 4 * i + 1], [20, 4 * i + 1]], 1)], ms: seconds * 250 });
  }
  return recording;
}

async function opened(source: FilmSource | Promise<FilmSource>, { settings = {} as Partial<TimeLapseSettings>, on = true as boolean | null, last = null as Picture | null, isStored = () => true, view = 'film',
  others = vi.fn(async () => ({ bytes: 0, drawings: 0 })), ...viewing }: Partial<TimeLapseViewing> & {
  settings?: Partial<TimeLapseSettings>; on?: boolean | null; last?: Picture | null; isStored?: () => boolean; view?: string; others?: () => Promise<{ bytes: number; drawings: number }>;
} = {}) {
  const dialog = new TimeLapseDialog() as any;
  dialogs.push(dialog);
  dialog.settings = { ...SETTINGS, ...settings };
  dialog.recording = { on, hasSteps: true };
  document.body.append(dialog);
  const record = vi.fn((on: boolean) => { dialog.recording = { on, hasSteps: true }; }), changes = { delete: vi.fn(async (): Promise<'deleted' | 'kept' | 'failed'> => 'deleted') };
  const recordNew = vi.fn((record: boolean) => { dialog.settings = { ...dialog.settings, record }; });
  const remember = vi.fn(look => { dialog.settings = { ...dialog.settings, ...look }; });
  const deleteAll = vi.fn(async (): Promise<'deleted' | 'kept' | 'failed'> => 'deleted');
  const reload = vi.fn(), videos = vi.fn(async (): Promise<any> => ({ makeVideo: vi.fn() }));
  dialog.show({ name: 'Dragon', page: { width: 20, height: 16 }, open: async () => ({ source: await source, isStored, last }), changes, ours: { record, recordNew, others, deleteAll }, remember, videos, reload, ...viewing });
  const root: ShadowRoot = dialog.shadowRoot, $ = <E extends HTMLElement = HTMLElement>(selector: string) => root.querySelector<E>(selector)!;
  if (view) await vi.waitFor(() => expect(dialog._view).toBe(view));
  const settle = async () => {
    await dialog._film?.seek(dialog._film.time);
    // (What plays on waits for the picture first.)
    for (let i = 0; i < 5; i++) await dialog.updateComplete;
  };
  await settle();
  return {
    dialog, root, $, changes, record, deleteAll, recordNew, remember, reload, settle,
    button: (name: string) => [...root.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent!.trim()) === name) as HTMLButtonElement,
    chip: (text: string) => [...root.querySelectorAll('label.chip')].find(c => c.textContent!.trim().startsWith(text))!.querySelector('input')!,
    text: () => $('.body').textContent!.replace(/\s+/g, ' ').trim(),
    /** What the footer says, and its buttons, one that can't be used in brackets. */
    foot: () => [$('.video')?.textContent!.replace(/\s+/g, ' ').trim() ?? '', ...[...root.querySelectorAll('footer button')].map(b => (b.getAttribute('aria-disabled') === 'true' ? `(${b.textContent!.trim()})` : b.textContent!.trim()))],
    said: () => $('.sr-only[role=status]').textContent,
    scrubber: () => $<HTMLInputElement>('input[type=range]'),
    canvas: () => $<HTMLCanvasElement>('.stage canvas'),
    /** The page goes on by so many seconds, 50 ms at a time. */
    async play(seconds: number) {
      for (let i = 0; i < seconds * 20 && frames.size; i++) {
        now += 50;
        const due = [...frames.values()];
        frames.clear();
        for (const run of due) run(now);
        await settle();
      }
    },
    async press(key: string, on: Element = $('.play'), init: KeyboardEventInit = {}) {
      const e = new KeyboardEvent('keydown', { key, bubbles: true, composed: true, cancelable: true, ...init });
      on.dispatchEvent(e);
      await settle();
      return e.defaultPrevented;
    },
  };
}
const pixels = (canvas: HTMLCanvasElement) => canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;

it('says times as a clock does, and as a person does', () => {
  expect([0, 9, 72, 860, 3723].map(clockTime)).toEqual(['0:00', '0:09', '1:12', '14:20', '1:02:03']);
  expect([0, 1, 12, 60, 61, 135].map(spokenTime)).toEqual(['0 seconds', '1 second', '12 seconds', '1 minute', '1 minute 1 second', '2 minutes 15 seconds']);
});

describe('a film', () => {
  it('plays as it opens, to its end, and once more from the beginning', async () => {
    const s = await opened(await drawn(10));
    expect(s.dialog.open).toBe(true);
    expect(s.root.activeElement).toBe(s.button('Pause'));
    expect([s.$('.subtitle').textContent, s.canvas().getAttribute('aria-label'), s.canvas().width, s.canvas().height]).toEqual(['“Dragon”', 'Time-lapse of Dragon', 20, 16]);
    const length = s.dialog._film.length;
    expect(s.$('.clock').textContent).toBe(`0:00 / ${clockTime(Math.round(length))}`);
    expect(pixels(s.canvas()).every((value, i) => value === (i % 4 === 3 ? 255 : 255))).toBe(true);
    await s.play(3);
    expect(s.dialog._film.time).toBeCloseTo(3, 5);
    expect(Number(s.scrubber().value)).toBeCloseTo(3, 1);
    // What is on the stage is the film's picture.
    expect(pixels(s.canvas())).toEqual(s.dialog._film.picture.data);
    expect(pixels(s.canvas()).some((value, i) => i % 4 === 1 && value < 100)).toBe(true);
    expect(s.said()).toBe('');
    await s.play(60);
    expect(s.dialog._film.time).toBe(length);
    expect([s.said(), s.button('Play') !== undefined, frames.size]).toEqual(['The end', true, 0]);
    s.button('Play').click();
    await s.settle();
    await s.play(0.1);
    expect(s.dialog._film.time).toBeCloseTo(0.1, 5);
    expect(s.scrubber().getAttribute('aria-valuetext')).toMatch(/^0 seconds of/);
  });

  it('goes on by no more than a tenth of a second for a page that was hidden', async () => {
    const s = await opened(await drawn(10));
    now += 60_000;
    await s.play(0.05);
    expect(s.dialog._film.time).toBeCloseTo(0.1, 5);
  });

  it('waits on the finished picture where somebody wants no motion', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(prefers-reduced-motion: reduce)' }));
    const s = await opened(await drawn(10));
    expect([s.dialog._film.time === s.dialog._film.length, frames.size]).toEqual([true, 0]);
    expect(pixels(s.canvas())).toEqual(s.dialog._film.picture.data);
    s.button('Play').click();
    await s.settle();
    await s.play(0.5);
    expect(s.dialog._film.time).toBeCloseTo(0.5, 5);
  });

  it('has its pixels as they are only where that is several times as large as they are, or lines would be ragged', async () => {
    const isPixelated = async (w: number, h: number) => {
      const recording = new Recording();
      await recording.begin('start', w, h, () => WHITE);
      await recording.frame({ x: 0, y: 0, w: 9, h: 9 }, () => RED, { ms: 500 });
      return (await opened(recording)).canvas().classList.contains('small');
    };
    expect([await isPixelated(20, 16), await isPixelated(320, 180), await isPixelated(400, 300)]).toEqual([true, true, false]);
  });

  it('ends with the drawing as it is, as large as that is recorded', async () => {
    const last = { width: 20, height: 16, data: new Uint8ClampedArray(20 * 16 * 4).fill(90) };
    const s = await opened(await drawn(10), { last });
    await s.press('End', s.scrubber());
    // (A grey of 90 with an alpha of 90, on white.)
    expect(pixels(s.canvas())[0]).toBe(Math.round((90 * 90 + 255 * 165) / 255));
  });

  it('says so where a part of it can’t be read, and shows the rest', async () => {
    const recording = await drawn(10), rows = recording.rows.get(1)!;
    rows[4] = (rows[4] as ArrayBuffer).slice(0, 20);
    const s = await opened(recording);
    await s.press('End', s.scrubber());
    expect(s.$('.damaged').textContent).toBe('Part of the recording couldn\'t be read.');
    expect(pixels(s.canvas()).some((value, i) => i % 4 === 1 && value < 100)).toBe(true);
  });
});

describe('its keys', () => {
  it('play and pause it, but Space only where nothing else is pressed with that', async () => {
    const s = await opened(await drawn(10)), plays = () => s.dialog._plays;
    await s.play(2.5);
    expect(await s.press(' ', s.$('dialog'))).toBe(true);
    expect([plays(), s.said(), frames.size]).toEqual([false, 'Paused at 2 seconds', 0]);
    expect(await s.press('K')).toBe(true);
    expect([plays(), s.said()]).toEqual([true, '']);
    await s.press('k');
    await s.press(' ', s.scrubber());
    expect(plays()).toBe(true);
    // A held key is one press.
    await s.press('k', undefined, { repeat: true });
    for (const own of [s.button('Larger'), s.$('summary'), s.chip('As drawn')]) expect(await s.press(' ', own)).toBe(false);
    await s.press('k', undefined, { ctrlKey: true });
    // (A button's Space comes as its click.)
    expect(await s.press(' ')).toBe(false);
    expect(plays()).toBe(true);
    await s.press('Enter', s.scrubber());
    expect([plays(), s.dialog.open]).toEqual([true, true]);
  });

  it('go through it on the scrubber, and never reach the app', async () => {
    const s = await opened(await drawn(20)), time = () => s.dialog._film.time, app = vi.fn();
    document.body.addEventListener('keydown', app);
    await s.press('k');
    const length = s.dialog._film.length, went: number[] = [];
    for (const key of ['Home', 'ArrowRight', 'ArrowUp', 'ArrowLeft', 'PageUp', 'PageDown', 'ArrowDown', 'ArrowDown', 'End', 'ArrowRight']) {
      expect(await s.press(key, s.scrubber()), key).toBe(true);
      went.push(time());
    }
    expect(went).toEqual([0, 1, 2, 1, 6, 1, 0, 0, length, length]);
    await s.press('Home', s.scrubber());
    await s.press('PageUp', s.scrubber());
    expect(s.scrubber().getAttribute('aria-valuetext')).toBe(`5 seconds of ${Math.round(length)}`);
    // Elsewhere they are whatever is there's.
    expect(await s.press('ArrowRight', s.button('Larger'))).toBe(false);
    expect(time()).toBe(5);
    document.body.removeEventListener('keydown', app);
    expect(app).not.toHaveBeenCalled();
  });

  it('make it as large as the window, and Escape goes back from there before it closes', async () => {
    const s = await opened(await drawn(10)), escape = () => s.$('dialog').dispatchEvent(new Event('cancel', { cancelable: true }));
    s.$('summary').focus();
    await s.press('f', s.$('summary'));
    expect([s.dialog.larger, s.dialog.hasAttribute('larger')]).toEqual([true, true]);
    // What had the keyboard doesn't show now.
    expect(s.root.activeElement).toBe(s.button('Smaller'));
    escape();
    expect([s.dialog.larger, s.dialog.open]).toEqual([false, true]);
    s.button('Smaller').click();
    expect(s.dialog.larger).toBe(true);
    await s.press('F');
    expect(s.dialog.larger).toBe(false);
    escape();
    await s.dialog.updateComplete;
    expect([s.dialog.open, frames.size]).toEqual([false, 0]);
  });
});

describe('the scrubber', () => {
  it('pauses the film while it is held, and lets it play on after', async () => {
    const s = await opened(await drawn(20)), pointer = (type: string, on: EventTarget) => on.dispatchEvent(new MouseEvent(type, { bubbles: true, composed: true, button: 0 }));
    const move = async (to: number) => {
      s.scrubber().value = String(to);
      s.scrubber().dispatchEvent(new Event('input', { bubbles: true }));
      await s.settle();
    };
    pointer('pointerdown', s.scrubber());
    await s.play(1);
    expect(s.dialog._film.time).toBe(0);
    for (const to of [8, 3.5, 11]) {
      await move(to);
      expect(s.dialog._film.time).toBe(to);
      expect(pixels(s.canvas())).toEqual(s.dialog._film.picture.data);
    }
    expect([s.$('.clock').textContent!.split(' ')[0], s.scrubber().getAttribute('aria-valuetext')!.split(' of')[0]]).toEqual(['0:11', '11 seconds']);
    // (Let go of beside it.)
    pointer('pointerup', window);
    await s.settle();
    await s.play(1);
    expect(s.dialog._film.time).toBeCloseTo(12, 5);
    // One that was paused stays so, and so does one that is dragged to its end.
    await s.press('k');
    pointer('pointerdown', s.scrubber());
    await move(4);
    pointer('pointerup', window);
    await s.settle();
    expect([s.dialog._plays, frames.size]).toEqual([false, 0]);
    await s.press('k');
    pointer('pointerdown', s.scrubber());
    await move(s.dialog._film.length);
    pointer('pointerup', window);
    await s.settle();
    expect([s.dialog._plays, s.dialog._film.time === s.dialog._film.length]).toEqual([false, true]);
  });

  it('isn’t read out each second while the film plays', async () => {
    const s = await opened(await drawn(20)), spoken = () => s.scrubber().getAttribute('aria-valuetext')!.split(' ')[0];
    await s.play(2);
    expect(spoken()).toBe('2');
    s.scrubber().focus();
    await s.play(3.1);
    expect([s.$('.clock').textContent!.split(' ')[0], spoken()]).toEqual(['0:05', '2']);
    await s.press('ArrowRight', s.scrubber());
    expect(spoken()).toBe('6');
  });
});

describe('what it can be', () => {
  it.each([[8, []], [20, ['15 s']], [70, ['15 s', '30 s', '1 min']], [300, ['15 s', '30 s', '1 min', '2 min']]] as const)('is no longer than it took to draw, which was %i seconds', async (seconds, offered) => {
    const s = await opened(await drawn(seconds), { settings: { seconds: 60 } }), chips = () => [...s.root.querySelectorAll('label.chip')].map(c => c.textContent!.replace(/\s+/g, ' ').trim());
    const asDrawn = `As drawn ${clockTime(Math.round(s.dialog._asDrawn))}`;
    expect(chips()).toEqual([...offered, asDrawn]);
    // What was chosen for a longer drawing doesn't make this one slower than it was drawn.
    const isLong = seconds > 60;
    expect(s.$('label.chip.active').textContent!.replace(/\s+/g, ' ').trim()).toBe(isLong ? '1 min' : asDrawn);
    expect(s.dialog._film.length).toBeCloseTo(isLong ? 60 : s.dialog._asDrawn, 5);
  });

  it('is as long as was chosen the next time too, and stays where it was', async () => {
    const s = await opened(await drawn(70));
    await s.press('k');
    s.scrubber().focus();
    await s.press('PageUp', s.scrubber());
    await s.press('PageUp', s.scrubber());
    expect([s.dialog._film.length, s.dialog._film.time]).toEqual([30, 10]);
    s.chip('15 s').click();
    await s.settle();
    expect([s.dialog._film.length, s.dialog._film.time, s.scrubber().max]).toEqual([15, 5, '15']);
    expect(s.remember).toHaveBeenLastCalledWith({ seconds: 15 });
    s.chip('As drawn').click();
    await s.settle();
    expect(s.dialog._film.length).toBeCloseTo(s.dialog._asDrawn, 5);
    expect(s.remember).toHaveBeenLastCalledWith({ seconds: null });
    // What another tab remembers since is for the next film.
    s.dialog.settings = { ...s.dialog.settings, seconds: 60 };
    await s.settle();
    expect(s.$('label.chip.active').textContent).toContain('As drawn');
  });

  it('lies on white or black only where something is see-through', async () => {
    const s = await opened(await drawn(10), { settings: { background: 'black' } });
    expect(s.text()).not.toContain('Background');
    expect(pixels(s.canvas())[0]).toBe(255);
    const other = await opened(await drawn(10, NOTHING), { settings: { background: 'black' } });
    expect(other.text()).toContain('Background');
    expect(pixels(other.canvas())[0]).toBe(0);
    await other.play(4);
    other.chip('White').click();
    await vi.waitFor(() => expect(pixels(other.canvas())[4 * 15 * 20]).toBe(255));
    await other.settle();
    expect(other.remember).toHaveBeenLastCalledWith({ background: 'white' });
    // It plays on from where it was.
    await other.play(1);
    expect(other.dialog._film.time).toBeCloseTo(5, 5);
  });

  it('is offered both also where only the finished drawing lets them through', async () => {
    const s = await opened(await drawn(10), { last: { width: 20, height: 16, data: new Uint8ClampedArray(20 * 16 * 4) } });
    expect(s.text()).toContain('Background');
  });
});

describe('without a film', () => {
  const nothing: FilmSource = { records: [], record: async () => null };

  it('it says that it reads, and plays once that is done, unless it was paused meanwhile or closed', async () => {
    let give!: (source: FilmSource) => void;
    const waiting = () => new Promise<FilmSource>(resolve => { give = resolve; });
    const s = await opened(waiting(), { view: 'reading' });
    expect(s.text()).toContain('Reading…');
    s.button('Pause').click();
    await s.settle();
    give(await drawn(10));
    await vi.waitFor(() => expect(s.dialog._view).toBe('film'));
    await s.settle();
    // As for somebody who wants no motion.
    expect([s.dialog._film.time === s.dialog._film.length, frames.size]).toEqual([true, 0]);
    const closed = await opened(waiting(), { view: 'reading' });
    closed.button('Close').click();
    give(await drawn(10));
    await new Promise(resolve => setTimeout(resolve, 20));
    expect([closed.dialog._film, closed.dialog.open]).toEqual([null, false]);
  });

  it('it has only the blank page: there is nothing to see yet', async () => {
    const recording = new Recording();
    await recording.begin('start', 20, 16, () => WHITE);
    const s = await opened(recording, { view: 'empty' });
    expect(s.text()).toContain('Nothing recorded yet. Draw something, then come back.');
    expect(s.root.querySelector('.transport, label.chip')).toBeNull();
    // Something has the keyboard, or the page behind would.
    expect(s.root.activeElement).toBe(s.button('Close'));
    expect(await s.press('k', s.button('Close'))).toBe(false);
  });

  it('the drawing can be recorded from now on', async () => {
    const s = await opened(nothing, { on: false, view: 'empty' });
    expect(s.text()).toContain('This drawing isn\'t being recorded.');
    s.button('Record from now on').focus();
    s.button('Record from now on').click();
    await s.settle();
    expect(s.record).toHaveBeenCalledExactlyOnceWith(true);
    expect(s.text()).toContain('Nothing recorded yet.');
    expect(s.root.activeElement).toBe(s.button('Close'));
  });

  it('it says why, where the browser can’t or the reading fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const failed = await opened(Promise.reject(new Error('storage')), { view: 'failed' });
    expect(failed.$('.nothing').textContent).toBe('The recording couldn\'t be read.');
    // The film can't be made, or can't begin: there isn't the memory for its pictures, say.
    const noMemory = () => { throw new RangeError('Array buffer allocation failed'); };
    const last = await opened(await drawn(10), { last: Object.defineProperty({ height: 16 } as Picture, 'width', { get: noMemory }), view: 'failed' });
    expect([last.text().startsWith('The recording couldn\'t be read.'), last.root.activeElement]).toEqual([true, last.button('Close')]);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const show = vi.spyOn(Film.prototype as any, '_goTowards').mockImplementation(noMemory);
    await opened(await drawn(10), { view: 'failed' });
    show.mockRestore();
    // The same on another background, as it was there before.
    const other = await opened(await drawn(10, NOTHING));
    vi.spyOn(Film.prototype as any, '_goTowards').mockImplementationOnce(noMemory);
    other.chip('Black').click();
    await vi.waitFor(() => expect(other.dialog._view).toBe('failed'));
    vi.spyOn(helpers, 'canCompress').mockResolvedValue(false);
    const s = await opened(nothing, { view: 'unable' });
    expect(s.text()).toBe('This browser can\'t record drawings.');
  });
});

describe('Recording', () => {
  const switches = (root: ShadowRoot) => [...root.querySelectorAll<HTMLInputElement>('[role=switch]')];

  it('has a switch for the drawing and one for those to come, and what is stored', async () => {
    const recording = await drawn(10), s = await opened(recording);
    recording.records[0].bytes = 12 * 1024 * 1024;
    const other = await opened(recording);
    expect(other.$('summary').textContent!.replace(/\s+/g, ' ')).toBe('RecordingOn · 13 MB');
    expect(switches(s.root).map(box => [box.closest('label')!.textContent!.trim().split('Also')[0], box.checked])).toEqual([['Record this drawing', true], ['Record new drawings', true]]);
    switches(s.root)[0].click();
    await s.settle();
    expect([s.record.mock.calls, s.recordNew.mock.calls]).toEqual([[[false]], []]);
    expect(s.$('summary').textContent).toContain('Off');
    switches(s.root)[1].click();
    await s.settle();
    expect([s.record.mock.calls.length, s.recordNew.mock.calls]).toEqual([1, [[false]]]);
    expect(switches(s.root).map(box => box.checked)).toEqual([false, false]);
    // The film goes on.
    expect(s.dialog._view).toBe('film');
  });

  it('deletes what there is, once that is confirmed', async () => {
    const s = await opened(await drawn(10));
    s.changes.delete.mockResolvedValueOnce('kept').mockResolvedValueOnce('failed');
    for (const failure of [false, true]) {
      s.button('Delete time-lapse…').click();
      await s.settle();
      expect([s.dialog._plays, s.dialog._view, s.$('.error') !== null]).toEqual([false, 'film', failure]);
    }
    expect(s.$('.error').textContent).toBe('The time-lapse couldn\'t be deleted. Try again.');
    s.button('Delete time-lapse…').focus();
    s.button('Delete time-lapse…').click();
    await vi.waitFor(() => expect(s.dialog._view).toBe('empty'));
    await s.settle();
    expect(s.text()).toMatch(/^Nothing recorded yet\..*Nothing is stored$/);
    expect([s.button('Delete time-lapse…'), s.$('.error'), s.root.activeElement]).toEqual([undefined, null, s.button('Close')]);
  });

  it('has what all drawings take where others have one too, and deletes them all once that is confirmed', async () => {
    const others = vi.fn(async () => ({ bytes: 240e6, drawings: 2 })), recording = await drawn(10);
    recording.records[0].bytes = 10e6;
    const s = await opened(recording, { others }), rows = () => [...s.root.querySelectorAll('.stored')].map(row => row.textContent!.replace(/\s+/g, ' ').trim());
    expect(rows()).toEqual(['10 MB, on this device Delete time-lapse…', 'All drawings: 250 MB Delete all…']);
    s.deleteAll.mockResolvedValueOnce('kept').mockResolvedValueOnce('failed');
    for (const failure of [null, 'Not all time-lapses could be deleted. Try again.']) {
      s.button('Delete all…').click();
      await s.settle();
      expect([s.dialog._view, s.$('.error')?.textContent ?? null, rows().length]).toEqual(['film', failure, 2]);
    }
    // One of the two is gone.
    others.mockResolvedValue({ bytes: 100e6, drawings: 1 });
    s.changes.delete.mockResolvedValueOnce('deleted');
    s.button('Delete time-lapse…').click();
    await vi.waitFor(() => expect(s.dialog._view).toBe('empty'));
    await s.settle();
    expect(rows()).toEqual(['Nothing is stored', 'All drawings: 100 MB Delete all…']);
    others.mockResolvedValue({ bytes: 0, drawings: 0 });
    s.button('Delete all…').click();
    await vi.waitFor(() => expect(rows()).toEqual(['Nothing is stored']));
    expect(s.deleteAll.mock.calls).toEqual([[3], [3], [1]]);
  });

  it('says where it was made smaller, and where it waits for room', async () => {
    const recording = await drawn(10);
    recording.records[0].detail = 'half';
    const s = await opened(recording), stored = () => s.$('.stored > span').textContent!.replace(/\s+/g, ' ').trim();
    expect(stored()).toMatch(/^\d+ bytes, on this device\. The oldest part is kept in less detail\.$/);
    s.dialog.recording = { on: true, hasSteps: true, lacksRoom: true };
    await s.settle();
    expect(stored()).toMatch(/in less detail\. Paused: storage is full\.$/);
    expect(s.$('summary').textContent).toMatch(/^Recording\s*Paused · /);
    // Switched off it doesn't wait for any.
    s.dialog.recording = { on: false, hasSteps: true, lacksRoom: true };
    await s.settle();
    expect([stored().includes('Paused'), s.$('summary').textContent!.includes('Off')]).toEqual([false, true]);
  });

  it('says that nothing is stored where only a first picture waits for that, and what waits for room', async () => {
    const page = new Recording();
    await page.begin('start', 20, 16, () => WHITE);
    const stored = (s: Awaited<ReturnType<typeof opened>>) => [s.$('summary').textContent!.replace(/\s+/g, ' ').trim(), s.$('.stored').textContent!.replace(/\s+/g, ' ').trim()];
    // As after all was deleted, or in an older drawing that was never recorded.
    expect(stored(await opened(page, { isStored: () => false, view: 'empty' }))).toEqual(['RecordingOn', 'Nothing is stored']);
    // It is all that is left of one of which every step was undone.
    expect(stored(await opened(page, { view: 'empty' }))).toEqual([expect.stringMatching(/^RecordingOn · \d+ bytes$/), expect.stringMatching(/^\d+ bytes, on this device Delete time-lapse…$/)]);
    let isStored = false;
    const s = await opened(await drawn(10), { isStored: () => isStored });
    s.dialog.recording = { on: true, hasSteps: true, lacksRoom: true };
    await s.settle();
    expect(stored(s)[1]).toMatch(/^\d+ bytes, not stored yet Paused: storage is full\. Delete/);
    isStored = true;
    s.dialog.recording = { on: true, hasSteps: true };
    await s.settle();
    expect(stored(s)[1]).toMatch(/^\d+ bytes, on this device Delete/);
  });

  it('is another tab’s where that edits the drawing', async () => {
    const s = await opened(await drawn(10), { changes: null, on: null });
    expect(s.text()).toContain('Another tab has this drawing open. That is where its recording is switched on and off, or deleted.');
    expect([switches(s.root).length, s.button('Delete time-lapse…')]).toEqual([1, undefined]);
    expect(s.$('summary').textContent).toMatch(/^Recording\d+ bytes$/);
    const none = await opened({ records: [], record: async () => null }, { changes: null, on: null, view: 'empty' });
    expect(none.text()).toContain('Nothing of this drawing is recorded yet.');
  });
});

describe('Make video', () => {
  /** A `makeVideo` whose end is up to the test. */
  function maker() {
    const calls: { of: any; signal: AbortSignal; onProgress: (done: number, total: number) => void; done: (made: Partial<MadeVideo>) => void; fail: (error: unknown) => void }[] = [];
    const makeVideo = vi.fn((of: any, { signal, onProgress }: any) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason));
      calls.push({ of, signal, onProgress, done: made => resolve({ file: new Blob([new Uint8Array(4_200_000)], { type: 'video/mp4' }), width: 1080, height: 1350, seconds: 30, playsAnywhere: true, ...made }), fail: reject });
    }));
    return { calls, videos: vi.fn(async () => ({ makeVideo }) as any) };
  }
  const called = async (calls: unknown[], n = 1) => vi.waitFor(() => expect(calls).toHaveLength(n));
  /** What the browser makes of the key. */
  const escape = (s: { $: (selector: string) => HTMLElement }) => { s.$('dialog').dispatchEvent(new Event('cancel', { cancelable: true })); };
  const share = (canShare = true) => {
    const share = vi.fn(async (_: ShareData) => {});
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(pointer: coarse)' }));
    vi.stubGlobal('navigator', Object.create(navigator, { canShare: { value: () => canShare }, share: { value: share } }));
    return share;
  };
  beforeEach(() => { vi.stubGlobal('VideoEncoder', class {}); });

  it('has the place for what is said of it from the start, or the phone’s sheet would grow by a line', async () => {
    const s = await opened(await drawn(3), { videos: maker().videos }), styles = (s.dialog.constructor as any).styles.map(String).join('');
    expect([s.$('footer .video')?.textContent!.trim(), s.foot()]).toEqual(['', ['', 'Close', 'Make video']]);
    // Two lines of 1.125rem.
    expect(styles).toMatch(/\.video \{\s*flex-basis: 100%;[^}]*min-height: 2\.25rem;/);
  });

  it('makes one of what plays, says how far it is, and has it to download', async () => {
    const { calls, videos } = maker(), last = { width: 20, height: 16, data: new Uint8ClampedArray(20 * 16 * 4).fill(255) }, s = await opened(await drawn(40), { videos, last });
    expect(s.foot()).toEqual(['', 'Close', 'Make video']);
    expect(s.text()).toContain('The video shows everything that was on the page as you drew, also what was painted over, hidden or deleted since.');
    s.button('Make video').focus();
    s.button('Make video').click();
    await s.settle();
    await called(calls);
    // Both at a time would take twice as long.
    expect(s.button('Play')).toBeDefined();
    expect(s.foot()).toEqual(['Making the video… 0%', 'Cancel']);
    expect([s.said(), s.root.activeElement]).toEqual(['Making the video', s.button('Cancel')]);
    expect(calls[0].of).toMatchObject({ seconds: 30, background: 255, last: { width: 20, height: 16 } });
    expect(calls[0].of.source.records).toHaveLength(1);
    calls[0].onProgress(427, 1000);
    await s.settle();
    expect([s.foot()[0], s.$('.bar').getAttribute('aria-valuenow'), s.said()]).toEqual(['Making the video… 42%', '42', 'Making the video']);

    calls[0].done({});
    await vi.waitFor(() => expect(s.foot()).toEqual(['MP4 · 1080 × 1350 · 0:30 · 4.2 MB', 'Close', 'Download']));
    expect([s.said(), s.root.activeElement]).toEqual(['Video ready, 4.2 MB', s.button('Download')]);
    const files: File[] = [];
    vi.stubGlobal('URL', Object.assign(Object.create(URL), { createObjectURL: (file: File) => { files.push(file); return 'blob:it'; }, revokeObjectURL() {} }));
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    s.button('Download').click();
    await s.settle();
    expect(files.map(({ name, size, type }) => [name, size, type])).toEqual([['Dragon time-lapse.mp4', 4_200_000, 'video/mp4']]);
    expect(s.foot()[0]).toBe('MP4 · 1080 × 1350 · 0:30 · 4.2 MBSaved “Dragon time-lapse.mp4”. Look in your downloads.');
    expect([s.dialog.open, s.said()]).toEqual([true, 'Saved “Dragon time-lapse.mp4”. Look in your downloads.']);
  });

  it('is there again for another film, and what was made of the one before is gone', async () => {
    const { calls, videos } = maker(), s = await opened(await drawn(40, NOTHING), { videos });
    s.button('Make video').click();
    await called(calls);
    // While it is made as well as after.
    s.chip('15 s').click();
    await s.settle();
    expect([calls[0].signal.aborted, s.foot(), s.said()]).toEqual([true, ['', 'Close', 'Make video'], '']);
    s.button('Make video').click();
    await called(calls, 2);
    expect(calls[1].of.seconds).toBe(15);
    calls[1].done({});
    await vi.waitFor(() => expect(s.button('Download')).toBeDefined());
    s.chip('Black').click();
    await s.settle();
    expect(s.foot()).toEqual(['', 'Close', 'Make video']);
    // The film on black needn't be there yet.
    s.button('Make video').click();
    await called(calls, 3);
    expect(calls[2].of.background).toBe(0);
    s.dialog.dismiss();
    expect(calls[2].signal.aborted).toBe(true);
  });

  it('is called off by Cancel or Escape, which leaves the dialog open', async () => {
    const { calls, videos } = maker(), s = await opened(await drawn(40), { videos });
    for (const [n, stop] of [async () => s.button('Cancel').click(), async () => escape(s)].entries()) {
      s.button('Make video').focus();
      s.button('Make video').click();
      await called(calls, n + 1);
      await s.settle();
      await stop();
      await s.settle();
      expect([calls[n].signal.aborted, s.dialog.open, s.foot(), s.root.activeElement]).toEqual([true, true, ['', 'Close', 'Make video'], s.button('Make video')]);
      calls[n].onProgress(1, 2);
    }
    await s.settle();
    expect(s.foot()).toEqual(['', 'Close', 'Make video']);
    escape(s);
    expect(s.dialog.open).toBe(false);
  });

  it('can be called off, and pressed again, before what makes them is there', async () => {
    const { calls, videos } = maker(), waits: (() => void)[] = [], s = await opened(await drawn(40), {
      videos: () => new Promise(resolve => { waits.push(() => resolve(videos())); }),
    });
    s.button('Make video').click();
    await s.settle();
    s.button('Cancel').click();
    await s.settle();
    s.button('Make video').click();
    await s.settle();
    for (const go of waits) go();
    await called(calls);
    await s.settle();
    expect([calls.length, calls[0].signal.aborted, s.foot()[0]]).toEqual([1, false, 'Making the video… 0%']);
  });

  it('shares it where the device can, and says why if that fails', async () => {
    const sharing = share(), { calls, videos } = maker(), s = await opened(await drawn(40), { videos });
    s.button('Make video').click();
    await called(calls);
    calls[0].done({});
    await vi.waitFor(() => expect(s.foot().slice(1)).toEqual(['Close', 'Share…', 'Download']));
    const after = async () => {
      s.button('Share…').click();
      await vi.waitFor(() => expect(s.dialog._isSharing).toBe(false));
      await s.settle();
      return s.foot()[0].replace(/.*MB/, '');
    };
    expect(await after()).toBe('');
    expect(sharing.mock.calls[0][0].files!.map(({ name, type }) => [name, type])).toEqual([['Dragon time-lapse.mp4', 'video/mp4']]);
    for (const [name, says] of [['AbortError', ''], ['NotAllowedError', 'The video is ready now. Press Share again.'], ['DataError', 'Couldn\'t share the video. Download it instead.']]) {
      sharing.mockRejectedValueOnce(new DOMException('No', name));
      expect(await after()).toBe(says);
    }
  });

  it('isn’t shared where the device can’t', async () => {
    share(false);
    const { calls, videos } = maker(), s = await opened(await drawn(40), { videos });
    s.button('Make video').click();
    await called(calls);
    calls[0].done({ playsAnywhere: false });
    // VP9.
    await vi.waitFor(() => expect(s.foot()).toEqual(['MP4 · 1080 × 1350 · 0:30 · 4.2 MBSome apps can\'t play this video.', 'Close', 'Download']));
  });

  it('wants a shorter length for a film of more than ten minutes', async () => {
    const { videos } = maker(), s = await opened(await drawn(700), { videos, settings: { seconds: null } });
    expect(s.dialog._film.length).toBeGreaterThan(600);
    expect(s.foot()).toEqual(['Choose a shorter length to make a video.', 'Close', '(Make video)']);
    s.button('Make video').click();
    await s.settle();
    expect([videos.mock.calls.length, s.said()]).toEqual([0, 'Choose a shorter length to make a video.']);
    s.chip('1 min').click();
    await s.settle();
    expect(s.foot()).toEqual(['', 'Close', 'Make video']);
  });

  it('isn’t there where the browser has no encoder, or turns out to have none for this', async () => {
    const NONE = 'This browser can\'t make videos. Chrome, Edge, Safari 16.4 or later, and Firefox on a computer can.';
    const { calls, videos } = maker(), s = await opened(await drawn(40), { videos });
    s.button('Make video').click();
    await called(calls);
    calls[0].fail(new FileProblem(NO_VIDEO_ENCODER));
    await vi.waitFor(() => expect(s.foot()).toEqual([NONE, 'Close']));
    expect(s.text()).not.toContain('The video shows');
    s.chip('15 s').click();
    await s.settle();
    expect(s.foot()).toEqual([NONE, 'Close']);
    vi.stubGlobal('VideoEncoder', undefined);
    expect((await opened(await drawn(40), { videos })).foot()).toEqual([NONE, 'Close']);
  });

  it('can be tried again after a failure, or the app reloaded where it was updated meanwhile', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { calls, videos } = maker(), s = await opened(await drawn(40), { videos });
    s.button('Make video').focus();
    s.button('Make video').click();
    await called(calls);
    calls[0].fail(new FileProblem(VIDEO_NOT_FINISHED));
    await vi.waitFor(() => expect(s.foot()).toEqual(['The video couldn\'t be finished. Try again.', 'Close', 'Try again']));
    expect([s.$('.video [role=alert]') !== null, s.root.activeElement]).toEqual([true, s.button('Try again')]);
    videos.mockRejectedValueOnce(new NotLoaded('No connection', false, 0));
    s.button('Try again').click();
    await vi.waitFor(() => expect(s.foot()).toEqual(['No connection', 'Close', 'Try again']));
    videos.mockRejectedValueOnce(new NotLoaded('Reload it', true, 0));
    s.button('Try again').click();
    await vi.waitFor(() => expect(s.foot()).toEqual(['Reload it', 'Close', 'Reload']));
    s.button('Reload').click();
    expect(s.reload).toHaveBeenCalledOnce();
    // What nobody foresaw is a failure like the others.
    s.chip('15 s').click();
    await s.settle();
    videos.mockRejectedValueOnce(new TypeError('x is undefined'));
    s.button('Make video').click();
    await vi.waitFor(() => expect(s.foot()[0]).toBe('The video couldn\'t be finished. Try again.'));
  });

  it('waits until the film is there, and goes with it', async () => {
    let come!: (source: FilmSource) => void;
    const { calls, videos } = maker(), s = await opened(new Promise<FilmSource>(resolve => { come = resolve; }), { videos, view: 'reading' });
    expect(s.foot()).toEqual(['', 'Close', '(Make video)']);
    s.button('Make video').click();
    expect(videos).not.toHaveBeenCalled();
    come(await drawn(40));
    await vi.waitFor(() => expect(s.dialog._view).toBe('film'));
    await s.settle();
    s.button('Make video').click();
    await called(calls);
    s.button('Delete time-lapse…').click();
    await vi.waitFor(() => expect(s.dialog._view).toBe('empty'));
    await s.settle();
    expect([calls[0].signal.aborted, s.foot()]).toEqual([true, ['', 'Close']]);
  });
});
