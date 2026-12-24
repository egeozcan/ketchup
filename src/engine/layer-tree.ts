// src/engine/layer-tree.ts
//
// What stands where in a stack of layers. `layers` is one array, bottom first;
// a group stands directly above the last thing in it, and what is in it is
// contiguous below it. Everything here only reads the array, and what is worked
// out is kept by array: a layer's place, clipping, visibility, opacity or mode
// changes only together with a new one.

import { isPixelLayer, type Layer, type PixelLayer } from '../types.js';
import type { PixelRect } from '../utils/image-diff.js';

/** A layer with what belongs to it, bottom first. */
export interface StackItem {
  layer: Layer;
  /** What is in it, if it is a group. Clipped layers aren't among them; they are with their base. */
  children: StackItem[];
  /** The layers clipped to it. */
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
  /** The lowest layer above which clipped ones are now, for each group. */
  const bases = new Map<StackItem | null, StackItem>();
  for (const layer of layers) {
    const item = byId.get(layer.id)!, group = layer.parent === undefined ? undefined : byId.get(layer.parent);
    const parent = item.parent = group?.layer.kind === 'group' ? group : null;
    // An adjustment has nothing to clip to.
    const below = layer.clipped ? bases.get(parent) : undefined;
    if (below && below.layer.kind !== 'adjustment') {
      item.base = below;
      below.clipped.push(item);
    } else {
      bases.set(parent, item);
      (parent?.children ?? items).push(item);
    }
  }
  return { items, byId };
}

/** The stack's top level, everything else within. */
export const stackTree = (layers: readonly Layer[]): readonly StackItem[] => stackOf(layers).items;

export const itemOf = (layers: readonly Layer[], id: string): StackItem | undefined => stackOf(layers).byId.get(id);

/**
 * What a clipped layer is clipped to: the nearest one below it in the same
 * group that isn't clipped. Null where there is none or it is an adjustment;
 * the layer's `clipped` then counts as not set.
 */
export const baseOf = (layers: readonly Layer[], id: string): Layer | null => itemOf(layers, id)?.base?.layer ?? null;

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
function numberOf(value: object): number {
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

/** Everything in a group, at any depth, in the order of the array. */
export function descendants(layers: readonly Layer[], id: string): Layer[] {
  const group = itemOf(layers, id), found = new Set<Layer>();
  const add = (item: StackItem) => {
    for (const inside of [...item.children, ...item.children.flatMap(child => child.clipped)]) {
      found.add(inside.layer);
      add(inside);
    }
  };
  if (group) add(group);
  return layers.filter(layer => found.has(layer));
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
 * included, else those shown. Null where it takes more.
 */
export function flatLayers(layers: readonly Layer[]): readonly PixelLayer[] | null {
  const stack = stackOf(layers);
  if (stack.flat === undefined) {
    const shown: PixelLayer[] = [];
    if (!addFlat(stack.items, shown)) stack.flat = null;
    else stack.flat = layers.every(isPixelLayer) ? layers as readonly PixelLayer[] : shown;
  }
  return stack.flat;
}

/**
 * How far a change of a layer within `rect` shows: there and no further, as no
 * adjustment looks beyond a pixel (`AdjustmentKind.reach`). One that does has
 * to be allowed for here.
 */
export const grown = (_layers: readonly Layer[], _id: string, rect: PixelRect): PixelRect => rect;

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
 * clipped no more. No layer is ever dropped. The array itself if it is sound.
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
  const sound = ordered.map(layer => (layer.clipped && !baseOf(ordered, layer.id) ? without(layer, 'clipped') : layer));
  return sound.every((layer, i) => layer === layers[i]) ? layers : sound;
}
