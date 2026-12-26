import type { FramePlace, RecordHead, TimeLapseHeader, TimeLapseRow, TimeLapseStore, WholeRecording } from '../types.js';
import { firstFrames } from '../../time-lapse/frame.js';
import { StorageQuotaError } from '../errors.js';
import { openTx, txDone, type Connection } from './error-utils.js';

const HEADERS = 'time-lapses', FRAMES = 'time-lapse-frames';
/** Those that a transaction needs for a recording. */
export const TIME_LAPSE_STORES = [HEADERS, FRAMES];

/** A row as it is stored, by its key: which project's, which record's, and the frame that it begins with. */
interface RowRecord {
  projectId: string;
  n: number;
  frame: number;
  data: TimeLapseRow;
}

/** Part of an upgrade, whatever version that begins with. */
export function createTimeLapseStores(db: IDBDatabase) {
  if (!db.objectStoreNames.contains(HEADERS)) db.createObjectStore(HEADERS, { keyPath: 'projectId' });
  if (!db.objectStoreNames.contains(FRAMES)) db.createObjectStore(FRAMES, { keyPath: ['projectId', 'n', 'frame'] });
}

// A list comes after every number.
const rowsFrom = (projectId: string, { n, frame }: FramePlace) => IDBKeyRange.bound([projectId, n, frame], [projectId, n, []]);
const rowsBefore = (projectId: string, { n, frame }: FramePlace) => IDBKeyRange.bound([projectId, n], [projectId, n, frame], false, true);
const rowsOfProject = (projectId: string) => IDBKeyRange.bound([projectId], [projectId, []]);

/** Has a new project `id` have this recording, in the transaction that it comes in with, and nothing that is left of an earlier project of that id. */
export function putRecording(tx: IDBTransaction, id: string, recording: WholeRecording | null) {
  const headers = tx.objectStore(HEADERS), frames = tx.objectStore(FRAMES);
  headers.delete(id);
  frames.delete(rowsOfProject(id));
  if (!recording) return;
  headers.put(recording.header);
  for (const row of recording.rows) frames.put({ projectId: id, ...row } satisfies RowRecord);
}

export class IndexedDBTimeLapseStore implements TimeLapseStore {
  constructor(private _connection: Connection) {}

  async header(projectId: string): Promise<TimeLapseHeader | null> {
    const { result } = await this._read(HEADERS, tx => tx.objectStore(HEADERS).get(projectId));
    return result ?? null;
  }

  async headers(): Promise<TimeLapseHeader[]> {
    return (await this._read(HEADERS, tx => tx.objectStore(HEADERS).getAll())).result;
  }

  async record(projectId: string, n: number): Promise<{ head: RecordHead; rows: TimeLapseRow[] } | null> {
    const { header, rows } = await this._read(TIME_LAPSE_STORES, tx => ({
      header: tx.objectStore(HEADERS).get(projectId) as IDBRequest<TimeLapseHeader | undefined>,
      rows: tx.objectStore(FRAMES).getAll(rowsFrom(projectId, { n, frame: 0 })) as IDBRequest<RowRecord[]>,
    }));
    const head = header.result?.records.find(record => record.n === n);
    return head ? { head, rows: rows.result.map(({ data }) => data) } : null;
  }

  async write({ header, from, cut, add }: Parameters<TimeLapseStore['write']>[0]): Promise<boolean> {
    const { projectId } = header;
    // Read before, as a transaction can't wait for a blob's bytes. It is of the
    // same revision as what is written over, or nothing is written.
    const parted = await Promise.all(cut.map(place => this._partBefore(projectId, place)));
    const rows = [...parted.filter(row => row !== null), ...add.map((row): RowRecord => ({ projectId, ...row }))];
    const all = () => this._ifUnchanged(projectId, from, tx => {
      const frames = tx.objectStore(FRAMES);
      for (const place of cut) frames.delete(rowsFrom(projectId, place));
      for (const row of rows) frames.put(row);
      tx.objectStore(HEADERS).put(header);
    });
    try {
      return await all();
    } catch (error) {
      // Chromium refuses a transaction that puts anything while storage is
      // full, whatever that deletes, but not one that only deletes. Should the
      // page go between the two, a record holds less than its head says.
      if (!(error instanceof StorageQuotaError)) throw error;
      const anew = new Set(rows.map(({ n, frame }) => `${n}/${frame}`));
      let deleted = 0;
      const unchanged = await this._ifUnchanged(projectId, from, tx => {
        const frames = tx.objectStore(FRAMES);
        for (const place of cut) {
          const keys = frames.getAllKeys(rowsFrom(projectId, place));
          keys.onsuccess = () => {
            for (const key of keys.result as [string, number, number][]) {
              if (anew.has(`${key[1]}/${key[2]}`)) continue;
              frames.delete(key);
              deleted++;
            }
          };
        }
      });
      if (!unchanged) return false;
      if (deleted === 0) throw error;
      return all();
    }
  }

  async delete(projectId: string): Promise<void> {
    const tx = openTx(await this._connection(), TIME_LAPSE_STORES, 'readwrite'), done = txDone(tx);
    tx.objectStore(HEADERS).delete(projectId);
    tx.objectStore(FRAMES).delete(rowsOfProject(projectId));
    await done;
  }

  /** What `ask` asked for, once all of it is there. */
  private async _read<T>(stores: string | string[], ask: (tx: IDBTransaction) => T): Promise<T> {
    const tx = openTx(await this._connection(), stores, 'readonly'), done = txDone(tx);
    const asked = ask(tx);
    await done;
    return asked;
  }

  /** Runs `change` in a transaction, if the stored header has the revision `from`, and says whether. */
  private async _ifUnchanged(projectId: string, from: number | null, change: (tx: IDBTransaction) => void): Promise<boolean> {
    const tx = openTx(await this._connection(), TIME_LAPSE_STORES, 'readwrite'), done = txDone(tx);
    const stored = tx.objectStore(HEADERS).get(projectId) as IDBRequest<TimeLapseHeader | undefined>;
    let unchanged = false;
    stored.onsuccess = () => {
      unchanged = (stored.result?.revision ?? null) === from;
      if (unchanged) change(tx);
    };
    await done;
    return unchanged;
  }

  /** Of the row that `place` is in the middle of, what is before it; null where a row begins there. */
  private async _partBefore(projectId: string, place: FramePlace): Promise<RowRecord | null> {
    if (place.frame === 0) return null;
    let row: RowRecord | undefined;
    await this._read(FRAMES, tx => {
      const last = tx.objectStore(FRAMES).openCursor(rowsBefore(projectId, place), 'prev');
      last.onsuccess = () => { row = last.result?.value; };
    });
    const data = row && await firstFrames(row.data, place.frame - row.frame);
    return row && data ? { ...row, data } : null;
  }
}
