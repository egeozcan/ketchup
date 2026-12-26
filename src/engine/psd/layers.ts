// From the records of a PSD to the layers they become here: which there are,
// what is set for them, and where their pixels and masks come from. None of
// those are read or made yet, so all of it is known in a moment.

import { quoted } from '../../files/file-problem.js';
import { MAX_NAME_LENGTH } from '../../utils/project-contents.js';
import type { Slices } from '../../utils/slices.js';
import { generateUUID } from '../../utils/uuid.js';
import type { Rgb } from '../adobe/colours.js';
import { getNumber, getObject } from '../adobe/descriptor.js';
import { AdobeParseError } from '../adobe/errors.js';
import { ByteReader } from '../adobe/reader.js';
import type { Adjustment } from '../adjustments.js';
import { MAX_GROUP_DEPTH } from '../stack-draft.js';
import { BLEND_MODE_LABELS, type GroupBlendMode } from '../types.js';
import { adjustmentKey, readAdjustment } from './adjustments.js';
import type { FileColours } from './colour.js';
import { effectsOf } from './effects.js';
import { artboardColour, fillOf, settingsOf } from './fills.js';
import { hidesNothing, isSoft, maskPartsOf, type GivenOutline, type MaskParts } from './masks.js';
import { PASSED, modeOf } from './modes.js';
import type { NoteKind, NotedLayer, Notes } from './notes.js';
import { flattened, readOutline, type Outline } from './outline.js';
import type { Page } from './page.js';
import { NO_LOOK, type MaskLook, type PsdRecord } from './read.js';

/** Where a layer's pixels come from. */
export type Content =
  | { from: 'channels'; record: PsdRecord }
  /** One colour, all over the page or within an outline. */
  | { from: 'colour'; colour: Rgb; edge: { outline: Outline; look: MaskLook } | null };

export interface PlannedLayer {
  id: string;
  noted: NotedLayer;
  kind: 'pixels' | 'group' | 'adjustment';
  visible: boolean;
  opacity: number;
  blendMode: GroupBlendMode;
  clipped: boolean;
  alphaLocked: boolean;
  /** Of a group: folded in the list. */
  closed: boolean;
  /** Null of an adjustment that isn't kept, until the list it is in is settled. */
  adjustment: Adjustment | null;
  mask: MaskParts | null;
  /** Null where there is nothing on it. */
  content: Content | null;
  /** Of a group, bottom first. */
  children: PlannedLayer[];
  /** What it came of; null of one that is made besides. */
  record: PsdRecord | null;
  /** It was cut to what is below it, which nothing does here. */
  wasCut: boolean;
}

/** A record, with those in it if it is a group's. */
interface Node {
  record: PsdRecord;
  children: Node[] | null;
  isClosed: boolean;
}

const u32Of = (block: Uint8Array | null | undefined): number | undefined => (
  block && block.length >= 4 ? new ByteReader(block).u32() : undefined);

/** What a record is of a group, as newer versions write it where they nest them deeper, or else as all do. */
const dividerOf = ({ blocks }: PsdRecord) => blocks.get('lsdk') ?? blocks.get('lsct');
export const DIVIDER = { open: 1, closed: 2, end: 3 };

/** The groups, whose lower ends are records of their own. One that lacks either end is none, and what would be in it stays where it is. */
function treeOf(records: readonly PsdRecord[]): Node[] {
  const open: Node[][] = [[]];
  for (const record of records) {
    const kind = u32Of(dividerOf(record));
    if (kind === DIVIDER.end) {
      open.push([]);
    } else if (kind !== DIVIDER.open && kind !== DIVIDER.closed) {
      open.at(-1)!.push({ record, children: null, isClosed: false });
    } else if (open.length > 1) {
      const children = open.pop()!;
      open.at(-1)!.push({ record, children, isClosed: kind === DIVIDER.closed });
    }
  }
  return open.flat();
}

function nameOf({ blocks, name }: PsdRecord, otherwise: string): string {
  const block = blocks.get('luni');
  let found = name;
  try {
    if (block) found = new ByteReader(block).unicode(MAX_NAME_LENGTH);
  } catch (err) {
    if (!(err instanceof AdobeParseError)) throw err;
  }
  return found.replace(/[\0-\x1f\x7f]+/g, ' ').trim() || otherwise;
}

/** Bits of a record's flags, and of `lspf`, of which the highest stands for all. */
export const LOCKS_ALPHA = 1, HIDDEN = 2, LOCK_ALPHA = 1;
const LOCK_ALL = 0x80000000;

/** Percent where those give the same byte back, else what it is. */
function opacityOf(byte: number, fill: number): number {
  const percent = Math.round(byte * 100 / 255);
  return fill === 255 && Math.round(percent * 255 / 100) === byte ? percent / 100 : byte * fill / (255 * 255);
}

/** Whether one that `is` so shows in a group, or in groups in that which are passed through. */
const shownWithin = ({ children }: PlannedLayer, is: (layer: PlannedLayer) => boolean): PlannedLayer[] => children.flatMap(layer => (
  !layer.visible ? [] : [...(is(layer) ? [layer] : []), ...(layer.kind === 'group' && layer.blendMode === 'pass-through' ? shownWithin(layer, is) : [])]));

/** Makes the layers that come of the records, with notes on what is lost. `page` is the largest that they could open on. */
export class LayerPlanner {
  /** Photoshop's Background, whose locks are only what makes it one: the lowest layer, if nothing says how opaque it is. */
  private _background: PsdRecord | undefined;

  constructor(private _colours: FileColours, private _page: Page, private _notes: Notes, private _slices: Slices) {}

  plan(records: readonly PsdRecord[]): Promise<PlannedLayer[]> {
    this._background = records.slice(0, 1).find(({ channels }) => channels.every(({ id }) => id !== -1));
    return this._list(treeOf(records), 0, false);
  }

  /** The layers of a list, bottom first, that is in so many groups. */
  private async _list(nodes: readonly Node[], depth: number, isHidden: boolean): Promise<PlannedLayer[]> {
    const layers: PlannedLayer[] = [];
    for (const [i, node] of nodes.entries()) {
      // (This also starts anew for each, however deep they nest.)
      await this._slices.pause();
      layers.push(...await this._layersOf(node, depth, isHidden, nodes[i + 1]?.record.clipped === true));
    }
    return this._settled(layers, depth);
  }

  /** The layer of a record, or those in it where groups go too deep. `isBase`: something may be clipped to it. */
  private async _layersOf({ record, children, isClosed }: Node, depth: number, isHidden: boolean, isBase: boolean): Promise<PlannedLayer[]> {
    const { blocks, flags, clipped } = record, visible = (flags & HIDDEN) === 0, key = children ? undefined : adjustmentKey(blocks);
    const noted: NotedLayer = { name: nameOf(record, children ? 'Group' : 'Layer'), isHidden: isHidden || !visible };
    const say = (kind: NoteKind, detail?: string) => this._notes.add(kind, noted, detail);
    if (record.isDamaged) say('damaged');
    const inside = children && await this._list(children, Math.min(depth + 1, MAX_GROUP_DEPTH), noted.isHidden);
    const outline = await this._outlineOf(record), blendMode = this._modeOf(record, children !== null, say);
    const opacity = opacityOf(record.opacity, fillOpacityOf(record));
    if (inside && depth === MAX_GROUP_DEPTH) {
      if (blendMode !== 'pass-through' || opacity < 1 || record.mask || outline || clipped || isBase) say('tooDeep');
      return inside.map(layer => ({ ...layer, visible: layer.visible && visible, clipped: layer.clipped || clipped }));
    }
    const { content, isShape } = children || key ? { content: null, isShape: false } : await this._contentOf(record, outline, say);
    const locks = record === this._background ? 0 : (u32Of(blocks.get('lspf')) ?? 0) | (flags & LOCKS_ALPHA);
    if (locks & ~LOCK_ALPHA) say('locks');
    const layer: PlannedLayer = {
      id: generateUUID(), noted, kind: children ? 'group' : key ? 'adjustment' : 'pixels', visible, opacity, blendMode, clipped,
      alphaLocked: (locks & (LOCK_ALPHA | LOCK_ALL)) !== 0, closed: isClosed, adjustment: key ? this._adjustmentOf(key, record, say) : null,
      mask: maskPartsOf(record, outline, isShape, say), content, children: inside ?? [], record, wasCut: false,
    };
    if (children) this._asArtboard(layer, record, say);
    return [layer];
  }

  /** An outline that can be drawn on the largest page can be on a smaller one. */
  private async _outlineOf({ blocks }: PsdRecord): Promise<GivenOutline | null> {
    const key = ['vmsk', 'vsms'].find(key => blocks.has(key)), block = key && blocks.get(key);
    if (!key) return null;
    try {
      const outline = block ? readOutline(block) : null;
      return outline && await this._slices.run(flattened(outline, this._page.exact)) ? outline : 'undrawable';
    } catch (err) {
      if (err instanceof AdobeParseError) return 'undrawable';
      throw err;
    }
  }

  private _modeOf(record: PsdRecord, isGroup: boolean, say: Say): GroupBlendMode {
    const { blocks, blendsIf } = record, divider = isGroup ? dividerOf(record) : null;
    // That a group is passed through stands only there, while the record says Normal.
    const key = divider && divider.length >= 12 ? String.fromCharCode(...divider.subarray(8, 12)) : record.mode;
    const isPassed = key === PASSED, { mode, label, isOther, isFillApart } = modeOf(isPassed ? 'norm' : key);
    if (isOther) say('mode', `${label}, shown as ${BLEND_MODE_LABELS[mode]}`);
    if (isFillApart && (fillOpacityOf(record) < 255 || blocks.get('tsly')?.[0] === 0)) say('fillApart', label);
    const effects = effectsOf(blocks);
    if (effects.names) say('effects', effects.names);
    if (effects.areUnread) say('effectsUnread');
    if (blocks.get('knko')?.[0]) say('knockout');
    if (blendsIf) say('blendIf');
    if (blocks.get('brst')?.length) say('channels');
    return isGroup && isPassed ? 'pass-through' : mode;
  }

  private _adjustmentOf(key: string, { blocks }: PsdRecord, say: Say): Adjustment | null {
    try {
      return readAdjustment(key, blocks, this._colours, say);
    } catch (err) {
      if (!(err instanceof AdobeParseError)) throw err;
      say('damaged');
      return null;
    }
  }

  /** An artboard is a group that shows only what is in its rectangle, over its colour. */
  private _asArtboard(layer: PlannedLayer, { blocks }: PsdRecord, say: Say) {
    const settings = settingsOf(blocks.get(ARTBOARDS.find(key => blocks.has(key)) ?? '')), rect = getObject(settings, 'artboardRect');
    const [left, top, right, bottom] = ['Left', 'Top ', 'Rght', 'Btom'].map(key => Math.round(getNumber(rect, key) ?? NaN));
    if (!Number.isInteger(left + top + right + bottom)) return;
    const { mask } = layer, colour = artboardColour(settings, this._colours);
    if (mask && !mask.enabled) say('maskOff');
    layer.mask = { ...(mask?.enabled ? mask : { pixels: null, outline: null, linked: true }), enabled: true, frame: { left, top, right, bottom } };
    if (colour) layer.children.unshift(newLayer({ noted: { ...layer.noted, name: 'Background' }, content: { from: 'colour', colour, edge: null } }));
  }

  /** What is on a layer, and whether it is a shape, whose outline is its edge rather than a mask. */
  private async _contentOf(record: PsdRecord, outline: GivenOutline | null, say: Say): Promise<{ content: Content | null; isShape: boolean }> {
    const { blocks, mask } = record, fill = fillOf(blocks, this._colours), hasPixels = record.right > record.left;
    const isShape = fill !== null && outline !== null && (outline === 'undrawable' || outline.areas.length > 0);
    const has = (...keys: string[]) => keys.some(key => blocks.has(key)), isText = has('TySh', 'tySh'), isMoving = has('PxSc', 'PxSD');
    const isSoftShape = isShape && mask !== null && isSoft(mask.vector);
    const found = (content: Content | null) => ({ content, isShape });
    const missing = (what: string) => {
      if (what === 'stroke') say('stroke');
      else say('noPixels', what);
      this._notes.add('saveFor');
      return found(null);
    };
    // The pixels that are stored of a shape have none of what is set for its edge, and those of a fill end where its mask does.
    if (fill?.colour && (!isShape || !hasPixels || (isSoftShape && !fill.isStroked && outline !== 'undrawable'))) {
      if (isShape && fill.isStroked) missing('stroke');
      if (!fill.isFilled) return found(null);
      if (isShape && outline === 'undrawable') {
        say('outline');
        return found(null);
      }
      say(isShape ? 'shape' : 'fill');
      return found({ from: 'colour', colour: fill.colour, edge: isShape ? { outline: outline as Outline, look: mask?.vector ?? NO_LOOK } : null });
    }
    if (!hasPixels) {
      if (fill) return fill.isFilled ? missing(fill.what) : fill.isStroked ? missing('stroke') : found(null);
      return isText ? missing('text') : isMoving || has(...SMART_OBJECTS) ? missing('content') : found(null);
    }
    if (isSoftShape || (fill && !isShape && mask && mask.user.feather > 0)) say('softEdge');
    if (record.left < 0 || record.top < 0 || record.right > this._page.fullWidth || record.bottom > this._page.fullHeight) say('beyond');
    if (fill) say(isShape ? 'shape' : 'fill');
    else if (isText) {
      say('text');
      say('textEdges');
    } else if (isMoving) say('moving');
    else if (has(...SMART_OBJECTS)) say('smartObject');
    return found({ from: 'channels', record });
  }

  /** Puts what is clipped into what can be here, where nothing can be clipped to an adjustment, and leaves out what couldn't be kept. */
  private _settled(layers: PlannedLayer[], depth: number): PlannedLayer[] {
    const settled: PlannedLayer[] = [];
    for (let i = 0; i < layers.length;) {
      const base = layers[i++], over: PlannedLayer[] = [];
      base.clipped = false;
      for (; layers[i]?.clipped; i++) if (!isMissing(layers[i])) over.push(layers[i]);
      if (over.length && base.record?.blocks.get('clbl')?.[0] === 0) this._notes.add('clippedApart', base.noted);
      if (base.kind === 'adjustment') {
        settled.push(...this._withoutBase(base, over, depth));
        continue;
      }
      if (base.kind === 'group' && base.blendMode === 'pass-through') this._keepIn(base, over.some(({ visible }) => visible));
      settled.push(base, ...over);
    }
    return settled;
  }

  /** An adjustment and what was clipped to it, which Photoshop shows as far as that goes. */
  private _withoutBase(adjustment: PlannedLayer, over: PlannedLayer[], depth: number): PlannedLayer[] {
    const { noted, opacity, visible, mask, blendMode } = adjustment, self = isMissing(adjustment) ? [] : [adjustment];
    if (over.length === 0) return self;
    for (const layer of over) Object.assign(layer, { clipped: false, wasCut: true });
    if (blendMode !== 'normal' && over.some(({ visible }) => visible)) this._notes.add('unadjusted', noted, modeOf(adjustment.record!.mode).label);
    if (opacity === 1 && visible && blendMode === 'normal' && hidesNothing(mask)) return [...self, ...over];
    if (depth === MAX_GROUP_DEPTH) {
      this._notes.add('tooDeep', noted);
      return [...self, ...over];
    }
    // Then in a group that has what limits it, and so holds for them too.
    this._notes.add('asGroup', noted);
    Object.assign(adjustment, { opacity: 1, visible: true, mask: null });
    return [newLayer({ noted, kind: 'group', blendMode: 'pass-through', opacity, visible, mask, children: [...self, ...over] })];
  }

  /**
   * What a passed-through group is where Photoshop has its adjustments work
   * only on what is in it, while its modes still see the page: with something
   * clipped to it, which makes it a picture of its own here, or a fill that
   * isn't full, with which it has to be read as Normal for that.
   */
  private _keepIn(group: PlannedLayer, isBase: boolean) {
    const isFaded = fillOpacityOf(group.record) < 255 && shownWithin(group, ({ kind }) => kind === 'adjustment').length > 0;
    if (!isBase && !isFaded) return;
    for (const { noted } of shownWithin(group, ({ kind, blendMode }) => kind !== 'adjustment' && blendMode !== 'normal' && blendMode !== 'pass-through')) {
      this._notes.add('groupMode', noted, quoted(group.noted.name));
    }
    if (isFaded) group.blendMode = 'normal';
  }
}

type Say = (kind: NoteKind, detail?: string) => void;

const ARTBOARDS = ['artb', 'artd', 'abdd'], SMART_OBJECTS = ['SoLd', 'SoLE', 'PlLd', 'plLd'];

/** An adjustment that is damaged or can't be kept, which has been said. */
const isMissing = ({ kind, adjustment }: PlannedLayer) => kind === 'adjustment' && !adjustment;

const fillOpacityOf = (record: PsdRecord | null) => record?.blocks.get('iOpa')?.[0] ?? 255;

/** One that no record is of. */
export const newLayer = (layer: Partial<PlannedLayer> & Pick<PlannedLayer, 'noted'>): PlannedLayer => ({
  id: generateUUID(), kind: 'pixels', visible: true, opacity: 1, blendMode: 'normal', clipped: false, alphaLocked: false, closed: false,
  adjustment: null, mask: null, content: null, children: [], record: null, wasCut: false, ...layer,
});
