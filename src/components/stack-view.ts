import { CellPlan, FilterCells, PATCH } from '../engine/filter-cells.js';
import { filtersOver, fullReach, grown, isShown, itemOf, reachesOf, stackTree, widened, type StackItem } from '../engine/layer-tree.js';
import { MASK_TILE, type Mask } from '../engine/mask.js';
import { loopWork, prepareCells, renderStack, stackCost, type StackCost, type StackSource } from '../engine/stack-renderer.js';
import { goesWhole, liveSource, pixelLayersOf, readsLayers, ReducedCopies, type LiveContent, type LivePart } from '../engine/stack-source.js';
import { isPixelLayer, type Layer } from '../types.js';
import { intersectRect, joined, unionRect, type PixelRect } from '../utils/image-diff.js';

export interface StackViewHost {
  layers(): readonly Layer[];
  /** The document's size. */
  size(): { width: number; height: number };
  /** Changes with a layer's pixels, but for those that are live. */
  revision(id: string): string;
  /** Where they have changed since they had that revision; null if that isn't known. */
  editsSince(id: string, revision: string): PixelRect[] | null;
  /** What is live, as quickly as a preview has to be made, or exactly as it would be committed. */
  live(exact: boolean): LiveContent | null;
  /** A pointer is down, on the canvas or anywhere else, dragging a slider, say, or a key holds one. */
  held(): boolean;
  /** What is live is a stroke. */
  stroking(): boolean;
  /** The picture is better than the one shown last: draw it again. */
  changed(): void;
  /** Nothing is left to make of the full picture, which was behind. */
  onWhole(): void;
}

/** What a frame may take: millions of pixels drawn, or milliseconds in loops, or shares of both. */
const FRAME_DRAWN = 16;
const FRAME_LOOPS_MS = 24;
/** So many frames may a single change take that isn't part of a drag, and what the view still lacks after one: a moment's wait disturbs less than a picture that goes soft, or stays so for longer. */
const SINGLE_CHANGE_FRAMES = 4;
/** Least time a million pixels in loops are taken to need, whatever the clock says (some browsers' stands still). */
const MIN_LOOP_PACE = 8;
/** From how many million pixels in loops the time they took says how long more would take. */
const LEAST_TIMED = 0.06;
/** What a slice of the full picture may take: it starts small and grows while frames come in time. */
const FIRST_SLICE = 4;
const LEAST_SLICE = 1;
const LARGEST_SLICE = 8;
const SLICE_LOOPS_MS = 8;
const FRAME_IN_TIME_MS = 20;
const FRAME_LATE_MS = 34;
/** How soon after a pointer that was down it is tried again. */
const HELD_RETRY_MS = 100;
/** After so long without a change a slider that is held counts as let go of. */
const STILL_MS = 150;
/** How long the reduced picture is kept for another drag. */
const KEEP_REDUCED_MS = 2000;

/** The reduced copies of the layers are kept to so many millions of pixels, four bytes each. */
const MAX_COPIED = 16;

/** Side of the blocks a picture is kept up to date in, in its own pixels. */
const BLOCK = 256;
/** What a block holds: the picture, the picture but for the odd rounding, or something else. */
const FRESH = 0;
const ROUGH = 1;
const STALE = 2;
/** Changes larger than this, or more of them, are remembered by block. */
const MAX_REGION = 2 * BLOCK * 2 * BLOCK;
/** But those that a filter has made larger only from here on: the 950² of a dab under a Blur of 100 would become some 1200². */
const MAX_GROWN_REGION = 4 * BLOCK * 4 * BLOCK;
const MAX_REGIONS = 64;

const roundOut = (x0: number, y0: number, x1: number, y1: number): PixelRect => {
  const x = Math.floor(x0), y = Math.floor(y0);
  return { x, y, w: Math.ceil(x1) - x, h: Math.ceil(y1) - y };
};

/** A picture of the stack at some scale, and what of it is out of date. */
class KeptPicture {
  readonly width: number;
  readonly height: number;
  readonly ctx: CanvasRenderingContext2D;
  private _cols: number;
  private _blocks: Uint8Array;
  /** Changed regions in blocks that are up to date otherwise, in the picture's pixels. */
  private _regions: PixelRect[] = [];

  constructor(readonly canvas: HTMLCanvasElement, readonly scale: number) {
    this.width = canvas.width;
    this.height = canvas.height;
    this.ctx = canvas.getContext('2d')!;
    this._cols = Math.ceil(this.width / BLOCK);
    this._blocks = new Uint8Array(this._cols * Math.ceil(this.height / BLOCK)).fill(STALE);
  }

  /** `rect` of the document (null: all of it) in the picture's pixels, rounded out; null if none of it is on it. */
  private _here(rect: PixelRect | null): PixelRect | null {
    const all = { x: 0, y: 0, w: this.width, h: this.height };
    if (!rect) return all;
    const { x, y, w, h } = rect, { scale } = this;
    return intersectRect(all, roundOut(x * scale, y * scale, (x + w) * scale, (y + h) * scale));
  }

  private *_blocksIn({ x, y, w, h }: PixelRect): Generator<number> {
    for (let row = Math.floor(y / BLOCK); row * BLOCK < y + h; row++) {
      for (let col = Math.floor(x / BLOCK); col * BLOCK < x + w; col++) yield row * this._cols + col;
    }
  }

  private _block(i: number): PixelRect {
    const x = (i % this._cols) * BLOCK, y = Math.floor(i / this._cols) * BLOCK;
    return { x, y, w: Math.min(BLOCK, this.width - x), h: Math.min(BLOCK, this.height - y) };
  }

  private _atLeast(state: number, rect: PixelRect) {
    for (const i of this._blocksIn(rect)) if (this._blocks[i] < state) this._blocks[i] = state;
  }

  /** `rect` of the document has changed; null: all of it. `isGrown`: a filter carries the change that far. */
  mark(rect: PixelRect | null, isGrown = false) {
    const here = this._here(rect);
    if (!here) return;
    if (here.w * here.h > (isGrown ? MAX_GROWN_REGION : MAX_REGION) || this._regions.length >= MAX_REGIONS) this._atLeast(STALE, here);
    else if (![...this._blocksIn(here)].every(i => this._blocks[i] === STALE)) this._regions.push(here);
  }

  /** `rect` of the document is as good as right. */
  markRough(rect: PixelRect | null) {
    const here = this._here(rect);
    if (here) this._atLeast(ROUGH, here);
  }

  isFresh(within: PixelRect): boolean {
    const here = this._here(within);
    return !here || (!this._regions.some(r => intersectRect(r, here)) && ![...this._blocksIn(here)].some(i => this._blocks[i] === STALE));
  }

  /** Whether there is anything left for slices. */
  get isDone(): boolean { return !this._regions.length && this._blocks.every(state => state === FRESH); }

  /**
   * What has to be made for `within` (of the document) to be right, in the
   * picture's pixels: blocks, joined where they fill a tile, and regions.
   */
  due(within: PixelRect): PixelRect[] {
    const here = this._here(within);
    if (!here) return [];
    this._regions = this._regions.filter(region => {
      if (intersectRect(region, here)) return true;
      this._atLeast(STALE, region);
      return false;
    });
    const due: PixelRect[] = [], stale = new Set([...this._blocksIn(here)].filter(i => this._blocks[i] === STALE)), inTiles = new Set<number>();
    for (const i of stale) {
      if (inTiles.has(i)) continue;
      const row = Math.floor(i / this._cols), col = i % this._cols;
      const tile = [i, i + 1, i + this._cols, i + this._cols + 1];
      if (row % 2 === 0 && col % 2 === 0 && col + 1 < this._cols && tile.every(j => stale.has(j))) {
        for (const j of tile) inTiles.add(j);
        due.push(unionRect(this._block(i), this._block(tile[3])));
      } else {
        due.push(this._block(i));
      }
    }
    // One in blocks that have to be made as a whole, since something larger changed after it, is made with those.
    const regions = this._regions.filter(region => ![...this._blocksIn(region)].every(i => this._blocks[i] === STALE));
    // Those that touch, as the copies of a stroke or the two boxes of a shape do, are made as one where that is no more.
    return [...due, ...joined(regions)];
  }

  /** Remembers what `due` gave by block, to be made later. */
  putOff() {
    for (const region of this._regions) this._atLeast(STALE, region);
    this._regions = [];
  }

  /** The next block for a slice: the wrong ones first, and those within `first` before others. */
  next(first: PixelRect): PixelRect | null {
    this.putOff();
    const here = this._here(first);
    for (const state of [STALE, ROUGH]) {
      if (here) for (const i of this._blocksIn(here)) if (this._blocks[i] === state) return this._block(i);
      const i = this._blocks.indexOf(state);
      if (i >= 0) return this._block(i);
    }
    return null;
  }

  isRough(within: PixelRect): boolean {
    const here = this._here(within);
    return !!here && [...this._blocksIn(here)].some(i => this._blocks[i] === ROUGH);
  }

  /** Makes the picture again within `rect` of its own pixels. */
  make(rect: PixelRect, items: readonly StackItem[], source: StackSource, cells: FilterCells, base?: HTMLCanvasElement) {
    this.ctx.clearRect(rect.x, rect.y, rect.w, rect.h);
    renderStack(this.ctx, items, rect, source, { base, cells });
  }

  /** What `due` gave has been made. */
  dueIsMade(due: readonly PixelRect[]) {
    this._regions = [];
    for (const rect of due) this.isMade(rect);
  }

  /** The blocks that lie in `rect` whole have been made. */
  isMade(rect: PixelRect) {
    for (const i of this._blocksIn(rect)) {
      const block = this._block(i), part = intersectRect(block, rect)!;
      if (part.w === block.w && part.h === block.h) this._blocks[i] = FRESH;
    }
  }

  /** A rectangle of the picture, in document pixels. */
  onDocument({ x, y, w, h }: PixelRect): PixelRect {
    const { scale } = this;
    return { x: x / scale, y: y / scale, w: w / scale, h: h / scale };
  }

  dispose() {
    this.canvas.width = this.canvas.height = 0;
  }
}

/** The picture at a scale below 1, with what it is made of. */
class ReducedPicture {
  readonly copies: ReducedCopies;
  readonly picture: KeptPicture;
  /** What the far filters in it see. */
  readonly cells: FilterCells;
  /** The picture of the lowest `count` items, which aren't changing in this drag. */
  private _below: { count: number; picture: KeptPicture } | null = null;

  /** `standsIn`: it is shown in place of the full one. */
  constructor(width: number, height: number, scale: number, standsIn: boolean) {
    this.copies = new ReducedCopies(width, height, scale, standsIn);
    this.picture = this._blank();
    this.cells = new FilterCells(this.copies.page);
  }

  get scale() { return this.copies.scale; }

  private _blank(): KeptPicture {
    const canvas = document.createElement('canvas');
    canvas.width = this.copies.width;
    canvas.height = this.copies.height;
    return new KeptPicture(canvas, this.copies.scale);
  }

  /** Item `at` of the top level has changed what shows within `rect` of the document; null: anywhere. */
  mark(at: number, rect: PixelRect | null, isGrown = false) {
    this.picture.mark(rect, isGrown);
    if (this._below && at < this._below.count) this._below.picture.mark(rect, isGrown);
  }

  /** Makes what `within` (of the document) needs. `from`: only this item of the top level and those above it are changing in this drag. */
  make(within: PixelRect, items: readonly StackItem[], from: number | null) {
    const due = this.picture.due(within);
    if (!due.length) return;
    if (from !== null && from > 0 && from < items.length && this._below?.count !== from) {
      this.dropBelow();
      this._below = { count: from, picture: this._blank() };
    }
    const below = this._below, above = below ? items.slice(below.count) : items;
    if (below) {
      // As far around as filters above it look, whose cells are made a patch at a time, and out to whole ones of near ones.
      const { overBase } = reachesOf(above, this.scale), beside = fullReach(overBase) && fullReach(overBase) + PATCH + 4;
      const under = below.picture.due(widened(within, beside / this.scale)), lowest = items.slice(0, below.count);
      for (const rect of under) below.picture.make(rect, lowest, this.copies, this.cells);
      below.picture.dueIsMade(under);
    }
    for (const rect of due) this.picture.make(rect, above, this.copies, this.cells, below?.picture.canvas);
    this.picture.dueIsMade(due);
  }

  dropBelow() {
    this._below?.picture.dispose();
    this._below = null;
  }

  dispose() {
    this.dropBelow();
    this.picture.dispose();
    this.copies.dispose();
  }
}

/** What a layer was like when the picture was last looked over. Copied, since undo writes into the layers. */
interface Seen {
  shown: boolean;
  look: readonly unknown[];
  canvas: HTMLCanvasElement | null;
  revision: string;
  mask: Mask | null;
}

/** Something live that the picture holds. */
interface SeenLive {
  layer: string;
  key: string;
  /** Where it differs from the layer; null for anywhere. */
  region: readonly PixelRect[] | null;
  /** A stroke, which the reduced copies hold as well. */
  grows: boolean;
  cut: PixelRect | undefined;
}

const NOWHERE: PixelRect = { x: 0, y: 0, w: 0, h: 0 };

/** The item that goes by a matrix, with a key for that. */
const wholeOf = (live: LiveContent | null) => {
  if (!live?.whole) return null;
  const { id, matrix: { a, b, c, d, e, f } } = live.whole;
  return { id, key: [id, a, b, c, d, e, f].join() };
};

/** The rectangles in which two masks of one size differ, by tile. */
function maskChanges(a: Mask, b: Mask): PixelRect[] {
  const changes: PixelRect[] = [];
  a.tiles.forEach((tile, i) => {
    if (tile !== b.tiles[i]) changes.push({ x: (i % a.cols) * MASK_TILE, y: Math.floor(i / a.cols) * MASK_TILE, w: MASK_TILE, h: MASK_TILE });
  });
  return changes;
}

/**
 * The picture of a stack that takes more than laying one layer on the other
 * (`flatLayers`), kept so that a pan or zoom is one draw and a stroke redoes
 * what it touched. What is live is in it, in its layer's place.
 *
 * What is out of date is found by comparing the layers with what they were,
 * never reported. Where bringing it up to date takes longer than a frame, a
 * reduced picture made of reduced layers is shown, and the full one follows
 * bit by bit while nothing is held, or a slider is that rests: what it is set
 * to is looked at then, and a reduced picture can't show all of that.
 */
export class StackView {
  private _full: KeptPicture | null = null;
  /** What the far filters see in the full picture, whether there is room for that or not. */
  private _cells = new FilterCells({ width: 0, height: 0 });
  /** This document's full picture has no room in memory. */
  private _noRoom = false;
  private _reduced: ReducedPicture | null = null;
  /** A reduced picture as fine as the view, on its way to take the place of a coarser one. */
  private _finer: ReducedPicture | null = null;
  /** One for those who want the whole document small, while the others aren't up to date or take too long. */
  private _small: ReducedPicture | null = null;
  private _smallUsed = false;
  private _showsReduced = false;
  /** The full picture was shown last, right in all of the view. */
  private _showsFull = false;
  private _size = { width: 0, height: 0 };
  private _order = '';
  private _seen = new Map<string, Seen>();
  private _live = new Map<string, SeenLive>();
  /** The item that goes by a matrix, and that. */
  private _whole: { id: string; key: string } | null = null;
  private _content: LiveContent | null = null;
  /** The lowest item of the top level that has changed in this drag. */
  private _lowest: number | null = null;
  private _wasHeld = false;
  /** When something was last set by what is held, a slider or button beside the canvas; null: nothing has been. */
  private _setAt: number | null = null;
  /** Milliseconds a million pixels in loops took lately. */
  private _pace = MIN_LOOP_PACE;
  /** What the view showed last: device pixels to a document pixel, and which part. */
  private _view = { scale: 1, visible: NOWHERE };
  /** The picture shown last, and where that has changed since, in document pixels; null for anywhere. */
  private _shown: KeptPicture | null = null;
  private _changed: PixelRect[] | null = null;
  private _frame = 0;
  private _timer: ReturnType<typeof setTimeout> | null = null;
  private _slice = FIRST_SLICE;
  private _lastSlice = 0;
  /** When the reduced pictures that aren't shown go. */
  private _expiry: ReturnType<typeof setTimeout> | null = null;

  constructor(private _host: StackViewHost) {}

  /** Whether it keeps a picture. */
  get active(): boolean { return this._size.width > 0; }

  /** Whether this document's picture turned out to have no room, so that only a reduced one can be shown. */
  get cramped(): boolean { return this._noRoom; }

  /** Whether there is nothing left to make of the picture, as it was when it was last drawn. */
  get isWhole(): boolean { return this.active && (this._noRoom || this._full?.isDone === true); }

  // ── Showing it ────────────────────────────────────────────

  /**
   * Draws the picture on `ctx`, whose transform maps document pixels, `scale`
   * of its bitmap's to one, and shows `visible` of them.
   */
  draw(ctx: CanvasRenderingContext2D, scale: number, visible: PixelRect) {
    this.update(scale, visible);
    if (this._showsFull) ctx.drawImage(this._full!.canvas, 0, 0);
    else this._drawScaled(ctx, this._reduced!.picture);
  }

  /**
   * Brings up to date what `draw` will show, and says where that is another
   * than when this was last done, in document pixels; null: anywhere, as when
   * it is a finer picture, or a coarser one.
   */
  update(scale: number, visible: PixelRect): PixelRect[] | null {
    this._lookOver();
    this._view = { scale, visible };
    const held = this._isHeld;
    if (held && !this._wasHeld) {
      this._reduced?.dropBelow();
      this._finer?.dispose();
      this._finer = null;
    }
    this._wasHeld = held;
    const full = this._fullPicture();
    if (full && this._showsReduced && !held && this._share(full, visible) <= SINGLE_CHANGE_FRAMES) this._showsReduced = false;
    if (full && !this._showsReduced) {
      // A stroke is small, and must not have the picture go soft, but under a filter it may show in much of the view. The rest has a frame's time.
      const limit = this._showsFull && this._host.stroking() ? (this._isStrokeFiltered() ? SINGLE_CHANGE_FRAMES : Infinity) : held ? 1 : SINGLE_CHANGE_FRAMES;
      if (this._share(full, visible) <= limit) this._makeFull(full, visible);
      else this._showsReduced = true;
    }
    this._showsFull = full !== null && !this._showsReduced;
    const shown = this._showsFull ? full! : this._reducedPicture(visible, held);
    this._letReducedExpire();
    if (!held) this._lowest = null;
    this._scheduleSlice();
    const changed = this._shown === shown ? this._changed : null, reach = shown.scale < 1 ? 2 / shown.scale : 0;
    this._shown = shown;
    this._changed = [];
    return changed && changed.map(({ x, y, w, h }) => ({ x: x - reach, y: y - reach, w: w + 2 * reach, h: h + 2 * reach }));
  }

  /** Whether something is held that the picture has to keep up with. */
  private get _isHeld(): boolean { return this._host.held() && this._restsIn > 0; }

  /** In how many ms a slider that is held will have rested for long enough; never where nothing is set by what is held. */
  private get _restsIn(): number { return this._setAt === null ? Infinity : this._setAt + STILL_MS - performance.now(); }

  /** Whether a filter that looks around sees what is painted. */
  private _isStrokeFiltered(): boolean {
    const layers = this._host.layers();
    return [...this._live.values()].some(({ layer, grows }) => grows && filtersOver(layers, layer).length > 0);
  }

  /** Notes where what the pictures keep has changed, for the next `update` to say. */
  private _note(rects: readonly PixelRect[] | null) {
    if (!rects || !this._changed || this._changed.length + rects.length > MAX_REGIONS) this._changed = null;
    else this._changed.push(...rects);
  }

  private _fullPicture(): KeptPicture | null {
    if (this._full || this._noRoom) return this._full;
    const canvas = roomyCanvas(this._size.width, this._size.height);
    if (canvas) this._full = new KeptPicture(canvas, 1);
    else this._noRoom = true;
    return this._full;
  }

  /** The reduced picture to show, brought up to date. */
  private _reducedPicture(visible: PixelRect, held: boolean): KeptPicture {
    const coarsest = this._view.scale / 2;
    if (!this._reduced || (this._reduced.scale < coarsest && this._reduced.scale < 0.5)) {
      this._reduced?.dispose();
      this._reduced = this._newReduced(this._affordableScale(visible));
    } else if (held && !this._reduced.picture.isFresh(visible) && this._cost(visible, this._reduced.scale, this._reduced.cells) > 1) {
      // As fine as the view, for looking at; a drag that changes it needs one that is quick.
      const scale = this._affordableScale(visible);
      if (scale < this._reduced.scale) {
        this._reduced.dispose();
        this._reduced = this._newReduced(scale);
      }
    }
    this._makeReduced(this._reduced, visible, held ? this._lowest : null);
    return this._reduced.picture;
  }

  /** Lays a picture of any scale on the whole document. */
  private _drawScaled(ctx: CanvasRenderingContext2D, { canvas, scale }: KeptPicture) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, this._size.width, this._size.height);
    ctx.clip();
    ctx.drawImage(canvas, 0, 0, canvas.width / scale, canvas.height / scale);
    ctx.restore();
  }

  private _newReduced(scale: number, standsIn = true): ReducedPicture {
    const reduced = new ReducedPicture(this._size.width, this._size.height, scale, standsIn);
    reduced.copies.live = this._content;
    return reduced;
  }

  /** The finest scale at which a whole view can be made in a frame, and the layers' copies don't take too much memory, but never less than half the view's own. */
  private _affordableScale(visible: PixelRect): number {
    const { width, height } = this._size, copied = pixelLayersOf(stackTree(this._host.layers())).length * width * height / 1e6;
    let scale = 0.5;
    while ((this._cost(visible, scale) > 1 || copied * scale * scale > MAX_COPIED) && scale / 2 >= this._view.scale / 2) scale /= 2;
    return scale;
  }

  // ── What it costs ─────────────────────────────────────────

  private _frames({ drawn, looped }: StackCost): number {
    return drawn / FRAME_DRAWN + looped * this._pace / FRAME_LOOPS_MS;
  }

  /** Frames it takes to make `rect` of the document at a scale, with what there is of far filters' cells for that. */
  private _cost(rect: PixelRect, scale: number, cells: FilterCells | null = null): number {
    return this._frames(this._stackCost(stackTree(this._host.layers()), rect, scale, this._plan(scale, cells)));
  }

  /** For a question of what some rectangles would take. */
  private _plan(scale: number, cells: FilterCells | null): CellPlan<StackCost> {
    return new CellPlan({ width: this._size.width * scale, height: this._size.height * scale }, cells);
  }

  private _stackCost(items: readonly StackItem[], rect: PixelRect, scale: number, plan: CellPlan<StackCost>): StackCost {
    const { width, height } = this._size, read = scale === 1 && readsLayers(this._host.layers(), width, height);
    return stackCost(items, rect, scale, this._resampled(scale), read, plan);
  }

  /** How many images of a layer are resampled for a picture at a scale; undefined if that is nothing to speak of. */
  private _resampled(scale: number): ((layer: Layer) => number) | undefined {
    const live = this._content, whole = live?.whole && itemOf(this._host.layers(), live.whole.id);
    if (!live || (scale < 1 && whole && goesWhole(whole))) return undefined;
    const isResampled = (part: LivePart | undefined) => part?.matrix || (part?.offset && scale < 1);
    return layer => {
      const parts = live.of(layer);
      return (isResampled(parts?.pixels) ? 1 : 0) + (isResampled(parts?.mask) ? 1 : 0);
    };
  }

  /** Frames it takes to bring the full picture up to date within `visible`. */
  private _share(full: KeptPicture, visible: PixelRect): number {
    const items = stackTree(this._host.layers()), plan = this._plan(1, this._cells);
    return full.due(visible).reduce((sum, rect) => sum + this._frames(this._stackCost(items, rect, 1, plan)), 0);
  }

  /** Runs what draws pictures, and learns how long loops take here, but not from a few pixels, which take next to nothing by themselves. */
  private _timed(run: () => void) {
    const { ms, megapixels } = loopWork;
    run();
    const pixels = loopWork.megapixels - megapixels;
    if (pixels >= LEAST_TIMED) this._pace = Math.max(MIN_LOOP_PACE, (loopWork.ms - ms) / pixels);
  }

  private _makeFull(full: KeptPicture, within: PixelRect) {
    const due = full.due(within);
    if (!due.length) return;
    const items = stackTree(this._host.layers()), source = this._source();
    this._timed(() => { for (const rect of due) full.make(rect, items, source, this._cells); });
    full.dueIsMade(due);
  }

  private _makeReduced(reduced: ReducedPicture, within: PixelRect, from: number | null, layers = this._host.layers()) {
    this._timed(() => reduced.make(within, stackTree(layers), from));
  }

  private _source(): StackSource {
    return liveSource(this._size.width, this._size.height, this._content, this._host.layers());
  }

  // ── Finding what is out of date ───────────────────────────

  private _pictures(): ReducedPicture[] {
    return [this._reduced, this._finer, this._small].filter(picture => picture !== null);
  }

  /** Compares the layers, and what is live, with what they were, and marks what differs. */
  private _lookOver() {
    const layers = this._host.layers(), size = this._host.size();
    if (size.width !== this._size.width || size.height !== this._size.height) {
      this.free();
      this._size = { width: size.width, height: size.height };
      this._cells = new FilterCells(this._size);
    }
    const items = stackTree(layers);
    const live = this._content = this._host.live(false);
    for (const { copies } of this._pictures()) copies.live = live;

    let isSame = true;
    /** The place on the top level of the item a layer is, or is in, or is clipped to. */
    const placeOf = (id: string) => {
      let item = itemOf(layers, id);
      while (item?.parent || item?.base) item = item.parent ?? item.base!;
      return item ? items.indexOf(item) : 0;
    };
    /** What of a layer that shows has changed within `rects`; null: anything. `isLook`: how it is laid, not what is on it. */
    const mark = (id: string, rects: readonly PixelRect[] | null, isLook = false) => {
      if (rects?.length === 0) return;
      isSame = false;
      const at = placeOf(id);
      this._lowest = Math.min(this._lowest ?? Infinity, at);
      this._note(this._grown(id, rects));
      this._markIn(id, rects, 1, this._cells, (rect, isGrown) => this._full?.mark(rect, isGrown), isLook);
      for (const picture of this._pictures()) this._markIn(id, rects, picture.scale, picture.cells, (rect, isGrown) => picture.mark(at, rect, isGrown), isLook);
    };

    const order = layers.map(({ id, kind, parent, clipped }) => [id, kind, parent, !!clipped].join(' ')).join('\n');
    if (order !== this._order) {
      isSame = false;
      this._order = order;
      this._lowest = 0;
      this._note(null);
      this._full?.mark(null);
      this._cells.clear();
      for (const picture of this._pictures()) {
        picture.mark(0, null);
        picture.cells.clear();
      }
      const ids = new Set(layers.map(layer => layer.id));
      for (const { copies } of this._pictures()) copies.keepOnly(ids);
      for (const id of this._seen.keys()) if (!ids.has(id)) this._seen.delete(id);
    }

    // What a filter works on can be something else though the layers stand as they did, as when its group is passed through now.
    this._cells.keepFor(reachesOf(items, 1).inputs);
    for (const { cells, scale } of this._pictures()) cells.keepFor(reachesOf(items, scale).inputs);

    for (const layer of layers) {
      const { id } = layer, before = this._seen.get(id);
      const now: Seen = {
        shown: isShown(layers, id),
        look: [layer.visible, layer.opacity, layer.blendMode, layer.kind === 'adjustment' && layer.adjustment],
        canvas: isPixelLayer(layer) ? layer.canvas : null,
        revision: this._host.revision(id),
        mask: layer.mask?.enabled ? layer.mask.mask : null,
      };
      this._seen.set(id, now);
      if (!before) continue;
      if (now.canvas !== before.canvas || now.revision !== before.revision) {
        const edits = now.canvas === before.canvas ? this._host.editsSince(id, before.revision) : null;
        for (const { copies } of this._pictures()) copies.mark(id, edits);
        if (now.shown) mark(id, edits);
      }
      if (!now.shown && !before.shown) continue;
      if (now.look.some((value, i) => value !== before.look[i])) mark(id, null, now.mask === before.mask);
      else if (now.mask !== before.mask) mark(id, now.mask && before.mask ? maskChanges(before.mask, now.mask) : null);
    }

    const ended = new Map(this._live);
    const markCopies = (id: string, rects: readonly PixelRect[] | null) => {
      for (const { copies } of this._pictures()) copies.mark(id, rects);
    };
    for (const layer of layers) {
      const parts = live?.of(layer);
      for (const which of ['pixels', 'mask'] as const) {
        const part = parts?.[which], name = `${which} ${layer.id}`;
        if (!part) continue;
        const { key, cut } = part, before = this._live.get(name), fresh = part.fresh?.();
        ended.delete(name);
        const region = fresh && !part.relaid ? [...before?.region ?? [], ...fresh] : part.region;
        this._live.set(name, { layer: layer.id, key, region, grows: !!fresh, cut });
        if (which === 'pixels') {
          if (fresh) markCopies(layer.id, fresh);
          else if (cut && !before) markCopies(layer.id, [cut]);
        }
        // From where it was to where it is.
        const changed = fresh ?? (key === before?.key ? [] : region && before?.region !== null ? [...before?.region ?? [], ...region] : null);
        if (isShown(layers, layer.id)) mark(layer.id, changed);
      }
    }
    // Ended without a commit (`settle`): what it touched is as it was before.
    for (const [name, { layer, region, grows, cut }] of ended) {
      this._live.delete(name);
      if (!itemOf(layers, layer)) continue;
      if (name.startsWith('pixels')) markCopies(layer, grows ? region : cut ? [cut] : []);
      mark(layer, region);
    }

    const whole = wholeOf(live), before = this._whole;
    if (whole?.id !== before?.id || whole?.key !== before?.key) {
      this._whole = whole;
      for (const item of [before, whole]) if (item) mark(item.id, null);
    }
    if (!isSame) this._setAt = this._host.held() && !live ? performance.now() : null;
  }

  /**
   * Has something marked in one of the pictures that has changed on a layer
   * within `rects`: as far around as filters carry it, and on the way what
   * those that are kept their input see of it. (Its own see nothing of its look.)
   */
  private _markIn(
    id: string, rects: readonly PixelRect[] | null, scale: number, cells: FilterCells, mark: (rect: PixelRect | null, isGrown: boolean) => void, isLook = false,
  ) {
    const over = filtersOver(this._host.layers(), id, scale);
    for (const rect of rects ?? [null]) {
      let reached = rect;
      for (const { item, filter } of over) {
        if (filter.cells && !(isLook && item.base?.layer.id === id)) cells.mark(item.layer.id, reached && { x: reached.x * scale, y: reached.y * scale, w: reached.w * scale, h: reached.h * scale });
        reached &&= widened(reached, filter.reach / scale);
      }
      mark(reached, over.length > 0);
    }
  }

  /** Where a change of a layer shows in the picture that is shown. */
  private _grown(id: string, rects: readonly PixelRect[] | null): PixelRect[] | null {
    const layers = this._host.layers(), scale = this._shown?.scale ?? 1;
    return rects && rects.map(rect => grown(layers, id, rect, scale));
  }

  /**
   * What was live on a layer has just been committed as the picture shows it,
   * and its revision, or its mask, changed for that only. With `redo`, but for
   * these regions: a stroke's last dabs. With `key`, if that is what it showed;
   * `rough` then says that the commit may round it otherwise, so that it is
   * made again when there is time. Not called for what a commit changes
   * beside that: it is out of date like any change.
   *
   * A reduced picture is made again at once, from what is on the layer now;
   * but not if everything went along, `whole` as one image maybe: then it
   * stays as it is until the full one is there.
   */
  settle(layer: Layer, which: 'pixels' | 'mask', { redo = [], key, rough = false, whole = false }: {
    redo?: readonly PixelRect[]; key?: string; rough?: boolean; whole?: boolean;
  }) {
    const name = `${which} ${layer.id}`, was = this._live.get(name), seen = this._seen.get(layer.id);
    if (!was || !seen || (key !== undefined && was.key !== key)) return;
    this._live.delete(name);
    if (which === 'mask') seen.mask = layer.mask?.enabled ? layer.mask.mask : null;
    else {
      seen.revision = this._host.revision(layer.id);
      // (Moving layers has them change canvases.)
      if (isPixelLayer(layer)) seen.canvas = layer.canvas;
    }
    const { id } = layer, committed = key === undefined ? redo : was.region;
    if (seen.shown) {
      this._note(this._grown(id, redo));
      this._markIn(id, redo, 1, this._cells, (rect, isGrown) => this._full?.mark(rect, isGrown));
      if (rough) this._markIn(id, was.region, 1, this._cells, rect => this._full?.markRough(rect));
    }
    for (const picture of this._pictures()) {
      if (which === 'pixels') picture.copies.mark(id, committed);
      if (!seen.shown) continue;
      const isShown = (committed && !whole) || this._noRoom;
      if (isShown && picture.picture === this._shown) this._note(this._grown(id, committed));
      this._markIn(id, committed, picture.scale, picture.cells, (rect, isGrown) => { if (isShown) picture.mark(0, rect, isGrown); });
    }
  }

  /**
   * The same of several parts at once, `live` being what was committed: a
   * layer with its mask, or a group's, each of them as shown last or none.
   */
  settleAll(live: LiveContent, rough = false) {
    if (!this._isShowing(live)) return;
    for (const { layer, which, key } of this._partsOf(live)) this.settle(layer, which, { key, rough, whole: live.whole !== undefined });
    this._whole = null;
  }

  private _partsOf(live: LiveContent) {
    return this._host.layers().flatMap(layer => (['pixels', 'mask'] as const).flatMap(which => {
      const part = live.of(layer)?.[which];
      return part ? [{ layer, which, key: part.key }] : [];
    }));
  }

  /** Whether this is what was live as it was looked at last. */
  private _isShowing(live: LiveContent): boolean {
    return wholeOf(live)?.key === this._whole?.key && this._partsOf(live).every(({ layer, which, key }) => this._live.get(`${which} ${layer.id}`)?.key === key);
  }

  // ── The full picture, bit by bit ──────────────────────────

  private _scheduleSlice() {
    if (this._frame || this._timer !== null || !this._size.width) return;
    if (this._full?.isDone !== false) {
      this._lastSlice = 0;
      return;
    }
    this._frame = requestAnimationFrame(this._onFrame);
  }

  private _onFrame = (now: number) => {
    this._frame = 0;
    const full = this._full;
    if (!full) return;
    if (this._isHeld) {
      this._lastSlice = 0;
      this._timer = setTimeout(() => {
        this._timer = null;
        this._scheduleSlice();
      }, Math.min(HELD_RETRY_MS, this._restsIn));
      return;
    }
    this._lookOver();
    this._lowest = null;
    if (this._showsReduced && !this._lastSlice && this._share(full, this._view.visible) <= SINGLE_CHANGE_FRAMES) {
      this._host.changed();
      return;
    }
    const gap = now - this._lastSlice;
    if (!this._lastSlice) this._slice = FIRST_SLICE;
    else if (gap <= FRAME_IN_TIME_MS) this._slice = Math.min(LARGEST_SLICE, this._slice * 2);
    else if (gap > FRAME_LATE_MS) this._slice = Math.max(LEAST_SLICE, this._slice / 2);
    this._lastSlice = now;
    const { visible } = this._view, wasRough = !this._showsReduced && full.isRough(visible);
    this._timed(() => this._runSlice(full));
    if (full.isDone) this._host.onWhole();
    if (this._showsReduced && full.isFresh(visible)) {
      this._showsReduced = false;
      this._host.changed();
    } else if (wasRough && !full.isRough(visible)) {
      this._note(null);
      this._host.changed();
    }
    this._scheduleSlice();
  };

  private _runSlice(full: KeptPicture) {
    const items = stackTree(this._host.layers()), source = this._source(), { visible } = this._view;
    let drawn = 0, looped = 0;
    /** Whether there is time left for something that costs this; the first thing always goes. */
    const fits = (cost: StackCost) => {
      const ms = cost.looped * this._pace;
      if (drawn + looped > 0 && (drawn + cost.drawn > this._slice || looped + ms > SLICE_LOOPS_MS)) return false;
      drawn += cost.drawn;
      looped += ms;
      return true;
    };
    const makeBlocks = (picture: KeptPicture, source: StackSource, cells: FilterCells, done: () => boolean) => {
      while (!done()) {
        const block = picture.next(visible);
        if (!block) return true;
        const plan = this._plan(picture.scale, cells), cost = this._stackCost(items, picture.onDocument(block), picture.scale, plan), { first } = plan;
        // What a far filter needs around the block, patch by patch before that: all of it at once would hold up the frame.
        if (first) {
          if (!fits(first.note)) return false;
          prepareCells(items, source, cells, first.box);
          continue;
        }
        if (!fits(cost)) return false;
        picture.make(block, items, source, cells);
        picture.isMade(block);
      }
      return true;
    };
    const finer = this._finerPicture();
    if (finer) {
      // A reduced copy of a layer costs what drawing it with resampling does.
      const cost = { drawn: 3 * finer.copies.width * finer.copies.height / 1e6, looped: 0 }, layers = pixelLayersOf(items);
      for (let layer; (layer = finer.copies.lacking(layers)); ) {
        if (!fits(cost)) return;
        finer.copies.prepare(layer);
      }
      if (!makeBlocks(finer.picture, finer.copies, finer.cells, () => finer.picture.isFresh(visible))) return;
      this._reduced!.dispose();
      this._reduced = finer;
      this._finer = null;
      this._host.changed();
    }
    makeBlocks(full, source, this._cells, () => false);
  }

  /** The reduced picture to make before the full one, as the one shown is coarser than the view; null if none is. */
  private _finerPicture(): ReducedPicture | null {
    if (!this._showsReduced || !this._reduced) return null;
    let scale = this._reduced.scale;
    while (scale < this._view.scale) scale *= 2;
    if (scale === this._reduced.scale || scale > 0.5) return null;
    if (this._finer?.scale !== scale) {
      this._finer?.dispose();
      this._finer = this._newReduced(scale);
    }
    return this._finer;
  }

  /** Has the reduced pictures that aren't shown go after a while without use. */
  private _letReducedExpire() {
    if (this._showsFull) {
      this._finer?.dispose();
      this._finer = null;
    }
    if (this._expiry !== null || (!this._small && (!this._reduced || !this._showsFull))) return;
    this._expiry = setTimeout(() => {
      this._expiry = null;
      if (this._showsFull) {
        this._reduced?.dispose();
        this._reduced = null;
      }
      if (!this._smallUsed) {
        this._small?.dispose();
        this._small = null;
      }
      this._smallUsed = false;
      this._letReducedExpire();
    }, KEEP_REDUCED_MS);
  }

  // ── For others ────────────────────────────────────────────

  /** Whether the full picture is there within `rect` as it should be. */
  isMade(rect: PixelRect): boolean {
    this._lookOver();
    return !!this._full?.isFresh(rect) && !this._full.isRough(rect);
  }

  /** Draws `rect` of the full picture with its corner at the origin of `ctx`; false, and nothing is drawn, if it isn't there as it should be. */
  drawMade(ctx: CanvasRenderingContext2D, rect: PixelRect): boolean {
    if (!this.isMade(rect)) return false;
    const { x, y, w, h } = rect;
    ctx.drawImage(this._full!.canvas, x, y, w, h, 0, 0, w, h);
    return true;
  }

  /** Draws the whole picture, with what is live, at the document's own size on `ctx`, whose transform maps document pixels. */
  drawWhole(ctx: CanvasRenderingContext2D) {
    this._lookOver();
    const page = { x: 0, y: 0, ...this._size }, w = page.width, h = page.height;
    // A transform may just be shown by a preview that is quick to make: that isn't what it will be.
    const live = this._full && this._host.live(true);
    if (!this._full || (live && !this._isShowing(live))) {
      this.drawPart(ctx, { x: 0, y: 0, w, h });
      return;
    }
    this._makeFull(this._full, { x: 0, y: 0, w, h });
    ctx.drawImage(this._full.canvas, 0, 0);
  }

  /**
   * The same within `rect` of the document, or of a stack made of some of the
   * layers, or without what is live, bringing nothing up to date but what far
   * filters see. That is kept with the picture, if this is a part of that;
   * else in `cells`, which are for who draws part after part of the same.
   */
  drawPart(ctx: CanvasRenderingContext2D, rect: PixelRect, layers = this._host.layers(), live = this._host.live(true), cells?: FilterCells) {
    const { width, height } = this._host.size();
    renderStack(ctx, stackTree(layers), rect, liveSource(width, height, live, layers), { cells: this._cellsFor(layers, live) ?? cells });
  }

  /** The full picture's cells, if it is of just these layers with this on them: a few pixels under a wide filter needn't have all of its input made. */
  private _cellsFor(layers: readonly Layer[], live: LiveContent | null): FilterCells | undefined {
    if (layers !== this._host.layers() || !reachesOf(stackTree(layers), 1).inputs.size) return undefined;
    this._lookOver();
    return (live ? this._isShowing(live) : !this._content) ? this._cells : undefined;
  }

  /**
   * Draws the whole picture reduced to `width` × `height`: from what there is,
   * if that is up to date, else made of reduced copies. Of some of the layers
   * if they are given, which aren't kept.
   */
  drawReduced(ctx: CanvasRenderingContext2D, width: number, height: number, layers?: readonly Layer[]) {
    this._lookOver();
    const { width: w, height: h } = this._size, page = { x: 0, y: 0, w, h };
    ctx.save();
    ctx.scale(width / w, height / h);
    ctx.imageSmoothingQuality = 'medium';
    try {
      if (!layers && this._full?.isFresh(page)) {
        ctx.drawImage(this._full.canvas, 0, 0);
      } else {
        let scale = 0.5;
        while (scale / 2 >= Math.max(width / w, height / h)) scale /= 2;
        if (layers) {
          const reduced = this._newReduced(scale, false);
          this._makeReduced(reduced, page, null, layers);
          this._drawScaled(ctx, reduced.picture);
          reduced.dispose();
        } else {
          let reduced = this._reduced;
          if (!reduced || this._isGrainy || this._cost(page, reduced.scale, reduced.cells) > 1) {
            if (this._small?.scale !== scale) {
              this._small?.dispose();
              this._small = this._newReduced(scale, false);
            }
            reduced = this._small;
            this._smallUsed = true;
          }
          this._makeReduced(reduced, page, null);
          this._drawScaled(ctx, reduced.picture);
          this._letReducedExpire();
        }
      }
    } finally {
      ctx.restore();
    }
  }

  /** Whether there is noise in the picture, of which one that stands in for the full one has more than a small one. */
  private get _isGrainy(): boolean {
    return this._host.layers().some(layer => layer.kind === 'adjustment' && layer.visible && layer.adjustment.type === 'noise');
  }

  /** Lets go of all it keeps; it is made anew when it is drawn again. */
  free() {
    for (const picture of [this._full, ...this._pictures()]) picture?.dispose();
    this._full = this._reduced = this._finer = this._small = null;
    this._noRoom = this._showsReduced = this._showsFull = this._wasHeld = false;
    this._size = { width: 0, height: 0 };
    this._cells = new FilterCells(this._size);
    this._order = '';
    this._shown = this._changed = null;
    this._whole = null;
    this._seen.clear();
    this._live.clear();
    this._content = null;
    this._lowest = this._setAt = null;
    this._lastSlice = 0;
    if (this._frame) cancelAnimationFrame(this._frame);
    if (this._timer !== null) clearTimeout(this._timer);
    if (this._expiry !== null) clearTimeout(this._expiry);
    this._frame = 0;
    this._timer = this._expiry = null;
  }
}

/** A canvas of this size that is known to hold pixels, or null. Its own are never read, which would take it off the GPU. */
function roomyCanvas(width: number, height: number): HTMLCanvasElement | null {
  const canvas = document.createElement('canvas'), probe = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  probe.width = probe.height = 1;
  let holds = false;
  try {
    const ctx = canvas.getContext('2d'), read = probe.getContext('2d', { willReadFrequently: true });
    if (ctx && read) {
      ctx.fillStyle = '#000000';
      ctx.fillRect(width - 1, height - 1, 1, 1);
      read.drawImage(canvas, width - 1, height - 1, 1, 1, 0, 0, 1, 1);
      holds = read.getImageData(0, 0, 1, 1).data[3] === 255;
      ctx.clearRect(width - 1, height - 1, 1, 1);
    }
  } catch {
    // Out of memory: as good as none.
  }
  if (holds) return canvas;
  canvas.width = canvas.height = 0;
  return null;
}
