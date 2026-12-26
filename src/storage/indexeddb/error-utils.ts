// src/storage/indexeddb/error-utils.ts
import {
  StorageError,
  StorageQuotaError,
  StorageNotFoundError,
  StorageConflictError,
  StorageClosedError,
} from '../errors.js';

/** The open database, once open: waits for one being (re)opened, rejects with `StorageClosedError` if closed. */
export type Connection = () => Promise<IDBDatabase>;

/** Starts a transaction; a connection closed meanwhile is a `StorageClosedError`, not a raw InvalidStateError. */
export function openTx(db: IDBDatabase, stores: string | string[], mode: IDBTransactionMode): IDBTransaction {
  try {
    return db.transaction(stores, mode);
  } catch (e) {
    if (e instanceof DOMException && e.name === 'InvalidStateError') {
      throw new StorageClosedError('Storage is closed', false, e);
    }
    throw mapDOMException(e);
  }
}

/** Maps a native DOMException to the appropriate StorageError subclass. */
export function mapDOMException(e: unknown): StorageError {
  if (e instanceof DOMException) {
    switch (e.name) {
      case 'QuotaExceededError':
        return new StorageQuotaError(e.message, e);
      case 'NotFoundError':
        return new StorageNotFoundError(e.message, e);
      case 'ConstraintError':
        return new StorageConflictError(e.message, e);
      default:
        return new StorageError(e.message, e);
    }
  }
  if (e instanceof Error) return new StorageError(e.message, e);
  return new StorageError(String(e));
}

/** The error an aborted transaction reports (a quota abort fires no error event). */
export function txAbortError(tx: IDBTransaction): StorageError {
  return mapDOMException(tx.error ?? new DOMException('The transaction was aborted', 'AbortError'));
}

/**
 * The error a failed request inside a transaction reports: the request's own
 * (which carries a quota failure), or the transaction's where the request only
 * went down with that.
 */
export function txRequestError(e: Event, tx: IDBTransaction): StorageError {
  const own = (e.target as IDBRequest | null)?.error;
  return mapDOMException(own && (own.name !== 'AbortError' || !tx.error) ? own : tx.error);
}

/** Resolves once a transaction is through. A quota failure as it commits aborts it without an error event. */
export function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = e => reject(txRequestError(e, tx));
    tx.onabort = () => reject(txAbortError(tx));
  });
}
