import { isPixelLayer, type Layer } from '../types.js';
import { canDelete, canGroup, cantMergeVisible, canUngroup, clippingOf, mergeOf, type Merge } from '../utils/layer-ops.js';
import { MOD_KEY } from '../utils/platform.js';

/** What can be done to the layers list, or with the layers that are marked in it (`ctx.layerCommand`). */
export type LayerCommand =
  | 'add' | 'duplicate' | 'delete' | 'group' | 'ungroup' | 'clip' | 'merge' | 'merge-visible' | 'flatten' | 'select-pixels';

const MERGE_LABELS: Record<Merge['kind'], string> = {
  down: 'Merge down', clipped: 'Merge clipped layers', group: 'Merge group', marked: 'Merge marked layers',
};

/** The layers there are, and the ids of those a command is for: the marked ones, or else the active one. */
type For = [layers: readonly Layer[], ids: readonly string[]];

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
}> = {
  'add': { label: 'Add layer', refusal: () => null },
  'duplicate': { label: 'Duplicate', keys: `${MOD_KEY}J`, refusal: () => null },
  'delete': {
    label: (layers, ids) => (
      ids.length > 1 ? `Delete ${ids.length} layers` : layers.some(({ id, kind }) => id === ids[0] && kind === 'group') ? 'Delete group' : 'Delete layer'),
    refusal: (layers, ids) => (canDelete(layers, ids) ? null : 'One layer to paint on has to stay'),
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
    refusal: (layers, ids) => (clippingOf(layers, ids) ? null : 'There is no layer below to clip to'),
  },
  'merge': {
    label: (layers, ids) => MERGE_LABELS[mergeOf(layers, ids)?.kind ?? 'down'],
    keys: `${MOD_KEY}E`,
    refusal: (layers, ids) => mergeOf(layers, ids)?.refusal ?? null,
  },
  'merge-visible': { label: 'Merge visible', refusal: layers => cantMergeVisible(layers) },
  'flatten': { label: 'Flatten image', refusal: layers => (layers.length > 1 ? null : 'There is only one layer') },
  'select-pixels': {
    label: 'Select pixels',
    refusal: (layers, ids) => (
      ids.length > 1 ? 'Choose a single layer for this'
        : layers.some(layer => ids.includes(layer.id) && (isPixelLayer(layer) || layer.kind === 'group')) ? null : 'An adjustment has no pixels'),
  },
};

/** The menus' commands, in order; a line goes between the lists. */
export const LAYER_MENU: readonly LayerCommand[][] = [
  ['duplicate', 'group', 'ungroup', 'clip'],
  ['merge', 'merge-visible', 'flatten'],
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

/** A command's tooltip: why it can't be used, else what it does, with its keys. */
export function layerCommandTitle(command: LayerCommand, ...on: For): string {
  const { keys } = LAYER_COMMANDS[command], label = layerCommandLabel(command, ...on);
  return layerCommandRefusal(command, ...on) ?? (keys ? `${label} (${keys})` : label);
}

/** The command a key press is the shortcut of. */
export function layerCommandForKey(e: KeyboardEvent): LayerCommand | undefined {
  if (!e.ctrlKey && !e.metaKey) return undefined;
  // With Alt a Mac types a sign with the key, so it is told by where it is.
  if (e.altKey) return !e.shiftKey && e.code === 'KeyG' ? 'clip' : undefined;
  const key = e.key.toLowerCase();
  if (key === 'g') return e.shiftKey ? 'ungroup' : 'group';
  if (e.shiftKey) return undefined;
  return key === 'e' ? 'merge' : key === 'j' ? 'duplicate' : undefined;
}
