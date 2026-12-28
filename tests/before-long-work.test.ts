import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LongWork, copied, unlessDropped } from '../src/utils/before-long-work.ts';

// A sign that is painted before long work, and nothing in between: whatever
// comes in that gap finds the work done.

const LONG = 8_000_000;
let frames: Map<number, FrameRequestCallback>, frameId: number, signs: (string | null)[], work: LongWork;
/** Has the browser paint a frame. */
const paint = () => {
  const due = [...frames.values()];
  frames.clear();
  for (const frame of due) frame(0);
};

beforeEach(() => {
  frames = new Map();
  frameId = 0;
  signs = [];
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => { frames.set(++frameId, frame); return frameId; });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => { frames.delete(id); });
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
      name: 'some', turn: (by: number) => { order.push(`turn ${by}`); return by; }, look: () => { order.push('look'); return 'seen'; }, set: () => { order.push('set'); },
    }, new Set(['look'] as const), new Set(['set'] as const));
    const begin = () => void work.soon('Merging\u2026', () => order.push('work'), LONG);
    begin();
    expect([commands.name, commands.look()]).toEqual(['some', 'seen']);
    expect(commands.turn(90)).toBe(90);
    expect(commands.turn(1)).toBe(1);
    expect(order).toEqual(['look', 'work', 'turn 90', 'turn 1']);
    begin();
    commands.set();
    expect(order.splice(0).slice(4)).toEqual(['work', 'set']);
    // What goes on a slice a frame goes on after a setting, and is done first for the others.
    work.goOn('Drawing\u2026', { go: ms => ms !== Infinity, end: () => order.push('laid') });
    commands.set();
    expect([order, work.isGoingOn]).toEqual([['set'], true]);
    commands.turn(2);
    expect(order).toEqual(['set', 'laid', 'turn 2']);
  });
});

/** Work of so many parts, of which 30 ms do ten. */
function parts(count: number, onEnd: (isCut: boolean) => void = () => {}) {
  const job = {
    left: count, slices: [] as number[], ended: [] as boolean[],
    go: (ms: number) => {
      job.slices.push(ms);
      job.left = Math.max(0, job.left - ms / 3);
      return job.left > 0;
    },
    end: (isCut: boolean) => {
      job.ended.push(isCut);
      onEnd(isCut);
    },
  };
  return job;
}

describe('LongWork that goes on', () => {
  it('does a slice a frame under its sign, and then says that it is over', () => {
    const job = parts(25);
    work.goOn('Drawing\u2026', job);
    expect(signs).toEqual(['Drawing\u2026']);
    expect([work.waiting, work.isGoingOn]).toEqual([true, true]);
    // The frame that shows the sign comes first.
    expect(job.slices).toEqual([]);
    paint();
    expect(job.left).toBe(15);
    paint();
    expect([job.left, job.ended]).toEqual([5, []]);
    paint();
    expect([job.left, job.ended]).toEqual([0, [false]]);
    expect([work.waiting, work.isGoingOn]).toEqual([false, false]);
    expect(signs).toEqual(['Drawing\u2026', null]);
    paint();
    vi.advanceTimersByTime(1000);
    expect(job.slices).toEqual([30, 30, 30]);
  });

  it('goes on where no frame comes, and never twice in one', () => {
    const job = parts(40);
    work.goOn('Drawing\u2026', job);
    vi.advanceTimersByTime(500);
    expect(job.slices).toEqual([30]);
    // The frame that the timer was for has gone with it.
    paint();
    expect(job.slices).toEqual([30, 30]);
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    paint();
    vi.advanceTimersByTime(100);
    expect(job.slices).toHaveLength(4);
    expect(job.ended).toEqual([false]);
  });

  it('is done at once for whatever has to find it done, but not for a press, a key or what merely looks', () => {
    const job = parts(1000);
    work.goOn('Drawing\u2026', job);
    paint();
    window.dispatchEvent(new MouseEvent('pointerdown'));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z' }));
    work.runSoon();
    expect(job.slices).toEqual([30]);
    work.runWaiting();
    expect(job.slices).toEqual([30, Infinity]);
    expect(job.ended).toEqual([false]);
    expect(signs).toEqual(['Drawing\u2026', null]);
    // What waits for its sign has no state in between: the same call does that.
    const done = vi.fn();
    void work.soon('Merging\u2026', done, LONG);
    work.runSoon();
    expect(done).toHaveBeenCalledTimes(1);
  });

  it('comes before other long work, and is a part of what it is called in', () => {
    const job = parts(1000), order: string[] = [];
    work.goOn('Drawing\u2026', { go: job.go, end: () => order.push('drawn') });
    expect(work.soon('Merging\u2026', () => order.push('merged'), 0)).toBe(2);
    expect(order).toEqual(['drawn', 'merged']);
    const inside = parts(1000);
    void work.soon('Merging\u2026', () => {
      work.goOn('Drawing\u2026', inside);
      expect([inside.slices, inside.ended, work.isGoingOn]).toEqual([[Infinity], [false], false]);
    }, LONG);
    work.runWaiting();
    expect(inside.ended).toEqual([false]);
  });

  it('has all of it done where its end begins another', () => {
    const second = parts(1000), first = parts(1000, () => { work.goOn('Drawing\u2026', second); });
    work.goOn('Drawing\u2026', first);
    work.runWaiting();
    expect([first.ended, second.ended, work.waiting]).toEqual([[false], [false], false]);
    // In frames of its own, one after the other.
    const fourth = parts(20), third = parts(10, () => { work.goOn('Drawing\u2026', fourth); });
    work.goOn('Drawing\u2026', third);
    paint();
    expect([third.ended, fourth.slices, work.isGoingOn]).toEqual([[false], [], true]);
    paint();
    paint();
    expect([fourth.ended, work.waiting]).toEqual([[false], false]);
  });

  it('ends where it is as the page goes, and without a word if it is called off', () => {
    const cut = parts(1000), off = parts(1000);
    work.goOn('Drawing\u2026', cut);
    paint();
    work.drop();
    paint();
    vi.advanceTimersByTime(1000);
    expect([cut.slices, cut.ended]).toEqual([[30], [true]]);
    work.goOn('Drawing\u2026', off);
    paint();
    work.callOff();
    paint();
    vi.advanceTimersByTime(1000);
    expect([off.slices, off.ended, work.waiting]).toEqual([[30], [], false]);
    expect(signs.at(-1)).toBeNull();
    // What waits for its sign isn't called off: it was a command.
    const done = vi.fn();
    void work.soon('Merging\u2026', done, LONG);
    work.callOff();
    expect(work.waiting).toBe(true);
    // Nor does anything go on that was called off within its own slice.
    work.runWaiting();
    const within = { go: () => { work.callOff(); return true; }, end: vi.fn() };
    work.goOn('Drawing\u2026', within);
    paint();
    paint();
    expect(within.end).not.toHaveBeenCalled();
    expect(work.waiting).toBe(false);
  });
});
