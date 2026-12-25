// The user's custom brushes held in memory, over the storage backend's
// BrushLibraryStore: sampled tips and the presets built on them. Item for item
// the lists a UI shows, plus the one place masks get into the tip registry.
import type { BlobRef, BrushLibraryStore, BrushTipMeta, UserBrushPreset, StoredPattern } from '../storage/types.js';
import type { BrushDescriptor, BrushPreset } from './types.js';
import { PixelDecodeError } from '../utils/canvas-helpers.js';
import { readGrey, type StoredBrushes, type StoredTip } from '../utils/project-contents.js';
import { Slices, type SliceOptions } from '../utils/slices.js';
import { generateUUID } from '../utils/uuid.js';
import { thumbnailMask, isTipMask, type TipMask } from './tip-mask.js';
import { getTipMask, registerTipMask, retainTipMask, hasTipMask, unregisterTipMask } from './tip-images.js';
import { copyDescriptor, normalizeBrushDescriptor } from './brush-presets.js';
import { getDefaultTipDescriptor } from './brush-capabilities.js';
import { getTexturePattern, registerTexturePattern, unregisterTexturePattern } from './brush-texture.js';

/** Photoshop's default spacing for a sampled tip. */
export const DEFAULT_TIP_SPACING = 0.25;

/** What the patterns of a library may take in memory, where all of them are from every start, before a backup's are left out. */
export const MAX_PATTERNS_BYTES = 256 * 1024 * 1024;
/** How much of a backup's tips and patterns is decoded and stored in one step. */
const RESTORED_AT_ONCE = 64 * 1024 * 1024;

/** One brush to add to the library: a mask, a name, and optionally the rest of the brush. */
export interface NewUserBrush {
  name: string;
  mask: TipMask;
  /** The brush the tip goes into; defaults to the current default brush. Its tip is replaced by the sampled one. */
  descriptor?: Partial<BrushDescriptor>;
  /** Overrides `DEFAULT_TIP_SPACING` (and the descriptor's spacing). */
  spacing?: number;
}

/** A user preset as the preset picker shows it. */
export function toBrushPreset(p: UserBrushPreset): BrushPreset {
  return { id: p.id, name: p.name, category: 'custom', descriptor: normalizeBrushDescriptor(p.descriptor), ...(p.group ? { group: p.group } : {}) };
}

/** Brushes read from a file, ready to store together as one group. */
export interface ImportedBrushes {
  /** The heading the brushes are listed under (the file's name). */
  group: string;
  tips: { key: string; name: string; mask: TipMask; spacing: number }[];
  /** `tipKey` names one of `tips`; its descriptor's tip is pointed at the stored tip. */
  brushes: { name: string; descriptor: BrushDescriptor; tipKey?: string }[];
  patterns: { id: string; name: string; width: number; height: number; data: Uint8Array }[];
}

interface BrushBatch {
  tips: { meta: BrushTipMeta; mask: TipMask }[];
  presets: UserBrushPreset[];
  patterns: StoredPattern[];
}

export class BrushLibrary {
  tips: BrushTipMeta[] = [];
  presets: UserBrushPreset[] = [];
  private _loading = new Map<string, Promise<boolean>>();
  /** Bumped when a tip is deleted, so a read of it still under way can't register it again. */
  private _deleted = new Map<string, number>();
  /** Tips this library has put in the registry or listed, to tell which another tab deleted. */
  private _known = new Set<string>();
  /** Tips whose read failed or found nothing, not asked for again until the lists are loaded anew. */
  private _failed = new Set<string>();
  /** Patterns this library has registered, with when they were added; to tell which another tab deleted. */
  private _knownPatterns = new Map<string, number>();
  /** Counts the changes this library has stored, for `load` to tell its read went stale. */
  private _changes = 0;
  /** Set by `release()`, until the lists are loaded again. */
  private _released = false;
  private _releases = 0;

  constructor(
    private _store: BrushLibraryStore,
    /** Called whenever the lists change or a tip finishes loading. */
    private _onChange: () => void = () => {},
    /** Called after this library stored a change, for telling other tabs. */
    private _onStored: () => void = () => {},
  ) {}

  async load(): Promise<void> {
    // Reads are taken again if this library stored a change while they were under way, so an older snapshot never replaces the lists.
    for (let attempt = 0; attempt < 3; attempt++) {
      const changes = this._changes;
      const releases = this._releases;
      const { tips, presets } = await this._store.list();
      let patterns: StoredPattern[] | null = null;
      try {
        patterns = await this._store.listPatterns();
      } catch (e) {
        // A failed read changes nothing: patterns already registered stay, rather than every brush losing its grain.
        console.error('Could not load brush patterns:', e);
      }
      // Released meanwhile (the editor left): this read's registrations would outlive it; the next load does them.
      if (releases !== this._releases) return;
      if (changes !== this._changes) continue;
      // What another tab deleted since is forgotten here too, masks included.
      const listed = new Set(tips.map(t => t.id));
      for (const id of this._known) if (!listed.has(id)) this._forgetTip(id);
      this._known = listed;
      // Patterns are registered at once (a brush's grain can't wait for a read), in step with the store.
      if (patterns) {
        const stored = new Map(patterns.map(p => [p.id, p.createdAt]));
        for (const id of this._knownPatterns.keys()) if (!stored.has(id)) unregisterTexturePattern(id, this);
        for (const p of patterns) registerTexturePattern(p.id, p.name, p.width, p.height, p.data, this);
        this._knownPatterns = stored;
      }
      this._released = false;
      this._failed.clear();
      this.tips = tips;
      this.presets = presets;
      this._onChange();
      return;
    }
  }

  /** Whether `release()` let go of the registry entries and `load()` hasn't taken them again. */
  get released(): boolean {
    return this._released;
  }

  /**
   * Lets go of this library's tips and patterns in the shared registries, for
   * an editor taken out of the page (they go if no other editor holds them).
   * `load()` takes the patterns again; tips are read when a brush needs them.
   */
  release(): void {
    this._released = true;
    this._releases++;
    for (const id of this._known) unregisterTipMask(id, this);
    for (const id of this._knownPatterns.keys()) unregisterTexturePattern(id, this);
  }

  /** Looks the lists up again after another tab changed them. */
  reload(): Promise<void> {
    return this.load().catch(e => console.error('Could not reload custom brushes:', e));
  }

  /** The tip's metadata, if the library has it. */
  tipMeta(id: string | undefined): BrushTipMeta | undefined {
    return this.tips.find(t => t.id === id);
  }

  /**
   * Loads a tip's mask into the engine's registry, so strokes can use it.
   * Resolves false when the tip isn't in the library or can't be read (the
   * brush then paints round). Concurrent calls for one id share one read.
   */
  ensureTip(id: string): Promise<boolean> {
    // Released (the editor is out of the page): nothing is taken, so late asks don't hold a tip again.
    if (this._released) return Promise.resolve(false);
    if (hasTipMask(id)) {
      // Loaded by another editor: this library holds it too, so that one's delete doesn't take it from here.
      if (this.tipMeta(id)) retainTipMask(id, this);
      return Promise.resolve(true);
    }
    if (this._failed.has(id)) return Promise.resolve(false);
    const pending = this._loading.get(id);
    if (pending) return pending;
    const generation = this._deleted.get(id) ?? 0;
    const load = (async () => {
      try {
        const mask = await this._store.getMask(id);
        if (!mask || !isTipMask(mask)) {
          this._failed.add(id);
          return false;
        }
        // Deleted while it was being read: it stays deleted. Released meanwhile: not registered again.
        if ((this._deleted.get(id) ?? 0) !== generation || this._released) return false;
        registerTipMask(id, mask, this);
        this._onChange();
        return true;
      } catch (e) {
        console.error('Could not load brush tip:', e);
        this._failed.add(id);
        return false;
      } finally {
        this._loading.delete(id);
      }
    })();
    this._loading.set(id, load);
    return load;
  }

  /**
   * Adds brushes in one stored step (all or none). Each becomes a tip and a
   * preset naming it; their masks are loaded for use at once. This is the
   * entry point for importing many brushes at a time.
   */
  async add(brushes: NewUserBrush[]): Promise<UserBrushPreset[]> {
    const now = Date.now();
    const tips: { meta: BrushTipMeta; mask: TipMask }[] = [];
    const presets: UserBrushPreset[] = [];
    brushes.forEach((b, i) => {
      if (!isTipMask(b.mask)) throw new RangeError('Not a valid tip mask');
      const id = generateUUID();
      const spacing = b.spacing ?? DEFAULT_TIP_SPACING;
      const meta: BrushTipMeta = {
        id, name: b.name, width: b.mask.width, height: b.mask.height, spacing,
        createdAt: now + i, thumb: thumbnailMask(b.mask),
      };
      const base = normalizeBrushDescriptor(b.descriptor);
      const descriptor = copyDescriptor({
        ...base,
        spacing,
        tip: { ...getDefaultTipDescriptor('image'), imageId: id },
      });
      tips.push({ meta, mask: b.mask });
      presets.push({ id: generateUUID(), name: b.name, descriptor, tipId: id, createdAt: now + i });
    });
    await this._store.putBatch({ tips, presets });
    this._added({ tips, presets });
    return presets;
  }

  /** Takes in what has just been stored in one step. Many tips are only read again when a brush needs them. */
  private _added({ tips, presets, patterns = [] }: Omit<BrushBatch, 'patterns'> & { patterns?: StoredPattern[] }, keepsMasks = true) {
    for (const t of tips) {
      if (!this._released && keepsMasks) registerTipMask(t.meta.id, t.mask, this);
      this._known.add(t.meta.id);
      this._failed.delete(t.meta.id);
    }
    for (const p of patterns) {
      if (!this._released) registerTexturePattern(p.id, p.name, p.width, p.height, p.data, this);
      this._knownPatterns.set(p.id, p.createdAt);
    }
    this.tips = [...this.tips, ...tips.map(t => t.meta)];
    this.presets = [...this.presets, ...presets];
    this._changes++;
    this._onChange();
    this._onStored();
  }

  /**
   * Adds the brushes of an import in one stored step (all or none): tips,
   * presets under the group's heading, and the patterns they use. Resolves to
   * how many brushes were added.
   */
  async importBrushes(batch: ImportedBrushes): Promise<number> {
    const now = Date.now();
    const tips: { meta: BrushTipMeta; mask: TipMask }[] = [];
    const tipIds = new Map<string, string>();
    batch.tips.forEach((t, i) => {
      if (!isTipMask(t.mask)) throw new RangeError('Not a valid tip mask');
      const id = generateUUID();
      tipIds.set(t.key, id);
      tips.push({
        meta: { id, name: t.name, width: t.mask.width, height: t.mask.height, spacing: t.spacing, createdAt: now + i, thumb: thumbnailMask(t.mask), group: batch.group },
        mask: t.mask,
      });
    });
    const presets: UserBrushPreset[] = batch.brushes.map((b, i) => {
      const tipId = b.tipKey ? tipIds.get(b.tipKey) : undefined;
      const descriptor = copyDescriptor(tipId ? { ...b.descriptor, tip: { ...b.descriptor.tip, shape: 'image', imageId: tipId } } : b.descriptor);
      return { id: generateUUID(), name: b.name, descriptor, ...(tipId ? { tipId } : {}), createdAt: now + i, group: batch.group };
    });
    const patterns: StoredPattern[] = batch.patterns.map((p, i) => ({ ...p, createdAt: now + i }));
    await this._store.putBatch({ tips, presets, patterns });
    this._added({ tips, presets, patterns });
    return presets.length;
  }

  /**
   * Adds the brush that a project came with, in one stored step: its tip and
   * its pattern where the library hasn't one of that id, and if either was
   * missing the preset too. So it is there once however often the project is
   * opened, and one that was deleted here only comes back with what it needs.
   * Resolves to the presets added.
   */
  async addMissing(brushes: StoredBrushes, blobs: ReadonlyMap<BlobRef, Blob>): Promise<UserBrushPreset[]> {
    const tips: BrushBatch['tips'] = [], patterns: StoredPattern[] = [];
    for (const tip of brushes.tips) if (!this._known.has(tip.id)) tips.push(await unpackTip(tip, blobs));
    for (const { heights, ...pattern } of brushes.patterns) {
      if (!this._knownPatterns.has(pattern.id)) patterns.push({ ...pattern, ...await readGrey(heights, blobs) });
    }
    if (!tips.length && !patterns.length) return [];
    const presets = brushes.presets.map(preset => (this.presets.some(p => p.id === preset.id) ? { ...preset, id: generateUUID() } : preset));
    await this._store.putBatch({ tips, presets, patterns });
    this._added({ tips, presets, patterns });
    return presets;
  }

  /** Whether any brush of a backup isn't here, or lacks something that it has there. */
  lacksAnyOf(brushes: StoredBrushes): boolean {
    return this._missing(brushes).length > 0;
  }

  /** The brushes of a backup that aren't here, by their ids, and what of their tips and patterns isn't either. */
  private _missing({ tips, patterns, presets }: StoredBrushes) {
    const here = new Set(this.presets.map(({ id }) => id)), inUse = new Set(presets.map(({ tipId }) => tipId));
    const lacking = <T extends { id: string }>(theirs: T[], ours: { has(id: string): boolean }) => new Map(theirs.flatMap(part => (ours.has(part.id) ? [] : [[part.id, part]])));
    const newTips = lacking(tips, this._known), newPatterns = lacking(patterns, this._knownPatterns);
    return [
      ...presets.map(preset => ({
        name: preset.name, preset: here.has(preset.id) ? undefined : preset,
        tip: newTips.get(preset.tipId ?? ''), pattern: newPatterns.get(preset.descriptor.texture?.pattern ?? ''),
      })),
      ...[...newTips.values()].filter(({ id }) => !inUse.has(id)).map(tip => ({ name: tip.name, preset: undefined, tip, pattern: undefined })),
    ].filter(({ preset, tip, pattern }) => preset || tip || pattern);
  }

  /**
   * Adds those brushes of a backup that aren't here, by their ids, and changes
   * none that are. They are stored in steps, each brush in one with the tip and
   * the pattern it needs, so however this ends one is there whole or not at
   * all. `onProgress` is told after each step how many are. Resolves to the
   * names of those left out: their tip or pattern is damaged, or there would be
   * more patterns than a library may have.
   */
  async restore(brushes: StoredBrushes, blobs: ReadonlyMap<BlobRef, Blob>, options: SliceOptions = {}): Promise<string[]> {
    const slices = new Slices(options), missing = this._missing(brushes), leftOut = new Set<string>();
    let room = MAX_PATTERNS_BYTES - this.patterns.reduce((sum, id) => sum + (getTexturePattern(id)?.data.length ?? 0), 0);
    let batch: BrushBatch = { tips: [], presets: [], patterns: [] }, bytes = 0, inBatch = 0, added = 0;
    const store = async () => {
      if (inBatch === 0) return;
      options.signal?.throwIfAborted();
      await this._store.putBatch(batch);
      this._added(batch, false);
      slices.progress(added += inBatch, missing.length);
      batch = { tips: [], presets: [], patterns: [] };
      bytes = inBatch = 0;
    };
    /** What a brush before had with it already, and what none can have. */
    const taken = new Set<object>(), unusable = new Set<object>();
    const unpacked = async <P extends object, T>(part: P | undefined, unpack: (part: P) => Promise<T>): Promise<T[]> => {
      if (!part || taken.has(part) || unusable.has(part)) return [];
      try {
        return [await unpack(part)];
      } catch (err) {
        if (!(err instanceof PixelDecodeError)) throw err;
        unusable.add(part);
        return [];
      }
    };
    for (const { name, preset, tip, pattern } of missing) {
      const wanted = (part: object | undefined, { width, height } = { width: 0, height: 0 }) => (part && !taken.has(part) ? width * height : 0);
      const heights = wanted(pattern, pattern?.heights), size = wanted(tip, tip?.mask) + heights;
      if (pattern && heights > room) unusable.add(pattern);
      if (bytes + size > RESTORED_AT_ONCE) await store();
      const tips = await unpacked(tip, tip => unpackTip(tip, blobs));
      const patterns = await unpacked(pattern, async ({ heights, ...pattern }) => ({ ...pattern, ...await readGrey(heights, blobs) }));
      if ([tip, pattern].some(part => part && unusable.has(part))) leftOut.add(name);
      else {
        for (const part of [tip, pattern]) if (part) taken.add(part);
        batch.tips.push(...tips);
        batch.patterns.push(...patterns);
        if (preset) batch.presets.push(preset);
        room -= heights;
        bytes += size;
        inBatch++;
      }
      await slices.pause();
    }
    await store();
    return [...leftOut];
  }

  /** The ids of the library's own patterns. */
  get patterns(): string[] {
    return [...this._knownPatterns.keys()];
  }

  /** A tip with its mask, for a copy of it; null where the library hasn't it, or can't read it, as the brush then paints round here too. */
  async readTip(id: string): Promise<{ meta: BrushTipMeta; mask: TipMask } | null> {
    const meta = this.tipMeta(id);
    if (!meta) return null;
    try {
      const mask = getTipMask(id) ?? await this._store.getMask(id);
      return mask && isTipMask(mask) ? { meta, mask } : null;
    } catch (e) {
      console.error('Could not read a brush tip:', e);
      return null;
    }
  }

  /** A pattern of the library, for a copy of it; null for a built-in one and what isn't there. */
  readPattern(id: string | undefined): StoredPattern | null {
    const createdAt = id === undefined ? undefined : this._knownPatterns.get(id);
    const pattern = createdAt === undefined ? null : getTexturePattern(id!);
    if (!pattern) return null;
    const { label: name, width, height, data } = pattern;
    return { id: id!, name, width, height, data, createdAt: createdAt! };
  }

  /** The headings imported brushes are listed under, in the order first imported. */
  groups(): string[] {
    return [...new Set(this.presets.flatMap(p => (p.group ? [p.group] : [])))];
  }

  /** Deletes every brush of an import, with the tips and patterns only they used. */
  async removeGroup(group: string): Promise<void> {
    const presetIds = this.presets.filter(p => p.group === group).map(p => p.id);
    const gone = new Set(presetIds);
    const tipIds = this.tips.filter(t => t.group === group).map(t => t.id);
    const remaining = this.presets.filter(p => !gone.has(p.id));
    // A tip some brush outside the group uses stays.
    const keepTips = new Set(remaining.flatMap(p => (p.tipId ? [p.tipId] : [])));
    const deleteTips = tipIds.filter(id => !keepTips.has(id));
    const { patterns } = await this._store.deleteMany({ presets: presetIds, tips: deleteTips, unusedPatterns: this._unusedPatterns(remaining) });
    // Not `remaining`: an import that finished meanwhile is in the current list.
    this.presets = this.presets.filter(p => !gone.has(p.id));
    for (const id of deleteTips) this._forgetTip(id);
    this._forgetPatterns(patterns);
    this._changes++;
    this._onChange();
    this._onStored();
  }

  /** Imported patterns no preset of this library names: candidates for deletion, which the store confirms against what it holds. */
  private _unusedPatterns(presets: UserBrushPreset[]): string[] {
    const used = new Set(presets.map(p => p.descriptor?.texture?.pattern));
    return [...this._knownPatterns.keys()].filter(id => !used.has(id));
  }

  private _forgetPatterns(ids: string[]) {
    for (const id of ids) {
      unregisterTexturePattern(id, this);
      this._knownPatterns.delete(id);
    }
  }

  /** Drops patterns nothing uses any more; the brushes already changed stand even if this fails. */
  private async _prunePatterns() {
    const candidates = this._unusedPatterns(this.presets);
    if (candidates.length === 0) return;
    try {
      this._forgetPatterns((await this._store.deleteMany({ unusedPatterns: candidates })).patterns);
    } catch (e) {
      console.error('Could not remove unused brush patterns:', e);
    }
  }

  async removePreset(id: string): Promise<void> {
    const tipId = this.presets.find(p => p.id === id)?.tipId;
    await this._store.deletePreset(id);
    this.presets = this.presets.filter(p => p.id !== id);
    if (tipId && !this.presets.some(p => p.tipId === tipId)) this._forgetTip(tipId);
    // At once: a reload that read the lists before the delete must not put them back while patterns are pruned.
    this._changes++;
    await this._prunePatterns();
    this._changes++;
    this._onChange();
    this._onStored();
  }

  async removeTip(id: string): Promise<void> {
    await this._store.deleteTip(id);
    this.presets = this.presets.filter(p => p.tipId !== id);
    this._forgetTip(id);
    this._changes++;
    await this._prunePatterns();
    this._changes++;
    this._onChange();
    this._onStored();
  }

  private _forgetTip(id: string) {
    this.tips = this.tips.filter(t => t.id !== id);
    this._known.delete(id);
    this._deleted.set(id, (this._deleted.get(id) ?? 0) + 1);
    // Brushes in use that still name it paint round from now on.
    unregisterTipMask(id, this);
  }
}

async function unpackTip({ mask, ...tip }: StoredTip, blobs: ReadonlyMap<BlobRef, Blob>): Promise<BrushBatch['tips'][number]> {
  const { width, height, data: alpha } = await readGrey(mask, blobs), own = { width, height, alpha };
  return { meta: { ...tip, width, height, thumb: thumbnailMask(own) }, mask: own };
}
