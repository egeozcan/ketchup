// src/storage/indexeddb/indexeddb-add-project.ts
import type { ProjectMeta } from '../types.js';
import { recordsOf, type ProjectContents } from '../../utils/project-contents.js';
import { mapDOMException, txAbortError, txRequestError, openTx, type Connection } from './error-utils.js';
import { TIME_LAPSE_STORES, putRecording } from './indexeddb-time-lapses.js';
import { generateUUID } from './migration.js';

/**
 * Stores a project whole in one transaction: whatever ends that before it is
 * through (no room, a blob that can't be read, `signal`, the page going away)
 * leaves nothing of it.
 */
export async function addProject(connection: Connection, contents: ProjectContents, signal?: AbortSignal): Promise<ProjectMeta> {
  const db = await connection();
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const tx = openTx(db, ['blobs', 'projects', 'project-state', 'project-stamps', ...TIME_LAPSE_STORES], 'readwrite');
    let project: ProjectMeta;
    const cancel = () => {
      try {
        tx.abort();
      } catch { /* it has failed, or is through already: then the project is there */ }
    };
    signal?.addEventListener('abort', cancel);
    const settled = <T,>(settle: (value: T) => void) => (value: T) => {
      signal?.removeEventListener('abort', cancel);
      settle(value);
    };
    const done = settled(resolve), rejected = settled(reject);
    // Aborted, each request under way fails, too.
    const failed = (error: unknown) => rejected(signal?.aborted ? signal.reason : error);
    tx.oncomplete = () => done(project);
    tx.onerror = e => failed(txRequestError(e, tx));
    tx.onabort = () => failed(txAbortError(tx));
    const add = (id: string) => {
      try {
        const records = recordsOf(contents, id, generateUUID);
        project = records.project;
        tx.objectStore('projects').add(project);
        tx.objectStore('project-state').put(records.state);
        for (const [ref, blob] of records.blobs) tx.objectStore('blobs').add(blob, ref);
        for (const stamp of records.stamps) tx.objectStore('project-stamps').add(stamp);
        putRecording(tx, id, records.recording);
      } catch (error) {
        failed(mapDOMException(error));
        tx.abort();
      }
    };
    const { id } = contents.meta;
    if (id === undefined) add(generateUUID());
    else {
      const taken = tx.objectStore('projects').getKey(id);
      taken.onsuccess = () => add(taken.result === undefined ? id : generateUUID());
    }
  });
}
