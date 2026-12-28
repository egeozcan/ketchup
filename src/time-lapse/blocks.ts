// The blocks of the recorded picture that a step of history can have changed:
// only those are looked at again.

import { grown } from '../engine/layer-tree.js';
import { MASK_TILE, type MaskTile } from '../engine/mask.js';
import type { HistoryEntry, Layer, MaskChange, PatchStep } from '../types.js';
import { intersectRect, type PixelRect } from '../utils/image-diff.js';
import { isUnseenStep } from '../utils/unseen-step.js';

export interface Size {
  width: number;
  height: number;
}

/** The side of a block in recorded pixels, and that of one that would come to more than so many of the document's. */
const SIDE = 128, SMALL_SIDE = 64, MOST_OF_PAGE = 512;
/** How many recorded pixels further than itself a pixel of a reduced page can show: what is reduced is drawn with some of what lies beside it. */
const SPREAD = 2;

/** The recorded picture, cut into blocks, and what they are of the page. */
export class Blocks {
  readonly side: number;
  readonly count: number;
  private _columns: number;
  private _scaleX: number;
  private _scaleY: number;

  constructor(readonly page: Size, readonly picture: Size) {
    this._scaleX = picture.width / page.width;
    this._scaleY = picture.height / page.height;
    this.side = SIDE / Math.min(this._scaleX, this._scaleY) > MOST_OF_PAGE ? SMALL_SIDE : SIDE;
    this._columns = Math.ceil(picture.width / this.side);
    this.count = this._columns * Math.ceil(picture.height / this.side);
  }

  /** None of them, for `mark`. */
  none(): Uint8Array {
    return new Uint8Array(this.count);
  }

  /** The part of the picture that a block is. */
  rect(block: number): PixelRect {
    const { side, picture: { width, height } } = this, x = block % this._columns * side, y = Math.floor(block / this._columns) * side;
    return { x, y, w: Math.min(side, width - x), h: Math.min(side, height - y) };
  }

  /** The part of the page that shows in a block, some of it perhaps in others as well. */
  private _onPage(block: number): PixelRect {
    const { x, y, w, h } = this.rect(block), { page, picture } = this, spread = page.width === picture.width ? 0 : SPREAD;
    const left = Math.max(0, Math.floor((x - spread) / this._scaleX)), top = Math.max(0, Math.floor((y - spread) / this._scaleY));
    return {
      x: left, y: top,
      w: Math.min(page.width, Math.ceil((x + w + spread) / this._scaleX)) - left, h: Math.min(page.height, Math.ceil((y + h + spread) / this._scaleY)) - top,
    };
  }

  /** The blocks in which `rect` of the page shows, with the part of it that does. */
  * of(rect: PixelRect): Generator<{ block: number; part: PixelRect }, void> {
    const { side, page, picture } = this, spread = page.width === picture.width ? 0 : SPREAD;
    const first = (from: number, scale: number) => Math.max(0, Math.floor((from * scale - spread) / side));
    const last = (to: number, scale: number, length: number) => Math.min(Math.ceil(length / side) - 1, Math.floor((to * scale + spread) / side));
    const right = last(rect.x + rect.w, this._scaleX, picture.width), bottom = last(rect.y + rect.h, this._scaleY, picture.height);
    for (let row = first(rect.y, this._scaleY); row <= bottom; row++) {
      for (let column = first(rect.x, this._scaleX); column <= right; column++) {
        const block = row * this._columns + column, part = intersectRect(rect, this._onPage(block));
        if (part) yield { block, part };
      }
    }
  }
}

/** Marks the blocks in which a step changed something, looking no further than the first pixel that differs in each. */
export function* markChanged(marks: Uint8Array, blocks: Blocks, entry: HistoryEntry, layers: readonly Layer[]): Generator<void, void> {
  if (isUnseenStep(entry)) return;
  const steps = changesOf(entry);
  if (!steps) {
    marks.fill(1);
    return;
  }
  for (const { layerId, images, mask } of steps) {
    for (const { x, y, before, after } of images) {
      const was = wordsOf(before), is = wordsOf(after), { width: w, height: h } = before;
      yield* markWhere(marks, blocks, layers, layerId, { x, y, w, h }, part => differ(was, is, w, { ...part, x: part.x - x, y: part.y - y }));
    }
    if (mask) yield* markMask(marks, blocks, layerId, mask, layers);
  }
}

/**
 * Marks the blocks that `rect` of a layer shows in where some of it `differs`,
 * which is asked block by block. Where a filter that looks around sees the
 * layer, what differs in one shows in others as well.
 */
function* markWhere(
  marks: Uint8Array, blocks: Blocks, layers: readonly Layer[], layerId: string, rect: PixelRect, differs: (part: PixelRect) => boolean,
): Generator<void, void> {
  for (const { block, part } of blocks.of(rect)) {
    const reached = grown(layers, layerId, part), shown = reached === part ? [block] : [...blocks.of(reached)].map(({ block }) => block);
    if (shown.every(block => marks[block])) continue;
    if (differs(part)) for (const block of shown) marks[block] = 1;
    yield;
  }
}

/** The same without looking at pixels, for a step whose entry is let go of: all of what it can have changed. */
export function markTouched(marks: Uint8Array, blocks: Blocks, entry: HistoryEntry, layers: readonly Layer[]) {
  if (isUnseenStep(entry)) return;
  const steps = changesOf(entry);
  if (!steps) {
    marks.fill(1);
    return;
  }
  const mark = (layerId: string, rect: PixelRect) => { for (const { block } of blocks.of(grown(layers, layerId, rect))) marks[block] = 1; };
  for (const { layerId, images, mask } of steps) {
    for (const { x, y, before: { width: w, height: h } } of images) mark(layerId, { x, y, w, h });
    if (mask) for (const { rect } of otherTiles(mask)) mark(layerId, rect);
  }
}

/** What a step changed of single layers; null if it isn't so easily said. */
function changesOf(entry: HistoryEntry): { layerId: string; images: Pick<PatchStep, 'x' | 'y' | 'before' | 'after'>[]; mask?: MaskChange }[] | null {
  switch (entry.type) {
    case 'patch': return [{ layerId: entry.layerId, images: [entry, ...entry.parts ?? []], mask: entry.mask }];
    case 'mask': return [{ layerId: entry.layerId, images: [], mask: entry }];
    case 'several': return entry.steps.flatMap(step => changesOf(step)!);
    default: return null;
  }
}

const wordsOf = ({ data }: ImageData): Uint32Array => new Uint32Array(data.buffer, data.byteOffset, data.length / 4);

function differ(a: ArrayLike<number>, b: ArrayLike<number>, width: number, { x, y, w, h }: PixelRect): boolean {
  for (let row = y; row < y + h; row++) {
    for (let i = row * width + x, end = i + w; i < end; i++) if (a[i] !== b[i]) return true;
  }
  return false;
}

// ── Masks ───────────────────────────────────────────────────

interface OtherTile {
  /** The part of the page it is, which it may reach beyond. */
  rect: PixelRect;
  before: MaskTile;
  after: MaskTile;
}

/** The tiles that two masks don't share. Without one, or with one that is off, everything shows. */
function* otherTiles({ before, after }: MaskChange): Generator<OtherTile, void> {
  const grid = before?.mask ?? after?.mask;
  if (!grid) return;
  const tilesOf = (layerMask: typeof before) => (layerMask?.enabled ? layerMask.mask.tiles : null), was = tilesOf(before), is = tilesOf(after);
  for (let i = 0; i < grid.tiles.length; i++) {
    const a = was?.[i] ?? 255, b = is?.[i] ?? 255;
    if (a !== b) yield { rect: { x: i % grid.cols * MASK_TILE, y: Math.floor(i / grid.cols) * MASK_TILE, w: MASK_TILE, h: MASK_TILE }, before: a, after: b };
  }
}

function* markMask(marks: Uint8Array, blocks: Blocks, layerId: string, mask: MaskChange, layers: readonly Layer[]): Generator<void, void> {
  for (const { rect, before, after } of otherTiles(mask)) {
    for (const _ of markWhere(marks, blocks, layers, layerId, rect, part => lessOrMoreShows(before, after, { ...part, x: part.x - rect.x, y: part.y - rect.y })));
    yield;
  }
}

/** Whether two tiles let through differently somewhere in there. */
function lessOrMoreShows(before: MaskTile, after: MaskTile, { x, y, w, h }: PixelRect): boolean {
  if (typeof before === 'number' && typeof after === 'number') return true;
  if (typeof before !== 'number' && typeof after !== 'number') return differ(before, after, MASK_TILE, { x, y, w, h });
  const [tile, level] = typeof before === 'number' ? [after as Uint8Array, before] : [before, after as number];
  for (let row = y; row < y + h; row++) {
    for (let i = row * MASK_TILE + x, end = i + w; i < end; i++) if (tile[i] !== level) return true;
  }
  return false;
}
