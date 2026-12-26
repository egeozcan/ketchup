import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LongWork, copied, unlessDropped } from '../src/utils/before-long-work.ts';

// A sign that is painted before long work, and nothing in between: whatever
// comes in that gap finds the work done.

const LONG = 8_000_000;
let frames: FrameRequestCallback[], signs: (string | null)[], work: LongWork;
/** Has the browser paint a frame. */
const paint = () => { for (const frame of frames.splice(0)) frame(0); };

beforeEach(() => {
  frames = [];
  signs = [];
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => frames.push(frame));
  vi.stubGlobal('cancelAnimationFrame', (id: number) => { frames[id - 1] = () => undefined; });
  work = new LongWork(label => signs.push(label));
});
afterEach(() => {
  work.drop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('LongWork', () => {
  it('does what is short at once, and gives its answer or its error', () => {
    expect(work.soon('Merging\u2026', () => 'done', LONG - 1)).toBe('done');
    expect(() => work.soon('Merging\u2026', () => { throw new RangeError('none'); }, 0)).toThrow('none');
    expect(signs).toEqual([]);
    expect(work.waiting).toBe(false);
    // What is only put back takes a third as long.
    expect(work.soon('Undoing\u2026', () => 'done', copied(3 * LONG - 1))).toBe('done');
  });

  it('paints a sign before what is long', async () => {
    const done = vi.fn(() => 'done'), answer = work.soon('Merging\u2026', done, LONG);
    expect(answer).toBeInstanceOf(Promise);
    expect(signs).toEqual(['Merging\u2026']);
    paint();
    // Only now is it on the screen.
    expect(done).not.toHaveBeenCalled();
    expect(work.waiting).toBe(true);
    paint();
    expect(done).toHaveBeenCalledTimes(1);
    expect(signs).toEqual(['Merging\u2026', null]);
    expect(work.waiting).toBe(false);
    await expect(answer).resolves.toBe('done');
    // And only once.
    paint();
    vi.advanceTimersByTime(1000);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it('gives an error as the answer, and goes on', async () => {
    const answer = work.soon('Merging\u2026', () => { throw new RangeError('none'); }, LONG);
    expect(() => work.runWaiting()).not.toThrow();
    await expect(answer).rejects.toThrow('none');
    expect(signs).toEqual(['Merging\u2026', null]);
    expect(work.soon('Merging\u2026', () => 1, 0)).toBe(1);
  });

  it('shows none where who asks is the sign', async () => {
    const answer = work.soon(null, () => 'done', LONG);
    expect(signs).toEqual([]);
    paint();
    paint();
    await expect(answer).resolves.toBe('done');
  });

  it('does not wait for frames that never come', () => {
    const done = vi.fn();
    void work.soon('Merging\u2026', done, LONG);
    vi.advanceTimersByTime(499);
    expect(done).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(done).toHaveBeenCalledTimes(1);
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    void work.soon('Merging\u2026', done, LONG);
    vi.advanceTimersByTime(100);
    expect(done).toHaveBeenCalledTimes(2);
  });

  it('does the work before a press or a key is heard anywhere, and a click that no pointer made', () => {
    const order: string[] = [], button = document.createElement('button');
    document.body.append(button);
    const hear = (e: Event) => order.push(e.type);
    for (const type of ['pointerdown', 'keydown', 'click']) button.addEventListener(type, hear, true);
    const begin = () => void work.soon('Merging\u2026', () => order.push('work'), LONG);
    for (const e of [new MouseEvent('pointerdown', { bubbles: true }), new KeyboardEvent('keydown', { key: 'z', bubbles: true }), new MouseEvent('click', { bubbles: true, detail: 0 })]) {
      begin();
      button.dispatchEvent(e);
      expect(order.splice(0)).toEqual(['work', e.type]);
    }
    // That of the press by which it was asked for comes now, too.
    begin();
    button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    expect(order.splice(0)).toEqual(['click']);
    work.runWaiting();
    order.length = 0;
    button.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', bubbles: true }));
    expect(order).toEqual(['keydown']);
    button.remove();
  });

  it('does what waits before the next, and what that calls as a part of it', () => {
    const order: string[] = [];
    void work.soon('Merging\u2026', () => { order.push('first'); }, LONG);
    expect(work.soon('Undoing\u2026', () => order.push('second'), 0)).toBe(2);
    expect(order).toEqual(['first', 'second']);
    void work.soon('Merging\u2026', () => {
      expect(work.soon('Undoing\u2026', () => 'at once', LONG)).toBe('at once');
      work.runWaiting();
      order.push('third');
    }, LONG);
    paint();
    paint();
    expect(order).toEqual(['first', 'second', 'third']);
    expect(work.waiting).toBe(false);
  });

  it('forgets the work as the page goes, and says so to who waits for it', async () => {
    const done = vi.fn(), answer = work.soon('Merging\u2026', done, LONG);
    work.drop();
    expect(signs).toEqual(['Merging\u2026', null]);
    paint();
    paint();
    vi.advanceTimersByTime(1000);
    expect(done).not.toHaveBeenCalled();
    // (That nobody waits for the answer is no fault: a rejection that isn't handled would fail the run.)
    const say = vi.fn();
    await (answer as Promise<void>).then(say, unlessDropped);
    expect(say).not.toHaveBeenCalled();
    expect(() => unlessDropped(new RangeError('none'))).toThrow('none');
  });

  it('has each of some commands do first what waits, but not those that only look', () => {
    const order: string[] = [];
    const commands = work.comesFirst({
      name: 'some', turn: (by: number) => { order.push(`turn ${by}`); return by; }, look: () => { order.push('look'); return 'seen'; },
    }, new Set(['look'] as const));
    const begin = () => void work.soon('Merging\u2026', () => order.push('work'), LONG);
    begin();
    expect([commands.name, commands.look()]).toEqual(['some', 'seen']);
    expect(commands.turn(90)).toBe(90);
    expect(commands.turn(1)).toBe(1);
    expect(order).toEqual(['look', 'work', 'turn 90', 'turn 1']);
  });
});
