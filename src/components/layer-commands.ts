import { isFilter, workOf } from '../engine/adjustments.js';
import { baseOf, filtersOf, goneWith, isShown, itemOf, withinGroup } from '../engine/layer-tree.js';
import { listed, quoted } from '../files/file-problem.js';
import { isPixelLayer, type Layer } from '../types.js';
import { canDelete, canGroup, cantApply, cantMergeVisible, canUngroup, clippingOf, filtersMerged, mergedBy, mergeOf, type Merge } from '../utils/layer-ops.js';
import { copied } from '../utils/before-long-work.js';
import { MOD_KEY } from '../utils/platform.js';

/** What can be done to the layers list, or with the layers that are marked in it (`ctx.layerCommand`). */
export type LayerCommand =
  | 'add' | 'duplicate' | 'delete' | 'group' | 'ungroup' | 'clip' | 'apply-filter' | 'merge' | 'merge-visible' | 'flatten' | 'select-pixels'
  | MaskCommand;

/** What can be done with a single layer's mask. */
export type MaskCommand =
  | 'add-mask' | 'add-hiding-mask' | 'switch-mask' | 'select-mask' | 'toggle-mask' | 'show-mask' | 'invert-mask' | 'link-mask'
  | 'apply-mask' | 'delete-mask';

const MERGE_LABELS: Record<Merge['kind'], string> = {
  down: 'Merge down', clipped: 'Merge clipped layers', group: 'Merge group', marked: 'Merge marked layers',
};

/** The layers there are, and the ids of those a command is for: the marked ones, or else the active one. */
type For = [layers: readonly Layer[], ids: readonly string[]];

const theOne = (...[layers, ids]: For) => (ids.length === 1 ? layers.find(({ id }) => id === ids[0]) : undefined);
const ONE_LAYER = 'Choose a single layer for this';
/** Why a command that needs a layer's mask can't be used, or null. */
const needsMask = (...on: For) => (on[1].length > 1 ? ONE_LAYER : theOne(...on)?.mask ? null : 'This layer has no mask');
const needsNone = (...on: For) => (on[1].length > 1 ? ONE_LAYER : theOne(...on)?.mask ? 'This layer has a mask already' : null);

const isFilterAlone = (...on: For) => {
  const layer = theOne(...on);
  return !!layer && isFilter(layer);
};

const MERGING = 'Merging\u2026';
const countPixels = (layers: Iterable<Layer>) => [...layers].filter(isPixelLayer).length;
/** How many layers' pixels it takes to have these filters worked in. */
const filtering = (layers: readonly Layer[]) => layers.reduce((sum, layer) => (
  sum + (layer.kind === 'adjustment' && isFilter(layer) ? 0.4 * workOf(layer.adjustment) : 0)), 0);
const shownIn = (layers: readonly Layer[]) => layers.filter(({ id }) => isShown(layers, id));

/**
 * How the commands are shown, in the layers list's menus and wherever else one
 * has a button, and when they can be used.
 */
export const LAYER_COMMANDS: Record<LayerCommand, {
  label: string | ((...on: For) => string);
  /** What `layerCommandForKey` knows it by, as people read it. */
  keys?: string;
  /** Why it can't be used on these layers, as people are told; null if it can. */
  refusal: (...on: For) => string | null;
  /** For one that can take long: what the sign of that says, and how many layers' pixels it goes through (`LongWork`). */
  long?: { says: string; layers: (...on: For) => number };
}> = {
  'add': { label: 'Add layer', refusal: () => null },
  'duplicate': {
    label: 'Duplicate', keys: `${MOD_KEY}J`, refusal: () => null,
    long: { says: 'Duplicating\u2026', layers: (...on) => copied(countPixels(goneWith(...on))) },
  },
  'delete': {
    label: (layers, ids) => (
      ids.length > 1 ? `Delete ${ids.length} layers` : layers.some(({ id, kind }) => id === ids[0] && kind === 'group') ? 'Delete group' : 'Delete layer'),
    refusal: (layers, ids) => (canDelete(layers, ids) ? null : 'One layer to paint on has to stay'),
    long: { says: 'Deleting\u2026', layers: (...on) => copied(countPixels(goneWith(...on))) },
  },
  'group': {
    label: 'Group', keys: `${MOD_KEY}G`,
    refusal: (layers, ids) => (canGroup(layers, ids) ? null : 'Groups can only be ten deep'),
  },
  'ungroup': {
    label: 'Ungroup', keys: `${MOD_KEY}Shift+G`,
    refusal: (layers, ids) => (canUngroup(layers, ids) ? null : 'This is not a group'),
  },
  'clip': {
    label: (layers, ids) => (clippingOf(layers, ids) === 'release' ? 'Release from layer below' : 'Clip to layer below'),
    keys: `${MOD_KEY}Alt+G`,
    refusal: (...on) => (clippingOf(...on) ? null : isFilterAlone(...on) ? 'There is no layer below it here' : 'There is no layer below to clip to'),
  },
  'apply-filter': {
    label: 'Apply to layer', refusal: (...on) => (on[1].length > 1 ? ONE_LAYER : cantApply(on[0], on[1][0])),
    long: { says: MERGING, layers: (...on) => 1 + filtering([theOne(...on)!]) },
  },
  'merge': {
    label: (layers, ids) => MERGE_LABELS[mergeOf(layers, ids)?.kind ?? 'down'],
    keys: `${MOD_KEY}E`,
    refusal: (layers, ids) => mergeOf(layers, ids)?.refusal ?? null,
    long: { says: MERGING, layers: (...on) => countPixels(mergedBy(...on)) + filtering(filtersMerged(...on)) },
  },
  'merge-visible': {
    label: 'Merge visible', refusal: layers => cantMergeVisible(layers),
    long: { says: MERGING, layers: layers => countPixels(shownIn(layers)) + filtering(shownIn(layers)) },
  },
  'flatten': {
    label: 'Flatten image', refusal: layers => (layers.length > 1 ? null : 'There is only one layer'),
    long: { says: MERGING, layers: layers => countPixels(layers) + filtering(shownIn(layers)) },
  },
  'select-pixels': {
    label: 'Select pixels',
    refusal: (layers, ids) => (
      ids.length > 1 ? ONE_LAYER
        : layers.some(layer => ids.includes(layer.id) && (isPixelLayer(layer) || layer.kind === 'group')) ? null : 'An adjustment has no pixels'),
  },
  'add-mask': { label: 'Add mask', keys: 'Shift+M', refusal: needsNone },
  'add-hiding-mask': { label: 'Add mask that hides', keys: 'Alt+Shift+M', refusal: needsNone },
  'switch-mask': {
    label: 'Switch between layer and mask', keys: 'Shift+M',
    refusal: (...on) => needsMask(...on) ?? (theOne(...on)?.kind === 'adjustment' ? 'An adjustment has only its mask to paint on' : null),
  },
  'select-mask': { label: 'Select from mask', refusal: needsMask },
  'toggle-mask': { label: (...on) => (theOne(...on)?.mask?.enabled === false ? 'Turn mask on' : 'Turn mask off'), refusal: needsMask },
  'show-mask': { label: 'Show mask alone', refusal: needsMask },
  'invert-mask': { label: 'Invert mask', refusal: needsMask },
  'link-mask': {
    label: (...on) => (theOne(...on)?.mask?.linked === false ? 'Move mask with layer' : 'Keep mask in place when the layer moves'), refusal: needsMask,
  },
  'apply-mask': {
    label: 'Apply mask',
    refusal: (...on) => {
      const layer = theOne(...on);
      return needsMask(...on) ?? (layer?.kind ? 'Only a layer with pixels can take its mask in' : layer?.mask?.enabled ? null : 'Turn the mask on first');
    },
    long: { says: 'Applying the mask\u2026', layers: () => 1 },
  },
  'delete-mask': { label: 'Delete mask', refusal: needsMask },
};

/** The mask button's command, or `Shift+M`'s: a layer that has a mask already is asked which of the two to edit. */
export const maskCommandFor = (layers: readonly Layer[], ids: readonly string[], hides: boolean): MaskCommand => (
  theOne(layers, ids)?.mask ? 'switch-mask' : hides ? 'add-hiding-mask' : 'add-mask');

/**
 * The commands of the menus for these layers, in order; a line goes between the
 * lists. What a mask has as pictures in the layer's row is here by name.
 */
export const layerMenu = (...on: For): readonly LayerCommand[][] => [
  // Only a group can be ungrouped, and that says so.
  ['duplicate', 'group', ...(canUngroup(...on) ? ['ungroup'] as const : []), 'clip'],
  theOne(...on)?.mask ? ['toggle-mask', 'show-mask', 'invert-mask', 'link-mask', 'select-mask', 'apply-mask', 'delete-mask'] : ['add-mask', 'add-hiding-mask'],
  [...(isFilterAlone(...on) ? ['apply-filter'] as const : []), 'merge', 'merge-visible', 'flatten'],
  ['select-pixels'],
];

export function layerCommandLabel(command: LayerCommand, ...on: For): string {
  const { label } = LAYER_COMMANDS[command];
  return typeof label === 'string' ? label : label(...on);
}

/** Why a command can't be used on these layers, or null. */
export function layerCommandRefusal(command: LayerCommand, ...on: For): string | null {
  // Every mark may have been taken away again; not all commands go by them.
  if (!on[1].length && !['add', 'merge-visible', 'flatten'].includes(command)) return 'Choose a layer first';
  return LAYER_COMMANDS[command].refusal(...on);
}

/** What a filter works on: "on “Figure”". */
export function worksOn(layers: readonly Layer[], id: string): string {
  const base = itemOf(layers, id)?.base;
  if (base) return `on ${quoted(base.layer.name)}${base.clipped.some(({ layer }) => !isFilter(layer)) ? ', not on what is clipped to it' : ''}`;
  const group = withinGroup(layers, id);
  return `on everything below${group ? ` in ${quoted(group.name)}` : ''}`;
}

/** The filters that were for these layers alone and have gone with them. */
export const filtersLost = (layers: readonly Layer[], ids: readonly string[], after: readonly Layer[]): Layer[] => (
  ids.flatMap(id => filtersOf(layers, id)).filter(({ id }) => !ids.includes(id) && !itemOf(after, id)));

/** What a screen reader is told once one has made `after`, with `active` active there; null where something else tells of it. */
export function layerCommandDone(command: LayerCommand, layers: readonly Layer[], ids: readonly string[], after: readonly Layer[], active: string): string | null {
  const nameIn = (list: readonly Layer[], id: string) => list.find(layer => layer.id === id)?.name ?? '';
  const made = nameIn(after, active), [which, them] = ids.length > 1 ? [`${ids.length} layers`, 'them'] : [nameIn(layers, ids[0]), 'it'];
  const filters = listed(filtersLost(layers, ids, after).map(({ name }) => name));
  switch (command) {
    case 'duplicate': return ids.length > 1 ? `${which} duplicated` : `${made} made`;
    case 'delete': return `${which} deleted${filters && `, and ${filters} with ${them}`}`;
    case 'group': return `${made} made`;
    case 'ungroup': return `${which} ungrouped${filters && `, and ${filters} on ${them} deleted`}`;
    case 'clip': {
      if (isFilterAlone(layers, ids)) return `${which} works ${worksOn(after, ids[0])}`;
      const base = baseOf(after, ids[0]);
      return base ? `${which} clipped to ${base.name}` : `${which} released from the layer below`;
    }
    case 'apply-filter': return `${which} applied to ${made}`;
    case 'merge':
    case 'merge-visible':
    case 'flatten': return `Merged into ${made}`;
    default: return null;
  }
}

/** A command's tooltip: why it can't be used, else what it does, with its keys. */
export function layerCommandTitle(command: LayerCommand, ...on: For): string {
  const { keys } = LAYER_COMMANDS[command], label = layerCommandLabel(command, ...on);
  return layerCommandRefusal(command, ...on) ?? (keys ? `${label} (${keys})` : label);
}

/** The command a key press is the shortcut of, for these layers. */
export function layerCommandForKey(e: KeyboardEvent, ...on: For): LayerCommand | undefined {
  if (!e.ctrlKey && !e.metaKey) {
    return e.shiftKey && (e.altKey ? e.code === 'KeyM' : e.key.toLowerCase() === 'm') ? maskCommandFor(...on, e.altKey) : undefined;
  }
  // With Alt a Mac types a sign with the key, so it is told by where it is.
  if (e.altKey) return !e.shiftKey && e.code === 'KeyG' ? 'clip' : undefined;
  const key = e.key.toLowerCase();
  if (key === 'g') return e.shiftKey ? 'ungroup' : 'group';
  if (e.shiftKey) return undefined;
  return key === 'e' ? 'merge' : key === 'j' ? 'duplicate' : undefined;
}
