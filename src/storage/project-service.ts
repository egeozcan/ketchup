// src/storage/project-service.ts
import { timely } from './timely-store.js';
import { stateBlobRefs } from './types.js';
import { ownBlob } from '../utils/own-blob.js';
import { MAX_STAMPS } from '../utils/project-contents.js';
import type {
  BlobRef,
  StorageBackend,
  StampEntry,
  SerializedHistoryEntry,
  ProjectHistoryRecord,
  ProjectServiceOptions,
} from './types.js';

export class ProjectService {
  private _maxStamps: number;

  constructor(
    private _storage: StorageBackend,
    opts?: ProjectServiceOptions,
  ) {
    this._maxStamps = opts?.maxStampsPerProject ?? MAX_STAMPS;
  }

  get storage(): StorageBackend {
    return this._storage;
  }

  async deleteProject(projectId: string): Promise<void> {
    // Deterministic blob cleanup: collect all blob refs BEFORE deleting records
    // so we know exactly which blobs to remove. This eliminates the cross-tab
    // race inherent in mark-and-sweep GC on the delete path.
    const blobRefs = new Set<BlobRef>();

    const [state, history, stamps, project] = await Promise.all([
      this._storage.state.get(projectId).catch(() => null),
      this._storage.history.getEntries(projectId).catch(() => [] as ProjectHistoryRecord[]),
      this._storage.stamps.list(projectId).catch(() => [] as StampEntry[]),
      this._storage.projects.get(projectId).catch(() => null),
    ]);

    if (project?.thumbnailRef) blobRefs.add(project.thumbnailRef);
    if (state) stateBlobRefs(state).forEach(ref => blobRefs.add(ref));
    for (const h of history) collectBlobRefsFromEntry(h?.entry, blobRefs);
    stamps.forEach((s) => blobRefs.add(s.blobRef));

    // Delete root record first — prevents "zombie" projects on partial failure.
    await this._storage.projects.delete(projectId);

    // Best-effort domain record cleanup.
    await Promise.all([
      this._storage.state.delete(projectId),
      this._storage.history.deleteForProject(projectId),
      this._storage.stamps.deleteForProject(projectId),
      timely(this._storage.timeLapses)?.delete(projectId),
    ]).catch((e) => console.error('Cascade delete partial failure:', e));

    // Best-effort blob cleanup — deterministic, no GC sweep needed.
    if (blobRefs.size > 0) {
      this._storage.blobs.deleteMany([...blobRefs]).catch(() => {});
    }
  }

  async addStamp(projectId: string, data: Blob | ArrayBuffer): Promise<StampEntry> {
    const entry = await this._storage.stamps.add(projectId, data instanceof Blob ? await ownBlob(data) : data);
    const all = await this._storage.stamps.list(projectId);
    if (all.length > this._maxStamps) {
      const toDelete = all
        .filter(s => s.id !== entry.id)
        .sort((a, b) => a.createdAt - b.createdAt)
        .slice(0, all.length - this._maxStamps);
      for (const old of toDelete) {
        await this._storage.stamps.delete(old.id);
      }
    }
    return entry;
  }

  /**
   * Mark-and-sweep blob GC. Processes projects sequentially to avoid OOM.
   */
  async collectGarbage(): Promise<number> {
    if (!this._storage.blobs.gc) return 0;

    const projects = await this._storage.projects.list();
    const activeRefs = new Set<BlobRef>();

    for (const p of projects) {
      const [state, history, stamps] = await Promise.all([
        this._storage.state.get(p.id),
        this._storage.history.getEntries(p.id),
        this._storage.stamps.list(p.id),
      ]);
      if (p.thumbnailRef) activeRefs.add(p.thumbnailRef);
      if (state) stateBlobRefs(state).forEach(ref => activeRefs.add(ref));
      history.forEach((h) => collectBlobRefsFromEntry(h?.entry, activeRefs));
      stamps.forEach((s) => activeRefs.add(s.blobRef));

      // Yield to main thread between projects
      await new Promise((r) => setTimeout(r, 0));
    }

    return this._storage.blobs.gc(activeRefs);
  }
}

/**
 * Adds every blob ref a stored history entry points at to `refs`. Tolerates
 * malformed records (a field missing or of the wrong type), which a load
 * drops but cleanup and project deletion still walk: only string refs are
 * collected.
 */
export function collectBlobRefsFromEntry(
  entry: SerializedHistoryEntry,
  refs: Set<BlobRef>,
): void {
  if (!isObject(entry)) return;
  const e = entry as unknown as Record<string, unknown>;
  const addRef = (data: unknown) => {
    if (isObject(data) && typeof data.blobRef === 'string') refs.add(data.blobRef as BlobRef);
  };
  const addLayer = (layer: unknown) => {
    if (!isObject(layer)) return;
    addRef(layer.imageData);
    if (isObject(layer.mask)) addRef(layer.mask.mask);
  };
  const addLayers = (layers: unknown) => {
    if (Array.isArray(layers)) layers.forEach(addLayer);
  };
  /** The masks before and after a step. */
  const addMasks = (change: unknown) => {
    if (!isObject(change)) return;
    for (const mask of [change.before, change.after]) if (isObject(mask)) addRef(mask.mask);
  };
  // Any step may have changed the selection as well.
  if (isObject(e.selection)) {
    addRef(e.selection.before);
    addRef(e.selection.after);
  }
  switch (entry.type) {
    case 'patch':
      if (Array.isArray(e.parts)) for (const p of e.parts) {
        if (isObject(p)) { addRef(p.before); addRef(p.after); }
      }
      addMasks(e.mask);
      // fall through
    case 'draw':
    case 'transform':
      addRef(e.before);
      addRef(e.after);
      break;
    case 'add-layer':
    case 'delete-layer':
      addLayer(e.layer);
      break;
    case 'crop':
    case 'merge':
      addLayers(e.beforeLayers);
      addLayers(e.afterLayers);
      break;
    case 'mask':
      addMasks(e);
      break;
    case 'move':
      if (Array.isArray(e.layers)) for (const layer of e.layers) {
        if (isObject(layer) && Array.isArray(layer.strips)) for (const strip of layer.strips) if (isObject(strip)) addRef(strip.image);
      }
      if (Array.isArray(e.masks)) e.masks.forEach(addMasks);
      break;
    case 'several':
      if (Array.isArray(e.steps)) for (const step of e.steps) collectBlobRefsFromEntry(step as SerializedHistoryEntry, refs);
      break;
    case 'stack':
      addLayers(e.removed);
      addLayers(e.added);
      break;
    // These have no blobs of their own.
    case 'reorder':
    case 'visibility':
    case 'opacity':
    case 'rename':
    case 'blend-mode':
    case 'alpha-lock':
    case 'props':
    case 'selection':
      break;
    default: entry satisfies never;
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
