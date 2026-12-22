import { type PixelRect } from '../utils/image-diff.js';

export interface FillResult {
  bounds: PixelRect;
  /** How many pixels the area has. */
  count: number;
  /** Whether a document pixel is in the filled area, already of the colour or not. */
  contains: (x: number, y: number) => boolean;
  /** What `contains` reads, a byte for each pixel of a rectangle; null when the area is the whole of it. */
  mask: { x: number; y: number; w: number; data: Uint8Array } | null;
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

export function* readRegion(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): Generator<void, ImageData> {
  const rows = Math.max(1, Math.floor(CHUNK_PIXELS / w));
  if (h <= rows) return ctx.getImageData(x, y, w, h);
  const out = new ImageData(w, h);
  for (let row = 0; row < h; row += rows) {
    out.data.set(ctx.getImageData(x, y + row, w, Math.min(rows, h - row)).data, row * w * 4);
    yield;
  }
  return out;
}

/** Compute against a stable layer. The caller publishes the finished patch as one edit. */
export function* planFill(ctx: CanvasRenderingContext2D, startX: number, startY: number,
  fillColor: string, tolerance = 32, keepAlpha = false): Generator<void, FillResult | null> {
  const { width, height } = ctx.canvas;
  const px = Math.floor(startX), py = Math.floor(startY);
  if (px < 0 || px >= width || py < 0 || py >= height) return null;
  const colors = fillColors(parseColor(fillColor), keepAlpha);
  // Try the neighbourhood first. Only a component touching an interior edge can escape it.
  let radius = 128;
  for (;;) {
    const x = Math.max(0, px - radius), y = Math.max(0, py - radius);
    const w = Math.min(width, px + radius) - x, h = Math.min(height, py + radius) - y;
    const before = yield* readRegion(ctx, x, y, w, h);
    const words = new Uint32Array(before.data.buffer, before.data.byteOffset, w * h);
    const first = words[0];
    const colorWord = colors[before.data[3]];
    let uniform = true;
    for (let offset = 0; uniform && offset < words.length; offset += CHUNK_PIXELS) {
      const end = Math.min(words.length, offset + CHUNK_PIXELS);
      for (let i = offset; i < end; i++) if (words[i] !== first) { uniform = false; break; }
      if (end < words.length && uniform) yield;
    }
    if (uniform && tolerance === 0 && first === colorWord) return null;
    const full = { x: 0, y: 0, w, h };
    const after = uniform ? null : new ImageData(w, h);
    let region = full;
    let changed: PixelRect | null = full;
    let visited: Uint8Array | null = null;
    let count = w * h;
    if (after) {
      for (let offset = 0; offset < before.data.length; offset += CHUNK_PIXELS * 4) {
        after.data.set(before.data.subarray(offset, offset + CHUNK_PIXELS * 4), offset);
        if (offset + CHUNK_PIXELS * 4 < before.data.length) yield;
      }
      const filled = yield* fillRegion(after, px - x, py - y, colors, tolerance);
      if (!filled) return null;
      region = filled.bounds;
      changed = filled.changed;
      visited = filled.visited;
      count = filled.count;
    }
    if ((region.x === 0 && x > 0) || (region.y === 0 && y > 0) ||
        (region.x + region.w === w && x + w < width) || (region.y + region.h === h && y + h < height)) {
      radius = radius < 512 ? radius * 4 : Math.max(width, height);
      yield;
      continue;
    }
    const bounds = { ...region, x: x + region.x, y: y + region.y };
    const contains = (cx: number, cy: number) => cx >= x && cy >= y && cx < x + w && cy < y + h
      && (!visited || visited[(cy - y) * w + cx - x] !== 0);
    const mask = visited && { x, y, w, data: visited };
    if (!after) {
      if (first === colorWord) return { bounds, count, contains, mask, patch: null };
      const painted = new ImageData(w, h);
      const out = new Uint32Array(painted.data.buffer);
      for (let i = 0; i < out.length; i += CHUNK_PIXELS) {
        out.fill(colorWord, i, i + CHUNK_PIXELS);
        if (i + CHUNK_PIXELS < out.length) yield;
      }
      return { bounds, count, contains, mask, patch: { x, y, before, after: painted } };
    }
    if (!changed) return { bounds, count, contains, mask, patch: null };
    return { bounds, count, contains, mask, patch: {
      x: x + changed.x, y: y + changed.y,
      before: yield* cropRegion(before, changed), after: yield* cropRegion(after, changed),
    } };
  }
}

export function floodFill(ctx: CanvasRenderingContext2D, x: number, y: number, color: string, tolerance = 32, keepAlpha = false) {
  const plan = planFill(ctx, x, y, color, tolerance, keepAlpha);
  let step = plan.next();
  while (!step.done) step = plan.next();
  const result = step.value;
  if (result?.patch) ctx.putImageData(result.patch.after, result.patch.x, result.patch.y);
  return result?.bounds ?? null;
}

function* fillRegion(image: ImageData, sx: number, sy: number, colors: Uint32Array, tolerance: number) {
  const { width, height, data } = image;
  const words = new Uint32Array(data.buffer, data.byteOffset, width * height);
  const targetIdx = (sy * width + sx) * 4;
  const tr = data[targetIdx];
  const tg = data[targetIdx + 1];
  const tb = data[targetIdx + 2];
  const ta = data[targetIdx + 3];

  // Don't fill if target is the same color (only safe with zero tolerance;
  // with tolerance > 0, neighbors may differ and still need filling).
  const target = words[sy * width + sx];
  if (tolerance === 0 && target === colors[ta]) return null;

  const visited = new Uint8Array(width * height);
  const mark = 1;
  const matches = (vi: number) => colorMatch(data, vi * 4, tr, tg, tb, ta, tolerance);

  const stack: number[] = [sx, sy];
  let minX = width, minY = height, maxX = -1, maxY = -1;

  let left = width, top = height, right = -1, bottom = -1;
  let visitedSinceYield = 0, count = 0;
  while (stack.length > 0) {
    const y = stack.pop()!;
    const x = stack.pop()!;

    const row = y * width;
    if (visited[row + x] === mark || !matches(row + x)) continue;

    // Scan left
    let lx = x;
    while (lx > 0 && visited[row + lx - 1] !== mark && matches(row + lx - 1)) lx--;

    // Scan right
    let rx = x;
    while (rx < width - 1 && visited[row + rx + 1] !== mark && matches(row + rx + 1)) rx++;

    // Fill the span
    for (let px = lx; px <= rx; px++) {
      const index = row + px;
      const colorWord = colors[data[index * 4 + 3]];
      if (words[index] !== colorWord) {
        words[index] = colorWord;
        if (px < left) left = px;
        if (px > right) right = px;
        if (y < top) top = y;
        if (y > bottom) bottom = y;
      }
      visited[index] = mark;
    }
    if (lx < minX) minX = lx;
    if (rx > maxX) maxX = rx;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;

    count += rx - lx + 1;
    visitedSinceYield += rx - lx + 1;
    if (visitedSinceYield >= 128 * 1024) { visitedSinceYield = 0; yield; }
    // Seed one entry per contiguous run of fillable pixels in the adjacent rows
    if (y > 0) seedRow(stack, visited, mark, matches, width, y - 1, lx, rx);
    if (y < height - 1) seedRow(stack, visited, mark, matches, width, y + 1, lx, rx);
  }

  if (maxX < 0) return null;
  const bounds = { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
  const changed = right < left ? null : { x: left, y: top, w: right - left + 1, h: bottom - top + 1 };
  return { bounds, changed, visited, count };
}

/** Push the left edge of each unvisited, matching run in row `y` between `lx` and `rx`. */
function seedRow(
  stack: number[],
  visited: Uint8Array,
  mark: number,
  matches: (vi: number) => boolean,
  width: number,
  y: number,
  lx: number,
  rx: number,
): void {
  const row = y * width;
  let inRun = false;
  for (let x = lx; x <= rx; x++) {
    const fillable = visited[row + x] !== mark && matches(row + x);
    if (fillable && !inRun) stack.push(x, y);
    inRun = fillable;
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
