import { type PixelRect } from '../utils/image-diff.js';
import { type Mask } from '../engine/mask.js';
import { limitPixels } from '../engine/mask-limit.js';
import { type PixelSource } from '../engine/mask-ops.js';

/** How far each channel of a pixel may be from the tapped one's for the fill to take it, 0 to 255. */
export const DEFAULT_FILL_TOLERANCE = 32;

/** A tolerance that may come from storage or a slider; `fallback` for one that makes no sense. */
export function normalizeFillTolerance(value: unknown, fallback = DEFAULT_FILL_TOLERANCE): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.round(Math.max(0, Math.min(255, value))) : fallback;
}

/** A filled area, whether its pixels had the colour already or not, and the edit that fills it; without one if they all had. */
export interface FillResult extends Omit<FillArea, 'searched'> {
  patch: { x: number; y: number; before: ImageData; after: ImageData } | null;
}

const CHUNK_PIXELS = 256 * 1024;

function* cropRegion(src: ImageData, r: PixelRect): Generator<void, ImageData> {
  if (r.x === 0 && r.y === 0 && r.w === src.width && r.h === src.height) return src;
  const cropped = new ImageData(r.w, r.h);
  const rows = Math.max(1, Math.floor(CHUNK_PIXELS / r.w));
  for (let row = 0; row < r.h; row++) {
    const offset = ((r.y + row) * src.width + r.x) * 4;
    cropped.data.set(src.data.subarray(offset, offset + r.w * 4), row * r.w * 4);
    if ((row + 1) % rows === 0) yield;
  }
  return cropped;
}

/** A layer's pixels, given its context. */
export function layerPixels(ctx: CanvasRenderingContext2D): PixelSource {
  const { width, height } = ctx.canvas;
  return { width, height, read: (x, y, w, h) => ctx.getImageData(x, y, w, h) };
}

export function* readRegion(source: PixelSource, x: number, y: number, w: number, h: number): Generator<void, ImageData> {
  const rows = Math.max(1, Math.floor(CHUNK_PIXELS / w));
  if (h <= rows) return source.read(x, y, w, h);
  const out = new ImageData(w, h);
  for (let row = 0; row < h; row += rows) {
    out.data.set(source.read(x, y + row, w, Math.min(rows, h - row)).data, row * w * 4);
    yield;
  }
  return out;
}

/** What a fill has found: the pixels that hang together with the one it started at and are like it. */
export interface FillArea {
  bounds: PixelRect;
  /** How many pixels the area has. */
  count: number;
  /** Whether a document pixel is in the area. */
  contains: (x: number, y: number) => boolean;
  /** What `contains` reads, a byte for each pixel of a rectangle, 1 in the area; null when the area is the whole of it. */
  mask: { x: number; y: number; w: number; data: Uint8Array } | null;
  /** The pixels that were searched, which hold all of the area, with their place in the document. */
  searched: { x: number; y: number; image: ImageData };
}

export interface AreaOptions {
  /** How far each channel of a pixel may be from the first one's, 0 to 255. */
  tolerance: number;
  /** The area stays where this has any coverage at all. */
  barrier?: Mask | null;
}

/** In `mask`, besides 1 for the area and 0 for what isn't: a pixel the barrier doesn't cover. */
const WALL = 2;

/**
 * The area round a pixel of the document, or null if that is off the document
 * or the barrier doesn't cover it. What it looks at must not change meanwhile.
 */
export function* planArea(source: PixelSource, startX: number, startY: number, { tolerance, barrier = null }: AreaOptions): Generator<void, FillArea | null> {
  const px = Math.floor(startX), py = Math.floor(startY);
  // Nothing beyond the barrier's box needs a look; a rectangle has no walls within it either.
  const limits = barrier ? barrier.bounds : { x: 0, y: 0, w: source.width, h: source.height };
  if (!limits || px < limits.x || px >= limits.x + limits.w || py < limits.y || py >= limits.y + limits.h) return null;
  if (barrier && barrier.at(px, py) === 0) return null;
  const right = limits.x + limits.w, bottom = limits.y + limits.h;
  // Try the neighbourhood first. Only a component touching an interior edge can escape it.
  let radius = 128;
  for (;;) {
    const x = Math.max(limits.x, px - radius), y = Math.max(limits.y, py - radius);
    const w = Math.min(right, px + radius) - x, h = Math.min(bottom, py + radius) - y;
    const image = yield* readRegion(source, x, y, w, h);
    const visited = barrier && !barrier.solid ? yield* wallsOf(barrier, x, y, w, h) : null;
    const words = new Uint32Array(image.data.buffer, image.data.byteOffset, w * h);
    const first = words[0];
    // One colour and no wall: all of it, without a search.
    let uniform = visited === null;
    for (let offset = 0; uniform && offset < words.length; offset += CHUNK_PIXELS) {
      const end = Math.min(words.length, offset + CHUNK_PIXELS);
      for (let i = offset; i < end; i++) if (words[i] !== first) { uniform = false; break; }
      if (end < words.length && uniform) yield;
    }
    const found = uniform ? null : yield* floodRegion(image, px - x, py - y, tolerance, visited ?? new Uint8Array(w * h));
    const region = found?.bounds ?? { x: 0, y: 0, w, h };
    if ((region.x === 0 && x > limits.x) || (region.y === 0 && y > limits.y) ||
        (region.x + region.w === w && x + w < right) || (region.y + region.h === h && y + h < bottom)) {
      radius = radius < 512 ? radius * 4 : Math.max(limits.w, limits.h);
      yield;
      continue;
    }
    const area = found?.visited;
    return {
      bounds: { ...region, x: x + region.x, y: y + region.y },
      count: found?.count ?? w * h,
      contains: (cx, cy) => cx >= x && cy >= y && cx < x + w && cy < y + h && (!area || area[(cy - y) * w + cx - x] === 1),
      mask: area ? { x, y, w, data: area } : null,
      searched: { x, y, image },
    };
  }
}

/** What a flood of a region starts from: WALL where the barrier has no coverage, else 0; null if it has some everywhere. */
function* wallsOf(barrier: Mask, x: number, y: number, w: number, h: number): Generator<void, Uint8Array | null> {
  const walls = barrier.read(x, y, w, h);
  yield;
  let any = false;
  for (let offset = 0; offset < walls.length; offset += CHUNK_PIXELS) {
    const end = Math.min(walls.length, offset + CHUNK_PIXELS);
    for (let i = offset; i < end; i++) {
      if (walls[i] === 0) { walls[i] = WALL; any = true; } else walls[i] = 0;
    }
    if (end < walls.length) yield;
  }
  return any ? walls : null;
}

/**
 * The area a fill from (startX, startY) covers and its edit, limited to
 * `limit` if there is one: it spreads only through pixels that have some
 * coverage, and paints them in the measure they have it. With `look` the area
 * is looked for there, in the picture say, and painted on the layer. Null
 * where there is nothing to fill. Compute against stable layers; the caller
 * publishes the finished patch as one edit.
 */
export function* planFill(ctx: CanvasRenderingContext2D, startX: number, startY: number,
  fillColor: string, tolerance = DEFAULT_FILL_TOLERANCE, keepAlpha = false, limit: Mask | null = null, look?: PixelSource): Generator<void, FillResult | null> {
  const source = layerPixels(ctx);
  const colors = fillColors(parseColor(fillColor), keepAlpha);
  const px = Math.floor(startX), py = Math.floor(startY);
  // Without tolerance all of the area is of the first pixel's colour: if that is the fill's, there is nothing to do.
  if (tolerance === 0 && !look && px >= 0 && py >= 0 && px < source.width && py < source.height) {
    const { data } = source.read(px, py, 1, 1);
    if (new Uint32Array(data.buffer, data.byteOffset, 1)[0] === colors[data[3]]) return null;
  }
  const area = yield* planArea(look ?? source, startX, startY, { tolerance, barrier: limit });
  if (!area) return null;
  const { bounds, count, contains, mask } = area;
  const painted = look ? yield* onto(source, area) : area;
  return { bounds, count, contains, mask, patch: yield* paintArea(painted, colors, limit) };
}

/** An area found elsewhere, with the pixels `source` has there. */
function* onto(source: PixelSource, area: FillArea): Generator<void, FillArea> {
  const { x, y, image: { width: w, height: h } } = area.searched;
  const image = yield* readRegion(source, x, y, w, h);
  // All of one colour there doesn't mean it is here.
  return { ...area, mask: area.mask ?? { x, y, w, data: new Uint8Array(w * h).fill(1) }, searched: { x, y, image } };
}

/** The edit that gives an area's pixels their colour, by their alpha, as far as `limit` lets it; null if that changes none. */
function* paintArea({ bounds, mask, searched }: FillArea, colors: Uint32Array, limit: Mask | null): Generator<void, FillResult['patch']> {
  const { x, y, image } = searched, { width, height } = image;
  const words = new Uint32Array(image.data.buffer, image.data.byteOffset, width * height);
  let changed: PixelRect = { x: 0, y: 0, w: width, h: height };
  if (mask) {
    let left = width, top = height, right = -1, bottom = -1, seen = 0;
    const { data } = image, area = mask.data;
    const changes = (i: number) => area[i] === 1 && words[i] !== colors[data[i * 4 + 3]];
    const x0 = bounds.x - x, x1 = x0 + bounds.w, y0 = bounds.y - y;
    for (let row = y0; row < y0 + bounds.h; row++) {
      // From both ends inwards, as far as the first that changes: one step for most rows of a large area.
      const at = row * width;
      let first = x0, last = x1 - 1;
      while (first < x1 && !changes(at + first)) first++;
      if (first < x1) {
        while (!changes(at + last)) last--;
        left = Math.min(left, first);
        right = Math.max(right, last);
        top = Math.min(top, row);
        bottom = row;
      }
      seen += bounds.w;
      if (seen >= CHUNK_PIXELS) { seen = 0; yield; }
    }
    if (right < left) return null;
    changed = { x: left, y: top, w: right - left + 1, h: bottom - top + 1 };
  } else if (words[0] === colors[image.data[3]]) {
    return null;
  }
  const before = yield* cropRegion(image, changed);
  const after = new ImageData(changed.w, changed.h);
  const to = new Uint32Array(after.data.buffer);
  const rows = Math.max(1, Math.floor(CHUNK_PIXELS / changed.w));
  for (let row = 0; row < changed.h; row++) {
    const from = (changed.y + row) * width + changed.x, at = row * changed.w;
    if (!mask) to.fill(colors[image.data[3]], at, at + changed.w);
    else paintRow(to, at, words, from, changed.w, mask.data, image.data, colors);
    if ((row + 1) % rows === 0) yield;
  }
  const patch = { x: x + changed.x, y: y + changed.y, before, after };
  // A rectangle, whose box the area hasn't left, covers all of it in full.
  if (limit && !limit.solid) {
    yield* limitPixels(before, after, patch.x, patch.y, limit);
    // So little coverage that nothing came of it.
    if (!(yield* differ(before, after))) return null;
  }
  return patch;
}

/** A row of `paintArea`'s: `length` words of `to` from `at` on, of those of `words`, `area` and their bytes from `from` on. */
function paintRow(to: Uint32Array, at: number, words: Uint32Array, from: number, length: number,
  area: Uint8Array, bytes: Uint8ClampedArray, colors: Uint32Array) {
  // Neighbours are mostly alike, and need not be looked up each.
  let last = words[from], color = colors[bytes[from * 4 + 3]];
  for (let i = 0; i < length; i++) {
    const word = words[from + i];
    if (area[from + i] !== 1) {
      to[at + i] = word;
      continue;
    }
    if (word !== last) {
      last = word;
      color = colors[bytes[(from + i) * 4 + 3]];
    }
    to[at + i] = color;
  }
}

function* differ(a: ImageData, b: ImageData): Generator<void, boolean> {
  const from = new Uint32Array(a.data.buffer, a.data.byteOffset, a.width * a.height);
  const to = new Uint32Array(b.data.buffer, b.data.byteOffset, b.width * b.height);
  for (let i = 0; i < from.length; i++) {
    if (from[i] !== to[i]) return true;
    if (i % CHUNK_PIXELS === CHUNK_PIXELS - 1) yield;
  }
  return false;
}

export function floodFill(ctx: CanvasRenderingContext2D, x: number, y: number, color: string, tolerance = DEFAULT_FILL_TOLERANCE, keepAlpha = false) {
  const plan = planFill(ctx, x, y, color, tolerance, keepAlpha);
  let step = plan.next();
  while (!step.done) step = plan.next();
  const result = step.value;
  if (result?.patch) ctx.putImageData(result.patch.after, result.patch.x, result.patch.y);
  return result?.bounds ?? null;
}

/**
 * The pixels of `image` that hang together with (sx, sy) and are like it:
 * marked 1 in `visited`, where only those that are 0 to begin with can be.
 */
function* floodRegion(image: ImageData, sx: number, sy: number, tolerance: number, visited: Uint8Array) {
  const { width, height, data } = image;
  const targetIdx = (sy * width + sx) * 4;
  const tr = data[targetIdx];
  const tg = data[targetIdx + 1];
  const tb = data[targetIdx + 2];
  const ta = data[targetIdx + 3];
  const fillable = (vi: number) => visited[vi] === 0 && colorMatch(data, vi * 4, tr, tg, tb, ta, tolerance);

  const stack: number[] = [sx, sy];
  let minX = width, minY = height, maxX = -1, maxY = -1;
  let visitedSinceYield = 0, count = 0;
  while (stack.length > 0) {
    const y = stack.pop()!;
    const x = stack.pop()!;

    const row = y * width;
    if (!fillable(row + x)) continue;

    // Scan left
    let lx = x;
    while (lx > 0 && fillable(row + lx - 1)) lx--;

    // Scan right
    let rx = x;
    while (rx < width - 1 && fillable(row + rx + 1)) rx++;

    // Take the span
    visited.fill(1, row + lx, row + rx + 1);
    if (lx < minX) minX = lx;
    if (rx > maxX) maxX = rx;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;

    count += rx - lx + 1;
    visitedSinceYield += rx - lx + 1;
    if (visitedSinceYield >= 128 * 1024) { visitedSinceYield = 0; yield; }
    // Seed one entry per contiguous run of fillable pixels in the adjacent rows
    if (y > 0) seedRow(stack, fillable, width, y - 1, lx, rx);
    if (y < height - 1) seedRow(stack, fillable, width, y + 1, lx, rx);
  }

  return { bounds: { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 }, visited, count };
}

/** Push the left edge of each run of pixels still to be taken in row `y` between `lx` and `rx`. */
function seedRow(
  stack: number[],
  fillable: (vi: number) => boolean,
  width: number,
  y: number,
  lx: number,
  rx: number,
): void {
  const row = y * width;
  let inRun = false;
  for (let x = lx; x <= rx; x++) {
    const take = fillable(row + x);
    if (take && !inRun) stack.push(x, y);
    inRun = take;
  }
}

function colorMatch(
  data: Uint8ClampedArray,
  idx: number,
  tr: number,
  tg: number,
  tb: number,
  ta: number,
  tolerance: number,
): boolean {
  return (
    Math.abs(data[idx] - tr) <= tolerance &&
    Math.abs(data[idx + 1] - tg) <= tolerance &&
    Math.abs(data[idx + 2] - tb) <= tolerance &&
    Math.abs(data[idx + 3] - ta) <= tolerance
  );
}

type RGBA = { r: number; g: number; b: number; a: number };

// Index by original alpha. Canvas stores premultiplied colours, so a change
// to RGB can disappear at low alpha and always disappears at zero. Round-trip
// just the 256 possible outputs before planning a locked fill. This keeps
// no-ops out of undo without reading the whole layer back after the write.
function fillColors({ r, g, b, a }: RGBA, keepAlpha: boolean): Uint32Array {
  if (!keepAlpha) {
    const word = new Uint32Array(new Uint8ClampedArray([r, g, b, a]).buffer)[0];
    return new Uint32Array(256).fill(word);
  }
  const ramp = new ImageData(256, 1);
  for (let alpha = 1; alpha < 256; alpha++) {
    ramp.data.set([r, g, b, alpha], alpha * 4);
  }
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 1;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.putImageData(ramp, 0, 0);
  const pixels = ctx.getImageData(0, 0, 256, 1).data;
  return new Uint32Array(pixels.buffer, pixels.byteOffset, 256);
}

const colorCache = new Map<string, RGBA>();
let parseCtx: CanvasRenderingContext2D | null = null;

function parseColor(color: string): RGBA {
  const cached = colorCache.get(color);
  if (cached) return cached;
  if (!parseCtx) {
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    parseCtx = canvas.getContext('2d', { willReadFrequently: true })!;
  }
  parseCtx.clearRect(0, 0, 1, 1);
  // Reset first: an unparseable color leaves fillStyle unchanged on a shared ctx.
  parseCtx.fillStyle = '#000';
  parseCtx.fillStyle = color;
  parseCtx.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = parseCtx.getImageData(0, 0, 1, 1).data;
  const parsed = { r, g, b, a };
  if (colorCache.size > 64) colorCache.clear();
  colorCache.set(color, parsed);
  return parsed;
}
