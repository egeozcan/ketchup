import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Slices, inNextTask } from '../src/utils/slices.ts';
import { TimedMessageChannel } from './timed-message-channel.ts';

let clock = 0;

beforeEach(() => {
  vi.stubGlobal('MessageChannel', TimedMessageChannel);
  clock = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Slices', () => {
  it('lets the page have its turn once 8 ms are used up, and begins to count anew after it', async () => {
    const slices = new Slices(), turns: number[] = [];
    let turn = 0, done = false;
    const page = (async () => { for (; !done; turn++) await new Promise(resolve => setTimeout(resolve, 0)); })();
    for (let i = 0; i < 9; i++) {
      clock += 3;
      await slices.pause();
      turns.push(turn);
    }
    done = true;
    await page;
    const changes = turns.map((n, i) => n - (turns[i - 1] ?? 0) > 0);
    expect(changes).toEqual([false, false, true, false, false, true, false, false, true]);
  });

  it('says when a slice is over, which can be a shorter one', async () => {
    const slices = new Slices({ ms: 4 });
    clock += 3;
    expect(slices.isOver).toBe(false);
    clock += 1;
    expect(slices.isOver).toBe(true);
    await slices.pause();
    expect(slices.isOver).toBe(false);
  });

  it('gets as long as the page took for its own things, up to what it may, for work that shows at once', async () => {
    const slices = new Slices({ most: 24 }), usual = new Slices(), pause = async (ms: number, which: Slices) => {
      clock += 30;
      const paused = which.pause();
      clock += ms;
      await paused;
    };
    for (const [took, until] of [[15, 15], [2, 8], [100, 24]]) {
      await pause(took, slices);
      clock += until - 1;
      expect(slices.isOver).toBe(false);
      clock += 1;
      expect(slices.isOver).toBe(true);
    }
    await pause(100, usual);
    clock += 8;
    expect(usual.isOver).toBe(true);
  });

  it('ends by the signal, before the next slice or in the middle of a pause', async () => {
    const stop = new AbortController(), slices = new Slices({ signal: stop.signal });
    await slices.pause();
    clock += 10;
    const paused = slices.pause();
    stop.abort();
    await expect(paused).rejects.toMatchObject({ name: 'AbortError' });
    await expect(slices.pause()).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('tells how far it is, if anyone asks', () => {
    const onProgress = vi.fn();
    new Slices({ onProgress }).progress(2, 5);
    new Slices().progress(2, 5);
    expect(onProgress.mock.calls).toEqual([[2, 5]]);
  });
});

describe('inNextTask', () => {
  it('runs it once, later, unless it is called off', async () => {
    const run = vi.fn(), not = vi.fn();
    inNextTask(run);
    inNextTask(not)();
    expect(run).not.toHaveBeenCalled();
    await new Promise(resolve => setTimeout(resolve, 5));
    expect([run.mock.calls.length, not.mock.calls.length]).toEqual([1, 0]);
  });
});
