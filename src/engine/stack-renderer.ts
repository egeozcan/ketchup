// src/engine/stack-renderer.ts
//
// What a stack of layers looks like. The picture is made on nothing and laid on
// its background afterwards (paper white, the checkerboard, none), which so
// never takes part in a blend. Colours are sRGB bytes. Bottom to top, with
// `w` a layer's opacity and `m` what its mask lets through:
//
//   an adjustment        changes the colours of what is there, by w·m; alpha stays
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
// grow with the document.

import { blendModeToCompositeOp, type BlendMode, type GroupBlendMode } from './types.js';
import { compileAdjustment } from './adjustments.js';
import { blendKeepingAlpha } from './blend-math.js';
import { MASK_TILE, type Mask } from './mask.js';
import { passesThrough, type StackItem } from './layer-tree.js';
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
  /** How many of its pixels there are to one of the document's, along a side: 1, or less for a reduced one. */
  readonly scale: number;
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
 * kept picture) and for one of the picture's: whatever is drawn on one, a
 * canvas is cleared and copied whole, which for a small rectangle on a large
 * one takes longer than the drawing. One pixel more than what they are for:
 * Chromium rounds a canvas that is drawn whole otherwise than a part of one.
 */
const SURFACE_SIDES = [MASK_TILE + 1, STACK_TILE + 1];
/** How many of each kind and side are kept for next time: a megabyte each, or a quarter of one. */
const KEPT_SURFACES = 6;
const spare = { drawn: SURFACE_SIDES.map((): Surface[] => []), read: SURFACE_SIDES.map((): Surface[] => []) };
/** Where one goes back to. */
const poolOf = new WeakMap<Surface, Surface[]>();

/**
 * A blank canvas with room for a tile or part of one, to be handed back with
 * `giveSurface`; a RangeError without memory for one. `read` is for one whose pixels are read back: reading any
 * other would have the browser move it off the GPU.
 */
export function takeSurface({ w, h }: { w: number; h: number }, kind: 'drawn' | 'read' = 'drawn'): Surface {
  const size = SURFACE_SIDES.findIndex(side => w < side && h < side), side = SURFACE_SIDES[size], pool = spare[kind][size];
  const kept = pool.pop();
  if (kept) {
    kept.ctx.clearRect(0, 0, side, side);
    return kept;
  }
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = side;
  const ctx = canvas.getContext('2d', { willReadFrequently: kind === 'read' });
  if (!ctx) throw new RangeError('There is no room for a scratch canvas');
  const surface = { canvas, ctx };
  poolOf.set(surface, pool);
  return surface;
}

export function giveSurface(surface: Surface) {
  const pool = poolOf.get(surface)!;
  if (pool.length < KEPT_SURFACES) pool.push(surface);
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
function readPixels(from: Picture, rect: PixelRect): ImageData {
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

const shows = ({ layer }: StackItem) => layer.visible && layer.opacity > 0;

/** (One that is passed through but has to be made on its own is laid in Normal.) */
const layingMode = (mode: GroupBlendMode): BlendMode => (mode === 'pass-through' ? 'normal' : mode);

class Tile {
  constructor(private _source: StackSource, private _rect: PixelRect) {}

  /** Lays the items on `to`. */
  list(items: readonly StackItem[], to: Surface) {
    for (const item of items) {
      if (!shows(item)) continue;
      const { layer } = item, whole = this._source.whole?.(item) ?? null;
      // A mask that goes along with the whole of it is in its image.
      const through = whole ? 255 : this._source.coverage(layer, this._rect);
      if (through === 0) continue;
      if (layer.kind === 'adjustment') this._adjust(to, layer, through);
      else if (!whole && passesThrough(item)) this._passThrough(item, through, to);
      else {
        const made = this._made(item, whole ?? this._own(item, through));
        drawPicture(to.ctx, made, this._rect, blendModeToCompositeOp(layingMode(layer.blendMode)), layer.opacity);
        made.done?.();
      }
      if (typeof through !== 'number') through.done?.();
    }
  }

  private _passThrough({ layer, children }: StackItem, through: 255 | Picture, to: Surface) {
    if (layer.opacity === 1 && through === 255) return this.list(children, to);
    const { w, h } = this._rect, inside = takeSurface(this._rect);
    inside.ctx.drawImage(to.canvas, 0, 0, w, h, 0, 0, w, h);
    this.list(children, inside);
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
  private _own({ layer, children }: StackItem, through: 255 | Picture): Picture {
    let own: Picture;
    if (layer.kind === 'group') {
      const inside = takeSurface(this._rect);
      this.list(children, inside);
      own = this._picture(inside);
    } else {
      own = this._source.pixels(layer as PixelLayer, this._rect);
    }
    if (through === 255) return own;
    const masked = this._surface(own);
    drawPicture(masked.ctx, through, this._rect, 'destination-in');
    return this._picture(masked);
  }

  /** `own` with what is clipped to the item on it. */
  private _made({ clipped }: StackItem, own: Picture): Picture {
    const over = clipped.filter(shows);
    if (!over.length) return own;
    const base = this._surface(own);
    for (const item of over) {
      const { layer } = item, whole = this._source.whole?.(item) ?? null;
      const through = whole ? 255 : this._source.coverage(layer, this._rect);
      if (through === 0) continue;
      if (layer.kind === 'adjustment') this._adjust(base, layer, through);
      else {
        const laid = this._made(item, whole ?? this._own(item, through)), mode = layingMode(layer.blendMode);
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
  private _adjust(to: Surface, { adjustment, blendMode, opacity }: AdjustmentLayer, through: 255 | Picture) {
    const run = compileAdjustment(adjustment);
    if (!run) return;
    const { x, y, w, h } = this._rect, at = { x, y, w, scale: this._source.scale };
    inLoops(w * h, () => {
      const below = readPixels(this._picture(to), this._rect);
      if (through === 255 && opacity === 1 && blendMode === 'normal') {
        run(below.data, at);
      } else {
        const adjusted = new ImageData(new Uint8ClampedArray(below.data), w, h);
        run(adjusted.data, at);
        // It covers everything, but for its mask.
        const cover = through === 255 ? null : readPixels(through, this._rect).data;
        for (let i = 3; i < adjusted.data.length; i += 4) adjusted.data[i] = cover ? cover[i] : 255;
        blendKeepingAlpha(below, adjusted, opacity, blendMode);
      }
      to.ctx.putImageData(below, 0, 0);
    });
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

/**
 * Draws the picture of the items within `rect` on `target`, whose transform
 * maps the picture's pixels, over what is there. With `base`, a picture of
 * what lies under them, the items are laid on that and it is drawn as well.
 */
export function renderStack(
  target: CanvasRenderingContext2D, items: readonly StackItem[], rect: PixelRect, source: StackSource, base?: HTMLCanvasElement,
) {
  const page = intersectRect(rect, { x: 0, y: 0, w: source.width, h: source.height });
  if (!page) return;
  for (const at of tilesOf(page, tileWidth(source))) {
    const made = takeSurface(at);
    if (base) made.ctx.drawImage(base, at.x, at.y, at.w, at.h, 0, 0, at.w, at.h);
    new Tile(source, at).list(items, made);
    target.drawImage(made.canvas, 0, 0, at.w, at.h, at.x, at.y, at.w, at.h);
    giveSurface(made);
  }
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
 */
export function stackCost(
  items: readonly StackItem[], rect: PixelRect, scale = 1, resampled?: (layer: Layer) => number, read = false,
): StackCost {
  const area = rect.w * rect.h * scale * scale / 1e6;
  const cost: StackCost = { drawn: area, looped: 0 };
  /** How much of the layer its mask lets through, after counting what the mask takes besides laying it. */
  const masked = ({ mask }: Layer): 'hidden' | 'all' | 'part' => {
    if (!mask?.enabled) return 'all';
    const all = uniformWithin(mask.mask, rect);
    if (all !== null) return all ? 'all' : 'hidden';
    if (scale === 1) for (const tile of tilesOf(rect, STACK_TILE)) if (uniformWithin(mask.mask, tile) === null) cost.looped += tile.w * tile.h / 1e6;
    return 'part';
  };
  const own = ({ layer, children }: StackItem, through: 'all' | 'part') => {
    if (layer.kind === 'group') list(children);
    if (through === 'part') cost.drawn += 2 * area;
    const images = resampled?.(layer) ?? 0;
    cost.drawn += (images ? RESAMPLING * images : read && !layer.kind ? READING : 0) * area;
  };
  const onTop = (clipped: readonly StackItem[]) => {
    const over = clipped.filter(shows);
    if (over.length) cost.drawn += area;
    for (const item of over) {
      const { layer } = item, through = masked(layer);
      if (through === 'hidden') continue;
      if (layer.kind === 'adjustment') cost.looped += area;
      else {
        own(item, through);
        onTop(item.clipped);
        if (layingMode(layer.blendMode) === 'normal') cost.drawn += area;
        else cost.looped += area;
      }
    }
  };
  const list = (items: readonly StackItem[]) => {
    for (const item of items) {
      const { layer } = item, through = shows(item) ? masked(layer) : 'hidden';
      if (through === 'hidden') continue;
      if (layer.kind === 'adjustment') cost.looped += area;
      else if (passesThrough(item)) {
        list(item.children);
        if (layer.opacity < 1 || through === 'part') cost.drawn += (through === 'part' ? 4 : 3) * area;
      } else {
        own(item, through);
        onTop(item.clipped);
        cost.drawn += area;
      }
    }
  };
  list(items);
  return cost;
}
