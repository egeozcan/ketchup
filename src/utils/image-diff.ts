// src/utils/image-diff.ts

export interface PixelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The changed part of two equally sized reads, positioned in layer coordinates. */
export function changedPixelPatch(before: ImageData, after: ImageData, x: number, y: number, region?: PixelRect) {
  const bounds = diffBounds(before, after, region);
  if (!bounds) return null;
  return {
    x: x + bounds.x, y: y + bounds.y,
    before: cropImageData(before, bounds), after: cropImageData(after, bounds),
  };
}

/** View RGBA pixel data as one 32-bit word per pixel so comparisons run 4x fewer iterations. */
function pixelWords(img: ImageData): Uint32Array {
  return new Uint32Array(img.data.buffer, img.data.byteOffset, img.width * img.height);
}

/**
 * Smallest rectangle containing every pixel that differs between two images
 * of the same size, or null when they are identical.
 */
export function diffBounds(a: ImageData, b: ImageData, region?: PixelRect): PixelRect | null {
  const w = a.width;
  const left = region?.x ?? 0, top = region?.y ?? 0;
  const right = left + (region?.w ?? w), bottom = top + (region?.h ?? a.height);
  const pa = pixelWords(a);
  const pb = pixelWords(b);
  let minX = w;
  let maxX = -1;
  let minY = -1;
  let maxY = -1;
  for (let y = top; y < bottom; y++) {
    const row = y * w;
    let x = left;
    while (x < right && pa[row + x] === pb[row + x]) x++;
    if (x === right) continue;
    if (minY < 0) minY = y;
    maxY = y;
    if (x < minX) minX = x;
    // Columns up to maxX are already inside the rect, so only scan past it.
    let r = right - 1;
    while (r > maxX && pa[row + r] === pb[row + r]) r--;
    if (r > maxX) maxX = r;
  }
  if (minY < 0) return null;
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

export function unionRect(a: PixelRect, b: PixelRect): PixelRect {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

/** What two rectangles share, or null if that is nothing. */
/** `rects` with those made one that together take no more room as one, as where they touch or overlap. */
export function joined(rects: readonly PixelRect[]): PixelRect[] {
  const apart: PixelRect[] = [];
  for (let rect of rects) {
    for (let i = apart.length - 1; i >= 0; i--) {
      const both = unionRect(apart[i], rect);
      if (both.w * both.h > apart[i].w * apart[i].h + rect.w * rect.h) continue;
      rect = both;
      apart.splice(i, 1);
    }
    apart.push(rect);
  }
  return apart;
}

export function intersectRect(a: PixelRect, b: PixelRect): PixelRect | null {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  const w = Math.min(a.x + a.w, b.x + b.w) - x, h = Math.min(a.y + a.h, b.y + b.h) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}

/**
 * Tiles arrive in stroke order. Amortize canvas readbacks without copying
 * the whole diagonal or retaining gaps in history. At most twice the tile
 * area is read, and a pair of temporary reads stays within 2 MiB.
 */
export function readTileChanges(before: CanvasRenderingContext2D, after: CanvasRenderingContext2D, tiles: PixelRect[]) {
  const patches = [];
  for (let start = 0; start < tiles.length;) {
    let end = start + 1;
    let box = tiles[start], area = box.w * box.h;
    while (end < tiles.length) {
      const tile = tiles[end];
      const next = unionRect(box, tile);
      area += tile.w * tile.h;
      if (next.w * next.h > Math.min(512 * 512, 2 * area)) break;
      box = next;
      end++;
    }
    const { x, y, w, h } = box;
    const a = before.getImageData(x, y, w, h);
    const b = after.getImageData(x, y, w, h);
    for (let i = start; i < end; i++) {
      const tile = tiles[i];
      const patch = changedPixelPatch(a, b, x, y, { ...tile, x: tile.x - x, y: tile.y - y });
      if (patch) patches.push(patch);
    }
    start = end;
  }
  return patches;
}

/** Copy a sub-rectangle of `src` into a new ImageData (returns `src` itself when the rect is the whole image). */
export function cropImageData(src: ImageData, rect: PixelRect): ImageData {
  if (rect.x === 0 && rect.y === 0 && rect.w === src.width && rect.h === src.height) return src;
  const out = new ImageData(rect.w, rect.h);
  const rowBytes = rect.w * 4;
  for (let row = 0; row < rect.h; row++) {
    const start = ((rect.y + row) * src.width + rect.x) * 4;
    out.data.set(src.data.subarray(start, start + rowBytes), row * rowBytes);
  }
  return out;
}

/**
 * 64-bit content fingerprint of an image (two independent 32-bit lanes plus
 * the dimensions). Used to tell whether a layer changed since it was last
 * saved without keeping a copy of its pixels around. Every step is invertible,
 * so changing any single pixel always changes the result; the xor-shifts carry
 * high-bit (alpha) changes down into the low bits.
 */
export function hashImageData(img: ImageData): string {
  const words = pixelWords(img);
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < words.length; i++) {
    const v = words[i];
    h1 = Math.imul(h1 ^ v, 0x01000193);
    h1 ^= h1 >>> 13;
    h2 = Math.imul(h2 ^ v, 0x5bd1e995);
    h2 ^= h2 >>> 15;
  }
  return `${img.width}x${img.height}:${(h1 >>> 0).toString(16)}:${(h2 >>> 0).toString(16)}`;
}
