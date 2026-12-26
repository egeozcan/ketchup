// src/storage/indexeddb/indexeddb-backend.ts
import type { StorageBackend, BlobStore, ProjectMeta, ProjectStore, ProjectStateStore, ProjectHistoryStore, StampStore, BrushLibraryStore, PaletteStore, TimeLapseStore } from '../types.js';
import type { ProjectContents } from '../../utils/project-contents.js';
import { StorageError, StorageClosedError } from '../errors.js';
import { LocalPaletteStore } from '../local-palettes.js';
import { IndexedDBBlobStore } from './indexeddb-blobs.js';
import { IndexedDBProjectStore } from './indexeddb-projects.js';
import { IndexedDBStateStore } from './indexeddb-state.js';
import { IndexedDBHistoryStore } from './indexeddb-history.js';
import { IndexedDBStampStore } from './indexeddb-stamps.js';
import { IndexedDBBrushStore } from './indexeddb-brushes.js';
import { IndexedDBTimeLapseStore, createTimeLapseStores } from './indexeddb-time-lapses.js';
import { addProject } from './indexeddb-add-project.js';
import { migrateV3toV4 } from './migration.js';

export interface IndexedDBBackendOptions {
  dbName?: string;
  /** Optional database version. Values below the current storage format use the current version. */
  version?: number;
  /** Called with true while opening waits on another connection, false once it proceeds or fails. */
  onBlocked?: (blocked: boolean) => void;
  /**
   * Called when another window wants to upgrade the database (a newer build).
   * The connection stays open until what it returns settles (at most
   * `VERSION_CHANGE_WAIT`), so work under way can be stored, then closes;
   * calls after that fail with a `StorageClosedError` whose `versionChange` is set.
   */
  onVersionChange?: () => Promise<void> | void;
}

/** How long a version change waits for `onVersionChange` before closing anyway. */
const VERSION_CHANGE_WAIT = 10000;
/** How long closing then waits for writes under way in `writeTogether`. */
const WRITE_SETTLE_WAIT = 10000;

const DEFAULT_DB_NAME = 'ketchup-projects';
// v5 is a format gate, with no schema change from v4: layer and history blobs
// may now be stored as raw RGBA ("KTCH", see utils/canvas-helpers.ts). Builds
// that only know v4 can't decode those (createImageBitmap rejects them), so a
// project fails to load there and they carry on in a stray new project. A
// browser refuses to open a database at a version lower than the one it is at
// (VersionError), so those builds fail to open the database instead.
// Bumping on every upgrade (not only once a raw blob is written) keeps the gate
// independent of what any one session stores. New builds read v1-v5 data as is.
// v6 is the same kind of gate, for the `alpha-lock` history entry: a v5 build
// drops history it can't read (and everything older) and would then save
// without each layer's lock.
// v7 adds the user's brush library (`brush-tips`, `brush-tip-masks`,
// `brush-presets`: a schema change) and is a gate as well: a v6 build doesn't
// know the 'image' tip shape a brush may now name, and would fail on it in
// the middle of a stroke.
// v8 adds brush patterns. v9 gates sparse history and layer overlays:
// earlier builds would load only the base PNG and lose later edits.
// v10 gates selections, again without a schema change: a v9 build doesn't know
// the `selection` history entry and would drop it with everything older.
// v11 gates groups, clipping, layer masks and adjustments, without a schema
// change: a v10 build fails on a layer without an image, shows the others in
// the wrong places, and drops the history entries it doesn't know.
// v12 adds how drawings came about (`time-lapses`, `time-lapse-frames`: a
// schema change). A v11 build would draw on without its recorder, and delete a
// project without its recording.
//
// A Ketchup file has a gate of its own, as it goes to builds that never see
// this number: whoever raises it for something in a project's state adds the
// line to `needs` that such a file is written with (`files/ketchup-file.ts`),
// or says here why older builds may open one without a word.
const DEFAULT_VERSION = 12;

export class IndexedDBBackend implements StorageBackend {
  private _projects?: ProjectStore;
  private _state?: ProjectStateStore;
  private _history?: ProjectHistoryStore;
  private _stamps?: StampStore;
  private _blobs?: BlobStore;
  private _brushes?: BrushLibraryStore;
  private _timeLapses?: TimeLapseStore;

  get projects(): ProjectStore {
    if (!this._projects) throw new StorageError('Backend not initialized — call init() first');
    return this._projects;
  }
  get state(): ProjectStateStore {
    if (!this._state) throw new StorageError('Backend not initialized — call init() first');
    return this._state;
  }
  get history(): ProjectHistoryStore {
    if (!this._history) throw new StorageError('Backend not initialized — call init() first');
    return this._history;
  }
  get stamps(): StampStore {
    if (!this._stamps) throw new StorageError('Backend not initialized — call init() first');
    return this._stamps;
  }
  get brushes(): BrushLibraryStore {
    if (!this._brushes) throw new StorageError('Backend not initialized — call init() first');
    return this._brushes;
  }
  get timeLapses(): TimeLapseStore {
    if (!this._timeLapses) throw new StorageError('Backend not initialized — call init() first');
    return this._timeLapses;
  }
  /** Not in the database: see there. */
  readonly palettes: PaletteStore = new LocalPaletteStore();
  get blobs(): BlobStore {
    if (!this._blobs) throw new StorageError('Backend not initialized — call init() first');
    return this._blobs;
  }

  private _db: IDBDatabase | null = null;
  private _dbName: string;
  private _version: number;
  private _onBlocked?: (blocked: boolean) => void;
  private _onVersionChange?: () => Promise<void> | void;
  /** The open under way (`init`), which calls made meanwhile wait for. */
  private _opening: Promise<IDBDatabase> | null = null;
  /** Closed for another window's upgrade: only a reload opens it again. */
  private _versionChanged = false;
  /** Writes under way in `writeTogether`, which closing waits for. */
  private _writes = new Set<Promise<unknown>>();
  /** Closing for an upgrade: `writeTogether` starts nothing new. */
  private _closingFor: IDBDatabase | null = null;

  constructor(opts?: IndexedDBBackendOptions) {
    this._dbName = opts?.dbName ?? DEFAULT_DB_NAME;
    // An embedded host may still pass its previous version. Never write
    // overlays where a pre-overlay client could open just the base PNG.
    this._version = Math.max(DEFAULT_VERSION, opts?.version ?? DEFAULT_VERSION);
    this._onBlocked = opts?.onBlocked;
    this._onVersionChange = opts?.onVersionChange;
  }

  /**
   * How the stores reach the database for each call: the open one, the one
   * being reopened (an editor back in the page), or a typed error once closed.
   */
  private _connection = (): Promise<IDBDatabase> => {
    if (this._db) return Promise.resolve(this._db);
    if (this._opening) return this._opening;
    return Promise.reject(this._closedError());
  };

  async writeTogether<T>(fn: () => Promise<T>): Promise<T> {
    if (this._closingFor && this._closingFor === this._db) throw this._closedError(true);
    const run = fn();
    const settled = run.then(() => {}, () => {});
    this._writes.add(settled);
    try {
      return await run;
    } finally {
      this._writes.delete(settled);
    }
  }

  addProject(contents: ProjectContents, signal?: AbortSignal): Promise<ProjectMeta> {
    return this.writeTogether(() => addProject(this._connection, contents, signal));
  }

  /** Resolves once the writes under way now have settled, or after `WRITE_SETTLE_WAIT`. */
  private _writesSettled(): Promise<void> {
    if (this._writes.size === 0) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, WRITE_SETTLE_WAIT);
      void Promise.all([...this._writes]).then(() => { clearTimeout(timer); resolve(); });
    });
  }

  private _closedError(versionChange = this._versionChanged) {
    if (versionChange) {
      return new StorageClosedError('Storage was upgraded by another window; reload to use it', true);
    }
    return new StorageClosedError('Storage is closed');
  }

  async init(): Promise<void> {
    // Reopened (an editor back in the document): one connection, not two.
    this._db?.close();
    this._db = null;
    // This build may not read what the newer one that upgraded it writes.
    if (this._versionChanged) throw this._closedError();
    const opening = this._open();
    this._opening = opening;
    try {
      this._db = await opening;
    } catch (e) {
      // Already at a higher version: a newer build upgraded it (while this
      // editor was out of the page, say). This build may not read what it writes.
      if ((e as { name?: string } | null)?.name === 'VersionError') {
        this._versionChanged = true;
        throw new StorageClosedError('Storage was upgraded by another window; reload to use it', true, e);
      }
      throw e;
    } finally {
      if (this._opening === opening) this._opening = null;
    }
    const db = this._db;

    // Let a later upgrade (a newer build in another tab) go ahead, once work
    // under way here is stored (`onVersionChange`).
    db.onversionchange = () => {
      let closed = false;
      // Never between writes that belong together (`writeTogether`): new
      // ones are refused from here on, and those under way finish first.
      const close = () => {
        if (closed) return;
        closed = true;
        const finish = () => {
          db.close();
          if (this._closingFor === db) this._closingFor = null;
          if (this._db === db) {
            this._db = null;
            this._versionChanged = true;
          }
        };
        if (this._writes.size === 0) {
          finish();
          return;
        }
        this._closingFor = db;
        void this._writesSettled().then(finish);
      };
      let wait: Promise<void> | void = undefined;
      try {
        wait = this._onVersionChange?.();
      } catch (e) {
        console.error('onVersionChange failed:', e);
      }
      if (!wait) {
        close();
        return;
      }
      const timer = setTimeout(close, VERSION_CHANGE_WAIT);
      void Promise.resolve(wait)
        .catch(e => console.error('onVersionChange failed:', e))
        .then(() => { clearTimeout(timer); close(); });
    };

    // Wired once: they reach the database through `_connection`, so stores
    // held across a close and a reopen keep working.
    if (!this._blobs) {
      const blobs = new IndexedDBBlobStore(this._connection);
      this._blobs = blobs;
      this._projects = new IndexedDBProjectStore(this._connection);
      this._state = new IndexedDBStateStore(this._connection);
      this._history = new IndexedDBHistoryStore(this._connection);
      this._stamps = new IndexedDBStampStore(this._connection, blobs);
      this._brushes = new IndexedDBBrushStore(this._connection);
      this._timeLapses = new IndexedDBTimeLapseStore(this._connection);
    }
  }

  private _open(): Promise<IDBDatabase> {
    // One-time cleanup of legacy stamps database
    const legacyReq = indexedDB.deleteDatabase('ketchup-stamps');
    legacyReq.onerror = () => {};
    legacyReq.onblocked = () => {};

    return new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(this._dbName, this._version);
      req.onupgradeneeded = (event) => {
        const db = req.result;
        const tx = req.transaction!;
        const oldVersion = event.oldVersion;

        // Create stores that don't exist yet (fresh install or partial upgrade)
        if (!db.objectStoreNames.contains('projects')) {
          const store = db.createObjectStore('projects', { keyPath: 'id' });
          store.createIndex('updatedAt', 'updatedAt');
        }
        if (!db.objectStoreNames.contains('project-state')) {
          db.createObjectStore('project-state', { keyPath: 'projectId' });
        }
        if (!db.objectStoreNames.contains('project-history')) {
          const store = db.createObjectStore('project-history', {
            keyPath: 'id',
            autoIncrement: true,
          });
          store.createIndex('projectId', 'projectId');
        }
        if (!db.objectStoreNames.contains('project-stamps')) {
          const store = db.createObjectStore('project-stamps', { keyPath: 'id' });
          store.createIndex('projectId', 'projectId');
        }

        // v6→v7: the brush library. Created whatever the old version, so a
        // fresh install and a partial upgrade get it too.
        if (!db.objectStoreNames.contains('brush-tips')) {
          db.createObjectStore('brush-tips', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('brush-tip-masks')) {
          db.createObjectStore('brush-tip-masks', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('brush-presets')) {
          const store = db.createObjectStore('brush-presets', { keyPath: 'id' });
          store.createIndex('tipId', 'tipId');
        }

        // v7→v8: imported texture patterns.
        if (!db.objectStoreNames.contains('brush-patterns')) {
          db.createObjectStore('brush-patterns', { keyPath: 'id' });
        }

        // v11→v12: time-lapses.
        createTimeLapseStores(db);

        // v3→v4: create blobs store and migrate inline blobs
        if (oldVersion < 4 && !db.objectStoreNames.contains('blobs')) {
          migrateV3toV4(db, tx, oldVersion);
        }
      };
      // Another tab still on an older build (holding v4 open, not closing on
      // versionchange) delays the upgrade until it goes away; one on this
      // build or later, until it has stored its work (`onVersionChange`).
      req.onblocked = () => {
        console.warn('Storage upgrade is waiting for another tab to close');
        this._onBlocked?.(true);
      };
      req.onsuccess = () => { this._onBlocked?.(false); resolve(req.result); };
      req.onerror = () => { this._onBlocked?.(false); reject(req.error); };
    });
  }

  async dispose(): Promise<void> {
    if (this._db) {
      this._db.close();
      this._db = null;
    }
  }
}
