import type { Point } from '../types.js';
import { MOD_KEY } from '../utils/platform.js';
import { stepOf, type View } from '../utils/view.js';

/** What moves the edge of the selection, or softens it, by the select tool's amount. */
export type EdgeCommand = 'grow' | 'shrink' | 'soften';

/** What the sign says while what is transformed is lifted, or put down on the way to something else. */
export const TRANSFORMING = 'Transforming\u2026';

/** What can be done to the selection and with what it holds (`ctx.selectionCommand`). */
export type SelectionCommand =
  | 'all' | 'layer-pixels' | 'deselect' | 'reselect' | 'invert' | 'move-outline' | EdgeCommand
  | 'transform' | 'copy' | 'cut' | 'paste' | 'duplicate' | 'fill' | 'delete';

/** How the commands are shown, in the Selection panel and wherever else one has a button. */
export const SELECTION_COMMANDS: Record<SelectionCommand, {
  label: string;
  /** What it does, where the label leaves that open. */
  about?: string;
  /** What `selectionCommandForKey` knows it by, as people read it. */
  keys?: string;
  /** It does nothing with nothing selected. */
  needsSelection?: true;
  /** What comes of it is worked on on the canvas, so the controls get out of its way. */
  onCanvas?: true;
  /** What the sign says that stands over the canvas where it takes long (`DrawingCanvas.pixelsFor`), if that is its own doing. */
  says?: string;
  /** It reads or changes the active layer: the one that is active when it is asked for, should it have to wait. */
  onLayer?: true;
}> = {
  'all': { label: 'All', about: 'Select everything', keys: `${MOD_KEY}A` },
  'layer-pixels': { label: 'Layer\'s pixels', about: 'Select what is drawn on this layer', keys: `${MOD_KEY}Shift+A`, onLayer: true },
  'invert': { label: 'Invert', about: 'Select what isn\'t selected', keys: 'Shift+I' },
  'move-outline': { label: 'Move outline', about: 'Move the outline without the pixels in it', needsSelection: true, onCanvas: true },
  'deselect': { label: 'Deselect', keys: 'Shift+D', needsSelection: true },
  'reselect': { label: 'Reselect', about: 'Select again what was selected last', keys: 'Shift+D' },
  'grow': { label: 'Grow', about: 'Move the edge out by the amount', needsSelection: true },
  'shrink': { label: 'Shrink', about: 'Move the edge in by the amount', needsSelection: true },
  'soften': { label: 'Soften', about: 'Blur the edge, by the amount to each side', needsSelection: true },
  'transform': { label: 'Transform', about: 'Move, scale, turn or skew the selected pixels, or with nothing selected the layer', keys: `${MOD_KEY}T`, onCanvas: true, onLayer: true, says: TRANSFORMING },
  'copy': { label: 'Copy', keys: `${MOD_KEY}C`, needsSelection: true, onLayer: true },
  'cut': { label: 'Cut', keys: `${MOD_KEY}X`, needsSelection: true, onLayer: true },
  'duplicate': { label: 'Duplicate', about: 'Copy the selected pixels in place, ready to be moved', keys: `${MOD_KEY}D`, needsSelection: true, onCanvas: true, onLayer: true },
  'paste': { label: 'Paste', keys: `${MOD_KEY}V`, onCanvas: true, onLayer: true },
  'fill': { label: 'Fill', about: 'Fill the selected area with the current colour', keys: 'Alt+Backspace', needsSelection: true, onLayer: true, says: 'Filling\u2026' },
  'delete': { label: 'Delete', about: 'Delete the selected pixels', keys: 'Delete', needsSelection: true, onLayer: true, says: 'Deleting\u2026' },
};

/** What stands in for the selection's size, on the chip, in the panel and for a screen reader, while one is worked out. */
export const WORKING = 'Working\u2026';

/** A command's tooltip: what it does, with its keys. */
export function commandTitle(command: SelectionCommand): string {
  const { label, about, keys } = SELECTION_COMMANDS[command];
  return keys ? `${about ?? label} (${keys})` : about ?? label;
}

/**
 * The command a key press is the shortcut of; `selected`: whether anything is
 * selected now (Shift+D goes back and forth between that and what was).
 * Layouts that put another letter on a key are followed, as for the tools.
 */
export function selectionCommandForKey(e: KeyboardEvent, selected: boolean): SelectionCommand | undefined {
  const key = e.key.toLowerCase();
  if (e.altKey) {
    if (e.ctrlKey || e.metaKey || e.shiftKey) return undefined;
    return key === 'delete' || key === 'backspace' ? 'fill' : undefined;
  }
  if (e.ctrlKey || e.metaKey) {
    switch (key) {
      case 'a': return e.shiftKey ? 'layer-pixels' : 'all';
      case 't': return 'transform';
      case 'c': return 'copy';
      case 'x': return 'cut';
      case 'v': return 'paste';
      case 'd': return 'duplicate';
    }
    return undefined;
  }
  if (key === 'delete' || key === 'backspace') return 'delete';
  if (!e.shiftKey) return undefined;
  if (key === 'd') return selected ? 'deselect' : 'reselect';
  return key === 'i' ? 'invert' : undefined;
}

/** Which way an arrow key moves what is selected as the page is seen, in document pixels: by 1, with Shift by 10. */
export function nudgeForKey(e: KeyboardEvent, view: Pick<View, 'angle' | 'mirrored'>): Point | undefined {
  if (e.ctrlKey || e.metaKey || e.altKey) return undefined;
  const step = stepOf(view, e.key), by = e.shiftKey ? 10 : 1;
  return step ? { x: step.x * by, y: step.y * by } : undefined;
}
