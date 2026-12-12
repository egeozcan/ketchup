import type { SerializedLayer } from '../storage/types.js';
import { unionRect, type PixelRect } from './image-diff.js';

export const MAX_LAYER_PATCHES = 64;
type Overlay = NonNullable<SerializedLayer['patches']>[number];

function rect(p: Overlay): PixelRect {
  return { x: p.x, y: p.y, w: p.width, h: p.height };
}

function area(r: PixelRect) {
  return r.w * r.h;
}

// Bound both the search and the cost of reading unchanged pixels. Each box
// can cover up to twice the area of its original, unmerged rectangles.
function compact(regions: PixelRect[]) {
  const groups: { box: PixelRect; pixels: number }[] = [];
  for (const r of regions) {
    let best: (typeof groups)[number] | undefined;
    let cost = Infinity;
    for (const group of groups) {
      const combined = area(unionRect(group.box, r));
      const extra = combined - area(group.box);
      if (combined <= (group.pixels + area(r)) * 2 && extra < cost) {
        best = group;
        cost = extra;
      }
    }
    if (best) {
      best.box = unionRect(best.box, r);
      best.pixels += area(r);
    } else {
      if (groups.length >= MAX_LAYER_PATCHES) return null;
      groups.push({ box: r, pixels: area(r) });
    }
  }
  return groups.map(g => g.box);
}

/** Keep unaffected overlays in replay order and append fresh layer pixels last. */
export function planLayerPatches(regions: PixelRect[], previous: Overlay[], width: number, height: number) {
  // Undo can clip a patch at a resized layer's edge. Checkpoint in that case.
  if (!regions.length || regions.some(r => r.x < 0 || r.y < 0 || r.x + r.w > width || r.y + r.h > height)) return null;
  const reads = compact(regions);
  if (!reads) return null;
  const keepOutside = (boxes: PixelRect[]) => previous.filter(p => !boxes.some(r =>
    r.x <= p.x && r.y <= p.y && r.x + r.w >= p.x + p.width && r.y + r.h >= p.y + p.height));
  const fits = (boxes: PixelRect[], kept: Overlay[]) => boxes.length + kept.length <= MAX_LAYER_PATCHES &&
    boxes.reduce((n, r) => n + area(r), 0) + kept.reduce((n, p) => n + p.width * p.height, 0) <= width * height / 4;
  const retained = keepOutside(reads);
  if (fits(reads, retained)) return { reads, retained };

  // Extra pixels between edits must never force an otherwise avoidable checkpoint.
  if (regions.length <= MAX_LAYER_PATCHES && regions.length !== reads.length) {
    const original = keepOutside(regions);
    if (fits(regions, original)) return { reads: regions, retained: original };
  }

  // Under pressure, fold overlapping old pixels into this snapshot. Only the
  // new rectangles need encoding, all other stored refs remain reusable.
  const untouched: Overlay[] = [];
  const refresh = [...regions];
  for (const p of retained) {
    const overlaps = reads.some(r => r.x < p.x + p.width && r.x + r.w > p.x &&
      r.y < p.y + p.height && r.y + r.h > p.y);
    if (overlaps) refresh.push(rect(p));
    else untouched.push(p);
  }
  const combined = compact(refresh);
  return combined && fits(combined, untouched) ? { reads: combined, retained: untouched } : null;
}
