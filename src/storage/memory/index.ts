// src/storage/memory/index.ts
//
// A StorageBackend that keeps everything in memory and forgets it when the
// page goes away. Hosts that embed <drawing-app> and own the document
// themselves (see `DrawingApp.embedded`) use it so nothing lingers in the
// browser's IndexedDB; the tests use it through MockBackend.
import { generateUUID } from '../../utils/uuid.js';
import type {
  StorageBackend,
  ProjectStore,
  ProjectStateStore,
  ProjectHistoryStore,
  StampStore,
  BlobStore,
  BlobRef,
  ProjectMeta,
  ProjectStateRecord,
  ProjectHistoryRecord,
  StampEntry,
  BrushLibraryStore,
  BrushTipMeta,
  UserBrushPreset,
  StoredPattern,
  TimeLapseHeader,
  TimeLapseRow,
  TimeLapseStore,
  WholeRecording,
  Palette,
  PaletteStore,
} from '../types.js';
import { firstFrames } from '../../time-lapse/frame.js';
import type { TipMask } from '../../engine/tip-mask.js';
import { recordsOf, type ProjectContents } from '../../utils/project-contents.js';
import { createBlobRef } from '../types.js';
import { StorageNotFoundError } from '../errors.js';

class MemoryBlobStore implements BlobStore {
  constructor(private _newId: () => string) {}
  private _blobs = new Map<string, Blob>();

  async put(data: Blob | ArrayBuffer): Promise<BlobRef> {
    const ref = createBlobRef(this._newId());
    this._blobs.set(ref, data instanceof Blob ? data : new Blob([data]));
    return ref;
  }

  /** Takes a blob in under a name that it has already. */
  add(ref: BlobRef, blob: Blob) {
    this._blobs.set(ref, blob);
  }

  async get(ref: BlobRef): Promise<Blob> {
    const blob = this._blobs.get(ref);
    if (!blob) throw new StorageNotFoundError(`Blob ${ref} not found`);
    return blob;
  }

  async delete(ref: BlobRef): Promise<void> {
    this._blobs.delete(ref);
  }

  async deleteMany(refs: BlobRef[]): Promise<void> {
    for (const ref of refs) this._blobs.delete(ref);
  }

  async gc(activeRefs: Set<BlobRef>): Promise<number> {
    let deleted = 0;
    for (const key of [...this._blobs.keys()]) {
      if (!activeRefs.has(key as BlobRef)) {
        this._blobs.delete(key);
        deleted++;
      }
    }
    return deleted;
  }
}

class MemoryProjectStore implements ProjectStore {
  constructor(private _newId: () => string) {}
  private _projects = new Map<string, ProjectMeta>();

  async list(opts?: { orderBy?: 'updatedAt' | 'createdAt'; direction?: 'asc' | 'desc' }): Promise<ProjectMeta[]> {
    const all = Array.from(this._projects.values());
    const field = opts?.orderBy ?? 'updatedAt';
    const dir = opts?.direction === 'asc' ? 1 : -1;
    all.sort((a, b) => dir * (a[field] - b[field]));
    return all;
  }

  async get(id: string): Promise<ProjectMeta | null> {
    return this._projects.get(id) ?? null;
  }

  async create(meta: Omit<ProjectMeta, 'id' | 'createdAt' | 'updatedAt'> & { thumbnailRef?: BlobRef | null }): Promise<ProjectMeta> {
    const now = Date.now();
    const record: ProjectMeta = {
      id: this._newId(),
      name: meta.name,
      createdAt: now,
      updatedAt: now,
      thumbnailRef: meta.thumbnailRef ?? null,
    };
    this.add(record);
    return record;
  }

  add(record: ProjectMeta) {
    this._projects.set(record.id, record);
  }

  async update(id: string, changes: Partial<Pick<ProjectMeta, 'name' | 'thumbnailRef'>>): Promise<ProjectMeta> {
    const meta = this._projects.get(id);
    if (!meta) throw new StorageNotFoundError(`Project ${id}`);
    if (changes.name !== undefined) meta.name = changes.name;
    if (changes.thumbnailRef !== undefined) meta.thumbnailRef = changes.thumbnailRef;
    meta.updatedAt = Date.now();
    return meta;
  }

  async delete(id: string): Promise<void> {
    this._projects.delete(id);
  }
}

class MemoryStateStore implements ProjectStateStore {
  private _states = new Map<string, ProjectStateRecord>();

  async get(projectId: string): Promise<ProjectStateRecord | null> {
    return this._states.get(projectId) ?? null;
  }
  async save(record: ProjectStateRecord): Promise<void> {
    this._states.set(record.projectId, record);
  }
  async delete(projectId: string): Promise<void> {
    this._states.delete(projectId);
  }
}

class MemoryHistoryStore implements ProjectHistoryStore {
  private _entries = new Map<string, ProjectHistoryRecord[]>();

  async getEntries(projectId: string): Promise<ProjectHistoryRecord[]> {
    return [...(this._entries.get(projectId) ?? [])].sort((a, b) => a.index - b.index);
  }
  async putEntries(projectId: string, entries: ProjectHistoryRecord[]): Promise<void> {
    const existing = this._entries.get(projectId) ?? [];
    this._entries.set(projectId, [...existing, ...entries]);
  }
  async replaceAll(projectId: string, entries: ProjectHistoryRecord[]): Promise<void> {
    this._entries.set(projectId, [...entries]);
  }
  async updateEntries(projectId: string, removeIndices: number[], entries: ProjectHistoryRecord[]): Promise<void> {
    const remove = new Set(removeIndices);
    const kept = (this._entries.get(projectId) ?? []).filter((e) => !remove.has(e.index));
    this._entries.set(projectId, [...kept, ...entries]);
  }
  async deleteForProject(projectId: string): Promise<void> {
    this._entries.delete(projectId);
  }
}

class MemoryStampStore implements StampStore {
  private _stamps = new Map<string, StampEntry>();
  constructor(private _blobs: BlobStore, private _newId: () => string) {}

  async list(projectId: string): Promise<StampEntry[]> {
    return Array.from(this._stamps.values())
      .filter((s) => s.projectId === projectId)
      .sort((a, b) => b.createdAt - a.createdAt);
  }
  async add(projectId: string, data: Blob | ArrayBuffer, createdAt = Date.now()): Promise<StampEntry> {
    const blobRef = await this._blobs.put(data);
    const entry: StampEntry = { id: this._newId(), projectId, blobRef, createdAt };
    this.addEntry(entry);
    return entry;
  }
  addEntry(entry: StampEntry) {
    this._stamps.set(entry.id, entry);
  }
  async delete(id: string): Promise<void> {
    const entry = this._stamps.get(id);
    if (!entry) return;
    this._stamps.delete(id);
    // Each stamp owns its blob (carried stamps are re-added with a copy), so
    // free it as the IndexedDB store does; pruning would otherwise leak one
    // full-size image per stamp.
    this._blobs.delete(entry.blobRef).catch(() => {});
  }
  async deleteForProject(projectId: string): Promise<void> {
    const blobRefs: BlobRef[] = [];
    for (const [id, s] of this._stamps) {
      if (s.projectId === projectId) {
        blobRefs.push(s.blobRef);
        this._stamps.delete(id);
      }
    }
    if (blobRefs.length > 0) {
      this._blobs.deleteMany(blobRefs).catch(() => {});
    }
  }
}

class MemoryBrushStore implements BrushLibraryStore {
  private _tips = new Map<string, { meta: BrushTipMeta; mask: TipMask }>();
  private _presets = new Map<string, UserBrushPreset>();
  private _patterns = new Map<string, StoredPattern>();

  // Copies go in and out, as a database's structured clone does, so a caller
  // can't change what is stored.
  async list() {
    return {
      tips: [...this._tips.values()].map(t => structuredClone(t.meta)).sort((a, b) => a.createdAt - b.createdAt),
      presets: [...this._presets.values()].map(p => structuredClone(p)).sort((a, b) => a.createdAt - b.createdAt),
    };
  }
  async getMask(id: string): Promise<TipMask | null> {
    const t = this._tips.get(id);
    return t ? { width: t.mask.width, height: t.mask.height, alpha: t.mask.alpha.slice() } : null;
  }
  async putBatch(batch: { tips?: { meta: BrushTipMeta; mask: TipMask }[]; presets?: UserBrushPreset[]; patterns?: StoredPattern[] }): Promise<void> {
    for (const p of batch.patterns ?? []) this._patterns.set(p.id, { ...p, data: p.data.slice() });
    for (const { meta, mask } of batch.tips ?? []) {
      this._tips.set(meta.id, {
        meta: structuredClone(meta),
        mask: { width: mask.width, height: mask.height, alpha: mask.alpha.slice() },
      });
    }
    for (const preset of batch.presets ?? []) this._presets.set(preset.id, structuredClone(preset));
  }
  async listPatterns(): Promise<StoredPattern[]> {
    return [...this._patterns.values()].map(p => ({ ...p, data: p.data.slice() })).sort((a, b) => a.createdAt - b.createdAt);
  }
  async deleteMany(batch: { presets?: string[]; tips?: string[]; unusedPatterns?: string[] }): Promise<{ patterns: string[] }> {
    for (const id of batch.presets ?? []) this._presets.delete(id);
    for (const id of batch.tips ?? []) this._tips.delete(id);
    const used = new Set([...this._presets.values()].map(p => p.descriptor?.texture?.pattern));
    const patterns = (batch.unusedPatterns ?? []).filter(id => !used.has(id) && this._patterns.has(id));
    for (const id of patterns) this._patterns.delete(id);
    return { patterns };
  }
  async deletePreset(id: string): Promise<void> {
    const tipId = this._presets.get(id)?.tipId;
    this._presets.delete(id);
    if (tipId && ![...this._presets.values()].some(p => p.tipId === tipId)) this._tips.delete(tipId);
  }
  async deleteTip(id: string): Promise<void> {
    this._tips.delete(id);
    for (const [pid, p] of this._presets) if (p.tipId === id) this._presets.delete(pid);
  }
}

class MemoryTimeLapseStore implements TimeLapseStore {
  /** Rows by record and the frame that they begin with. Copies go in and out, as with the brushes; bytes are written once and never changed. */
  private _recordings = new Map<string, { header: TimeLapseHeader; rows: Map<number, Map<number, TimeLapseRow>> }>();

  async header(projectId: string): Promise<TimeLapseHeader | null> {
    const stored = this._recordings.get(projectId);
    return stored ? structuredClone(stored.header) : null;
  }

  async headers(): Promise<TimeLapseHeader[]> {
    return [...this._recordings.values()].map(({ header }) => structuredClone(header));
  }

  async record(projectId: string, n: number) {
    const stored = this._recordings.get(projectId), head = stored?.header.records.find(record => record.n === n);
    return head ? { head: { ...head }, rows: inOrder(stored!.rows.get(n)).map(([, row]) => row) } : null;
  }

  async write({ header, from, cut, add }: Parameters<TimeLapseStore['write']>[0]): Promise<boolean> {
    const { projectId } = header, before = this._recordings.get(projectId)?.rows;
    const rows = new Map([...before ?? []].map(([n, ofRecord]) => [n, new Map(ofRecord)]));
    for (const { n, frame } of cut) {
      const ofRecord = rows.get(n), parted = inOrder(ofRecord).filter(([first]) => first < frame).at(-1);
      const part = parted && await firstFrames(parted[1], frame - parted[0]);
      if (part) ofRecord!.set(parted[0], part);
      for (const first of [...ofRecord?.keys() ?? []]) if (first >= frame) ofRecord!.delete(first);
    }
    for (const { n, frame, data } of add) rows.set(n, (rows.get(n) ?? new Map()).set(frame, data));
    // Nothing is waited for from here on.
    if ((this._recordings.get(projectId)?.header.revision ?? null) !== from) return false;
    this._recordings.set(projectId, { header: structuredClone(header), rows });
    return true;
  }

  async delete(projectId: string): Promise<void> {
    this._recordings.delete(projectId);
  }

  /** Has a new project have this recording, if any, whatever there was under its id. */
  set(projectId: string, recording: WholeRecording | null) {
    this._recordings.delete(projectId);
    if (!recording) return;
    const rows = new Map<number, Map<number, TimeLapseRow>>();
    for (const { n, frame, data } of recording.rows) rows.set(n, (rows.get(n) ?? new Map()).set(frame, data));
    this._recordings.set(projectId, { header: structuredClone(recording.header), rows });
  }
}

const inOrder = (rows: Map<number, TimeLapseRow> | undefined): [number, TimeLapseRow][] => [...rows ?? []].sort(([a], [b]) => a - b);

/** Also what an editor has whose backend keeps no palettes. */
export class MemoryPaletteStore implements PaletteStore {
  private _palettes = new Map<string, Palette>();

  async list(): Promise<Palette[]> {
    return [...this._palettes.values()].map(palette => structuredClone(palette));
  }

  async put(palettes: readonly Palette[]): Promise<void> {
    for (const palette of palettes) this._palettes.set(palette.id, structuredClone(palette));
  }

  async delete(ids: readonly string[]): Promise<void> {
    for (const id of ids) this._palettes.delete(id);
  }
}

export class MemoryBackend implements StorageBackend {
  readonly blobs: BlobStore;
  readonly projects: ProjectStore;
  readonly state: ProjectStateStore;
  readonly history: ProjectHistoryStore;
  readonly stamps: StampStore;
  readonly brushes: BrushLibraryStore = new MemoryBrushStore();
  readonly timeLapses: TimeLapseStore;
  readonly palettes: PaletteStore = new MemoryPaletteStore();
  /** The same four, for what goes in with the names and dates it has. */
  private _stores: { blobs: MemoryBlobStore; projects: MemoryProjectStore; stamps: MemoryStampStore; timeLapses: MemoryTimeLapseStore };

  /** `newId` generates project, blob and stamp ids; defaults to random UUIDs. */
  constructor(private _newId: () => string = generateUUID) {
    const blobs = new MemoryBlobStore(_newId), projects = new MemoryProjectStore(_newId), stamps = new MemoryStampStore(blobs, _newId), timeLapses = new MemoryTimeLapseStore();
    this._stores = { blobs, projects, stamps, timeLapses };
    this.blobs = blobs;
    this.projects = projects;
    this.state = new MemoryStateStore();
    this.history = new MemoryHistoryStore();
    this.stamps = stamps;
    this.timeLapses = timeLapses;
  }

  async init(): Promise<void> {}
  async dispose(): Promise<void> {}

  async addProject(contents: ProjectContents, signal?: AbortSignal): Promise<ProjectMeta> {
    const { blobs, projects, stamps, timeLapses } = this._stores;
    const { id = this._newId() } = contents.meta;
    const taken = await projects.get(id);
    signal?.throwIfAborted();
    const records = recordsOf(contents, taken ? this._newId() : id, this._newId);
    await this.state.save(records.state);
    for (const [ref, blob] of records.blobs) blobs.add(ref, blob);
    for (const stamp of records.stamps) stamps.addEntry(stamp);
    timeLapses.set(records.project.id, records.recording);
    projects.add(records.project);
    return records.project;
  }
}
