// src/storage/indexeddb/indexeddb-blobs.ts
import type { BlobRef, BlobStore } from '../types.js';
import { createBlobRef } from '../types.js';
import { StorageNotFoundError } from '../errors.js';
import { mapDOMException, txAbortError, txRequestError, openTx, type Connection } from './error-utils.js';
import { generateUUID } from './migration.js';

const BLOBS_STORE = 'blobs';

export class IndexedDBBlobStore implements BlobStore {
  constructor(private _connection: Connection) {}

  async put(data: Blob | ArrayBuffer): Promise<BlobRef> {
    return (await this.putMany([data]))[0];
  }

  async putMany(data: (Blob | ArrayBuffer)[]): Promise<BlobRef[]> {
    const refs = data.map(() => createBlobRef(generateUUID()));
    await this._batch('readwrite', data, (store, item, i) => store.put(item, refs[i]));
    return refs;
  }

  async get(ref: BlobRef): Promise<Blob> {
    return (await this.getMany([ref]))[0];
  }

  async getMany(refs: BlobRef[]): Promise<Blob[]> {
    const results = await this._batch('readonly', refs, (store, ref) => store.get(ref));
    return results.map((result, i) => {
      if (result === undefined) throw new StorageNotFoundError(`Blob not found: ${refs[i]}`);
      return result instanceof Blob ? result : new Blob([result]);
    });
  }

  async delete(ref: BlobRef): Promise<void> {
    await this.deleteMany([ref]);
  }

  async deleteMany(refs: BlobRef[]): Promise<void> {
    await this._batch('readwrite', refs, (store, ref) => store.delete(ref));
  }

  async gc(activeRefs: Set<BlobRef>): Promise<number> {
    let deleted = 0;
    const orphaned: BlobRef[] = [];
    const db = await this._connection();
    await new Promise<void>((resolve, reject) => {
      const tx = openTx(db, BLOBS_STORE, 'readonly');
      const req = tx.objectStore(BLOBS_STORE).openKeyCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          const key = cursor.key as string as BlobRef;
          if (!activeRefs.has(key)) orphaned.push(key);
          cursor.continue();
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = e => reject(txRequestError(e, tx));
      tx.onabort = () => reject(txAbortError(tx));
    });
    if (orphaned.length > 0) {
      await this.deleteMany(orphaned);
      deleted = orphaned.length;
    }
    return deleted;
  }

  private async _batch<T, R>(
    mode: IDBTransactionMode, items: T[],
    request: (store: IDBObjectStore, item: T, index: number) => IDBRequest<R>,
  ): Promise<R[]> {
    if (!items.length) return [];
    const db = await this._connection();
    return new Promise((resolve, reject) => {
      const tx = openTx(db, BLOBS_STORE, mode);
      const store = tx.objectStore(BLOBS_STORE);
      tx.onerror = e => reject(txRequestError(e, tx));
      tx.onabort = () => reject(txAbortError(tx));
      try {
        const requests = items.map((item, i) => request(store, item, i));
        // A quota abort may follow the last successful write request.
        tx.oncomplete = () => resolve(requests.map(req => req.result));
      } catch (error) {
        // A synchronous error enqueuing a later request must cancel earlier puts.
        tx.abort();
        reject(mapDOMException(error));
      }
    });
  }
}
