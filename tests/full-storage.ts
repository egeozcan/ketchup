import { StorageQuotaError } from '../src/storage/errors.ts';
import { MockBackend } from '../src/storage/testing/mock-backend.ts';
import type { ProjectMeta, StorageBackend, TimeLapseHeader } from '../src/storage/types.ts';
import { storedSize, type ProjectContents } from '../src/utils/project-contents.ts';
import { Recording, type Colour } from './time-lapse-recording.ts';

// Storage with room for only so much, and recordings in it that are said to
// take a lot, as this is all that whoever makes room goes by.

const sizeOf = (value: unknown): number => JSON.stringify(value)?.length ?? 0;
const bytesOf = (data: Blob | ArrayBuffer): number => (data instanceof Blob ? data.size : data.byteLength);

/** Refuses whatever would have it take more than its `limit`, with nothing of that done, as IndexedDB does. */
export class LimitedBackend extends MockBackend {
  limit = Infinity;
  /** What was refused, by store. */
  refused: string[] = [];

  constructor() {
    super();
    const stores = this as any;
    const guard = (name: string, method: string, size: (...args: any[]) => number) => {
      const store = stores[name], write = store[method].bind(store);
      store[method] = async (...args: unknown[]) => {
        this._check(name, this.used() + size(...args));
        return write(...args);
      };
    };
    guard('blobs', 'put', bytesOf);
    guard('projects', 'create', sizeOf);
    guard('projects', 'update', () => 1);
    guard('state', 'save', record => sizeOf(record) - sizeOf(stores.state._states.get(record.projectId)));
    for (const method of ['putEntries', 'replaceAll']) guard('history', method, (_id, entries) => sizeOf(entries));
    guard('history', 'updateEntries', (_id, _gone, entries) => sizeOf(entries));
    guard('brushes', 'putBatch', () => 1000);
    const { timeLapses } = stores, write = timeLapses.write.bind(timeLapses);
    timeLapses.write = async (change: { header: TimeLapseHeader; from: number | null }) => {
      const was = timeLapses._recordings.get(change.header.projectId), before = this.used(), isWritten = await write(change);
      if (isWritten && this.used() > before) {
        try {
          this._check('timeLapses', this.used());
        } catch (error) {
          if (was) timeLapses._recordings.set(change.header.projectId, was);
          else timeLapses._recordings.delete(change.header.projectId);
          throw error;
        }
      }
      return isWritten;
    };
  }

  override async addProject(contents: ProjectContents, signal?: AbortSignal): Promise<ProjectMeta> {
    this._check('addProject', this.used() + storedSize(contents));
    return super.addProject(contents, signal);
  }

  private _check(name: string, size: number) {
    if (size <= this.limit) return;
    this.refused.push(name);
    throw new StorageQuotaError(name);
  }

  used(): number {
    const { blobs, projects, state, history, timeLapses } = this as any;
    const sum = (values: Iterable<unknown>, size: (value: any) => number) => [...values].reduce<number>((all, value) => all + size(value), 0);
    return sum(blobs._blobs.values(), bytesOf) + sum(projects._projects.values(), sizeOf) + sum(state._states.values(), sizeOf)
      + sum(history._entries.values(), sizeOf) + sum(timeLapses._recordings.values(), ({ header }) => header.bytes);
  }

  /** Is full, and has less than nothing free where `free` is less. */
  fill(free = 0) {
    this.limit = this.used() + free;
  }
}

export interface Pretended {
  /** What each of its records is said to take. */
  records?: number[];
  on?: boolean;
}

/** Puts a drawing in storage with a recording, of which each record has a page and two frames. It was changed `updatedAt`. */
export async function recordedDrawing(backend: StorageBackend, name: string, { records = [20e6, 20e6, 20e6], on, updatedAt = 1 }: Pretended & { updatedAt?: number } = {}): Promise<string> {
  const meta = await backend.projects.create({ name, thumbnailRef: null });
  meta.updatedAt = updatedAt;
  await record(backend, meta.id, { records, on });
  return meta.id;
}

export async function record(backend: StorageBackend, projectId: string, { records = [20e6, 20e6, 20e6], on }: Pretended = {}) {
  const recording = new Recording(), WHITE: Colour = [255, 255, 255, 255];
  for (const [i, bytes] of records.entries()) {
    await recording.begin(i === 0 ? 'start' : 'on', 8, 8, i === 0 ? () => WHITE : undefined);
    for (const k of [0, 1]) await recording.frame({ x: 2 * k, y: 2 * (i % 4), w: 2, h: 2 }, () => [50 * k, 20 * i, 90, 255]);
    recording.records[i].bytes = bytes;
  }
  const add = [...recording.rows].flatMap(([n, rows]) => rows.map((data, frame) => ({ n, frame, data })));
  const header: TimeLapseHeader = { projectId, version: 1, revision: 1, bytes: records.reduce((sum, bytes) => sum + bytes, 0), ...(on === undefined ? {} : { on }), records: recording.records, steps: [] };
  if (!await backend.timeLapses!.write({ header, from: null, cut: [], add })) throw new Error(`${projectId} has a recording`);
}

/** What there is of each recording, by the name of its drawing: a letter for each record, of how much is left of it. */
export async function whatIsLeft(backend: StorageBackend): Promise<Record<string, string>> {
  const names = new Map((await backend.projects.list()).map(({ id, name }) => [id, name]));
  return Object.fromEntries((await backend.timeLapses!.headers()).map(({ projectId, records }) => [names.get(projectId) ?? projectId, records.map(({ detail }) => detail[0]).join('')]));
}
