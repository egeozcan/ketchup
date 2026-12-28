// src/engine/filter-cells.ts
//
// What the far-reaching filters of a stack see, kept averaged (`Filter.cells`).
// To make 384 pixels around each tile anew, as a Blur of 100 needs them, would
// take many times as long as the tile; the means of cells are made once, and
// after that only where something has changed. Each filter has a grid of its
// own, from the corner of the page on.

import type { Cells, Filter } from './adjustments.js';
import { cellAt, cellsIn, pixelsOf } from './blur.js';
import { widened, type FilterInput } from './layer-tree.js';
import { intersectRect, unionRect, type PixelRect } from '../utils/image-diff.js';

/** The sides of a picture in its pixels, of which the last may stand for less than a whole. */
interface Page {
  width: number;
  height: number;
}

type CellsOf = NonNullable<Filter['cells']>;

/** Cells are made in patches of at most so many pixels a side: more in one go would hold up a frame. */
export const PATCH = 256;

const roundOut = ({ x, y, w, h }: PixelRect): PixelRect => {
  const left = Math.floor(x), top = Math.floor(y);
  return { x: left, y: top, w: Math.ceil(x + w) - left, h: Math.ceil(y + h) - top };
};

/** Which cells of a grid are out of date: a box of them for each patch. */
class StaleCells {
  readonly side: number;
  readonly all: PixelRect;
  /** How many cells a patch has a side, and how many patches lie beside each other. */
  private _patch: number;
  private _across: number;
  private _boxes: (PixelRect | null)[];

  constructor(side: number, private _page: Page) {
    this.side = side;
    this.all = { x: 0, y: 0, w: cellAt(Math.ceil(_page.width) - 1, side) + 1, h: cellAt(Math.ceil(_page.height) - 1, side) + 1 };
    this._patch = Math.max(1, Math.floor(PATCH / side));
    this._across = Math.ceil(this.all.w / this._patch);
    this._boxes = new Array(this._across * Math.ceil(this.all.h / this._patch)).fill(null);
    this._add(this.all);
  }

  copy(): StaleCells {
    const copy = new StaleCells(this.side, this._page);
    copy._boxes = [...this._boxes];
    return copy;
  }

  private *_patchesIn({ x, y, w, h }: PixelRect): Generator<number> {
    const { _patch: patch, _across: across } = this;
    for (let row = Math.floor(y / patch); row * patch < y + h; row++) {
      for (let col = Math.floor(x / patch); col * patch < x + w; col++) yield row * across + col;
    }
  }

  private _add(cells: PixelRect) {
    const { _patch: patch, _across: across } = this;
    for (const i of this._patchesIn(cells)) {
      const part = intersectRect(cells, { x: i % across * patch, y: Math.floor(i / across) * patch, w: patch, h: patch })!, box = this._boxes[i];
      this._boxes[i] = box ? unionRect(box, part) : part;
    }
  }

  /** Something has changed within `rect` of the picture; null: anywhere. */
  mark(rect: PixelRect | null) {
    const here = rect && intersectRect(roundOut(rect), { x: 0, y: 0, w: Math.ceil(this._page.width), h: Math.ceil(this._page.height) });
    if (!rect) this._add(this.all);
    else if (here) this._add(cellsIn(here, this.side));
  }

  /** The boxes of stale cells, one for each patch, of which `rect` of the picture needs any, with so many `around` it; they count as made as they are given. */
  *due(rect: PixelRect, around: number): Generator<PixelRect> {
    const needed = intersectRect(widened(cellsIn(rect, this.side), around), this.all)!;
    for (const i of this._patchesIn(needed)) {
      const box = this._boxes[i];
      if (!box || !intersectRect(box, needed)) continue;
      this._boxes[i] = null;
      yield box;
    }
  }

  /** The pixels of some cells, as far as there is a picture. */
  pixels(box: PixelRect): PixelRect {
    return intersectRect(pixelsOf(box, this.side), { x: 0, y: 0, w: Math.ceil(this._page.width), h: Math.ceil(this._page.height) })!;
  }
}

/**
 * Kept cells of the filters of one picture of a stack, by the filters' ids.
 * Whoever keeps them while the stack changes has to say so (`keepFor`, `mark`).
 */
export class FilterCells {
  private _grids = new Map<string, { stale: StaleCells; cells: Cells }>();
  private _keptFor: ReadonlyMap<string, FilterInput> | null = null;

  constructor(readonly page: Page) {}

  /** Drops what is there of filters that aren't among these, or that work on something else than when this was last asked. */
  keepFor(inputs: ReadonlyMap<string, FilterInput>) {
    if (inputs === this._keptFor) return;
    for (const id of this._grids.keys()) if (!inputs.has(id) || inputs.get(id)!.key !== this._keptFor?.get(id)?.key) this._grids.delete(id);
    this._keptFor = inputs;
  }

  clear() {
    this._grids.clear();
  }

  /** What a filter sees has changed within `rect` of the picture; null: anywhere. */
  mark(id: string, rect: PixelRect | null) {
    this._grids.get(id)?.stale.mark(rect);
  }

  /** What there is of a filter's cells; undefined if that is nothing. */
  staleOf(id: string, { side }: CellsOf): StaleCells | undefined {
    const stale = this._grids.get(id)?.stale;
    return stale?.side === side ? stale : undefined;
  }

  /**
   * The cells of a filter, those right that `rect` of the picture needs: `make`
   * writes what is stale of them, `box` by box, from `pixels` of its input.
   */
  take(id: string, of: CellsOf, rect: PixelRect, make: (pixels: PixelRect, cells: Cells, box: PixelRect) => void): Cells {
    const { stale, cells } = this._gridOf(id, of);
    for (const box of stale.due(rect, of.around)) this._make(stale, cells, box, make);
    return cells;
  }

  /** Makes some of a filter's cells by themselves, as `CellPlan.first` names them. */
  prepare({ id, of, box }: CellBox, make: (pixels: PixelRect, cells: Cells, box: PixelRect) => void) {
    const { stale, cells } = this._gridOf(id, of);
    for (const due of stale.due(stale.pixels(box), 0)) this._make(stale, cells, due, make);
  }

  private _gridOf(id: string, { side }: CellsOf) {
    let grid = this._grids.get(id);
    if (grid?.stale.side !== side) {
      const stale = new StaleCells(side, this.page);
      this._grids.set(id, grid = { stale, cells: { side, ...stale.all, data: new Uint16Array(stale.all.w * stale.all.h * 4) } });
    }
    return grid;
  }

  private _make(stale: StaleCells, cells: Cells, box: PixelRect, make: (pixels: PixelRect, cells: Cells, box: PixelRect) => void) {
    try {
      make(stale.pixels(box), cells, box);
    } catch (err) {
      // (Without the memory for it, say: they are as stale as before.)
      stale.mark(stale.pixels(box));
      throw err;
    }
  }
}

/** Cells of a filter that have to be made: `box` of them. */
export interface CellBox {
  id: string;
  of: CellsOf;
  box: PixelRect;
}

/** Which cells would be made for some rectangles of a picture, each once, without making them. */
export class CellPlan<T = unknown> {
  private _stale = new Map<string, StaleCells>();
  /** What has to be made before all else, as nothing it needs is lacking, and what `note` said of it. */
  first: { box: CellBox; note: T } | null = null;

  /** `cells`: what is kept of them; without, all have to be made. */
  constructor(readonly page: Page, private _cells: FilterCells | null) {}

  /** Those that `rect` needs and that haven't been asked for yet: which cells, and their pixels. */
  *lacking(id: string, of: CellsOf, rect: PixelRect): Generator<{ box: PixelRect; pixels: PixelRect }> {
    let stale = this._stale.get(id);
    if (!stale) this._stale.set(id, stale = this._cells?.staleOf(id, of)?.copy() ?? new StaleCells(of.side, this.page));
    for (const box of stale.due(rect, of.around)) yield { box, pixels: stale.pixels(box) };
  }

  note(box: CellBox, note: T) {
    this.first ??= { box, note };
  }
}
