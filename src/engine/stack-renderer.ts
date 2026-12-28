// src/engine/stack-renderer.ts
//
// What a stack of layers looks like. The picture is made on nothing and laid on
// its background afterwards (paper white, the checkerboard, none), which so
// never takes part in a blend. Colours are sRGB bytes. Bottom to top, with
// `w` a layer's opacity and `m` what its mask lets through:
//
//   an adjustment        changes the colours of what is there, by w·m; alpha stays
//   a filter             likewise, or puts what it makes of that in its place,
//                        alpha too, or with a mode lays it over (`Filter.edges`)
//   a passed-through     is as if its layers stood there themselves; with w·m
//   group                below 1, the mix of the picture without them and with
//   anything else        is made on its own first, masked, takes on what is
//                        clipped to it (whose colours change its own, never its
//                        alpha), and is laid down with its mode and w
//
// What is clipped is made likewise, with the filters that are for it alone on
// it, before it is laid on its base.
//
// It is made in tiles on a few scratch canvases, so what that takes doesn't
// grow with the document. A filter that looks around a pixel gets what it needs
// in one of two ways. For a near one everything is made on a larger rectangle
// than the tile, by as much as such filters reach one after the other
// (`Reaches.margin`): what is wrong along its rim after one of them moves
// inwards by the reach of the next, and never as far as the tile. For a far one
// its input is there already, averaged (`FilterCells`).

import { blendModeToCompositeOp, type BlendMode, type GroupBlendMode } from './types.js';
import { compileAdjustment, filterOf, workOf, type Adjustment, type Cells, type Filter, type Pixels } from './adjustments.js';
import { blendKeepingAlpha, blendOver, mixInto } from './blend-math.js';
import { average } from './blur.js';
import { FilterCells, type CellBox, type CellPlan } from './filter-cells.js';
import { MASK_TILE, type Mask } from './mask.js';
import { passesThrough, reachesOf, shows, widened, type Reaches, type StackItem } from './layer-tree.js';
import { sourceUnder, type Affine } from '../transform/transform-math.js';
import { intersectRect, type PixelRect } from '../utils/image-diff.js';
import type { AdjustmentLayer, Layer, PixelLayer } from '../types.js';

/** An image and where on the picture its corner lies, or with `matrix` where that puts its pixels. */
export interface Picture {
  image: HTMLCanvasElement;
  x: number;
  y: number;
  matrix?: Affine;
  /** All there is to see on the image, in its own pixels, where that is known: with `matrix` the edge of this is the picture's. */
  box?: PixelRect;
  /** The image is a layer's own canvas, to be read rather than drawn (`partOfLayer`). */
  read?: boolean;
  /** Lets go of the image, if it was made for this one use. */
  done?(): void;
}

/** Where a picture's parts come from. Rectangles are of whole pixels of the picture, and within it. */
export interface StackSource {
  /** The picture's size: the document's, or that of a reduced one. */
  readonly width: number;
  readonly height: number;
  /** The document's size in its pixels: the last of a reduced one may hold less than a whole. */
  readonly page: { width: number; height: number };
  /** How many of its pixels there are to one of the document's, along a side: 1, or less for a reduced one. */
  readonly scale: number;
  /** A reduced one is shown in place of the full one for a while: grain is as strong as there, where nothing averages it on its way to the screen, and not as the mean of its pixels would be. */
  readonly standsIn?: boolean;
  /** A layer's pixels, at least those within `rect`. */
  pixels(layer: PixelLayer, rect: PixelRect): Picture;
  /** What a layer's mask lets through within `rect`, as an image's alpha, or as a number where it is the same all over. */
  coverage(layer: Layer, rect: PixelRect): 0 | 255 | Picture;
  /** An item with its mask and all that is in it as one image, if it is shown that way; null if it is made of its parts. */
  whole?(item: StackItem): Picture | null;
}

/** Side of the tiles a picture is made in. */
export const STACK_TILE = 512;

// ── Scratch canvases ────────────────────────────────────────

export interface Surface {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
}

/**
 * Sides of the scratch canvases, for a mask's tile (a dab, or a block of the
 * kept picture), for one of the picture's and for that with 128 pixels around
 * it (`Reaches.margin`): whatever is drawn on one, a
 * canvas is cleared and copied whole, which for a small rectangle on a large
 * one takes longer than the drawing. One pixel more than what they are for:
 * Chromium rounds a canvas that is drawn whole otherwise than a part of one.
 */
const SURFACE_SIDES = [MASK_TILE + 1, STACK_TILE + 1, 1.5 * STACK_TILE + 1];
/** How many of each kind and side are kept for next time: a quarter of a megabyte each, one or two. */
const KEPT_SURFACES = 6;
const spare = { drawn: SURFACE_SIDES.map((): Surface[] => []), read: SURFACE_SIDES.map((): Surface[] => []) };
/** Where one goes back to. */
const poolOf = new WeakMap<Surface, Surface[]>();

/**
 * A blank canvas with room for a tile or part of one, to be handed back with
 * `giveSurface`; a RangeError without memory for one. `read` is for one whose pixels are read back: reading any
 * other would have the browser move it off the GPU. One that is larger than
 * there are any kept is made for this one use.
 */
export function takeSurface({ w, h }: { w: number; h: number }, kind: 'drawn' | 'read' = 'drawn'): Surface {
  const size = SURFACE_SIDES.findIndex(side => w < side && h < side), side = SURFACE_SIDES[size] ?? Math.max(w, h) + 1, pool = spare[kind][size];
  const kept = pool?.pop();
  if (kept) {
    kept.ctx.clearRect(0, 0, side, side);
    return kept;
  }
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = side;
  const ctx = canvas.getContext('2d', { willReadFrequently: kind === 'read' });
  if (!ctx) throw new RangeError('There is no room for a scratch canvas');
  const surface = { canvas, ctx };
  if (pool) poolOf.set(surface, pool);
  return surface;
}

export function giveSurface(surface: Surface) {
  const pool = poolOf.get(surface);
  if (pool && pool.length < KEPT_SURFACES) pool.push(surface);
  else surface.canvas.width = surface.canvas.height = 0;
}

/**
 * How wide the tiles of a picture are. A layer small enough to fit in one
 * would be drawn whole for all of the picture, and rounded otherwise than for
 * a part of it (`SURFACE_SIDES`).
 */
const tileWidth = ({ width, height }: { width: number; height: number }) => (
  width <= STACK_TILE && height <= STACK_TILE ? Math.ceil(width / 2) : STACK_TILE);

/** `rect` cut along a grid of tiles, `width` wide and `height` high. */
export function* tilesOf(rect: PixelRect, width: number, height = STACK_TILE): Generator<PixelRect> {
  for (let row = Math.floor(rect.y / height); row * height < rect.y + rect.h; row++) {
    for (let col = Math.floor(rect.x / width); col * width < rect.x + rect.w; col++) {
      yield intersectRect(rect, { x: col * width, y: row * height, w: width, h: height })!;
    }
  }
}

// ── What goes pixel by pixel ────────────────────────────────

/** Work done in loops over pixels rather than by the canvas, ever: how many millions of them, and how long that took. */
export const loopWork = { megapixels: 0, ms: 0 };

/** Runs a loop over `pixels` pixels, with the reading and writing back that go with it, which wait for all that is still to be drawn. */
export function inLoops<T>(pixels: number, run: () => T): T {
  const start = performance.now();
  try {
    return run();
  } finally {
    loopWork.megapixels += pixels / 1e6;
    loopWork.ms += performance.now() - start;
  }
}

/**
 * `rect` of a layer's canvas, no larger than a tile, by its pixels. A canvas
 * that is read, as a layer's is for history and for every save, isn't kept on
 * the GPU, and to draw a part of it there the browser copies all of it, again
 * for each part once the layers are more than it holds on to (`readsLayers`).
 */
export function partOfLayer(canvas: HTMLCanvasElement, rect: PixelRect): Picture {
  const { x, y, w, h } = rect, part = takeSurface(rect);
  part.ctx.putImageData(canvas.getContext('2d')!.getImageData(x, y, w, h), 0, 0);
  return { image: part.canvas, x, y, done: () => giveSurface(part) };
}

/** Draws what lies within `rect` of the picture on a tile whose corner is there. */
export function drawPicture(
  ctx: CanvasRenderingContext2D, { image, x, y, matrix, box, read }: Picture, rect: PixelRect,
  op: GlobalCompositeOperation = 'source-over', alpha = 1,
) {
  ctx.save();
  ctx.globalCompositeOperation = op;
  ctx.globalAlpha = alpha;
  if (matrix) {
    // All of it, if any comes to lie here: on the GPU a part of an image is drawn a little otherwise than the whole of it.
    const all = box ?? { x: 0, y: 0, w: image.width, h: image.height }, from = sourceUnder(matrix, rect);
    if (from && intersectRect(from, all)) {
      const { x, y, w, h } = all;
      ctx.translate(-rect.x, -rect.y);
      ctx.transform(matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f);
      ctx.drawImage(image, x, y, w, h, x, y, w, h);
    } else if (op === 'destination-in') {
      ctx.clearRect(0, 0, rect.w, rect.h);
    }
  } else if (Number.isInteger(x) && Number.isInteger(y)) {
    const part = intersectRect(rect, { x, y, w: image.width, h: image.height });
    if (part) {
      const { w, h } = part, at = { x: part.x - x, y: part.y - y, w, h }, from: Picture = read ? partOfLayer(image, at) : { image, x: 0, y: 0 };
      ctx.drawImage(from.image, at.x - from.x, at.y - from.y, w, h, part.x - rect.x, part.y - rect.y, w, h);
      from.done?.();
    }
    // Nothing of it is here, and that is what this keeps.
    else if (op === 'destination-in') ctx.clearRect(0, 0, rect.w, rect.h);
  } else {
    ctx.drawImage(image, x - rect.x, y - rect.y);
  }
  ctx.restore();
}

/**
 * Draws a layer by a matrix on a canvas of its size, wherever `rect` reaches
 * into a tile, on the same kind of canvas and with the very calls that a stack
 * is made with: scaled or turned, an image is drawn a little otherwise on the
 * GPU than off it, and from place to place.
 */
export function drawInTiles(ctx: CanvasRenderingContext2D, picture: Picture, rect: PixelRect) {
  const { width, height } = ctx.canvas;
  for (const tile of tilesOf({ x: 0, y: 0, w: width, h: height }, tileWidth(ctx.canvas))) {
    if (!intersectRect(tile, rect)) continue;
    const { x, y, w, h } = tile, made = takeSurface(tile);
    drawPicture(made.ctx, picture, tile);
    ctx.drawImage(made.canvas, 0, 0, w, h, x, y, w, h);
    giveSurface(made);
  }
}

/** The pixels of a picture within `rect`, by way of a canvas that is there to be read. */
export function readPixels(from: Picture, rect: PixelRect): ImageData {
  const via = takeSurface(rect, 'read');
  drawPicture(via.ctx, from, rect);
  const pixels = via.ctx.getImageData(0, 0, rect.w, rect.h);
  giveSurface(via);
  return pixels;
}

// ── Masks ───────────────────────────────────────────────────

/** What all of a mask's tiles that `rect`, which is on the document, touches are; null if they differ or hold more than one number. */
export function uniformWithin(mask: Mask, rect: PixelRect): 0 | 255 | null {
  let all: 0 | 255 | null = null;
  for (let row = Math.floor(rect.y / MASK_TILE); row * MASK_TILE < rect.y + rect.h; row++) {
    for (let col = Math.floor(rect.x / MASK_TILE); col * MASK_TILE < rect.x + rect.w; col++) {
      const tile = mask.tiles[row * mask.cols + col];
      if (typeof tile !== 'number' || (all !== null && all !== tile)) return null;
      all = tile;
    }
  }
  return all;
}

/** What a mask lets through within `rect`, for `StackSource.coverage`. */
export function maskCoverage(mask: Mask, rect: PixelRect): 0 | 255 | Picture {
  return uniformWithin(mask, rect) ?? coveragePicture(mask.read(rect.x, rect.y, rect.w, rect.h), rect);
}

/** Coverage of `rect`, row by row, as an image: white, so that laid on black it is the mask in grey. */
export function coveragePicture(coverage: Uint8Array, { x, y, w, h }: PixelRect): Picture {
  return inLoops(w * h, () => {
    const image = new ImageData(w, h), surface = takeSurface({ w, h }, 'read');
    const pixels = new Uint32Array(image.data.buffer);
    // (Alpha is the highest byte, as everywhere this runs.)
    for (let i = 0; i < coverage.length; i++) pixels[i] = (coverage[i] << 24) | 0xffffff;
    surface.ctx.putImageData(image, 0, 0);
    return { image: surface.canvas, x, y, done: () => giveSurface(surface) };
  });
}

// ── The picture ─────────────────────────────────────────────

/** (One that is passed through but has to be made on its own is laid in Normal.) */
const layingMode = (mode: GroupBlendMode): BlendMode => (mode === 'pass-through' ? 'normal' : mode);

/** What a picture is made of. */
interface Making {
  source: StackSource;
  reaches: Reaches;
  cells: FilterCells;
  /** A picture of what lies under all of it. */
  base?: HTMLCanvasElement;
}

/** `rect` of a picture with what filters need around it, out to whole cells of the near ones, and as far as there is a picture. */
const withMargin = (rect: PixelRect, by: number, { width, height }: { width: number; height: number }): PixelRect => {
  if (!by) return rect;
  const x = 4 * Math.floor((rect.x - by) / 4), y = 4 * Math.floor((rect.y - by) / 4);
  const w = 4 * Math.ceil((rect.x + rect.w + by) / 4) - x, h = 4 * Math.ceil((rect.y + rect.h + by) / 4) - y;
  return intersectRect({ x, y, w, h }, { x: 0, y: 0, w: width, h: height })!;
};

/** Whether what a layer makes takes the place of what is there, wherever its mask lets everything through. */
const isWhole = ({ opacity, blendMode }: Layer) => opacity === 1 && blendMode === 'normal';

/** `Tile._hider`, by whether a layer's mask lets everything through there. */
function hiderAmong(items: readonly StackItem[], reaches: Reaches, scale: number, letsAllThrough: (item: StackItem) => boolean): number {
  if (!reaches.inputs.size) return -1;
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i], { layer, children } = item;
    if (!shows(item)) continue;
    if (layer.kind === 'group') {
      if (layer.opacity === 1 && passesThrough(item) && letsAllThrough(item) && hiderAmong(children, reaches, scale, letsAllThrough) >= 0) return i;
      continue;
    }
    const filter = layer.kind === 'adjustment' && isWhole(layer) ? filterOf(layer.adjustment, scale) : null;
    if (filter?.cells && filter.covers && letsAllThrough(item)) return i;
  }
  return -1;
}

class Tile {
  /** What masks let through that was looked at before it was needed. */
  private _known = new Map<Layer, 0 | 255 | Picture>();

  constructor(private _making: Making, private _rect: PixelRect) {}

  private get _source() { return this._making.source; }

  /** Lays a stack on `to`, `onBase` or on nothing. */
  make(items: readonly StackItem[], to: Surface, onBase: boolean) {
    const { base } = this._making, { x, y, w, h } = this._rect;
    if (base && onBase && this._hider(items) < 0) to.ctx.drawImage(base, x, y, w, h, 0, 0, w, h);
    this._list(items, to);
  }

  /** Lays the items on `to`. */
  private _list(items: readonly StackItem[], to: Surface) {
    for (const item of items.slice(Math.max(0, this._hider(items)))) {
      if (!shows(item)) continue;
      const { layer } = item, whole = this._source.whole?.(item) ?? null;
      // A mask that goes along with the whole of it is in its image.
      const through = whole ? 255 : this._coverage(layer);
      if (through === 0 && !this._comesFromAfar(item)) continue;
      if (layer.kind === 'adjustment') this._adjust(to, layer, through as 255 | Picture);
      else if (!whole && passesThrough(item)) this._passThrough(item, through as 255 | Picture, to);
      else {
        const made = this._made(item, whole, through);
        drawPicture(to.ctx, made, this._rect, blendModeToCompositeOp(layingMode(layer.blendMode)), layer.opacity);
        made.done?.();
      }
      if (typeof through !== 'number') through.done?.();
    }
  }

  private _coverage(layer: Layer): 0 | 255 | Picture {
    const through = this._known.get(layer) ?? this._source.coverage(layer, this._rect);
    this._known.delete(layer);
    return through;
  }

  /** The last of some items that nothing shows through of what is laid before it, as a far filter makes something in its place; -1 if none is one. */
  private _hider(items: readonly StackItem[]): number {
    return hiderAmong(items, this._making.reaches, this._source.scale, item => {
      const { layer } = item;
      if (layer.kind === 'group' && this._source.whole?.(item)) return false;
      if (!this._known.has(layer)) this._known.set(layer, this._source.coverage(layer, this._rect));
      return this._known.get(layer) === 255;
    });
  }

  /** Whether an item can show here though its mask hides all of it here, as a filter on it brings something from further away. */
  private _comesFromAfar({ clipped }: StackItem): boolean {
    return clipped.some(({ layer }) => this._making.reaches.inputs.has(layer.id));
  }

  private _passThrough({ layer, children }: StackItem, through: 255 | Picture, to: Surface) {
    if (layer.opacity === 1 && through === 255) return this._list(children, to);
    const { w, h } = this._rect, inside = takeSurface(this._rect);
    inside.ctx.drawImage(to.canvas, 0, 0, w, h, 0, 0, w, h);
    this._list(children, inside);
    // What it takes away and what it puts there add up to the mix of both.
    if (through === 255) {
      to.ctx.save();
      to.ctx.globalCompositeOperation = 'destination-out';
      to.ctx.globalAlpha = layer.opacity;
      to.ctx.fillStyle = '#000';
      to.ctx.fillRect(0, 0, w, h);
      to.ctx.restore();
    } else {
      drawPicture(to.ctx, through, this._rect, 'destination-out', layer.opacity);
      drawPicture(inside.ctx, through, this._rect, 'destination-in');
    }
    drawPicture(to.ctx, this._picture(inside), this._rect, 'lighter', layer.opacity);
    giveSurface(inside);
  }

  /** What a pixel layer or a group shows by itself, as far as its mask lets it. */
  private _own({ layer, children }: StackItem, through: 0 | 255 | Picture): Picture {
    if (through === 0) return this._picture(takeSurface(this._rect));
    let own: Picture;
    if (layer.kind === 'group') {
      const inside = takeSurface(this._rect);
      this._list(children, inside);
      own = this._picture(inside);
    } else {
      own = this._source.pixels(layer as PixelLayer, this._rect);
    }
    if (through === 255) return own;
    const masked = this._surface(own);
    drawPicture(masked.ctx, through, this._rect, 'destination-in');
    return this._picture(masked);
  }

  /** What an item shows by itself, its own picture being `whole` if that isn't made here, with what is clipped to it on it. */
  private _made(item: StackItem, whole: Picture | null, through: 0 | 255 | Picture): Picture {
    const over = item.clipped.filter(shows), hider = this._hider(over);
    const own = hider < 0 ? whole ?? this._own(item, through) : this._picture(takeSurface(this._rect));
    if (!over.length) return own;
    const base = this._surface(own);
    for (const item of over.slice(Math.max(0, hider))) {
      const { layer } = item, whole = this._source.whole?.(item) ?? null;
      const through = whole ? 255 : this._coverage(layer);
      if (through === 0 && !this._comesFromAfar(item)) continue;
      if (layer.kind === 'adjustment') this._adjust(base, layer, through as 255 | Picture);
      else {
        const laid = this._made(item, whole, through), mode = layingMode(layer.blendMode);
        // The one mode a canvas has that leaves alpha alone.
        if (mode === 'normal') drawPicture(base.ctx, laid, this._rect, 'source-atop', layer.opacity);
        else this._blendOn(base, laid, mode, layer.opacity);
        laid.done?.();
      }
      if (typeof through !== 'number') through.done?.();
    }
    return this._picture(base);
  }

  private _blendOn(base: Surface, laid: Picture, mode: BlendMode, opacity: number) {
    inLoops(this._rect.w * this._rect.h, () => {
      const below = readPixels(this._picture(base), this._rect);
      blendKeepingAlpha(below, readPixels(laid, this._rect), opacity, mode);
      base.ctx.putImageData(below, 0, 0);
    });
  }

  /** The only place an adjustment is made. */
  private _adjust(to: Surface, layer: AdjustmentLayer, through: 255 | Picture) {
    const { adjustment, blendMode, opacity } = layer, { scale, standsIn } = this._source;
    const filter = filterOf(adjustment, scale), run = filter ? null : compileAdjustment(adjustment);
    if (filter) return this._filter(to, layer, filter, through);
    if (!run) return;
    const { x, y, w, h } = this._rect, at = { x, y, w, scale: standsIn ? 1 : scale };
    inLoops(w * h * workOf(adjustment), () => {
      const below = readPixels(this._picture(to), this._rect);
      if (through === 255 && isWhole(layer)) {
        run(below.data, at);
      } else {
        const adjusted = new ImageData(new Uint8ClampedArray(below.data), w, h);
        run(adjusted.data, at);
        this._keepingAlpha(below, adjusted.data, opacity, blendMode, through === 255 ? null : readPixels(through, this._rect).data);
      }
      to.ctx.putImageData(below, 0, 0);
    });
  }

  /** Lays what an adjustment makes over what it was made of, whose coverage stays. */
  private _keepingAlpha(below: ImageData, made: Uint8ClampedArray, opacity: number, mode: BlendMode, cover: Uint8ClampedArray | null) {
    // It covers everything, but for its mask.
    for (let i = 3; i < made.length; i += 4) made[i] = cover ? cover[i] : 255;
    blendKeepingAlpha(below, new ImageData(made as Uint8ClampedArray<ArrayBuffer>, below.width, below.height), opacity, mode);
  }

  private _filter(to: Surface, layer: AdjustmentLayer, filter: Filter, through: 255 | Picture) {
    const { w, h } = this._rect, { opacity, blendMode } = layer, all = through === 255 && isWhole(layer);
    const cells = filter.cells && this._cellsFor(layer.id, filter.cells);
    inLoops(w * h * filter.work, () => {
      const below = all && cells && filter.covers ? new ImageData(w, h) : readPixels(this._picture(to), this._rect);
      const pixels: Pixels = { data: below.data, ...this._rect, page: this._source.page }, made = filter.run(pixels, cells ?? pixels);
      if (all) {
        to.ctx.putImageData(new ImageData(made as Uint8ClampedArray<ArrayBuffer>, w, h), 0, 0);
        return;
      }
      const cover = through === 255 ? null : readPixels(through, this._rect).data;
      if (blendMode === 'normal') mixInto(below.data, made, opacity, cover);
      else if (filter.edges) blendOver(below.data, made, opacity, cover, blendMode);
      else this._keepingAlpha(below, made, opacity, blendMode, cover);
      to.ctx.putImageData(below, 0, 0);
    });
  }

  /** The cells that a filter needs here. */
  private _cellsFor(id: string, of: NonNullable<Filter['cells']>): Cells {
    return this._making.cells.take(id, of, this._rect, (...what) => makeCells(this._making, id, ...what));
  }

  private _picture(surface: Surface): Picture {
    return { image: surface.canvas, x: this._rect.x, y: this._rect.y, done: () => giveSurface(surface) };
  }

  /** `from` on a canvas of its own that can be drawn on. */
  private _surface(from: Picture): Surface {
    const surface = takeSurface(this._rect);
    drawPicture(surface.ctx, from, this._rect);
    from.done?.();
    return surface;
  }
}

/** Writes `box` of a filter's cells, `pixels` of the picture, by what it works on. */
function makeCells(making: Making, id: string, pixels: PixelRect, cells: Cells, box: PixelRect) {
  const { source, reaches } = making, { items, onBase, margin } = reaches.inputs.get(id)!;
  const around = withMargin(pixels, margin, source), made = takeSurface(around);
  new Tile(making, around).make(items, made, onBase);
  inLoops(pixels.w * pixels.h, () => {
    const { data } = readPixels({ image: made.canvas, x: around.x, y: around.y }, pixels);
    average({ data, ...pixels, page: source.page }, cells, box);
  });
  giveSurface(made);
}

/**
 * Draws the picture of the items within `rect` on `target`, whose transform
 * maps the picture's pixels, over what is there. With `base`, a picture of
 * what lies under them, the items are laid on that and it is drawn as well: it
 * has to be right as far around `rect` as filters among the items reach
 * (`Reaches.overBase`). `cells`: what is kept of such filters' input, of just
 * these items; without, it is made for this one call.
 */
export function renderStack(
  target: CanvasRenderingContext2D, items: readonly StackItem[], rect: PixelRect, source: StackSource,
  { base, cells = new FilterCells(source.page) }: { base?: HTMLCanvasElement; cells?: FilterCells } = {},
) {
  const page = intersectRect(rect, { x: 0, y: 0, w: source.width, h: source.height });
  if (!page) return;
  const reaches = reachesOf(items, source.scale), making = { source, reaches, cells, base };
  for (const at of tilesOf(page, tileWidth(source))) {
    const around = withMargin(at, reaches.margin, source), made = takeSurface(around);
    new Tile(making, around).make(items, made, true);
    target.drawImage(made.canvas, at.x - around.x, at.y - around.y, at.w, at.h, at.x, at.y, at.w, at.h);
    giveSurface(made);
  }
}

/** Makes cells of a filter among the items by themselves, as a `CellPlan` names them. */
export function prepareCells(items: readonly StackItem[], source: StackSource, cells: FilterCells, box: CellBox) {
  const making = { source, reaches: reachesOf(items, source.scale), cells };
  cells.prepare(box, (...what) => makeCells(making, box.id, ...what));
}

// ── What that takes ─────────────────────────────────────────

/** How much longer than the others a pixel takes that is made of four, in pixels. */
const RESAMPLING = 4;

/** And how much longer one of a layer's that is read first, and off the GPU. */
const READING = 2;

/** Millions of pixels: those drawn, and those that go through loops. */
export interface StackCost {
  drawn: number;
  looped: number;
}

/**
 * What `renderStack` would do for `rect` of the document at `scale`, without
 * doing it. Masks are bytes at full size only; reduced ones are images.
 * `resampled` says how many images of a layer (its pixels, its mask) are drawn
 * by a matrix, or not on whole pixels, and `read` that the others are read.
 * `plan` knows where the page ends, and which of the cells that far filters
 * need there are, or have been counted; without one these aren't counted.
 */
export function stackCost(
  items: readonly StackItem[], rect: PixelRect, scale = 1, resampled?: (layer: Layer) => number, read = false, plan?: CellPlan<StackCost>,
): StackCost {
  return new Estimate({ reaches: reachesOf(items, scale), scale, resampled, read, plan }).of(items, rect);
}

const roundedOut = ({ x, y, w, h }: PixelRect, scale: number): PixelRect => {
  const left = Math.floor(x * scale), top = Math.floor(y * scale);
  return { x: left, y: top, w: Math.ceil((x + w) * scale) - left, h: Math.ceil((y + h) * scale) - top };
};

/** Goes through a stack as `Tile` does, and counts. */
class Estimate {
  private _cost: StackCost = { drawn: 0, looped: 0 };
  /** Of the document, and how many million pixels of the picture are made for it. */
  private _rect: PixelRect = { x: 0, y: 0, w: 0, h: 0 };
  private _area = 0;

  constructor(private _by: { reaches: Reaches; scale: number; resampled?: (layer: Layer) => number; read: boolean; plan?: CellPlan<StackCost> }) {}

  of(items: readonly StackItem[], rect: PixelRect, margin = this._by.reaches.margin): StackCost {
    const { scale, plan } = this._by;
    this._rect = rect;
    this._area = rect.w * rect.h * scale * scale / 1e6;
    if (margin) {
      const page = plan ? { width: Math.ceil(plan.page.width), height: Math.ceil(plan.page.height) } : { width: Infinity, height: Infinity };
      const here = roundedOut(rect, scale), around = withMargin(here, margin, page);
      this._area = [...tilesOf(here, tileWidth(page))].map(tile => withMargin(tile, margin, page)).reduce((sum, { w, h }) => sum + w * h, 0) / 1e6;
      this._rect = { x: around.x / scale, y: around.y / scale, w: around.w / scale, h: around.h / scale };
    }
    this._cost = { drawn: this._area, looped: 0 };
    this._list(items);
    return this._cost;
  }

  /** How much of the layer its mask lets through, after counting what the mask takes besides laying it. */
  private _masked({ mask }: Layer): 'hidden' | 'all' | 'part' {
    if (!mask?.enabled) return 'all';
    const all = uniformWithin(mask.mask, this._rect);
    if (all !== null) return all ? 'all' : 'hidden';
    if (this._by.scale === 1) for (const tile of tilesOf(this._rect, STACK_TILE)) if (uniformWithin(mask.mask, tile) === null) this._cost.looped += tile.w * tile.h / 1e6;
    return 'part';
  }

  private _comesFromAfar({ clipped }: StackItem): boolean {
    return clipped.some(({ layer }) => this._by.reaches.inputs.has(layer.id));
  }

  private _hider(items: readonly StackItem[]): number {
    const { reaches, scale } = this._by;
    return hiderAmong(items, reaches, scale, ({ layer: { mask } }) => !mask?.enabled || uniformWithin(mask.mask, this._rect) === 255);
  }

  private _own({ layer, children }: StackItem, through: 'hidden' | 'all' | 'part') {
    if (through === 'hidden') return;
    if (layer.kind === 'group') this._list(children);
    if (through === 'part') this._cost.drawn += 2 * this._area;
    const images = this._by.resampled?.(layer) ?? 0;
    this._cost.drawn += (images ? RESAMPLING * images : this._by.read && !layer.kind ? READING : 0) * this._area;
  }

  /** An item with what is clipped to it. */
  private _made(item: StackItem, through: 'hidden' | 'all' | 'part') {
    const over = item.clipped.filter(shows), hider = this._hider(over);
    if (hider < 0) this._own(item, through);
    if (over.length) this._cost.drawn += this._area;
    for (const item of over.slice(Math.max(0, hider))) {
      const { layer } = item, through = this._masked(layer);
      if (through === 'hidden' && !this._comesFromAfar(item)) continue;
      if (layer.kind === 'adjustment') this._adjust(layer);
      else {
        this._made(item, through);
        if (layingMode(layer.blendMode) === 'normal') this._cost.drawn += this._area;
        else this._cost.looped += this._area;
      }
    }
  }

  private _list(items: readonly StackItem[]) {
    for (const item of items.slice(Math.max(0, this._hider(items)))) {
      const { layer } = item, through = shows(item) ? this._masked(layer) : 'hidden';
      if (through === 'hidden' && !(shows(item) && this._comesFromAfar(item))) continue;
      if (layer.kind === 'adjustment') this._adjust(layer);
      else if (passesThrough(item)) {
        this._list(item.children);
        if (layer.opacity < 1 || through === 'part') this._cost.drawn += (through === 'part' ? 4 : 3) * this._area;
      } else {
        this._made(item, through);
        this._cost.drawn += this._area;
      }
    }
  }

  private _adjust({ id, adjustment }: AdjustmentLayer) {
    const { reaches, scale, plan } = this._by, filter = filterOf(adjustment, scale);
    this._cost.looped += (filter ? filter.work : workOf(adjustment)) * this._area;
    const input = reaches.inputs.get(id);
    if (!filter?.cells || !input || !plan) return;
    for (const { box, pixels: { x, y, w, h } } of plan.lacking(id, filter.cells, roundedOut(this._rect, scale))) {
      const cost = new Estimate(this._by).of(input.items, { x: x / scale, y: y / scale, w: w / scale, h: h / scale }, input.margin);
      // The means are made in loops, too.
      cost.looped += w * h / 1e6;
      plan.note({ id, of: filter.cells, box }, cost);
      this._cost.drawn += cost.drawn;
      this._cost.looped += cost.looped;
    }
  }
}
