import type { Point } from '../types.js';
import { applyTransform, type SymmetryTransform } from '../engine/symmetry.js';
import type { Mask } from '../engine/mask.js';
import type { PixelSource } from '../engine/mask-ops.js';
import type { PixelRect } from '../utils/image-diff.js';
import { layerPixels, planFill, readRegion, type FillResult } from './fill.js';

export interface FillPatch { x: number; y: number; before: ImageData; after: ImageData }

const CHUNK_PIXELS = 256 * 1024;

/** A copy's area and the mirror image of the tapped one must cover this much of each other, so that a wobbly twin still counts. */
const LIKENESS = 0.6;
/** How many of an area's pixels are looked at to compare it. */
const SAMPLES = 20_000;
/** How many areas a copy looks for its counterpart in. */
const TRIES = 4;
/** Cells along the longer side of an area when looking for its deep points. */
const GRID = 256;

type Area = Pick<FillResult, 'bounds' | 'count' | 'contains'>;

/**
 * planFill from pixel (x, y) and from each symmetric copy of it, as one edit:
 * patches that don't overlap. A copy is filled only if the area it falls in is
 * a counterpart of the tapped one, or a shape drawn on one side only would
 * have the mirrored fill flood the page on the other. Each area is found on
 * the layer as it is, not as the areas before it left it, so the result
 * doesn't depend on their order and a fill can't run on through a neighbour
 * that has just taken the same colour. A copy in an area already filled is
 * done: a background is filled once. With `limit` each stays where that has
 * coverage; what has none counts as beyond the document's edge does. With
 * `look` the areas are those of what it shows, painted on the layer.
 */
export function* planSymmetricFill(
  ctx: CanvasRenderingContext2D, x: number, y: number, transforms: readonly SymmetryTransform[],
  color: string, tolerance?: number, keepAlpha = false, limit: Mask | null = null, look?: PixelSource,
): Generator<void, FillPatch[]> {
  const { width, height } = ctx.canvas;
  const shown = (px: number, py: number) => px >= 0 && py >= 0 && px < width && py < height && (!limit || limit.at(px, py) !== 0);
  /** One area and its edit, apart: up to 31 areas are kept until the end, so without what finding them took. */
  const find = function* (px: number, py: number): Generator<void, { area: Area; patch: FillPatch | null } | null> {
    const result = yield* planFill(ctx, px, py, color, tolerance, keepAlpha, limit, look);
    return result && { area: yield* compact(result), patch: result.patch };
  };
  const first = yield* find(x, y);
  if (!first) return [];
  const tapped = first.area;
  let patches: FillPatch[] = first.patch ? [first.patch] : [];
  first.patch = null;
  if (transforms.length < 2) return patches;
  let held = patches.reduce(pixelsOf, 0);
  // Every area found so far; kinds of copies often fall in the same one, a background above all.
  const found: { area: Area; patch: FillPatch | null; filled: boolean }[] = [{ area: tapped, patch: null, filled: true }];
  let deep: Point[] | null = null;
  for (const t of transforms.slice(1)) {
    const tried = new Set<Area>();
    /** Looks at the area pixel (px, py) falls in under this copy; true when there is nothing more to look for. */
    const lookAt = function* (px: number, py: number): Generator<void, boolean> {
      // Its middle, so a pixel's copy is a pixel and never falls between two.
      const at = applyTransform(t, px + 0.5, py + 0.5);
      const ax = Math.floor(at.x), ay = Math.floor(at.y);
      if (!shown(ax, ay)) return false;
      let hit = found.find(f => f.area.contains(ax, ay));
      if (!hit) {
        const other = yield* find(ax, ay);
        if (!other) return false;
        hit = { ...other, filled: false };
        found.push(hit);
      }
      if (hit.filled) return true;
      if (tried.has(hit.area)) return false;
      tried.add(hit.area);
      const patch = hit.patch;
      if (yield* counterparts(tapped, hit.area, t, shown)) {
        hit.filled = true;
        // Only `patches` holds it now, and lets go of it when it is merged.
        hit.patch = null;
        if (patch) {
          patches.push(patch);
          held = pixelsOf(held, patch);
        }
      }
      return hit.filled;
    };
    if (!(yield* lookAt(x, y))) {
      // The tap's own image is off the document, or on an outline: other points of its area may do.
      deep ??= deepPoints(tapped);
      for (const p of deep) if (tried.size >= TRIES || (yield* lookAt(p.x, p.y))) break;
    }
    // Areas that wind around each other each hold most of the document.
    if (held > 2 * width * height) {
      patches = yield* separate(ctx, patches);
      held = patches.reduce(pixelsOf, 0);
    }
  }
  return yield* separate(ctx, patches);
}

/** The same area with a bit for each pixel of its bounds instead of a byte for each of the region searched. */
function* compact({ bounds, count, contains, mask }: FillResult): Generator<void, Area> {
  if (!mask) return { bounds, count, contains };
  const { x, y, w, h } = bounds;
  const bits = new Uint8Array(Math.ceil((w * h) / 8));
  const rows = Math.max(1, Math.floor(CHUNK_PIXELS / w));
  for (let row = 0; row < h; row++) {
    const from = (y - mask.y + row) * mask.w + x - mask.x;
    for (let col = 0, i = row * w; col < w; col++, i++) if (mask.data[from + col] === 1) bits[i >> 3] |= 1 << (i & 7);
    if ((row + 1) % rows === 0) yield;
  }
  return {
    bounds, count,
    contains: (cx, cy) => {
      if (cx < x || cy < y || cx >= x + w || cy >= y + h) return false;
      const i = (cy - y) * w + cx - x;
      return (bits[i >> 3] & (1 << (i & 7))) !== 0;
    },
  };
}

const pixelsOf = (n: number, p: FillPatch) => n + p.before.width * p.before.height;

/** Whether there can be something at a pixel: it is on the document, and selected if anything is. */
type Shown = (x: number, y: number) => boolean;

/** Whether `t` takes area `a` to area `b`, as far as both show. */
function* counterparts(a: Area, b: Area, t: SymmetryTransform, shown: Shown): Generator<void, boolean> {
  // A turn or mirror image, undone.
  const back = { a: t.a, b: t.c, c: t.b, d: t.d, e: 0 - t.a * t.e - t.b * t.f, f: 0 - t.c * t.e - t.d * t.f };
  const inB = yield* covered(b, a, back, shown);
  // What of `b` comes from beyond the document's edge can't be compared; it may be a cut-off shape's rest, but not most of a page.
  if (inB.share < LIKENESS || inB.seen * 4 < inB.all) return false;
  return (yield* covered(a, b, t, shown)).share >= LIKENESS;
}

/** How much of `area`, moved by `t`, lies on `other`, give or take 2 pixels, of what of it shows there. */
function* covered(area: Area, other: Area, t: SymmetryTransform, shown: Shown): Generator<void, { share: number; seen: number; all: number }> {
  const step = Math.max(1, Math.floor(Math.sqrt(area.count / SAMPLES)));
  const { x, y, w, h } = area.bounds;
  let all = 0, seen = 0, on = 0, visits = 0;
  for (let py = y + (Math.min(step, h) >> 1); py < y + h; py += step) {
    for (let px = x + (Math.min(step, w) >> 1); px < x + w; px += step) {
      if (!area.contains(px, py)) continue;
      all++;
      const at = applyTransform(t, px + 0.5, py + 0.5);
      const ax = Math.floor(at.x), ay = Math.floor(at.y);
      if (!shown(ax, ay)) continue;
      seen++;
      if (NEAR.some(([dx, dy]) => other.contains(ax + dx, ay + dy))) on++;
    }
    visits += w / step;
    if (visits > CHUNK_PIXELS) { visits = 0; yield; }
  }
  return { share: seen ? on / seen : 0, seen, all };
}

/** Antialiased outlines and tilted lines leave a thin area a pixel or two off its image. */
const NEAR = [0, 1, 2].flatMap(r => r === 0 ? [[0, 0]] : [[-r, 0], [r, 0], [0, -r], [0, r], [-r, -r], [r, -r], [-r, r], [r, r]]);

/** Up to about 1000 points of an area, those farthest from its edge first. */
function deepPoints(area: Area): Point[] {
  const { bounds } = area;
  const step = Math.ceil(Math.max(bounds.w, bounds.h) / GRID);
  const w = Math.ceil(bounds.w / step), h = Math.ceil(bounds.h / step);
  // Steps to the nearest cell outside, counted from both corners; a border of outside cells runs around.
  const row = w + 2, depth = new Uint16Array(row * (h + 2));
  const at = (i: number): Point => ({ x: bounds.x + (i % row - 1) * step, y: bounds.y + (Math.floor(i / row) - 1) * step });
  const cells: number[] = [];
  for (let i = row; i < row * (h + 1); i++) {
    if (i % row === 0 || i % row > w) continue;
    const p = at(i);
    if (!area.contains(p.x, p.y)) continue;
    cells.push(i);
    depth[i] = 1 + Math.min(depth[i - 1], depth[i - row]);
  }
  for (const i of [...cells].reverse()) depth[i] = Math.min(depth[i], 1 + depth[i + 1], 1 + depth[i + row]);
  const every = Math.ceil(cells.length / 1000);
  return cells.sort((p, q) => depth[q] - depth[p]).filter((_, i) => i % every === 0).map(at);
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
    const before = yield* readRegion(layerPixels(ctx), rect.x, rect.y, rect.w, rect.h);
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
