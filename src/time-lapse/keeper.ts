// Keeps the recordings of all drawings within what they may take, a few
// milliseconds at a time while nobody draws, and gives their room to whatever
// matters more where storage is full. Every change goes by the revision of
// what is stored, so that a tab that records one of them only reads it anew.
//
// `docs/plans/2026-12-25-time-lapse-plan.md` says why (§3.9).

import { listed } from '../files/file-problem.js';
import { StorageQuotaError } from '../storage/errors.js';
import type { ProjectMeta, TimeLapseHeader, TimeLapseStore } from '../storage/types.js';
import { Slices } from '../utils/slices.js';
import type { TimeLapseRecorder } from './recorder.js';
import { allowance, bytesIn, isTooLong, nextOfAll, nextOfOne, smallerHeader, smallerOf, toPictures, type Choice, type Smaller } from './shorten.js';

export interface KeeperHost {
  readonly store: TimeLapseStore | undefined;
  /** The stored drawings. */
  projects(): Promise<readonly Pick<ProjectMeta, 'id' | 'updatedAt'>[]>;
  /** The drawing that is open, of whose recording nothing is taken for others. */
  readonly openProject: string | null;
  /** What records it, if that is done here. */
  readonly recorder: TimeLapseRecorder | null;
  /** Whether somebody draws, or watches a recording: what nobody waits for waits. */
  isBusy(): boolean;
  /** Recordings were only to be made smaller, but storage is so full that more of them was lost than that. */
  lost(taken: Taken): void;
}

/** How long after something was stored it looks whether that is too much. */
const LOOKS_AFTER_MS = 3000;
/** Once somebody drew, how often it looks whether that goes on, and how often in a row it has to find that it doesn't: for a second, or it would work between two strokes. */
const LOOKS_AGAIN_MS = 100, CALM_LOOKS = 10;
/** How much the open drawing's recording grows until all are added up again. */
const GROWN = 10e6;
const SLICE_MS = 4;
/** How often it tries to delete a recording that another tab changes meanwhile. */
const MOST_TRIES = 3;

/** What was taken from recordings to make room, over all rounds. */
export class Taken {
  /** Of which other drawings they were made shorter, and of which deleted. */
  readonly shortened = new Set<string>();
  readonly deleted = new Set<string>();
  /** What became of the one that was given last. */
  own: 'shortened' | 'deleted' | null = null;

  /** Says so: `purpose` is what the room was for, null where it was only lacking, `own` that recording in words; null if nothing was taken. */
  say(purpose: string | null, own = "this drawing's time-lapse"): string | null {
    const { shortened: { size: shorter }, deleted: { size: gone } } = this, parts: string[] = [];
    if (shorter > 0) parts.push(`the ${shorter === 1 ? 'time-lapse of an older drawing was' : `time-lapses of ${shorter} older drawings were`} shortened`);
    if (gone > 0) {
      parts.push(shorter > 0 ? `${gone === 1 ? 'that of another was' : `those of ${gone} others were`} deleted`
        : `the ${gone === 1 ? 'time-lapse of an older drawing was' : `time-lapses of ${gone} older drawings were`} deleted`);
    }
    if (this.own) parts.push(`${own} was ${this.own}`);
    if (parts.length === 0) return null;
    return purpose === null ? `Storage is full, so ${listed(parts)}.` : `Storage is full. To make room for ${purpose}, ${listed(parts)}.`;
  }
}

export class RecordingKeeper {
  private _timer: ReturnType<typeof setTimeout> | null = null;
  private _job: AbortController | null = null;
  /** What the open drawing's took when all were added up last. */
  private _counted: { projectId: string; bytes: number } | null = null;
  private _hasTidied = false;

  constructor(private _host: KeeperHost) {}

  /** The open drawing's recording is another now: once the page is idle it looks whether that is too much, or all are. */
  look() {
    const { recorder } = this._host;
    if (!recorder?.isOpen || this._timer !== null || this._job) return;
    const { projectId, heads } = recorder, bytes = bytesIn(heads);
    if (this._counted?.projectId === projectId) {
      if (bytes < this._counted.bytes) this._counted.bytes = bytes;
      if (bytes < this._counted.bytes + GROWN && !isTooLong(heads)) return;
    }
    this._timer = setTimeout(() => {
      this._timer = null;
      void this._keep();
    }, LOOKS_AFTER_MS);
  }

  /** The same where others have come, by whatever way: all are added up again. */
  lookAnew() {
    this._counted = null;
    this.look();
  }

  /** Leaves everything as it is, for now: the open drawing is being left, or room is needed at once. */
  rest() {
    if (this._timer !== null) clearTimeout(this._timer);
    this._timer = null;
    this._job?.abort();
    this._job = null;
  }

  private async _keep() {
    const job = this._job = new AbortController(), { signal } = job, slices = new Slices({ ms: SLICE_MS, signal });
    const pause = async () => {
      for (let calm = this._host.isBusy() ? 0 : CALM_LOOKS; calm < CALM_LOOKS; calm = this._host.isBusy() ? 0 : calm + 1) {
        await new Promise(resolve => setTimeout(resolve, LOOKS_AGAIN_MS));
        signal.throwIfAborted();
      }
      await slices.pause();
    };
    const taken = new Taken();
    try {
      await pause();
      if (!this._hasTidied) await this._tidy();
      await this._keepOne(pause, taken);
      await this._keepAll(pause, taken);
    } catch (error) {
      if (!signal.aborted) console.warn('Time-lapses can\'t be kept within what they may take:', error);
    } finally {
      this._host.lost(taken);
      if (this._job === job) this._job = null;
    }
  }

  /** Deletes the recordings of drawings that are gone. (Headers first: whatever is recorded has been in the list since before that.) */
  private async _tidy(): Promise<number> {
    const { store } = this._host, headers = await store!.headers(), projects = new Set((await this._host.projects()).map(({ id }) => id));
    let bytes = 0;
    for (const header of headers) {
      if (projects.has(header.projectId)) continue;
      await store!.delete(header.projectId);
      bytes += header.bytes;
    }
    this._hasTidied = true;
    return bytes;
  }

  /** Has the open drawing's recording take no more than one may. */
  private async _keepOne(pause: () => Promise<void>, taken: Taken) {
    const { recorder } = this._host;
    if (!recorder || !isTooLong(recorder.heads)) return;
    for (let next; (next = nextOfOne(recorder.heads));) {
      await pause();
      // (Something came between: the next time that something is stored it looks again.)
      try {
        if (await recorder.shorten([next], pause) === null) return;
      } catch (error) {
        if (!(error instanceof StorageQuotaError)) throw error;
        await this._dropOldest(recorder, next.n, taken);
        return;
      }
    }
  }

  /**
   * For the open drawing's recording, where storage is so full that not even
   * what is left of record `n` could be put: its frames may be gone by now,
   * though nothing says so (see `_toPictures`). It goes whole, with as many
   * others as it takes until the browser lets that be stored, the oldest first,
   * and all of them if none is enough.
   */
  private async _dropOldest(recorder: TimeLapseRecorder, n: number, taken: Taken) {
    taken.own = 'shortened';
    const older = recorder.heads.slice(0, -1).map(head => head.n).filter(other => other !== n), slices = new Slices();
    for (let more = 0; more <= older.length; more++) {
      const gone = [n, ...older.slice(0, more)].sort((a, b) => a - b).map((n): Choice => ({ n, way: 'gone' }));
      try {
        await recorder.shorten(gone, () => slices.pause());
        return;
      } catch (error) {
        if (!(error instanceof StorageQuotaError)) throw error;
      }
    }
    await recorder.deleteAll();
    await recorder.store();
    taken.own = 'deleted';
  }

  /** Has all recordings together take no more than they may, at the cost of drawings that aren't open. */
  private async _keepAll(pause: () => Promise<void>, taken: Taken) {
    const { recorder } = this._host, store = this._host.store!;
    if (recorder) this._counted = { projectId: recorder.projectId, bytes: bytesIn(recorder.heads) };
    const headers = await store.headers(), quota = await Promise.resolve(navigator.storage?.estimate?.()).then(found => found?.quota, () => undefined);
    const allowed = allowance(quota);
    let bytes = headers.reduce((sum, header) => sum + header.bytes, 0);
    if (bytes <= allowed) return;
    let others = await this._others(headers), isRefused = false;
    for (let next; (next = nextOfAll(others, bytes, allowed));) {
      await pause();
      const { n, way } = next, of = isRefused ? others[0] : next.of;
      let is: TimeLapseHeader | null = null;
      if (!isRefused) {
        const smaller = await smallerOf(store, of.projectId, of.records.find(record => record.n === n)!, way, pause);
        try {
          is = smaller && await this._write(of, [smaller]);
        } catch (error) {
          if (!(error instanceof StorageQuotaError)) throw error;
          // See `_toPictures`.
          isRefused = true;
        }
      }
      if (isRefused && await this._empty(of)) {
        bytes -= of.bytes;
        taken.deleted.add(of.projectId);
      }
      // One that another tab has changed meanwhile is left for the next time.
      others = is ? others.map(header => (header === of ? is : header)) : others.filter(header => header !== of);
      if (is) bytes += is.bytes - of.bytes;
    }
  }

  /** Those of the drawings that aren't open, nor `own`, the ones changed longest ago first. */
  private async _others(headers: readonly TimeLapseHeader[], own: string | null = null): Promise<TimeLapseHeader[]> {
    const changed = new Map((await this._host.projects()).map(({ id, updatedAt }) => [id, updatedAt])), { openProject } = this._host;
    return headers.filter(({ projectId, records }) => records.length > 0 && projectId !== openProject && projectId !== own && changed.has(projectId))
      .sort((a, b) => changed.get(a.projectId)! - changed.get(b.projectId)!);
  }

  /** Stores a recording with smaller records, or `change` made to what is said of it, and gives its header; null if another tab has changed it. */
  private async _write(header: TimeLapseHeader, smaller: readonly Smaller[], said: Partial<TimeLapseHeader> = {}): Promise<TimeLapseHeader | null> {
    const next = { ...smallerHeader(header, smaller), ...said };
    const change = { header: next, from: header.revision, cut: smaller.map(({ cut }) => cut), add: smaller.flatMap(({ add }) => add) };
    return await this._host.store!.write(change) ? next : null;
  }

  // ── Room for others ───────────────────────────────────────

  /**
   * Deletes until so many bytes are free, and notes in `taken` what: what is
   * left of drawings that are gone; of other drawings, those changed longest
   * ago first, everything but the first pictures of older records; all of
   * theirs; and at last, only if it is given as `own`, one drawing's in the
   * same way. What is dearer is touched only by another call, once what is
   * cheaper gave nothing any more: nobody knows how much is really lacking.
   * False if nothing came free.
   */
  async giveRoom(bytes: number, own: string | null, taken: Taken): Promise<boolean> {
    const { store, recorder } = this._host;
    if (!store) return false;
    this.rest();
    if (await this._tidy() > 0) return true;
    const headers = await store.headers(), others = await this._others(headers, own);
    let left = bytes, damaged: TimeLapseHeader | null = null;
    const deleteOne = async (header: TimeLapseHeader) => {
      if (!await this._empty(header)) return;
      left -= header.bytes;
      taken.shortened.delete(header.projectId);
      taken.deleted.add(header.projectId);
    };
    for (const header of others) {
      if (left <= 0) return true;
      const is = await this._toPictures(header, left);
      if (is === null) {
        // Nor is there the room to make any other smaller.
        damaged = header;
        await deleteOne(header);
        break;
      }
      if (is === header) continue;
      left -= header.bytes - is.bytes;
      taken.shortened.add(header.projectId);
    }
    if (left < bytes && !damaged) return true;
    for (const header of others) {
      if (left <= 0) return true;
      if (header !== damaged) await deleteOne(header);
    }
    if (left < bytes || own === null) return left < bytes;
    return recorder?.projectId === own ? this._giveRecorded(recorder, bytes, taken) : this._giveOwn(headers.find(({ projectId }) => projectId === own), bytes, taken);
  }

  /**
   * A recording of which older records are only pictures, as many as `bytes`
   * need; itself if there was nothing to do, or that failed. Null where
   * storage is so full, as the browser has given it less room, that not even
   * what is left can be put: of that recording the frames may be gone by now,
   * though nothing says so, and all that can be done is to delete it whole.
   */
  private async _toPictures(header: TimeLapseHeader, bytes: number): Promise<TimeLapseHeader | null> {
    const { store } = this._host, slices = new Slices(), smaller: Smaller[] = [];
    try {
      for (const { n, way } of toPictures(header.records)) {
        if (bytes <= 0) break;
        const made = await smallerOf(store!, header.projectId, header.records.find(record => record.n === n)!, way, () => slices.pause());
        if (!made) return header;
        smaller.push(made);
        bytes -= made.was.bytes - (made.is?.bytes ?? 0);
      }
      return smaller.length > 0 ? await this._write(header, smaller) ?? header : header;
    } catch (error) {
      // It goes whole, if it has to.
      console.warn('A time-lapse can\'t be made smaller:', error);
      return error instanceof StorageQuotaError ? null : header;
    }
  }

  /** Deletes what was recorded of a drawing, or its records `from` one on, but not what somebody has `said` of its recording, unless that is another now. */
  private async _empty(header: TimeLapseHeader, from = 0, said?: Partial<TimeLapseHeader>): Promise<boolean> {
    const { store } = this._host, { projectId } = header;
    try {
      let now: TimeLapseHeader | null = header;
      for (let i = 0; now && i < MOST_TRIES; i++, now = await store!.header(projectId)) {
        const gone = now.records.filter(({ n }) => n >= from).map((was): Smaller => ({ was, is: null, cut: { n: was.n, frame: 0 }, add: [] }));
        if ((gone.length === 0 && !said) || await this._write(now, gone, said)) return true;
      }
      return now === null;
    } catch (error) {
      if (!(error instanceof StorageQuotaError) || from > 0) throw error;
      // There isn't even the room to say that nothing is left.
      await store!.delete(projectId);
      return true;
    }
  }

  private async _giveOwn(header: TimeLapseHeader | undefined, bytes: number, taken: Taken): Promise<boolean> {
    if (!header || header.records.length === 0) return false;
    const is = await this._toPictures(header, bytes);
    if (is && is !== header) taken.own = 'shortened';
    else if (await this._empty(header)) taken.own = 'deleted';
    else return false;
    return true;
  }

  /** The same with the one that is being recorded. */
  private async _giveRecorded(recorder: TimeLapseRecorder, bytes: number, taken: Taken): Promise<boolean> {
    if (!recorder.isStored) return false;
    const slices = new Slices();
    let left = bytes, isRefused = false;
    for (const choice of toPictures(recorder.heads)) {
      if (left <= 0) break;
      const came = await recorder.shorten([choice], () => slices.pause()).catch(error => {
        console.warn('A time-lapse can\'t be made smaller:', error);
        isRefused = error instanceof StorageQuotaError;
        return null;
      });
      if (came === null) break;
      left -= came;
    }
    if (left < bytes && !isRefused) {
      taken.own = 'shortened';
      return true;
    }
    await recorder.deleteAll();
    await recorder.store();
    if (recorder.hasOrders) return false;
    taken.own = 'deleted';
    return true;
  }

  // ── All of them ───────────────────────────────────────────

  /** What all recordings take. */
  async total(): Promise<number> {
    return (await this._host.store?.headers() ?? []).reduce((sum, { bytes }) => sum + bytes, 0);
  }

  /** What those of drawings take that aren't open, and how many these are. */
  async others(): Promise<{ bytes: number; drawings: number }> {
    const others = await this._others(await this._host.store?.headers() ?? []);
    return { bytes: others.reduce((sum, { bytes }) => sum + bytes, 0), drawings: others.length };
  }

  /** Deletes what was recorded of every drawing but the one that is recorded here. Whether each of them is to be recorded stays as it is. */
  async deleteOthers(): Promise<boolean> {
    const { store, recorder } = this._host;
    if (!store) return false;
    this.rest();
    let areGone = true;
    for (const header of await store.headers()) {
      if (header.projectId !== recorder?.projectId && header.records.length > 0 && !await this._empty(header)) areGone = false;
    }
    return areGone;
  }

  /** Has none of those go on being recorded, and deletes what was recorded of them from the record on that `since` says, by drawing. They go by the setting then, as any that nobody has decided about. */
  async stopOthers(since: Readonly<Record<string, number>>): Promise<void> {
    const { store, recorder } = this._host;
    if (!store) return;
    this.rest();
    for (const header of await store.headers()) {
      const { projectId, on, records } = header, from = since[projectId] ?? Infinity;
      if (projectId === recorder?.projectId || (!on && from === Infinity)) continue;
      try {
        if (records.some(({ n }) => n < from)) await this._empty(header, from, { on: undefined });
        else await store.delete(projectId);
      } catch (error) {
        console.warn('A time-lapse can\'t be switched off:', error);
      }
    }
  }
}
