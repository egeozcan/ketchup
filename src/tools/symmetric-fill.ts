import type { Point } from '../types.js';
import { applyTransform, type SymmetryTransform } from '../engine/symmetry.js';
import type { PixelRect } from '../utils/image-diff.js';
import { planFill, readRegion } from './fill.js';

export interface FillPatch { x: number; y: number; before: ImageData; after: ImageData }

const CHUNK_PIXELS = 256 * 1024;

/** The document pixels a fill at pixel (x, y) starts from: its own, then each copy's that is on the document. */
export function fillPoints(transforms: readonly SymmetryTransform[], x: number, y: number, docWidth: number, docHeight: number): Point[] {
  const out = [{ x, y }];
  for (const t of transforms.slice(1)) {
    // Its middle, so a pixel's copy is a pixel and never falls between two.
    const p = applyTransform(t, x + 0.5, y + 0.5);
    const px = Math.floor(p.x), py = Math.floor(p.y);
    if (px < 0 || py < 0 || px >= docWidth || py >= docHeight || out.some(q => q.x === px && q.y === py)) continue;
    out.push({ x: px, y: py });
  }
  return out;
}

/**
 * planFill from every point, as one edit: patches that don't overlap. Each
 * area is found on the layer as it is, not as the areas before it left it, so
 * the result doesn't depend on their order and a fill can't run on through a
 * neighbour that has just taken the same colour. A point inside an area
 * already found is skipped: a background is filled once.
 */
export function* planSymmetricFill(
  ctx: CanvasRenderingContext2D, points: readonly Point[], color: string, tolerance?: number, keepAlpha = false,
): Generator<void, FillPatch[]> {
  let patches: FillPatch[] = [];
  let held = 0;
  let left = [...points];
  while (left.length > 0) {
    const [p, ...rest] = left;
    const result = yield* planFill(ctx, p.x, p.y, color, tolerance, keepAlpha);
    left = result ? rest.filter(q => !result.contains(q.x, q.y)) : rest;
    if (!result?.patch) continue;
    patches.push(result.patch);
    held += result.patch.before.width * result.patch.before.height;
    // Areas that wind around each other each hold most of the document.
    if (held > 2 * ctx.canvas.width * ctx.canvas.height) {
      patches = yield* separate(ctx, patches);
      held = patches.reduce((n, q) => n + q.before.width * q.before.height, 0);
    }
  }
  return yield* separate(ctx, patches);
}

const rectOf = (p: FillPatch): PixelRect => ({ x: p.x, y: p.y, w: p.before.width, h: p.before.height });
const overlap = (a: PixelRect, b: PixelRect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
function around(a: PixelRect, b: PixelRect): PixelRect {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

/** Patches whose rectangles overlap made into one, so each pixel is written, undone and redone by one patch only. */
function* separate(ctx: CanvasRenderingContext2D, patches: FillPatch[]): Generator<void, FillPatch[]> {
  let groups: { rect: PixelRect; patches: FillPatch[] }[] = [];
  for (const patch of patches) {
    let group = { rect: rectOf(patch), patches: [patch] };
    for (let hit; (hit = groups.find(g => overlap(g.rect, group.rect)));) {
      groups = groups.filter(g => g !== hit);
      group = { rect: around(group.rect, hit.rect), patches: [...hit.patches, ...group.patches] };
    }
    groups.push(group);
  }
  const out: FillPatch[] = [];
  for (const { rect, patches: members } of groups) {
    if (members.length === 1) {
      out.push(members[0]);
      continue;
    }
    const before = yield* readRegion(ctx, rect.x, rect.y, rect.w, rect.h);
    const after = new ImageData(rect.w, rect.h);
    after.data.set(before.data);
    yield;
    const to = new Uint32Array(after.data.buffer);
    for (const p of members) {
      const { width: w, height: h } = p.before;
      const was = new Uint32Array(p.before.data.buffer, p.before.data.byteOffset, w * h);
      const is = new Uint32Array(p.after.data.buffer, p.after.data.byteOffset, w * h);
      const rows = Math.max(1, Math.floor(CHUNK_PIXELS / w));
      for (let y = 0; y < h; y++) {
        const at = (p.y - rect.y + y) * rect.w + p.x - rect.x;
        // Only what this area painted: the rest of its rectangle may be another's.
        for (let x = 0, i = y * w; x < w; x++, i++) if (is[i] !== was[i]) to[at + x] = is[i];
        if ((y + 1) % rows === 0) yield;
      }
    }
    out.push({ x: rect.x, y: rect.y, before, after });
  }
  return out;
}
