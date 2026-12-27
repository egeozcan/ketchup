// src/engine/stack-source.ts
//
// Where the parts of a picture come from (`StackSource`) while something is
// being done to them: a layer with what is live on it in its place, at the
// document's size or from reduced copies.

import { coveragePicture, drawPicture, giveSurface, inLoops, maskCoverage, readPixels, renderStack, takeSurface, tilesOf, uniformWithin, STACK_TILE, type Picture, type StackSource } from './stack-renderer.js';
import { MASK_TILE, type Mask } from './mask.js';
import { greyCoverage } from './mask-ops.js';
import { coverageUnder, uniformUnder } from './mask-transform.js';
import { passesThrough, type StackItem } from './layer-tree.js';
import { isFilter } from './adjustments.js';
import { boundsUnder, type Affine } from '../transform/transform-math.js';
import { intersectRect, type PixelRect } from '../utils/image-diff.js';
import { isPixelLayer, type Layer, type LayerMask, type PixelLayer, type Point } from '../types.js';

/** What is live on a layer's pixels, or on its mask: what they will be if it is committed as it is. */
export interface LivePart {
  /** The same for the same result. */
  key: string;
  /** Where that can differ from what the layer was before; null for anywhere. */
  region: readonly PixelRect[] | null;
  /**
   * A stroke's: what has changed since this was last asked, which is little
   * beside its region. It is drawn at the document's own size only.
   */
  fresh?(): PixelRect[];
  /** With that: it needn't have grown, as it was laid anew, so `region` is all of where it is now. */
  relaid?: boolean;
  /** Whole pixels: the layer is read as if it had been moved by this. */
  offset?: Point;
  /** The layer is read as if it had gone by this matrix (document pixels); there is no `draw` then. */
  matrix?: Affine;
  /** With that, all there is on the layer (`contentBox`), so that its edges come out as they will. */
  box?: PixelRect;
  /** On a mask: what it is under what is live, where that isn't the layer's own any more, as something was lifted out of it. */
  under?: Mask;
  /** `draw` starts from nothing (a mask: from its `outside`), not from the layer as it is. */
  replaces?: boolean;
  /** `draw` reads back what is on the canvas it is given. */
  reads?: boolean;
  /** What was taken off the layer's own canvas, as pixels that are lifted are, which its revision doesn't tell. */
  cut?: PixelRect;
  /**
   * Draws at least what lies within `rect` (document pixels) on a canvas whose
   * bitmap's corner is there and whose transform maps document pixels, at
   * `scale` of its own to one. On a mask, in opaque grey.
   */
  draw?(ctx: CanvasRenderingContext2D, rect: PixelRect, scale: number): void;
  /** The same for a few pixels at the document's own size, where `draw` makes all there is at a scale first and keeps that. */
  drawStrip?(ctx: CanvasRenderingContext2D, rect: PixelRect): void;
}

/** What isn't committed yet, on any number of layers. */
export interface LiveContent {
  of(layer: Layer): { pixels?: LivePart; mask?: LivePart } | null;
  /** This item goes by this matrix (document pixels), with its mask and all that is in it; `of` says what that does to each of them. */
  whole?: { id: string; matrix: Affine };
}

const CORNER: Point = { x: 0, y: 0 };

/** `rect` of a picture at `scale`, in document pixels. */
const onDocument = ({ x, y, w, h }: PixelRect, scale: number): PixelRect => ({ x: x / scale, y: y / scale, w: w / scale, h: h / scale });

/** A matrix for document pixels as one for the pixels of a picture at `scale`. */
const scaled = ({ a, b, c, d, e, f }: Affine, scale: number): Affine => ({ a, b, c, d, e: e * scale, f: f * scale });

function drawLive(ctx: CanvasRenderingContext2D, part: LivePart, rect: PixelRect, scale: number) {
  if (!part.draw) return;
  ctx.save();
  ctx.translate(-rect.x, -rect.y);
  if (scale !== 1) ctx.scale(scale, scale);
  try {
    part.draw(ctx, onDocument(rect, scale), scale);
  } finally {
    ctx.restore();
  }
}

/** A layer's pixels within `rect` of a picture at `scale`, of which `image` holds them as they are, with what is live. */
function livePixels(image: HTMLCanvasElement, part: LivePart, rect: PixelRect, scale: number, read = false): Picture {
  const { matrix, box, offset } = part, { x, y } = offset ?? { x: 0, y: 0 };
  if (matrix) return { image, x: 0, y: 0, matrix: scaled(matrix, scale), box: box && boundsUnder({ a: scale, b: 0, c: 0, d: scale, e: 0, f: 0 }, box) };
  const own = { image, x: x * scale, y: y * scale, read };
  if (!part.draw) return own;
  const made = takeSurface(rect, part.reads ? 'read' : 'drawn');
  if (!part.replaces) drawPicture(made.ctx, own, rect);
  drawLive(made.ctx, part, rect, scale);
  return { image: made.canvas, x: rect.x, y: rect.y, done: () => giveSurface(made) };
}

/**
 * What a mask lets through within `rect`, with what is live on it. `read`
 * gives it as it is within a rectangle of a page of `width` × `height`.
 */
function liveCoverage(
  { outside }: LayerMask, part: LivePart, rect: PixelRect, scale: number,
  { width, height }: { width: number; height: number }, read: (rect: PixelRect) => 0 | 255 | Picture,
): 0 | 255 | Picture {
  const dx = (part.offset?.x ?? 0) * scale, dy = (part.offset?.y ?? 0) * scale;
  // What of the page has come to lie here.
  const from = part.replaces ? null : intersectRect({ x: rect.x - dx, y: rect.y - dy, w: rect.w, h: rect.h }, { x: 0, y: 0, w: width, h: height });
  const inside = from && read(from), all = from !== null && from.w === rect.w && from.h === rect.h;
  if (!part.draw) {
    if (inside === null) return outside;
    if (typeof inside === 'number' && (all || inside === outside)) return inside;
    if (typeof inside !== 'number' && all) return { ...inside, x: inside.x + dx, y: inside.y + dy };
  }
  const { w, h } = rect, made = takeSurface(rect, 'read'), { ctx } = made;
  const fill = (level: number, x: number, y: number, w: number, h: number) => {
    ctx.fillStyle = level ? '#ffffff' : '#000000';
    ctx.fillRect(x, y, w, h);
  };
  fill(outside, 0, 0, w, h);
  if (from) {
    fill(typeof inside === 'number' ? inside : 0, from.x + dx - rect.x, from.y + dy - rect.y, from.w, from.h);
    if (inside && typeof inside !== 'number') {
      drawPicture(ctx, { ...inside, x: inside.x + dx, y: inside.y + dy }, rect);
      inside.done?.();
    }
  }
  drawLive(ctx, part, rect, scale);
  const coverage = inLoops(w * h, () => greyCoverage(ctx.getImageData(0, 0, w, h)));
  giveSurface(made);
  return coveragePicture(coverage, rect);
}

/**
 * How many pixels of layers a browser is sure to hold on to on the GPU: Chrome
 * did with 65 million (262 MB), and with 79 copied all of them for each tile.
 */
const HELD_PIXELS = 48e6;

/** Whether the layers of a drawing are more than that, so that tiles take their parts of them by reading (`partOfLayer`). Without a GPU that takes three times as long as drawing them. */
export const readsLayers = (layers: readonly Layer[], width: number, height: number): boolean => (
  layers.filter(layer => layer.visible && isPixelLayer(layer)).length * width * height > HELD_PIXELS);

/** The layers at the document's size, with what is live on them. `layers`: all that the picture may be made of. */
export function liveSource(width: number, height: number, live: LiveContent | null, layers: readonly Layer[]): StackSource {
  const read = readsLayers(layers, width, height);
  return {
    width, height, page: { width, height }, scale: 1,
    pixels(layer, rect) {
      const part = live?.of(layer)?.pixels;
      return part ? livePixels(layer.canvas, part, rect, 1, read) : { image: layer.canvas, x: 0, y: 0, read };
    },
    coverage(layer, rect) {
      const { mask } = layer;
      if (!mask?.enabled) return 255;
      const part = live?.of(layer)?.mask, read = (rect: PixelRect) => maskCoverage(part?.under ?? mask.mask, rect), { matrix } = part ?? {};
      if (!matrix) return part ? liveCoverage(mask, part, rect, 1, this, read) : read(rect);
      const coverage = inLoops(rect.w * rect.h, () => coverageUnder(mask, matrix, rect));
      return typeof coverage === 'number' ? coverage : coveragePicture(coverage, rect);
    },
  };
}

/** Whether the layers lie on each other in Normal only, so that they may as well be laid on nothing first. */
const composes = (items: readonly StackItem[]): boolean => items.every(item => {
  const { layer, children } = item;
  if (!layer.visible) return true;
  if (layer.kind === 'adjustment') return false;
  return layer.blendMode === 'normal' || (passesThrough(item) ? composes(children) : layer.blendMode === 'pass-through');
});

/** Whether an item can be shown moved or transformed as one image: it is made on its own, or may as well be, every mask in it goes along, and no filter is in it, as the grain of those lies on the page. */
export function goesWhole(item: StackItem): boolean {
  const linked = ({ layer, children, clipped }: StackItem, own = true): boolean => (
    (!layer.mask?.enabled || layer.mask.linked) && !(layer.visible && isFilter(layer)) && children.every(child => linked(child))
    && (!own || clipped.every(child => linked(child))));
  // What is clipped to it isn't in it.
  return item.layer.kind !== 'adjustment' && linked(item, false) && (!passesThrough(item) || composes(item.children));
}

/** A layer's reduced copy: of which canvas, and what of it has changed since, in document pixels; null for all. */
interface Copy {
  canvas: HTMLCanvasElement;
  of: HTMLCanvasElement;
  stale: PixelRect[] | null;
}

/**
 * The layers and masks reduced to `scale` (1/2, 1/4, 1/8 …), for a picture that
 * has to be quick rather than sharp. Each copy is made when it is first needed,
 * then only what `mark` names is made again.
 */
export class ReducedCopies implements StackSource {
  readonly width: number;
  readonly height: number;
  readonly page: { width: number; height: number };
  private _copies = new Map<string, Copy>();
  private _masks = new Map<string, { canvas: HTMLCanvasElement; of: Mask }>();
  private _whole: { id: string; canvas: HTMLCanvasElement } | null = null;
  private _live: LiveContent | null = null;

  constructor(private _docWidth: number, private _docHeight: number, readonly scale: number, readonly standsIn = false) {
    this.page = { width: _docWidth * scale, height: _docHeight * scale };
    // The last column and row may hold less than a whole pixel (`_mend`).
    this.width = Math.max(1, Math.ceil(this.page.width));
    this.height = Math.max(1, Math.ceil(this.page.height));
  }

  set live(live: LiveContent | null) {
    this._live = live;
    if (this._whole && live?.whole?.id !== this._whole.id) this._dropWhole();
  }

  /** A layer's pixels have changed within `rects` (document pixels), or anywhere. */
  mark(id: string, rects: readonly PixelRect[] | null) {
    this._dropWhole();
    const copy = this._copies.get(id);
    if (copy?.stale) copy.stale = rects && [...copy.stale, ...rects];
  }

  /** Lets go of the copies of layers that are gone. */
  keepOnly(ids: ReadonlySet<string>) {
    for (const copies of [this._copies, this._masks]) {
      for (const [id, { canvas }] of copies) {
        if (ids.has(id)) continue;
        canvas.width = canvas.height = 0;
        copies.delete(id);
      }
    }
    this._dropWhole();
  }

  /** One of `layers` that has no copy yet, for `prepare`, so that they can be made bit by bit. */
  lacking(layers: readonly PixelLayer[]): PixelLayer | undefined {
    return layers.find(layer => this._copies.get(layer.id)?.of !== layer.canvas);
  }

  prepare(layer: PixelLayer) {
    this._copy(layer);
  }

  pixels(layer: PixelLayer, rect: PixelRect): Picture {
    const image = this._copy(layer), part = this._live?.of(layer)?.pixels;
    // A stroke is in the copy.
    if (!part || part.fresh) return { image, x: 0, y: 0 };
    const live = livePixels(image, part, rect, this.scale);
    if (!this._strips(rect).length) return live;
    const made = takeSurface(rect), strip = part.drawStrip ? { ...part, draw: part.drawStrip } : part;
    drawPicture(made.ctx, live, rect);
    live.done?.();
    this._mend(made.ctx, rect, rect, at => {
      const own = livePixels(layer.canvas, strip, at, 1), pixels = readPixels(own, at);
      own.done?.();
      return pixels;
    });
    return { image: made.canvas, x: rect.x, y: rect.y, done: () => giveSurface(made) };
  }

  coverage(layer: Layer, rect: PixelRect): 0 | 255 | Picture {
    const { mask } = layer;
    if (!mask?.enabled) return 255;
    const part = this._live?.of(layer)?.mask, read = (rect: PixelRect) => this._coverage(layer.id, part?.under ?? mask.mask, rect);
    if (part?.matrix) return this._coverageUnder(layer.id, mask, part.matrix, rect);
    return part ? liveCoverage(mask, part, rect, this.scale, this, read) : read(rect);
  }

  whole(item: StackItem): Picture | null {
    const whole = this._live?.whole;
    if (whole?.id !== item.layer.id || !goesWhole(item)) return null;
    if (!this._whole) {
      const canvas = this._blank();
      const { layer } = item, bare = { ...layer, visible: true, opacity: 1, blendMode: 'normal' } as Layer;
      const source: StackSource = {
        width: this.width, height: this.height, page: this.page, scale: this.scale,
        pixels: layer => ({ image: this._copy(layer), x: 0, y: 0 }),
        coverage: ({ id, mask }, rect) => (mask?.enabled ? this._coverage(id, mask.mask, rect) : 255),
      };
      renderStack(canvas.getContext('2d')!, [{ ...item, layer: bare, clipped: [], base: null }], { x: 0, y: 0, w: this.width, h: this.height }, source);
      this._whole = { id: layer.id, canvas };
    }
    return { image: this._whole.canvas, x: 0, y: 0, matrix: scaled(whole.matrix, this.scale) };
  }

  dispose() {
    this.keepOnly(new Set());
  }

  private _dropWhole() {
    if (this._whole) this._whole.canvas.width = this._whole.canvas.height = 0;
    this._whole = null;
  }

  private _blank(): HTMLCanvasElement {
    const canvas = document.createElement('canvas');
    canvas.width = this.width;
    canvas.height = this.height;
    // Averages the pixels it reduces, so a thin line isn't skipped.
    canvas.getContext('2d')!.imageSmoothingQuality = 'medium';
    return canvas;
  }

  /** The layer's copy, brought up to date. */
  private _copy(layer: PixelLayer): HTMLCanvasElement {
    let copy = this._copies.get(layer.id);
    if (copy?.of !== layer.canvas) {
      copy = { canvas: copy?.canvas ?? this._blank(), of: layer.canvas, stale: null };
      this._copies.set(layer.id, copy);
    }
    if (copy.stale?.length === 0) return copy.canvas;
    const part = this._live?.of(layer)?.pixels, stroke = part?.fresh ? part : null;
    const page = { x: 0, y: 0, w: this._docWidth, h: this._docHeight }, ctx = copy.canvas.getContext('2d')!;
    let stale = copy.stale;
    if (!stale) {
      ctx.clearRect(0, 0, this.width, this.height);
      ctx.drawImage(layer.canvas, 0, 0, page.w * this.scale, page.h * this.scale);
      this._mend(ctx, CORNER, { x: 0, y: 0, w: this.width, h: this.height }, ({ x, y, w, h }) => layer.canvas.getContext('2d')!.getImageData(x, y, w, h));
      stale = stroke ? [...stroke.region ?? [page]] : [];
    }
    for (const rect of stale) this._reduce(ctx, layer, stroke, rect);
    copy.stale = [];
    return copy.canvas;
  }

  /** Makes the part of a copy again that `rect` of the document reaches into. */
  private _reduce(ctx: CanvasRenderingContext2D, layer: PixelLayer, stroke: LivePart | null, rect: PixelRect) {
    const { scale } = this, step = 1 / scale;
    // Out to whole pixels of the copy, each of which is of the document's own then.
    const x = Math.floor(rect.x * scale) * step, y = Math.floor(rect.y * scale) * step;
    const out = { x, y, w: Math.ceil((rect.x + rect.w) * scale) * step - x, h: Math.ceil((rect.y + rect.h) * scale) * step - y };
    const page = { x: 0, y: 0, w: this._docWidth, h: this._docHeight }, box = intersectRect(out, page);
    if (!box) return;
    if (!stroke && box.w * box.h <= STACK_TILE ** 2) {
      // Undoing a stroke names dozens of these, and drawing any of them takes all of the layer to the GPU (`partOfLayer`).
      const { x, y, w, h } = box, pixels = layer.canvas.getContext('2d')!.getImageData(x, y, w, h);
      ctx.putImageData(inLoops(w * h, () => reducedPixels(pixels, step)), x * scale, y * scale);
      return;
    }
    // What is reduced takes on something of the pixels beside it, so a stroke's tiles are made with some to spare:
    // with nothing there each would have an edge that is fainter.
    const spare = Math.min(2 * step, STACK_TILE / 4), side = STACK_TILE - 2 * spare;
    for (const at of stroke ? tilesOf(box, side, side) : [box]) {
      const around = { x: at.x - spare, y: at.y - spare, w: at.w + 2 * spare, h: at.h + 2 * spare };
      const { image, x, y, done } = stroke ? livePixels(layer.canvas, stroke, intersectRect(around, page)!, 1) : { image: layer.canvas, x: 0, y: 0 };
      ctx.clearRect(at.x * scale, at.y * scale, Math.ceil(at.w * scale), Math.ceil(at.h * scale));
      ctx.drawImage(image, at.x - x, at.y - y, at.w, at.h, at.x * scale, at.y * scale, at.w * scale, at.h * scale);
      done?.();
    }
    const made = { x: box.x * scale, y: box.y * scale, w: Math.ceil(box.w * scale), h: Math.ceil(box.h * scale) };
    this._mend(ctx, CORNER, made, at => {
      if (!stroke) return layer.canvas.getContext('2d')!.getImageData(at.x, at.y, at.w, at.h);
      const own = livePixels(layer.canvas, stroke, at, 1), pixels = readPixels(own, at);
      own.done?.();
      return pixels;
    });
  }

  /** What of the last column and row lies within `rect`, where those stand for less than a whole pixel. */
  private _strips(rect: PixelRect): PixelRect[] {
    const { width, height, page } = this;
    return [
      ...(page.width < width ? [{ x: width - 1, y: 0, w: 1, h: height }] : []), ...(page.height < height ? [{ x: 0, y: height - 1, w: width, h: 1 }] : []),
    ].flatMap(strip => intersectRect(strip, rect) ?? []);
  }

  /**
   * Gives the last column and row within `rect` the mean of what the page has
   * there. As part of a pixel they come out faint or empty from being drawn
   * smaller, and a wide filter would carry that far into the picture. `ctx`
   * begins at `corner` of the picture, `read` gives pixels of the document.
   */
  private _mend(ctx: CanvasRenderingContext2D, corner: Point, rect: PixelRect, read: (rect: PixelRect) => ImageData) {
    const step = 1 / this.scale, page = { x: 0, y: 0, w: this._docWidth, h: this._docHeight };
    for (const strip of this._strips(rect)) {
      for (const { x, y, w, h } of tilesOf(strip, STACK_TILE * this.scale, STACK_TILE * this.scale)) {
        const at = intersectRect({ x: x * step, y: y * step, w: w * step, h: h * step }, page)!, pixels = read(at);
        ctx.putImageData(inLoops(at.w * at.h, () => reducedPixels(pixels, step)), x - corner.x, y - corner.y);
      }
    }
  }

  private _coverage(id: string, mask: Mask, rect: PixelRect): 0 | 255 | Picture {
    const { x, y, w, h } = onDocument(rect, this.scale), { _docWidth: width, _docHeight: height } = this;
    // (A mask that is moved by half a pixel of this may have only the empty part of the last column or row here: that is as the page's last pixel.)
    const left = Math.min(x, width - 1), top = Math.min(y, height - 1);
    const all = uniformWithin(mask, intersectRect({ x: left, y: top, w: x + w - left, h: y + h - top }, { x: 0, y: 0, w: width, h: height })!);
    return all ?? { image: this._maskCopy(id, mask), x: 0, y: 0 };
  }

  /** What a mask that goes by `matrix` lets through, from its copy. */
  private _coverageUnder(id: string, layerMask: LayerMask, matrix: Affine, rect: PixelRect): 0 | 255 | Picture {
    const all = uniformUnder(layerMask, matrix, onDocument(rect, this.scale));
    if (all !== null) return all;
    const copy = { image: this._maskCopy(id, layerMask.mask), x: 0, y: 0, matrix: scaled(matrix, this.scale) };
    if (!layerMask.outside) return copy;
    // Everything beyond where the page comes to lie, and there what the mask says.
    const made = takeSurface(rect), { ctx } = made, { a, b, c, d, e, f } = copy.matrix;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, rect.w, rect.h);
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.transform(a, b, c, d, e - rect.x, f - rect.y);
    ctx.fillRect(0, 0, this._docWidth * this.scale, this._docHeight * this.scale);
    ctx.restore();
    drawPicture(ctx, copy, rect, 'lighter');
    return { image: made.canvas, x: rect.x, y: rect.y, done: () => giveSurface(made) };
  }

  private _maskCopy(id: string, mask: Mask): HTMLCanvasElement {
    let copy = this._masks.get(id);
    if (copy?.of !== mask) {
      const canvas = copy?.canvas ?? this._blank();
      this._reduceMask(canvas.getContext('2d')!, mask, copy?.of);
      this._masks.set(id, copy = { canvas, of: mask });
    }
    return copy.canvas;
  }

  /** Makes the tiles of `mask` again that aren't those of `before`. */
  private _reduceMask(ctx: CanvasRenderingContext2D, mask: Mask, before?: Mask) {
    const side = MASK_TILE * this.scale;
    ctx.fillStyle = '#ffffff';
    mask.tiles.forEach((tile, i) => {
      if (tile === (before ? before.tiles[i] : 0)) return;
      const col = i % mask.cols, row = Math.floor(i / mask.cols), x = col * side, y = row * side;
      if (typeof tile !== 'number') {
        const w = Math.min(MASK_TILE, mask.width - col * MASK_TILE), h = Math.min(MASK_TILE, mask.height - row * MASK_TILE);
        ctx.putImageData(inLoops(w * h, () => reducedTile(tile, w, h, 1 / this.scale)), x, y);
        return;
      }
      ctx.clearRect(x, y, side, side);
      if (tile) ctx.fillRect(x, y, side, side);
    });
  }
}

/** Pixels with each `step`² of them as one, their average. */
function reducedPixels({ data, width, height }: ImageData, step: number): ImageData {
  const image = new ImageData(Math.ceil(width / step), Math.ceil(height / step));
  for (let y = 0, i = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step, i += 4) {
      const right = Math.min(width, x + step), bottom = Math.min(height, y + step);
      let red = 0, green = 0, blue = 0, alpha = 0;
      for (let row = y; row < bottom; row++) {
        for (let at = (row * width + x) * 4, end = (row * width + right) * 4; at < end; at += 4) {
          const a = data[at + 3];
          red += data[at] * a;
          green += data[at + 1] * a;
          blue += data[at + 2] * a;
          alpha += a;
        }
      }
      if (!alpha) continue;
      image.data[i] = Math.round(red / alpha);
      image.data[i + 1] = Math.round(green / alpha);
      image.data[i + 2] = Math.round(blue / alpha);
      image.data[i + 3] = Math.round(alpha / ((right - x) * (bottom - y)));
    }
  }
  return image;
}

/**
 * The `w` × `h` bytes of a mask's tile that are on the document, each `step`²
 * of them as one pixel, in white. They are averaged here and not by drawing
 * them smaller, which mixes the edge of a tile by itself with the nothing
 * beyond, and lines would show through a mask that lets everything through.
 */
function reducedTile(tile: Uint8Array, w: number, h: number, step: number): ImageData {
  const image = new ImageData(Math.ceil(w / step), Math.ceil(h / step)), pixels = new Uint32Array(image.data.buffer);
  for (let y = 0, i = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step, i++) {
      const right = Math.min(w, x + step), bottom = Math.min(h, y + step);
      let sum = 0;
      for (let row = y; row < bottom; row++) for (let at = row * MASK_TILE + x, end = row * MASK_TILE + right; at < end; at++) sum += tile[at];
      pixels[i] = (Math.round(sum / ((right - x) * (bottom - y))) << 24) | 0xffffff;
    }
  }
  return image;
}

/** The pixel layers a picture of `items` reads, shown or not by their masks. */
export function pixelLayersOf(items: readonly StackItem[], found: PixelLayer[] = []): PixelLayer[] {
  for (const { layer, children, clipped } of items) {
    if (!layer.visible) continue;
    if (isPixelLayer(layer)) found.push(layer);
    pixelLayersOf(children, found);
    pixelLayersOf(clipped, found);
  }
  return found;
}
