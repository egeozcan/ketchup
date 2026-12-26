// src/utils/layer-ops.ts
//
// What the commands of the layers list do to the stack: layers in, layers and
// the history entry for it out. Nothing passed in is written to, and every
// canvas and snapshot a change needs is made before it is returned: one there
// is no memory for throws, and nothing has changed. The same goes for the
// layers that undo and redo bring back (`remakeLayers`).

import {
  descendants, flatLayers, insideOf, isList, isShown, itemOf, newPlace, placeAt, repairStack, stackTree, type Place,
} from '../engine/layer-tree.js';
import { ADJUSTMENTS } from '../engine/adjustments.js';
import { invertLayerMask, newLayerMask, withMask } from '../engine/layer-mask.js';
import type { Mask } from '../engine/mask.js';
import { placed, StackDraft, type Draft } from '../engine/stack-draft.js';
import { renderStack } from '../engine/stack-renderer.js';
import { liveSource } from '../engine/stack-source.js';
import {
  isPixelLayer, type HistoryEntry, type Layer, type LayerCopy, type LayerMask, type LayerProps, type LayerSnapshot, type PixelLayer,
  type StackPlace,
} from '../types.js';
import { allocateLayerCanvas } from './document-transform.js';
import { changedPixelPatch } from './image-diff.js';
import { layerFromSnapshot, snapshotLayer } from './layer-snapshot.js';
import { generateUUID } from './uuid.js';

/** What a command makes of a stack; null where there is nothing for it to do. */
export interface StackChange {
  layers: Layer[];
  activeLayerId: string;
  entry: HistoryEntry;
}

interface Size { width: number; height: number }

// ── Entries ───────────────────────────────────────────────

const orderOf = (layers: readonly Layer[]): StackPlace[] => layers.map(({ id, parent, clipped }) => (
  { id, ...(parent === undefined ? {} : { parent }), ...(clipped ? { clipped } : {}) }));

type StackEntry = Extract<HistoryEntry, { type: 'stack' }>;

function stackChange(
  before: readonly Layer[], activeBefore: string, layers: Layer[], activeLayerId: string,
  { removed = [], added = [] }: Partial<Pick<StackEntry, 'removed' | 'added'>> = {},
): StackChange {
  return {
    layers, activeLayerId,
    entry: {
      type: 'stack', beforeOrder: orderOf(before), afterOrder: orderOf(layers), removed, added,
      previousActiveLayerId: activeBefore, afterActiveLayerId: activeLayerId,
    },
  };
}

/**
 * What takes the place of `gone`, layers of `before`, in one step: `result`
 * alone, which is one of `layers`. A plain list gets the entry it always got.
 */
function mergeChange(
  before: readonly Layer[], activeBefore: string, layers: Layer[], activeLayerId: string,
  gone: ReadonlySet<Layer>, result: Layer, whole = false,
): StackChange {
  const removed = before.filter(layer => gone.has(layer)).map(layer => snapshotLayer(layer));
  const added = [snapshotLayer(result)];
  if (!isList(before) || !isList(layers)) return stackChange(before, activeBefore, layers, activeLayerId, { removed, added });
  const ids = (list: readonly Layer[]) => list.map(layer => layer.id);
  return {
    layers, activeLayerId,
    entry: {
      type: 'merge', ...(whole ? {} : { beforeOrder: ids(before), afterOrder: ids(layers) }),
      beforeLayers: removed, afterLayers: added, previousActiveLayerId: activeBefore, afterActiveLayerId: activeLayerId,
    },
  };
}

// ── Pictures ──────────────────────────────────────────────

/** Draws layers together as they show, on a canvas of their own. */
function compose(layers: readonly Layer[], { width, height }: Size, background: string | null = null): HTMLCanvasElement {
  const canvas = allocateLayerCanvas(width, height), ctx = canvas.getContext('2d')!;
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, width, height);
  }
  const flat = flatLayers(layers);
  if (flat) {
    for (const layer of flat) {
      if (!layer.visible) continue;
      ctx.globalAlpha = layer.opacity;
      ctx.drawImage(layer.canvas, 0, 0);
    }
    // It becomes a layer's own, and every tool that draws on that takes its context as new.
    ctx.globalAlpha = 1;
  } else {
    renderStack(ctx, stackTree(layers), { x: 0, y: 0, w: width, h: height }, liveSource(width, height, null, layers));
  }
  return canvas;
}

/** A layer with all that is in it, out of the stack it stands in, and showing. */
const taken = (layers: readonly Layer[], layer: Layer, clipped: boolean): Layer[] => (
  [...descendants(layers, layer.id), placed(layer.visible ? layer : { ...layer, visible: true }, undefined, clipped)]);

/** A pixel layer's own pixels, without any of its settings, to work others into. */
const bare = ({ id, name, canvas }: PixelLayer): PixelLayer => (
  { id, name, visible: true, opacity: 1, blendMode: 'normal', alphaLocked: false, canvas });

/** A layer once its settings have gone into its pixels. */
function settled(layer: PixelLayer, canvas: HTMLCanvasElement): PixelLayer {
  const { mask: _mask, ...rest } = layer;
  return { ...rest, canvas, opacity: 1, blendMode: 'normal' };
}

// ── Adding, deleting, moving ──────────────────────────────

/** The first number past those that layers called `word` and a number have. */
const numberPast = (layers: readonly Layer[], word: string): number => 1 + Math.max(0, ...layers.map(
  ({ name }) => (name.startsWith(`${word} `) && /^\d+$/.test(name.slice(word.length + 1)) ? Number(name.slice(word.length + 1)) : 0)));

/** Puts a new layer into a stack (`newPlace`, unless told where), between a base and what is clipped to it clipped to that. */
function withNew(layers: readonly Layer[], activeId: string, layer: Layer, place = newPlace(layers, activeId)): Layer[] {
  const draft = new StackDraft(layers), at = (id: string | null) => (id !== null && draft.get(id)) || null;
  draft.put([draft.make(layer)], at(place.parent), at(place.above), new Map());
  return draft.layers();
}

/** Adds an empty layer (`newPlace`, unless told where), and makes it the active one. */
export function addLayer(layers: readonly Layer[], activeId: string, layer: PixelLayer, place?: Place): StackChange {
  const after = withNew(layers, activeId, layer, place), index = after.findIndex(({ id }) => id === layer.id);
  return {
    layers: after, activeLayerId: layer.id,
    entry: {
      type: 'add-layer', layer: snapshotLayer(after[index]), index,
      ...(index > 0 && after[index - 1].id !== activeId ? { active: activeId } : {}),
    },
  };
}

/**
 * Adds an adjustment of a kind there is, and makes it the active layer. It
 * starts with settings that change nothing and comes with a mask, of what is
 * selected if anything is; the selection ends then, as in `addMask`.
 */
export function addAdjustment(layers: readonly Layer[], activeId: string, type: string, { width, height }: Size, selection: Mask | null): StackChange | null {
  const kind = ADJUSTMENTS.get(type);
  if (!kind) return null;
  const { label, neutral } = kind, id = generateUUID();
  // The first goes by the name of its kind alone.
  const number = layers.some(({ name }) => name === label) ? Math.max(2, numberPast(layers, label)) : 1;
  const after = withNew(layers, activeId, {
    id, kind: 'adjustment', name: number > 1 ? `${label} ${number}` : label, visible: true, opacity: 1, blendMode: 'normal',
    adjustment: { type, settings: neutral }, mask: newLayerMask(width, height, selection, false),
  });
  const { entry, ...change } = stackChange(layers, activeId, after, id, { added: [snapshotLayer(after.find(layer => layer.id === id)!)] });
  return { ...change, entry: selection ? { ...entry, selection: { before: selection, after: null } } : entry };
}

/** Whether a pixel layer stays when these go with all that is in them. */
export function canDelete(layers: readonly Layer[], ids: readonly string[]): boolean {
  const gone = goneWith(layers, ids);
  return gone.size > 0 && layers.some(layer => isPixelLayer(layer) && !gone.has(layer));
}

/** Layers with all that is in them. */
export const goneWith = (layers: readonly Layer[], ids: readonly string[]): Set<Layer> => new Set(
  ids.flatMap(id => [...descendants(layers, id), ...layers.filter(layer => layer.id === id)]));

/** Deletes layers with all that is in them. Active is then the one above it, else the one below, in the same group, else that. */
export function deleteLayers(layers: readonly Layer[], activeId: string, ids: readonly string[]): StackChange | null {
  if (!canDelete(layers, ids)) return null;
  const draft = new StackDraft(layers), marked = draft.topmost(ids), gone = goneWith(layers, ids);
  const next = nextActive(draft, activeId, marked);
  draft.remove(marked);
  const after = draft.layers(), active = next?.layer.id ?? after[0].id;
  if (marked.length === 1 && isList(layers)) {
    const [{ layer }] = marked;
    return { layers: after, activeLayerId: active, entry: { type: 'delete-layer', layer: snapshotLayer(layer), index: layers.indexOf(layer) } };
  }
  return stackChange(layers, activeId, after, active, { removed: layers.filter(layer => gone.has(layer)).map(layer => snapshotLayer(layer)) });
}

/** Which layer is active once `gone` have gone, asked while they are still there. */
function nextActive(draft: StackDraft, activeId: string, gone: readonly Draft[]): Draft | null {
  const active = draft.get(activeId);
  let around: Draft | null = active ?? null;
  while (around && !gone.includes(around)) around = around.group;
  if (!around) return active ?? null;
  const siblings = draft.siblings(around.group), at = siblings.indexOf(around), stays = (other: Draft) => !gone.includes(other);
  return siblings.slice(at + 1).find(stays) ?? siblings.slice(0, at).filter(stays).at(-1) ?? around.group;
}

/** Moves layers to another place (`placeAt`). */
export function moveLayers(layers: readonly Layer[], activeId: string, ids: readonly string[], place: Place): StackChange | null {
  const after = placeAt(layers, ids, place);
  if (after === layers) return null;
  if (ids.length === 1 && isList(layers)) {
    const at = (list: readonly Layer[]) => list.findIndex(layer => layer.id === ids[0]);
    return { layers: [...after], activeLayerId: activeId, entry: { type: 'reorder', fromIndex: at(layers), toIndex: at(after) } };
  }
  return stackChange(layers, activeId, [...after], activeId);
}

// ── Groups ────────────────────────────────────────────────

/** The first name "Group N" past all there are. */
const groupName = (layers: readonly Layer[]): string => `Group ${numberPast(layers, 'Group')}`;

/** The topmost of those marked that stands for itself among `all` that goes with them, and isn't in a group there. */
const topOf = (marked: readonly Draft[], all: readonly Draft[]) => marked.filter(draft => all.includes(draft)).at(-1);

/** What goes into a group made of these, and the topmost of them, whose place it takes. */
function toGroup(draft: StackDraft, ids: readonly string[]): { top: Draft; inside: Draft[] } | null {
  const marked = draft.topmost(ids), inside = draft.withClipped(marked), top = topOf(marked, inside);
  return top && draft.fits(inside, top.group, 1) ? { top, inside } : null;
}

/** Whether they can go into a new group: groups can only be nested so deep. */
export const canGroup = (layers: readonly Layer[], ids: readonly string[]) => toGroup(new StackDraft(layers), ids) !== null;

/** Puts layers into a new group in the place of the topmost of them, clipped if that was, to one that isn't among them. */
export function groupLayers(layers: readonly Layer[], activeId: string, ids: readonly string[]): StackChange | null {
  const draft = new StackDraft(layers), found = toGroup(draft, ids);
  if (!found) return null;
  const { top, inside } = found, around = top.group, siblings = draft.siblings(around);
  const below = siblings.slice(0, siblings.indexOf(top)).filter(other => !inside.includes(other)).at(-1) ?? null;
  const base = draft.baseOf(top);
  const group = draft.make({ id: generateUUID(), kind: 'group', name: groupName(layers), visible: true, opacity: 1, blendMode: 'pass-through' });
  draft.move(inside, group, null);
  draft.put([group], around, below, new Map([[group, base]]));
  const after = draft.layers();
  return stackChange(layers, activeId, after, group.layer.id, {
    added: [snapshotLayer(after.find(layer => layer.id === group.layer.id)!)],
  });
}

/** Whether there is a group among them to take apart. */
export const canUngroup = (layers: readonly Layer[], ids: readonly string[]) => (
  ids.some(id => itemOf(layers, id)?.layer.kind === 'group'));

/** Takes groups away and leaves what was in them in their place, clipped to what they were clipped to. */
export function ungroupLayers(layers: readonly Layer[], activeId: string, ids: readonly string[]): StackChange | null {
  if (!canUngroup(layers, ids)) return null;
  const draft = new StackDraft(layers), removed: LayerSnapshot[] = [];
  let next = draft.get(activeId) ?? null;
  for (const layer of layers) {
    if (layer.kind !== 'group' || !ids.includes(layer.id)) continue;
    const group = draft.get(layer.id)!;
    if (next === group) next = group.inside.at(-1) ?? nextActive(draft, layer.id, [group]);
    removed.push(snapshotLayer(layer));
    draft.dissolve(group);
  }
  const after = draft.layers();
  return stackChange(layers, activeId, after, next?.layer.id ?? after[0].id, { removed });
}

// ── Clipping ──────────────────────────────────────────────

/** What the clipping command does to these: release them if they all are clipped, else clip those that can be; null if none can. */
export function clippingOf(layers: readonly Layer[], ids: readonly string[]): 'clip' | 'release' | null {
  const draft = new StackDraft(layers), marked = draft.topmost(ids);
  if (!marked.length) return null;
  if (marked.every(layer => layer.clipped)) return 'release';
  return marked.some(layer => !layer.clipped && draft.baseBelow(layer)) ? 'clip' : null;
}

/** Clips layers to what is below them, with what was clipped to them, or releases them and those above them in the run. */
export function toggleClipping(layers: readonly Layer[], activeId: string, ids: readonly string[]): StackChange | null {
  const doing = clippingOf(layers, ids);
  if (!doing) return null;
  const draft = new StackDraft(layers);
  for (const layer of draft.topmost(ids)) {
    if (doing === 'clip') layer.clipped ||= draft.baseBelow(layer) !== null;
    else for (const over of draft.fromInRun(layer)) over.clipped = false;
  }
  const after = draft.layers(), changed = after.filter((layer, i) => layer !== layers[i]);
  if (changed.length > 1) return stackChange(layers, activeId, after, activeId);
  const [{ id, clipped = false }] = changed;
  return { layers: after, activeLayerId: activeId, entry: { type: 'props', layerId: id, before: { clipped: !clipped }, after: { clipped } } };
}

/** `layer` with other properties; itself never changes, so nor does a mask that history holds. */
export function withProps(layer: Layer, { clipped, maskEnabled, maskLinked, adjustment }: LayerProps): Layer {
  let next = clipped === undefined ? layer : placed(layer, layer.parent, clipped);
  if (next.mask && (maskEnabled !== undefined || maskLinked !== undefined)) {
    next = { ...next, mask: { ...next.mask, enabled: maskEnabled ?? next.mask.enabled, linked: maskLinked ?? next.mask.linked } };
  }
  return adjustment && next.kind === 'adjustment' ? { ...next, adjustment } : next;
}

// ── Masks ─────────────────────────────────────────────────

/** `layers` with `id` made active, whose layer becomes `make`'s; null if there is no such layer, or that is as it was. */
function changeLayer(
  layers: readonly Layer[], id: string, make: (layer: Layer) => { layer: Layer; entry: HistoryEntry } | null,
): StackChange | null {
  const layer = layers.find(l => l.id === id), made = layer && make(layer);
  return made ? { layers: layers.map(l => (l === layer ? made.layer : l)), activeLayerId: id, entry: made.entry } : null;
}

const maskChange = (layer: Layer, after: LayerMask | null) => (
  { layer: withMask(layer, after), entry: { type: 'mask' as const, layerId: layer.id, before: layer.mask ?? null, after } });

/**
 * Gives a layer a mask (`newLayerMask`), of what is selected if anything is,
 * and makes it active. The selection ends with that, or painting on the mask
 * would be limited to it unasked.
 */
export function addMask(layers: readonly Layer[], id: string, { width, height }: Size, selection: Mask | null, hides: boolean): StackChange | null {
  return changeLayer(layers, id, layer => {
    if (layer.mask) return null;
    const { entry, ...changed } = maskChange(layer, newLayerMask(width, height, selection, hides));
    return { ...changed, entry: selection ? { ...entry, selection: { before: selection, after: null } } : entry };
  });
}

/** Shows what the layer's mask hid, and hides what it showed. */
export const invertMask = (layers: readonly Layer[], id: string): StackChange | null => (
  changeLayer(layers, id, layer => layer.mask ? maskChange(layer, invertLayerMask(layer.mask)) : null));

export const deleteMask = (layers: readonly Layer[], id: string): StackChange | null => (
  changeLayer(layers, id, layer => layer.mask ? maskChange(layer, null) : null));

const toggle = (flag: 'enabled' | 'linked', prop: 'maskEnabled' | 'maskLinked') => (layers: readonly Layer[], id: string): StackChange | null => (
  changeLayer(layers, id, layer => {
    if (!layer.mask) return null;
    const before = { [prop]: layer.mask[flag] }, after = { [prop]: !layer.mask[flag] };
    return { layer: withProps(layer, after), entry: { type: 'props', layerId: id, before, after } };
  }));

/** Turns the layer's mask off, or on again. */
export const toggleMask = toggle('enabled', 'maskEnabled');

/** Has the layer's mask stay where it is when the layer is moved or transformed, or go along again. */
export const toggleMaskLink = toggle('linked', 'maskLinked');

/**
 * Deletes what the mask of a layer with pixels hides, and the mask, so that
 * it looks as it did. The pixels come on another canvas, which is given up
 * with no harm done if there is no memory for all this.
 */
export const applyMask = (layers: readonly Layer[], id: string): StackChange | null => changeLayer(layers, id, layer => {
  if (!layer.mask || !isPixelLayer(layer)) return null;
  const { canvas, mask } = layer, page = { x: 0, y: 0, w: canvas.width, h: canvas.height };
  const applied = allocateLayerCanvas(page.w, page.h), ctx = applied.getContext('2d')!;
  // What is drawn on nothing at its full opacity with its mask and no more.
  renderStack(ctx, stackTree([{ ...layer, visible: true, opacity: 1, blendMode: 'normal', clipped: false, parent: undefined }]), page, liveSource(page.w, page.h, null, [layer]));
  const patch = changedPixelPatch(
    canvas.getContext('2d')!.getImageData(0, 0, page.w, page.h), ctx.getImageData(0, 0, page.w, page.h), 0, 0);
  const { layer: bare, entry } = maskChange({ ...layer, canvas: applied }, null);
  if (!patch) return { layer: withMask(layer, null), entry };
  return { layer: bare, entry: { type: 'patch', layerId: id, ...patch, mask: { before: mask, after: null } } };
});

// ── Duplicating ───────────────────────────────────────────

/** "Layer 2 copy", then "Layer 2 copy 2" and so on, for a copy of either, too. */
function copyName(name: string, used: ReadonlySet<string>): string {
  const first = `${name.replace(/ copy( \d+)?$/, '')} copy`;
  let free = first;
  for (let n = 2; used.has(free); n++) free = `${first} ${n}`;
  return free;
}

function copyLayer(layer: Layer, id: string, name: string): Layer {
  if (!isPixelLayer(layer)) return { ...layer, id, name };
  const canvas = allocateLayerCanvas(layer.canvas.width, layer.canvas.height);
  canvas.getContext('2d')!.drawImage(layer.canvas, 0, 0);
  return { ...layer, id, name, canvas };
}

/** Copies layers with all that is in them and clipped to them, just above the topmost. The entry holds no pixels (`LayerCopy`). */
export function duplicateLayers(layers: readonly Layer[], activeId: string, ids: readonly string[]): StackChange | null {
  const draft = new StackDraft(layers), marked = draft.topmost(ids), originals = draft.withClipped(marked), top = topOf(marked, originals);
  if (!top) return null;
  const used = new Set(layers.map(layer => layer.name));
  const copies = new Map<Draft, Draft>(), added = new Map<string, LayerCopy>();
  const copy = (of: Draft, name: string): Draft => {
    const made = draft.make(copyLayer(of.layer, generateUUID(), name));
    copies.set(of, made);
    added.set(made.layer.id, { id: made.layer.id, name, copyOf: of.layer.id });
    made.clipped = of.clipped;
    made.inside = of.inside.map(inside => copy(inside, inside.layer.name));
    for (const inside of made.inside) inside.group = made;
    return made;
  };
  const bases = new Map<Draft, Draft | null>();
  for (const original of originals) {
    const name = copyName(original.layer.name, used), base = draft.baseOf(original);
    used.add(name);
    bases.set(copy(original, name), base && (copies.get(base) ?? base));
  }
  draft.put([...bases.keys()], top.group, draft.clippedTo(top).at(-1) ?? top, bases);
  const after = draft.layers(), active = draft.get(activeId);
  return stackChange(layers, activeId, after, ((active && copies.get(active)) ?? copies.get(top)!).layer.id, {
    added: after.flatMap(({ id }) => added.get(id) ?? []),
  });
}

/** Adds a copy of a pixel layer, just above it, that has only `canvas`, some of its pixels. */
export function addCopy(layers: readonly Layer[], activeId: string, id: string, canvas: HTMLCanvasElement): StackChange | null {
  const draft = new StackDraft(layers), original = draft.get(id);
  if (!original || !isPixelLayer(original.layer)) return null;
  const copy = draft.make({
    ...original.layer, id: generateUUID(), name: copyName(original.layer.name, new Set(layers.map(layer => layer.name))), canvas,
  });
  draft.put([copy], original.group, draft.clippedTo(original).at(-1) ?? original, new Map([[copy, draft.baseOf(original)]]));
  const after = draft.layers();
  return stackChange(layers, activeId, after, copy.layer.id, {
    added: [snapshotLayer(after.find(layer => layer.id === copy.layer.id)!)],
  });
}

// ── Merging ───────────────────────────────────────────────

/** Why layers can't be merged, as people are told. */
const CANT_MERGE = {
  nothingBelow: 'There is no layer below to merge with',
  ontoGroup: 'The layer below is a group, which can be merged first',
  ontoAdjustment: 'The layer below is an adjustment, which has no pixels',
  ontoClipped: 'The layer below is clipped and this one isn\u2019t, so no single layer would look like both',
  emptyGroup: 'Nothing in this group shows',
  marked: 'Mark layers of one group, with what they are clipped to',
  hidden: 'At least two layers have to be visible',
};

/** What the merge command does: works one layer into the one below, a base with what is clipped to it, a group, or several that are marked. */
export interface Merge {
  kind: 'down' | 'clipped' | 'group' | 'marked';
  /** Why it can't. */
  refusal: string | null;
}

interface MergeDraft extends Merge {
  draft: StackDraft;
  /** What is merged, bottom first. */
  parts: Draft[];
  /** The one of them whose place it takes. */
  onto: Draft;
}

export const mergeOf = (layers: readonly Layer[], ids: readonly string[]): Merge | null => findMerge(layers, ids);

/** The layers that go into that, with all that is in them. */
export const mergedBy = (layers: readonly Layer[], ids: readonly string[]): Layer[] => (
  [...goneWith(layers, findMerge(layers, ids)?.parts.map(({ layer }) => layer.id) ?? [])]);

function findMerge(layers: readonly Layer[], ids: readonly string[]): MergeDraft | null {
  const draft = new StackDraft(layers), marked = draft.topmost(ids);
  if (!marked.length) return null;
  const all = draft.withClipped(marked), bases = all.filter(layer => !layer.clipped), [only] = marked;
  const showsPixels = (list: readonly Draft[]): boolean => list.some(({ layer, inside }) => (
    layer.visible && (isPixelLayer(layer) || showsPixels(inside))));
  // One that others are clipped to, marked with or without those.
  if (bases.length === 1 && isPixelLayer(bases[0].layer) && all.every(layer => layer === bases[0] || draft.baseOf(layer) === bases[0])) {
    const shown = draft.clippedTo(bases[0]).filter(over => over.layer.visible);
    if (shown.length) return { kind: 'clipped', refusal: null, draft, parts: [bases[0], ...shown], onto: bases[0] };
  }
  if (marked.length > 1) {
    const [{ group }] = all, base = draft.baseOf(all[0]);
    const together = all.every(layer => layer.group === group) && (all.every(layer => layer.clipped)
      ? all.every(layer => draft.baseOf(layer) === base)
      : all.every(layer => !layer.clipped || all.includes(draft.baseOf(layer)!)));
    const parts = all.filter(layer => layer.layer.visible && (!all.includes(draft.baseOf(layer)!) || draft.baseOf(layer)!.layer.visible));
    const refusal = !together ? CANT_MERGE.marked : parts.length < 2 || !showsPixels(parts) ? CANT_MERGE.hidden : null;
    return { kind: 'marked', refusal, draft, parts, onto: parts.at(-1) ?? all.at(-1)! };
  }
  if (only.layer.kind === 'group') {
    return { kind: 'group', refusal: showsPixels(only.inside) ? null : CANT_MERGE.emptyGroup, draft, parts: [only], onto: only };
  }
  const siblings = draft.siblings(only.group), below = siblings[siblings.indexOf(only) - 1];
  const refusal = !below ? CANT_MERGE.nothingBelow
    : below.layer.kind === 'group' ? CANT_MERGE.ontoGroup
      : below.layer.kind === 'adjustment' ? CANT_MERGE.ontoAdjustment
        : below.clipped && !only.clipped ? CANT_MERGE.ontoClipped : null;
  return { kind: 'down', refusal, draft, parts: below ? [below, only] : [only], onto: below ?? only };
}

/** Does what `mergeOf` says, on canvases of the document's size. */
export function mergeLayers(layers: readonly Layer[], activeId: string, ids: readonly string[], size: Size): StackChange | null {
  const merge = findMerge(layers, ids);
  if (!merge || merge.refusal) return null;
  const { kind, draft, parts, onto } = merge, gone = goneWith(layers, parts.map(part => part.layer.id));
  const together = (withClips: boolean) => compose(
    parts.flatMap(({ layer, clipped }) => taken(layers, layer, withClips && clipped)), size);
  let result: PixelLayer;
  if (isPixelLayer(onto.layer) && (kind === 'clipped' || (kind === 'down' && (draft.baseOf(parts[1]) === onto || !isPixelLayer(parts[1].layer))))) {
    // What is worked into one layer's pixels takes that layer's settings from there on.
    const canvas = compose([bare(onto.layer), ...parts.slice(1).flatMap(({ layer }) => taken(layers, layer, true))], size);
    result = { ...onto.layer, canvas };
  } else if (kind === 'group' && onto.layer.kind === 'group') {
    const { kind: _kind, closed: _closed, blendMode, ...rest } = onto.layer;
    result = {
      ...rest, id: generateUUID(), blendMode: blendMode === 'pass-through' ? 'normal' : blendMode, alphaLocked: false,
      canvas: compose(insideOf(layers, onto.layer.id), size),
    };
  } else if (kind === 'down' && isPixelLayer(onto.layer)) {
    result = settled(onto.layer, together(false));
  } else {
    result = { ...bare({ ...onto.layer, canvas: together(parts.some(part => !part.clipped)) } as PixelLayer), id: generateUUID() };
  }
  // What is still clipped to one of them, being hidden, is released unless that keeps its place as a base.
  if (kind === 'marked') for (const part of parts) for (const over of draft.clippedTo(part)) over.clipped = false;
  draft.remove(parts.filter(part => part !== onto));
  onto.layer = result;
  onto.inside = [];
  const after = draft.layers();
  return mergeChange(layers, activeId, after, result.id, gone, after.find(layer => layer.id === result.id)!);
}

/** Why Merge visible can't be used, or null. */
export function cantMergeVisible(layers: readonly Layer[]): string | null {
  const shown = layers.filter(layer => isShown(layers, layer.id));
  return shown.length > 1 && shown.some(isPixelLayer) ? null : CANT_MERGE.hidden;
}

/**
 * Makes one layer of all that shows, at the top level: in the place of the
 * lowest there with any of it, or just above that if it is a group that stays,
 * as those do that something hidden is in. What is hidden stays where it is.
 */
export function mergeVisible(layers: readonly Layer[], activeId: string, size: Size): StackChange | null {
  if (cantMergeVisible(layers)) return null;
  const lowest = layers.find((layer): layer is PixelLayer => isPixelLayer(layer) && isShown(layers, layer.id))!;
  const draft = new StackDraft(layers);
  const stays = ({ layer, inside }: Draft): boolean => !isShown(layers, layer.id) || inside.some(stays);
  const leaves = layers.map(layer => draft.get(layer.id)!).filter(layer => !stays(layer));
  let at = draft.get(lowest.id)!;
  while (at.group) at = at.group;
  at = draft.baseOf(at) ?? at;
  // Above those clipped to one that stays, or the result would be, too.
  const upTo = draft.top.indexOf(at) + (stays(at) ? 1 + draft.clippedTo(at).length : 0);
  const under = draft.top.slice(0, upTo).filter(stays).at(-1) ?? null;
  const result = draft.make(settled(lowest, compose(layers, size)));
  draft.remove(leaves.filter(layer => !layer.group || !leaves.includes(layer.group)));
  draft.put([result], null, under, new Map());
  const after = draft.layers(), gone = new Set(leaves.map(({ layer }) => layer));
  const active = after.some(layer => layer.id === activeId) ? activeId : lowest.id;
  return mergeChange(layers, activeId, after, active, gone, after.find(layer => layer.id === lowest.id)!);
}

/** One layer in place of all, with `canvas` and nothing else set. */
function replaceAll(layers: readonly Layer[], activeId: string, { id, name }: Layer, canvas: HTMLCanvasElement): StackChange {
  const only: PixelLayer = { id, name, visible: true, opacity: 1, blendMode: 'normal', alphaLocked: false, canvas };
  return mergeChange(layers, activeId, [only], id, new Set(layers), only, true);
}

/** Lays all that shows on white, as the only layer there then is. */
export function flattenLayers(layers: readonly Layer[], activeId: string, size: Size): StackChange | null {
  const target = layers.find(layer => isPixelLayer(layer) && isShown(layers, layer.id)) ?? layers.find(isPixelLayer);
  if (!target || layers.length < 2) return null;
  return replaceAll(layers, activeId, target, compose(layers, size, '#ffffff'));
}

/** Leaves one blank layer, made of the lowest with pixels: `background`, or see-through. */
export function clearLayers(layers: readonly Layer[], activeId: string, size: Size, background: string | null): StackChange | null {
  const base = layers.find(isPixelLayer);
  return base ? replaceAll(layers, activeId, base, compose([], size, background)) : null;
}

// ── Undo and redo ─────────────────────────────────────────

const isCopy = (layer: LayerSnapshot | LayerCopy): layer is LayerCopy => 'copyOf' in layer;

/** The layers that taking the document to one `side` of an entry brings back, or puts in place of what is there. */
function returning(entry: HistoryEntry, side: 'before' | 'after'): (LayerSnapshot | LayerCopy)[] {
  switch (entry.type) {
    case 'add-layer': return side === 'after' ? [entry.layer] : [];
    case 'delete-layer': return side === 'before' ? [entry.layer] : [];
    case 'crop':
    case 'merge': return side === 'before' ? entry.beforeLayers : entry.afterLayers;
    case 'stack': return side === 'before' ? entry.removed : entry.added;
    default: return [];
  }
}

/**
 * Makes the layers that a step of undo or redo needs: `entries` in turn, all
 * taken to one side. It throws where there is no memory for one of them, so
 * the step can be refused before any of it is done.
 */
export function remakeLayers(entries: readonly HistoryEntry[], side: 'before' | 'after', layers: readonly Layer[]): Map<HistoryEntry, Layer[]> {
  const made = new Map<HistoryEntry, Layer[]>(), byId = new Map(layers.map(layer => [layer.id, layer]));
  try {
    for (const entry of entries) {
      const list: Layer[] = [];
      made.set(entry, list);
      for (const layer of returning(entry, side)) {
        const source = isCopy(layer) ? byId.get(layer.copyOf) : undefined;
        if (!isCopy(layer)) list.push(layerFromSnapshot(layer));
        // One whose original isn't there (a damaged record) is left out.
        else if (source) list.push(copyLayer(source, layer.id, layer.name));
      }
      for (const layer of list) byId.set(layer.id, layer);
    }
  } catch (err) {
    for (const layer of [...made.values()].flat()) if (isPixelLayer(layer)) layer.canvas.width = layer.canvas.height = 0;
    throw err;
  }
  return made;
}

/** How many pixels are drawn anew on the layers, or on new ones, as the document, of `page` pixels, is taken to one side of an entry. */
export function pixelsBroughtBack(entry: HistoryEntry, side: 'before' | 'after', page: number): number {
  const area = ({ width, height }: ImageData) => width * height;
  switch (entry.type) {
    case 'patch': return [entry, ...entry.parts ?? []].reduce((n, patch) => n + area(patch[side]), 0);
    case 'draw':
    case 'transform': return area(entry[side]);
    case 'move': return entry.layers.length * page;
    case 'several': return entry.steps.reduce((n, step) => n + pixelsBroughtBack(step, side, page), 0);
    default: return returning(entry, side).reduce((n, layer) => n + (isCopy(layer) ? page : 'imageData' in layer ? area(layer.imageData) : 0), 0);
  }
}

/** The stack on one side of a `stack` entry, with the layers made for it. One the entry names but nobody has is left out, one it doesn't know is kept. */
export function restoreStack(layers: readonly Layer[], entry: StackEntry, side: 'before' | 'after', made: readonly Layer[]): Layer[] {
  const order = side === 'before' ? entry.beforeOrder : entry.afterOrder;
  const known = new Set([...entry.beforeOrder, ...entry.afterOrder].map(({ id }) => id));
  const byId = new Map([...layers, ...made].map(layer => [layer.id, layer]));
  const ordered = order.flatMap(({ id, parent, clipped }) => {
    const layer = byId.get(id);
    return layer ? [placed(layer, parent, clipped === true)] : [];
  });
  return [...repairStack([...ordered, ...layers.filter(layer => !known.has(layer.id))])];
}
