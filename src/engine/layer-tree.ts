// src/engine/layer-tree.ts
//
// What stands where in a stack of layers. `layers` is one array, bottom first;
// a group stands directly above the last thing in it, and what is in it is
// contiguous below it. Everything here only reads the array, and what is worked
// out is kept by array: a layer's place, clipping, visibility, opacity or mode
// changes only together with a new one.

import { isPixelLayer, type Layer, type PixelLayer } from '../types.js';
import type { PixelRect } from '../utils/image-diff.js';
import { filterOf, isFilter, type Filter } from './adjustments.js';
import { placed, StackDraft, type Draft } from './stack-draft.js';

/** A layer with what belongs to it, bottom first. */
export interface StackItem {
  layer: Layer;
  /** What is in it, if it is a group. Clipped layers aren't among them; they are with their base. */
  children: StackItem[];
  /** The layers clipped to it, the filters that are for it alone first. (To one that is clipped itself there are only such filters.) */
  clipped: StackItem[];
  /** The group it is in. */
  parent: StackItem | null;
  /** The one it is clipped to. */
  base: StackItem | null;
}

interface Stack {
  /** The top level. */
  items: StackItem[];
  byId: Map<string, StackItem>;
  flat?: readonly PixelLayer[] | null;
}

const stacks = new WeakMap<readonly Layer[], Stack>();

function stackOf(layers: readonly Layer[]): Stack {
  let stack = stacks.get(layers);
  if (!stack) stacks.set(layers, stack = buildStack(layers));
  return stack;
}

function buildStack(layers: readonly Layer[]): Stack {
  const items: StackItem[] = [], byId = new Map<string, StackItem>();
  for (const layer of layers) byId.set(layer.id, { layer, children: [], clipped: [], parent: null, base: null });
  /** The lowest layer above which clipped ones are now, for each group, and the topmost layer or group there, for which filters are. */
  const bases = new Map<StackItem | null, StackItem>(), tops = new Map<StackItem | null, StackItem>();
  for (const layer of layers) {
    const item = byId.get(layer.id)!, group = layer.parent === undefined ? undefined : byId.get(layer.parent);
    const parent = item.parent = group?.layer.kind === 'group' ? group : null;
    // An adjustment has nothing to clip to.
    const below = layer.clipped ? (isFilter(layer) ? tops : bases).get(parent) : undefined;
    if (below && below.layer.kind !== 'adjustment') {
      item.base = below;
      below.clipped.push(item);
    } else {
      bases.set(parent, item);
      (parent?.children ?? items).push(item);
    }
    if (layer.kind !== 'adjustment') tops.set(parent, item);
  }
  return { items, byId };
}

/** The stack's top level, everything else within. */
export const stackTree = (layers: readonly Layer[]): readonly StackItem[] => stackOf(layers).items;

export const itemOf = (layers: readonly Layer[], id: string): StackItem | undefined => stackOf(layers).byId.get(id);

/**
 * What a clipped layer is clipped to: the nearest one below it in the same
 * group that isn't clipped. Null where there is none or it is an adjustment;
 * the layer's `clipped` then counts as not set. A clipped filter is for the
 * nearest layer or group below it, whether that is clipped or not.
 */
export const baseOf = (layers: readonly Layer[], id: string): Layer | null => itemOf(layers, id)?.base?.layer ?? null;

/** An item with all that is clipped to it, and the filters of that, in the order of the array. */
export const withClipped = (item: StackItem): StackItem[] => [item, ...item.clipped.flatMap(withClipped)];

/** Whether a layer is visible and so are the groups it is in and what it, or one of them, is clipped to. */
export function isShown(layers: readonly Layer[], id: string): boolean {
  const shown = (item: StackItem): boolean => (
    item.layer.visible && (!item.base || shown(item.base)) && (!item.parent || shown(item.parent)));
  const item = itemOf(layers, id);
  return !!item && shown(item);
}

const numbers = new WeakMap<object, number>();
let numbered = 0;

/** A number for something that is replaced rather than changed, so that it can be told from another in text. */
export function numberOf(value: object): number {
  let number = numbers.get(value);
  if (number === undefined) numbers.set(value, number = ++numbered);
  return number;
}

/** Changes with everything about a layer that the picture depends on, but for its pixels. */
export function lookOf(layer: Layer): string {
  const { id, parent, clipped, visible, opacity, blendMode, mask } = layer;
  return [
    id, parent, !!clipped, visible, opacity, blendMode, mask?.enabled && numberOf(mask.mask),
    layer.kind, layer.kind === 'adjustment' && numberOf(layer.adjustment),
  ].join(' ');
}

/** Whether a stack is but a list: nothing in it is a group or an adjustment, or clipped. (Its masks and modes are not its structure.) */
export const isList = (layers: readonly Layer[]): boolean => (
  layers.every(layer => isPixelLayer(layer) && layer.parent === undefined && !layer.clipped));

/** Everything in a group, at any depth, in the order of the array. */
export function descendants(layers: readonly Layer[], id: string): Layer[] {
  const group = itemOf(layers, id), found = new Set<Layer>();
  const add = (item: StackItem) => {
    for (const inside of item.children.flatMap(withClipped)) {
      found.add(inside.layer);
      add(inside);
    }
  };
  if (group) add(group);
  return layers.filter(layer => found.has(layer));
}

/** What is in a group as a stack of its own, without what the group does to it. */
export const insideOf = (layers: readonly Layer[], id: string): Layer[] => descendants(layers, id).map(layer => (
  layer.parent === id ? placed(layer, undefined, layer.clipped === true) : layer));

/** Whether a group isn't made on its own first. With something clipped to it, or itself clipped, it is. */
export const passesThrough = ({ layer, clipped, base }: StackItem) => (
  layer.blendMode === 'pass-through' && !base && !clipped.some(over => over.layer.visible));

/** The group within which an adjustment stays that works on all below it: the nearest around it that is made on its own; null where that is the whole picture. */
export function withinGroup(layers: readonly Layer[], id: string): Layer | null {
  let group = itemOf(layers, id)?.parent ?? null;
  while (group && passesThrough(group)) group = group.parent;
  return group?.layer ?? null;
}

/**
 * What an adjustment works on, as a stack of its own: all that lies below it
 * and in its group, and below that too as far as the groups are passed
 * through; or, clipped, its base with what is clipped to that before it (of
 * which there are but its other filters for a filter).
 */
export function layersBelow(layers: readonly Layer[], id: string): Layer[] {
  const item = itemOf(layers, id), top = new Map<Layer, Layer>();
  if (item?.base) {
    // Whatever is set for the base comes after.
    const { layer, clipped } = item.base;
    top.set(layer, placed({ ...layer, visible: true, opacity: 1, blendMode: 'normal' }, undefined, false));
    for (const { layer: over } of clipped.slice(0, clipped.indexOf(item)).flatMap(withClipped)) top.set(over, placed(over, undefined, true));
  } else {
    for (let at = item; at; at = at.parent && passesThrough(at.parent) ? at.parent : undefined) {
      const beside = at.parent?.children ?? stackTree(layers);
      for (const { layer } of beside.slice(0, beside.indexOf(at)).flatMap(withClipped)) top.set(layer, placed(layer, undefined, layer.clipped === true));
    }
  }
  const inside = new Set([...top.keys()].flatMap(layer => descendants(layers, layer.id)));
  return layers.flatMap(layer => top.get(layer) ?? (inside.has(layer) ? layer : []));
}

const plain = ({ layer, clipped }: StackItem) => (
  layer.opacity === 1 && !layer.mask?.enabled && !clipped.some(over => over.layer.visible));

/** Adds the pixel layers shown in a list, or says that they aren't all there is to its picture. */
function addFlat(items: readonly StackItem[], to: PixelLayer[]): boolean {
  return items.every(item => {
    const { layer, children, clipped } = item;
    if (!layer.visible) return true;
    if (isPixelLayer(layer)) {
      if (layer.blendMode !== 'normal' || layer.mask?.enabled || clipped.some(over => over.layer.visible)) return false;
      to.push(layer);
      return true;
    }
    if (layer.kind === 'adjustment') return false;
    const before = to.length;
    if (!addFlat(children, to)) return false;
    // Whatever is set for a group that shows nothing changes nothing.
    return to.length === before || ((layer.blendMode === 'pass-through' || layer.blendMode === 'normal') && plain(item));
  });
}

/**
 * The pixel layers one laid on the other, where that is all there is to the
 * picture: every layer shown is a pixel layer in Normal, unmasked, unclipped
 * and in groups that change nothing. Then today's way of drawing them will do.
 * It is `layers` itself where that holds nothing but pixel layers, hidden ones
 * included, whose own visibility says whether they show; else those shown.
 * Null where it takes more.
 */
export function flatLayers(layers: readonly Layer[]): readonly PixelLayer[] | null {
  const stack = stackOf(layers);
  if (stack.flat === undefined) {
    const shown: PixelLayer[] = [];
    if (!addFlat(stack.items, shown)) stack.flat = null;
    // One that is visible but clipped to a hidden layer isn't shown.
    else stack.flat = layers.every(isPixelLayer) && shown.length === layers.filter(layer => layer.visible).length
      ? layers as readonly PixelLayer[] : shown;
  }
  return stack.flat;
}

/** Whether an item is drawn where it stands, as far as that hangs on itself. */
export const shows = ({ layer }: StackItem) => layer.visible && layer.opacity > 0;

/** A filter in a stack that looks around a pixel. */
export interface Reaching {
  item: StackItem;
  filter: Filter;
}

/** What a filter works on: `items`, laid on nothing or, `onBase`, on whatever the stack itself is laid on. */
export interface FilterInput {
  items: readonly StackItem[];
  onBase: boolean;
  /** How far around it that has to be made for it to be right (`Reaches.margin`). */
  margin: number;
  /** The same for the same things. */
  key: string;
}

/** How far the filters in a stack reach, in a picture of it at some scale. */
export interface Reaches {
  /** Those that see what a layer shows, from it outwards, by its id: its own, those for all below that come after it, then the same for the group it is in, and so on. */
  over: ReadonlyMap<string, readonly Reaching[]>;
  /** Those that see what the stack is laid on. */
  overBase: readonly Reaching[];
  /** How many pixels around a rectangle have to be made for that to be right: the most that filters which are given pixels (`Filter.cells`) reach on any one way outwards. */
  margin: number;
  /** For the filters in it that have their input in cells, by id. */
  inputs: ReadonlyMap<string, FilterInput>;
}

const NO_REACHES: Reaches = { over: new Map(), overBase: [], margin: 0, inputs: new Map() };
const reachesByScale = new WeakMap<readonly StackItem[], Map<number, Reaches>>();

/** How far a list of pixel by pixel filters reaches one after the other. */
const nearReach = (over: readonly Reaching[]) => over.reduce((sum, { filter }) => sum + (filter.cells ? 0 : filter.reach), 0);
/** The same of all of them. */
export const fullReach = (over: readonly Reaching[]) => over.reduce((sum, { filter }) => sum + filter.reach, 0);

/** How far the filters among some items of one level reach, with all in them; worked out once for a list. */
export function reachesOf(items: readonly StackItem[], scale: number): Reaches {
  let byScale = reachesByScale.get(items);
  if (!byScale) reachesByScale.set(items, byScale = new Map());
  let reaches = byScale.get(scale);
  if (!reaches) byScale.set(scale, reaches = findReaches(items, scale));
  return reaches;
}

function findReaches(items: readonly StackItem[], scale: number): Reaches {
  const over = new Map<string, readonly Reaching[]>(), found: Reaching[] = [];
  /** The filter that an item is, if it is one that looks around and shows. */
  const reaching = (item: StackItem): Reaching[] => {
    const filter = item.layer.kind === 'adjustment' && shows(item) ? filterOf(item.layer.adjustment, scale) : null;
    return filter ? [{ item, filter }] : [];
  };
  /** Goes down a list that those in `seen` see, and gives who sees what lies below it. `isDrawn`: so are the groups it is in. */
  const goDown = (list: readonly StackItem[], seen: readonly Reaching[], isDrawn: boolean): readonly Reaching[] => {
    for (let i = list.length - 1; i >= 0; i--) {
      const item = list[i];
      const own = whatIsOn(item, seen, isDrawn);
      if (item.layer.kind === 'group') {
        const below = goDown(item.children, own, isDrawn && shows(item));
        if (passesThrough(item) && shows(item)) seen = below;
      }
      const filter = reaching(item);
      if (isDrawn) found.push(...filter);
      seen = [...filter, ...seen];
    }
    return seen;
  };
  /** Notes who sees an item and what is clipped to it, and gives those that see it. */
  const whatIsOn = (item: StackItem, seen: readonly Reaching[], isDrawn: boolean): readonly Reaching[] => {
    let own = seen;
    const isOn = isDrawn && shows(item);
    for (const on of [...item.clipped].reverse()) {
      if (isFilter(on.layer)) {
        over.set(on.layer.id, own);
        const filter = reaching(on);
        if (isOn) found.push(...filter);
        own = [...filter, ...own];
        continue;
      }
      const sees = whatIsOn(on, seen, isOn);
      if (on.layer.kind === 'group') goDown(on.children, sees, isOn && shows(on));
    }
    over.set(item.layer.id, own);
    return own;
  };
  const overBase = goDown(items, [], true);
  if (!found.length) return NO_REACHES;
  const inputs = new Map<string, FilterInput>(), ways = [...over.values(), overBase];
  for (const { item, filter } of found) {
    if (!filter.cells) continue;
    const before = ways.flatMap(way => {
      const at = way.findIndex(other => other.item === item);
      return at < 0 ? [] : [nearReach(way.slice(0, at))];
    });
    inputs.set(item.layer.id, { ...inputOf(items, item), margin: Math.max(0, ...before) });
  }
  return { over, overBase, margin: Math.max(...ways.map(nearReach)), inputs };
}

/** What a filter works on, of a stack whose top level is `items`. */
function inputOf(items: readonly StackItem[], filter: StackItem): Omit<FilterInput, 'margin'> {
  const { base } = filter, keyOf = (list: readonly StackItem[]) => list.map(({ layer }) => layer.id).join(' ');
  if (base) {
    // That layer by itself, with the filters before it. Whatever is set for it comes after.
    const clipped = base.clipped.slice(0, base.clipped.indexOf(filter));
    // (Kept with the array, while the layer gets other masks and canvases in place: it has whatever that has.)
    const { layer: own } = base, layer = Object.defineProperties({ ...own, visible: true, opacity: 1, blendMode: 'normal' }, {
      mask: { get: () => own.mask, enumerable: true },
      ...(isPixelLayer(own) ? { canvas: { get: () => own.canvas, enumerable: true } } : {}),
    }) as Layer;
    return { items: [{ ...base, layer, clipped, base: null }], onBase: false, key: `on ${keyOf([base, ...clipped])}` };
  }
  const before: StackItem[] = [];
  for (let at = filter; ; at = at.parent!) {
    const beside = at.parent?.children ?? items;
    before.unshift(...beside.slice(0, beside.indexOf(at)));
    if (at.parent && passesThrough(at.parent)) continue;
    return { items: before, onBase: !at.parent, key: `over ${keyOf(before)}` };
  }
}

/** The filters that see what a layer shows in the whole picture at `scale`, from it outwards. */
export const filtersOver = (layers: readonly Layer[], id: string, scale = 1): readonly Reaching[] => reachesOf(stackTree(layers), scale).over.get(id) ?? [];

/** A rectangle with `by` more on each side. */
export const widened = ({ x, y, w, h }: PixelRect, by: number): PixelRect => ({ x: x - by, y: y - by, w: w + 2 * by, h: h + 2 * by });

/**
 * How far a change of a layer within `rect` shows, in document pixels: there,
 * and as far around as the filters reach that see it. In a picture at `scale`
 * they do so by its pixels, which can be a little further.
 */
export function grown(layers: readonly Layer[], id: string, rect: PixelRect, scale = 1): PixelRect {
  const reach = fullReach(filtersOver(layers, id, scale));
  return reach ? widened(rect, reach / scale) : rect;
}

/** Where a layer goes: into a group, or the top level (null), directly above another there, or lowest (null). */
export interface Place {
  parent: string | null;
  above: string | null;
}

const samePlaces = (a: readonly Layer[], b: readonly Layer[]) => a.length === b.length && a.every((layer, i) => layer === b[i]);

/**
 * The stack with some of its layers in another place, in their order and each
 * with what is in it and clipped to it (`StackDraft.move` has the rules): what
 * every reordering goes through. The array itself where nothing would change
 * or that place can't be taken, as it is in one of them or too deep, or a
 * filter that is for one layer would have none below it there.
 */
export function placeAt(layers: readonly Layer[], ids: readonly string[], { parent, above }: Place): readonly Layer[] {
  const draft = new StackDraft(layers);
  const moved = draft.withClipped(draft.topmost(ids));
  const group = parent === null ? null : draft.get(parent), below = above === null ? null : draft.get(above);
  if (!moved.length || group === undefined || below === undefined || (below && below.group !== group)) return layers;
  if (group && group.layer.kind !== 'group') return layers;
  for (let up = group; up; up = up.group) if (moved.includes(up)) return layers;
  if (!draft.fits(moved, group)) return layers;
  const filters = moved.filter(({ of }) => of);
  draft.move(moved, group, below);
  if (filters.some(({ of }) => !of)) return layers;
  const after = draft.layers();
  return samePlaces(layers, after) ? layers : after;
}

/** The next place up or down for a filter that is for one layer: past the next of that one's filters, else on the next layer or group that the list shows. */
function stepOfFilter(layers: readonly Layer[], { layer: { id }, of, group }: Draft, up: boolean): Place | null {
  const { filters } = of!, beside = filters[filters.findIndex(({ layer }) => layer.id === id) + (up ? 1 : -2)];
  const parent = group?.layer.id ?? null;
  if (up ? beside : filters[0].layer.id !== id) return { parent, above: (beside ?? of!).layer.id };
  const isFolded = (item: StackItem) => {
    for (let around = item.parent; around; around = around.parent) if (around.layer.kind === 'group' && around.layer.closed) return true;
    return false;
  };
  const rows = layers.map(layer => itemOf(layers, layer.id)!).filter(item => item.layer === of!.layer || (item.layer.kind !== 'adjustment' && !isFolded(item)));
  const next = rows[rows.findIndex(({ layer }) => layer === of!.layer) + (up ? 1 : -1)];
  // From below it comes directly on that one, from above onto its filters.
  return next ? { parent: next.parent?.layer.id ?? null, above: (up ? next : next.clipped.filter(({ layer }) => isFilter(layer)).at(-1) ?? next).layer.id } : null;
}

/**
 * The next place up or down for a layer, with what is clipped to it, as the
 * rows of the list have it: past the next one there, into an open group or out
 * of the one it is in. Null at either end, or if it can't go there.
 */
export function stepPlace(layers: readonly Layer[], id: string, up: boolean): Place | null {
  const draft = new StackDraft(layers), moved = draft.get(id);
  if (!moved) return null;
  if (moved.of) return stepOfFilter(layers, moved, up);
  const siblings = draft.siblings(moved.group), first = siblings.indexOf(moved), last = first + draft.clippedTo(moved).length;
  const next: Draft | undefined = siblings[up ? last + 1 : first - 1];
  const placeIn = (group: Draft | null, above: Draft | null): Place => ({ parent: group?.layer.id ?? null, above: above?.layer.id ?? null });
  const outside = moved.group && draft.siblings(moved.group.group);
  if (!next && !outside) return null;
  const isOpen = next?.layer.kind === 'group' && !next.layer.closed;
  const place = next
    ? isOpen && draft.fits([moved], next) ? placeIn(next, up ? null : next.inside.at(-1) ?? null)
      : placeIn(moved.group, up ? next : siblings[first - 2] ?? null)
    : placeIn(moved.group!.group, up ? moved.group : outside![outside!.indexOf(moved.group!) - 1] ?? null);
  return placeAt(layers, [id], place) === layers ? null : place;
}

/** Whether a layer, with what is clipped to it, is the first or last thing in the list, so that it can't step further (`stepPlace` is then null). */
export function isAtEnd(layers: readonly Layer[], id: string, up: boolean): boolean {
  const layer = layers.find(other => other.id === id);
  if (layer?.clipped && isFilter(layer)) return stepPlace(layers, id, up) === null;
  if (!layer || layer.parent !== undefined) return !layer;
  if (up) {
    // With what is clipped to it and the filters of that.
    let last = itemOf(layers, layers.at(-1)!.id) ?? null;
    while (last && last.layer !== layer) last = last.base;
    return last !== null;
  }
  // What is in a group is below it.
  let lowest: Layer | undefined = layers[0];
  while (lowest && lowest !== layer) lowest = lowest.parent === undefined ? undefined : itemOf(layers, lowest.parent)?.layer;
  return lowest === layer;
}

/** Everything that goes along when these are moved: they, what is clipped to them, and what is in any of that. */
export function movesWith(layers: readonly Layer[], ids: readonly string[]): Set<string> {
  const draft = new StackDraft(layers), moved = draft.withClipped(draft.topmost(ids)).map(({ layer }) => layer.id);
  return new Set([...goneWith(layers, moved)].map(({ id }) => id));
}

/** The filters that are for a layer alone. */
export const filtersOf = (layers: readonly Layer[], id: string): Layer[] => (
  itemOf(layers, id)?.clipped.map(({ layer }) => layer).filter(isFilter) ?? []);

/** Layers with all that is in them and their filters: what goes when they go. */
export const goneWith = (layers: readonly Layer[], ids: readonly string[]): Set<Layer> => new Set(
  ids.flatMap(id => [...descendants(layers, id), ...layers.filter(layer => layer.id === id), ...filtersOf(layers, id)]));

/** How many groups a layer is in. */
export function depthOf(layers: readonly Layer[], id: string): number {
  let depth = 0;
  for (let up = itemOf(layers, id)?.parent; up; up = up.parent) depth++;
  return depth;
}

/**
 * Where a new layer goes: above the active one, in its group, or with an open
 * group active at the top in that.
 */
export function newPlace(layers: readonly Layer[], activeId: string): Place {
  const active = itemOf(layers, activeId);
  if (!active) return { parent: null, above: null };
  const { layer } = active;
  if (layer.kind === 'group' && !layer.closed) {
    return { parent: layer.id, above: new StackDraft(layers).get(layer.id)!.inside.at(-1)?.layer.id ?? null };
  }
  return { parent: layer.parent ?? null, above: layer.id };
}

/**
 * Where a layer with an image on it goes, which is meant to be seen at once:
 * where a new one would, but not into a group that is hidden, nor among what is
 * clipped to a base, which would cut it off.
 */
export function imagePlace(layers: readonly Layer[], activeId: string): Place {
  let { parent, above } = newPlace(layers, activeId);
  for (let group = parent === null ? null : itemOf(layers, parent) ?? null; group; group = group.parent) {
    if (group.layer.visible && group.base?.layer.visible !== false) continue;
    parent = group.layer.parent ?? null;
    above = group.layer.id;
  }
  const drafts = new StackDraft(layers), siblings = drafts.siblings(parent === null ? null : drafts.get(parent)!);
  const below = above === null ? null : drafts.get(above)!;
  let at = siblings.indexOf(below?.of ?? below!) + 1;
  while (siblings[at]?.clipped) at++;
  return { parent, above: siblings[at - 1]?.layer.id ?? null };
}

/**
 * The layer that Child Mode paints on, so that what is painted shows: the
 * active one where paint shows by itself, else the topmost of all if it does
 * there. Null where a layer has to be added on top for it, as over a filter
 * that looks around, which would leave little of what is painted below it. One
 * further down is never chosen; what lies above it would cover the paint.
 */
export function paintPlace(layers: readonly Layer[], activeId: string): string | null {
  const open = (item: StackItem): boolean => (
    item.layer.visible && !item.base && !item.layer.mask?.enabled && (!item.parent || open(item.parent)));
  const isPlace = (item: StackItem | undefined) => !!item && isPixelLayer(item.layer) && open(item) && !filtersOver(layers, item.layer.id).length;
  if (isPlace(itemOf(layers, activeId))) return activeId;
  const top = layers.at(-1);
  return top && isPixelLayer(top) && !top.alphaLocked && isPlace(itemOf(layers, top.id)) ? top.id : null;
}

/** `layer` without what `keys` name, rather than with it undefined. */
function without(layer: Layer, ...keys: ('parent' | 'clipped')[]): Layer {
  const rest = { ...layer };
  for (const key of keys) delete rest[key];
  return rest;
}

/**
 * The stack made sound, whatever was stored: a layer in a group that isn't
 * there, or in itself, goes to the top level, one that has strayed from its
 * group to just below it, and one marked as clipped with nothing to clip to is
 * clipped no more. A filter that is for one layer stands directly on the
 * nearest below it: a build from before there were any may have moved others in
 * between. No layer is ever dropped. The array itself if it is sound.
 */
export function repairStack(layers: readonly Layer[]): readonly Layer[] {
  const byId = new Map(layers.map(layer => [layer.id, layer]));
  const parents = new Map<Layer, Layer | null>();
  for (const layer of layers) {
    const group = layer.parent === undefined ? undefined : byId.get(layer.parent);
    parents.set(layer, group?.kind === 'group' ? group : null);
  }
  for (const layer of layers) {
    // Going up from a group in a cycle leads back to it: it is taken out, which cuts the cycle.
    for (let up = parents.get(layer), steps = 0; up && steps <= layers.length; up = parents.get(up), steps++) {
      if (up === layer) {
        parents.set(layer, null);
        break;
      }
    }
  }
  const inside = new Map<Layer | null, Layer[]>();
  for (const layer of layers) {
    const parent = parents.get(layer)!;
    inside.set(parent, [...(inside.get(parent) ?? []), layer]);
  }
  const ordered: Layer[] = [];
  const add = (list: Layer[] = []) => {
    for (const layer of list) {
      add(inside.get(layer));
      ordered.push(layer.parent !== undefined && !parents.get(layer) ? without(layer, 'parent') : layer);
    }
  };
  add(inside.get(null));
  const settled = new StackDraft(ordered).layers();
  const sound = settled.map(layer => (layer.clipped && !baseOf(settled, layer.id) ? without(layer, 'clipped') : layer));
  return sound.every((layer, i) => layer === layers[i]) ? layers : sound;
}

/**
 * How white added around the drawing shows, which goes on the lowest layer
 * with pixels: how opaque it is there, or 0 and whether that layer is hidden
 * `itself` or by what is `around` it, its groups, a base or a mask.
 */
export function whiteAround(layers: readonly Layer[]): { opacity: number; hidden: 'itself' | 'around' | null } {
  const lowest = layers.find(isPixelLayer);
  if (!lowest?.visible) return { opacity: 0, hidden: 'itself' };
  let opacity = 1;
  for (let layer: Layer | undefined = lowest; layer; layer = layers.find(({ id }) => id === layer!.parent)) {
    // Beyond the drawing there is nothing yet that a base could show it on.
    if (!layer.visible || layer.clipped || (layer.mask?.enabled && layer.mask.outside === 0)) return { opacity: 0, hidden: 'around' };
    opacity *= layer.opacity;
  }
  return { opacity, hidden: null };
}
