import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SelectionJobs } from '../src/components/selection-jobs.ts';
import { TimedMessageChannel } from './timed-message-channel.ts';

let clock = 0;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('MessageChannel', TimedMessageChannel);
  clock = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Work of `steps` steps, each of which takes `ms`. */
function work(steps: number, ms = 4, { key, done }: { key?: () => string; done?: () => void } = {}) {
  const taken = { steps: 0, begun: 0 };
  const job = {
    begin: vi.fn(() => {
      taken.begun++;
      return {
        key,
        steps: (function* () {
          for (let i = 0; i < steps; i++) {
            clock += ms;
            taken.steps++;
            yield;
          }
          return 'done';
        })(),
      };
    }),
    done: vi.fn((_result: string) => done?.()),
  };
  return { job, taken };
}

const next = () => vi.advanceTimersToNextTimer();

describe('a job', () => {
  it('that is short is over at once, unseen', () => {
    const changed = vi.fn(), jobs = new SelectionJobs(changed), { job } = work(1);
    jobs.start(job);
    expect(job.done).toHaveBeenCalledWith('done');
    expect(jobs.running).toBe(false);
    expect(changed).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('goes on in slices of 6 ms, and is busy once it has taken a while or something waits', () => {
    const changed = vi.fn(), jobs = new SelectionJobs(changed), { job, taken } = work(10);
    jobs.start(job);
    expect([taken.steps, jobs.running, jobs.busy]).toEqual([2, true, false]);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(jobs.start.bind(jobs, job)).toThrow();
    next();
    expect(taken.steps).toBe(4);
    const run = vi.fn();
    jobs.whenSettled(run);
    expect(jobs.busy).toBe(true);
    expect(changed).toHaveBeenCalledTimes(2);
    while (jobs.running) next();
    expect(job.done.mock.invocationCallOrder[0]).toBeLessThan(run.mock.invocationCallOrder[0]);
    expect(changed).toHaveBeenCalledTimes(3);

    // Slices follow each other at once, so of the test's timers this one would never be next.
    const timers = vi.spyOn(globalThis, 'setTimeout');
    jobs.start(work(100).job);
    changed.mockClear();
    expect(jobs.busy).toBe(false);
    (timers.mock.calls.find(([, ms]) => ms === 150)![0] as () => void)();
    expect(jobs.busy).toBe(true);
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('runs to its end in a hidden tab, whose timers hardly come', () => {
    const jobs = new SelectionJobs(() => {}), { job } = work(50);
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    jobs.start(job);
    hidden.mockReturnValue(true);
    next();
    expect(job.done).toHaveBeenCalledTimes(1);
  });

  it('starts over when what it reads has changed, and is dropped when that is gone', () => {
    let revision = 'a';
    const jobs = new SelectionJobs(() => {}), { job, taken } = work(4, 4, { key: () => revision });
    jobs.start(job);
    revision = 'b';
    next();
    expect(taken).toEqual({ steps: 4, begun: 2 });
    while (jobs.running) next();
    expect(taken).toEqual({ steps: 6, begun: 2 });
    expect(job.done).toHaveBeenCalledTimes(1);

    const run = vi.fn();
    jobs.start(job);
    jobs.whenSettled(run);
    job.begin.mockReturnValue(null as any);
    revision = 'c';
    next();
    expect(jobs.running).toBe(false);
    expect(job.done).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('called off takes what waits with it, and still settles', async () => {
    const jobs = new SelectionJobs(() => {}), { job, taken } = work(10), run = vi.fn(), dropped = vi.fn(), settled = vi.fn();
    expect(jobs.cancel()).toBe(false);
    jobs.start(job);
    jobs.whenSettled(run, dropped);
    void jobs.settled().then(settled);
    expect(jobs.cancel()).toBe(true);
    await Promise.resolve();
    // Its next slice was on its way.
    const before = taken.steps;
    vi.runAllTimers();
    expect(taken.steps).toBe(before);
    expect([job.done, run].map(f => f.mock.calls.length)).toEqual([0, 0]);
    expect(dropped).toHaveBeenCalledTimes(1);
    expect(settled).toHaveBeenCalledTimes(1);
    jobs.whenSettled(run, dropped);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('that fails leaves nothing waiting for good, wherever it fails', async () => {
    const jobs = new SelectionJobs(() => {}), { job } = work(3), dropped = vi.fn(), settled = vi.fn();
    job.done.mockImplementation(() => { throw new Error('no memory'); });
    jobs.start(job);
    jobs.whenSettled(() => {}, dropped);
    void jobs.settled().then(settled);
    expect(next).toThrow('no memory');
    await Promise.resolve();
    expect([jobs.running, dropped.mock.calls.length, settled.mock.calls.length]).toEqual([false, 1, 1]);
  });
});

describe('what waits', () => {
  it('runs in order, and behind another job that one of them starts', () => {
    const order: string[] = [], jobs = new SelectionJobs(() => {});
    const first = work(3, 4, { done: () => order.push('first') }), second = work(3, 4, { done: () => order.push('second') });
    jobs.start(first.job);
    jobs.whenSettled(() => order.push('a'));
    jobs.whenSettled(() => jobs.start(second.job));
    jobs.whenSettled(() => order.push('b'));
    let settled = false;
    void jobs.settled().then(() => { settled = true; });
    next();
    expect(order).toEqual(['first', 'a']);
    expect([jobs.running, jobs.busy, settled]).toEqual([true, true, false]);
    next();
    expect(order).toEqual(['first', 'a', 'second', 'b']);
  });

  it('may drop what is behind it', () => {
    const jobs = new SelectionJobs(() => {}), run = vi.fn();
    jobs.start(work(3).job);
    jobs.whenSettled(() => jobs.dropWaiting());
    jobs.whenSettled(run);
    next();
    expect(jobs.running).toBe(false);
    expect(run).not.toHaveBeenCalled();
  });
});
