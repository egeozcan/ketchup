// What a stack of layers is written as in a PSD, and what there is to say of
// it. That is the same stack, but for clipped groups, which Photoshop hasn't:
// it ignores the flag on one, and would show it all over the page. So one is
// written as something that looks the same everywhere. Nor has it layers that
// are filters, which are left out where they aren't in such a picture.

import { listed, quoted } from '../../files/file-problem.js';
import { isPixelLayer, type Layer, type LayerMask, type PixelLayer } from '../../types.js';
import { cantApply } from '../../utils/layer-ops.js';
import { ADJUSTMENTS, isFilter, type AdjustmentKind, type Hsl, type HueSaturation } from '../adjustments.js';
import { descendants, insideOf, isShown, passesThrough, stackTree, withClipped, type StackItem } from '../layer-tree.js';
import { placed } from '../stack-draft.js';
import { adjustmentBlocks, psdLacks, type Block } from './adjustment-blocks.js';
import { DIVIDER } from './layers.js';
import { PASSED, keyOf } from './modes.js';

/** A record of a PSD, of which a group has two: one for its lower end, and above what is in it its own. */
export interface OutRecord {
  name: string;
  visible: boolean;
  opacity: number;
  /** Four letters. */
  mode: string;
  clipped: boolean;
  alphaLocked: boolean;
  mask: LayerMask | null;
  /** Its pixels: those of a layer, or the picture that a stack makes. */
  content: PixelLayer | readonly Layer[] | null;
  /** Of a group: which end it is, and whether it is folded. */
  divider: number | null;
  /** What makes it an adjustment. */
  blocks: readonly Block[];
}

export interface Outgoing {
  /** Bottom first. */
  records: OutRecord[];
  /** What a person should know of how other programs show it, or what isn't kept. */
  notes: string[];
}

const plural = (names: readonly string[], one: string, many: string) => (names.length > 1 ? many : one);
const named = (names: readonly string[]) => listed(names.map(quoted));

/** What the layers become in a PSD: known without a look at a pixel. */
export function outgoing(layers: readonly Layer[]): Outgoing {
  const planner = new Planner(layers);
  planner.list(stackTree(layers), false);
  return { records: planner.records, notes: planner.notes() };
}

/** What a PSD of these layers doesn't keep, or other programs show otherwise, in sentences. */
export const psdNotes = (layers: readonly Layer[]): string[] => outgoing(layers).notes;

/** Whether a clipped group may as well be its layers clipped one by one: laid on the base one after the other they do what they do together. */
function isLoose({ layer, children, clipped }: StackItem): boolean {
  if ((layer.blendMode !== 'pass-through' && layer.blendMode !== 'normal') || layer.opacity < 1 || layer.mask?.enabled) return false;
  // A filter would have to change all of them at once.
  if (clipped.some(over => over.layer.visible)) return false;
  return children.every(child => {
    if (!child.layer.visible) return true;
    if (child.clipped.some(over => over.layer.visible)) return false;
    return isPixelLayer(child.layer) ? child.layer.blendMode === 'normal' : child.layer.kind === 'group' && isLoose(child);
  });
}

/** The highest things in a group that don't show, though the group does. */
const hiddenIn = ({ children }: StackItem): Layer[] => children.flatMap(withClipped).flatMap(item => (
  !item.layer.visible || item.base?.layer.visible === false ? [item.layer] : hiddenIn(item)));

class Planner {
  readonly records: OutRecord[] = [];
  private _clippedGroups: string[] = [];
  private _normal: string[] = [];
  private _olderHue: string[] = [];
  private _balance: string[] = [];
  private _elsewhere: string[] = [];
  private _leftOut: string[] = [];
  /** Filters that could be worked into their layer (one after the other, if it has several), others that show, and those that don't. */
  private _filters: Record<'applicable' | 'wider' | 'hidden', string[]> = { applicable: [], wider: [], hidden: [] };
  private _showsClipped = false;
  private _showsAdjustment = false;

  constructor(private _layers: readonly Layer[]) {}

  list(items: readonly StackItem[], isHidden: boolean) {
    for (const item of items) {
      this._item(item, isHidden);
      this._over(item, isHidden || !item.layer.visible);
    }
  }

  /** What is clipped to something, and in turn to that. */
  private _over({ clipped }: StackItem, isHidden: boolean) {
    for (const over of clipped) {
      this._item(over, isHidden);
      // (The filters of a clipped group are taken care of with that.)
      if (over.layer.kind !== 'group') this._over(over, isHidden || !over.layer.visible);
    }
  }

  private _item(item: StackItem, isIn: boolean) {
    const { layer, children, base } = item, isHidden = isIn || !layer.visible;
    if (layer.kind !== 'group') {
      this._add(this._single(layer, base, isHidden), isHidden);
      return;
    }
    if (base) {
      for (const record of this._clippedGroup(item, isHidden)) this._add(record, isHidden || !record.visible);
      return;
    }
    const isPassed = passesThrough(item);
    if (layer.blendMode === 'pass-through' && !isPassed) this._normal.push(layer.name);
    this._add({ ...EMPTY, name: '</Layer group>', divider: DIVIDER.end }, true);
    this.list(children, isHidden);
    this._add({ ...commonOf(layer), mode: isPassed ? PASSED : modeOnItsOwn(layer), divider: layer.closed ? DIVIDER.closed : DIVIDER.open }, true);
  }

  private _add(record: OutRecord | null, isHidden: boolean) {
    if (!record) return;
    this.records.push(record);
    if (isHidden) return;
    this._showsClipped ||= record.clipped;
    this._showsAdjustment ||= record.blocks.length > 0;
  }

  /** A layer or an adjustment; null for one that can't be written. */
  private _single(layer: Exclude<Layer, { kind: 'group' }>, base: StackItem | null, isHidden: boolean): OutRecord | null {
    const record = { ...commonOf(layer), mode: keyOf(layer.blendMode), clipped: base !== null };
    if (isPixelLayer(layer)) return { ...record, alphaLocked: layer.alphaLocked, content: layer };
    const { name, adjustment } = layer, kind = ADJUSTMENTS.get(adjustment.type);
    if (psdLacks(adjustment.type)) {
      const canApply = (base && isPixelLayer(base.layer)) || cantApply(this._layers, layer.id) === null;
      this._filters[isHidden ? 'hidden' : canApply ? 'applicable' : 'wider'].push(name);
      return null;
    }
    const blocks = adjustmentBlocks(adjustment);
    if (!blocks) {
      this._leftOut.push(name);
      return null;
    }
    if (!isHidden) {
      if (!kind) this._elsewhere.push(name);
      else if (adjustment.type === 'color-balance') this._balance.push(name);
      else if (isOlderHue(kind, adjustment.settings)) this._olderHue.push(name);
    }
    return { ...record, blocks };
  }

  /** A clipped group as its layers or, where that would look different, as the picture of them. */
  private _clippedGroup(item: StackItem, isHidden: boolean): OutRecord[] {
    const { layer: { name, visible, mask } } = item, to = quoted(item.base!.layer.name), more: string[] = [];
    // (Those that show are worked into the one layer.)
    for (const { layer } of item.clipped) if (layer.kind === 'adjustment' && !layer.visible) this._single(layer, item, true);
    const loose = isLoose(item) ? this._loose(item, !visible, isHidden, more) : [], count = loose.length;
    if (!count) {
      const one = this._asOne(item, more);
      this._clippedGroups.push([`${quoted(name)} becomes one layer, clipped to ${to}, which looks the same.`, ...more].join(' '));
      return [one];
    }
    const what = count > 1 ? `The ${count} layers of ${quoted(name)} are clipped to ${to} one by one` : `The layer in ${quoted(name)} is clipped to ${to} itself`;
    if (mask) more.unshift("Its mask, which is off, isn't kept.");
    if (!visible) more.push(`${count > 2 ? `All ${count} are` : count > 1 ? 'Both are' : 'It is'} hidden, as the group is.`);
    this._clippedGroups.push([`${what}, which looks the same.`, ...more].join(' '));
    return loose;
  }

  /** The layers of a group and of those in it, each clipped by itself. `more`: what there is to say besides. */
  private _loose({ children }: StackItem, isOff: boolean, isHidden: boolean, more: string[]): OutRecord[] {
    return children.flatMap(withClipped).flatMap((item): OutRecord[] => {
      const { layer, base } = item, visible = !isOff && layer.visible && base?.layer.visible !== false;
      // It is in the one layer that its group becomes.
      if (base?.layer.kind === 'group' && isFilter(layer) && layer.visible) return [];
      if (layer.kind !== 'group') {
        const record = this._single(layer, base ?? item, isHidden || !visible);
        return record ? [{ ...record, visible }] : [];
      }
      if (!isLoose(item)) {
        more.push(`${quoted(layer.name)} in it becomes one layer.`);
        return [{ ...this._asOne(item, more), visible }];
      }
      if (layer.mask) more.push(`The mask of ${quoted(layer.name)}, which is off, isn't kept.`);
      return this._loose(item, !visible, isHidden, more);
    });
  }

  private _asOne(item: StackItem, more: string[]): OutRecord {
    const { layer } = item, inside = insideOf(this._layers, layer.id), hidden = hiddenIn(item).map(({ name }) => name);
    const filters = item.clipped.map(over => over.layer).filter(over => over.visible), common = commonOf(layer);
    const idle = inside.filter(layer => layer.kind === 'adjustment' && isShown(inside, layer.id) && !ADJUSTMENTS.has(layer.adjustment.type)).map(({ name }) => name);
    if (hidden.length) more.push(`Its hidden ${plural(hidden, 'layer', 'layers')} ${named(hidden)} ${plural(hidden, "isn't", "aren't")} kept.`);
    if (idle.length) more.push(`${named(idle)}, which ${plural(idle, 'does', 'do')} nothing in Ketchup, ${plural(idle, "isn't", "aren't")} kept.`);
    const record = { ...common, mode: modeOnItsOwn(layer), clipped: true, content: inside };
    if (!filters.length) return record;
    // They change the group as its mask lets it through, so that is in the picture, too.
    const whole = placed({ ...layer, visible: true, opacity: 1, blendMode: 'normal' }, undefined, false);
    return {
      ...record, mask: layer.mask?.enabled ? null : common.mask,
      content: [...descendants(this._layers, layer.id), whole, ...filters.map(filter => placed(filter, undefined, true))],
    };
  }

  notes(): string[] {
    const { _clippedGroups: groups, _normal: normal, _olderHue: older, _balance: balance, _elsewhere: elsewhere, _leftOut: out } = this;
    const [first, ...others] = groups, notes = first ? [`Photoshop has no clipped groups. ${first}`, ...others] : [];
    if (normal.length) notes.push(`${named(normal)} ${plural(normal, 'becomes a Normal group', 'become Normal groups')}, which looks the same.`);
    if (older.length) {
      const it = plural(older, 'it', 'them');
      notes.push(`${named(older)} ${plural(older, 'looks', 'look')} different in Photoshop. Reset ${it} in Ketchup and set ${it} again to have ${it} match.`);
    }
    if (balance.length) notes.push(`Colour balance in ${named(balance)} may look different in Photoshop.`);
    if (elsewhere.length) notes.push(`${named(elsewhere)} ${plural(elsewhere, 'does', 'do')} nothing in Ketchup, but ${plural(elsewhere, 'shows', 'show')} in Photoshop.`);
    this._notesOfFilters(notes);
    if (out.length) notes.push(`${named(out)} ${plural(out, 'is an adjustment', 'are adjustments')} that this Ketchup doesn't know, and ${plural(out, 'is', 'are')} left out.`);
    if (this._showsClipped || this._showsAdjustment) {
      const both = [...(this._showsClipped ? ['show clipped layers unclipped'] : []), ...(this._showsAdjustment ? ['leave out adjustment layers'] : [])];
      notes.push(`Some programs, Krita among them, ${both.join(' and ')}.`);
    }
    return notes;
  }

  private _notesOfFilters(notes: string[]) {
    const { applicable, wider, hidden } = this._filters;
    for (const names of [applicable, wider]) {
      if (!names.length) continue;
      const it = plural(names, 'it', 'them'), say = `${named(names)} ${plural(names, "is a filter, which a PSD can't keep as a layer", "are filters, which a PSD can't keep as layers")}.`;
      notes.push(`${say} The file's own picture has ${it}${names === wider ? ", but its layers don't" : `; \u201cApply to layer\u201d first to keep ${it} in the layers`}.`);
    }
    if (hidden.length) notes.push(`${named(hidden)} ${plural(hidden, 'is a filter', 'are filters')}, which a PSD can't keep, and ${plural(hidden, 'is', 'are')} left out.`);
  }
}

const EMPTY: OutRecord = {
  name: '', visible: true, opacity: 1, mode: 'norm', clipped: false, alphaLocked: false, mask: null, content: null, divider: null, blocks: [],
};

const commonOf = ({ name, visible, opacity, mask }: Layer): OutRecord => ({ ...EMPTY, name, visible, opacity, mask: mask ?? null });

/** The mode of a group that is made on its own, as one that passes through is once something is clipped to it. */
const modeOnItsOwn = ({ blendMode }: Layer) => keyOf(blendMode === 'pass-through' ? 'normal' : blendMode);

/** Of the order of before, in which lightness came last, and set so that it shows. */
function isOlderHue({ normalize, seen }: AdjustmentKind, stored: unknown): boolean {
  if (!seen) return false;
  const { lightnessFirst, colorize, tint, saturation, lightness } = normalize(stored) as HueSaturation;
  const set: Pick<Hsl, 'saturation' | 'lightness'> = colorize ? tint : { saturation, lightness };
  return !lightnessFirst && set.lightness !== 0 && (colorize || set.saturation !== 0);
}
