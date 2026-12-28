// Bends what is on a layer: a field that says for every point where its pixel
// comes from, the steps of a brush that change it, and the pixels it gives.
// (docs/plans/2026-12-27-smudge-liquify-gradients-filters-plan.md, §3.2)

import { applyTransform, type SymmetryTransform } from './symmetry.js';
import type { PixelRect } from '../utils/image-diff.js';

/** Pixels from one node of a field to the next. Between them it is a mixture of the four around. */
const NODE = 4;
/** Nodes along the side of a field's tile, which so lies over a tile of pixels, but for half a node's way. */
const SIDE = 64, SHIFT = 6, WITHIN = SIDE - 1;
/** Two numbers to a node. */
const ROW = SIDE * 2, NUMBERS = SIDE * ROW;
export const FIELD_TILE_BYTES = NUMBERS * Float32Array.BYTES_PER_ELEMENT;

/** The side of a tile of pixels. */
export const PIXEL_TILE = SIDE * NODE;
const PIXEL_SHIFT = 8, PIXEL_WITHIN = PIXEL_TILE - 1;

/** What moves a pixel by less than this moves it by nothing, and it stays the very byte it was. */
const LEAST = 1 / 64;

/** A brush goes on by so much of its radius in a push, or what it bends would fold. */
const PUSH_STEP = 1 / 16;
/** And where time does the bending while it moves, that is shared out among places so far apart, or a quick one would leave gaps. */
const REACH_STEP = 1 / 2;
/** A frame that took longer, as the page was busy, counts for no more milliseconds. */
const MOST_AT_ONCE = 50;

/** What a second does at full strength in the middle of the brush: a twirl turns, */
const TURN = Math.PI / 2;
/** a pinch or bloat draws in or pushes out by this share of the way to the middle, */
const DRAW = 0.8;
/** and what is restored goes back by so many times itself. */
const RESTORE = 4;

/** Where more copies than this lie one on the other, each does less, or together they would fold what they bend. */
const COPIES_TOGETHER = 4;

/** A side of a cell that comes from more pixels than this is made of several samples, or lines that are squeezed would break up into dots, */
const STRETCHED = 1.25;
/** of so many at most. */
const MOST_SAMPLES = 4;

/** What a press does. The names are stored. */
export const LIQUIFY_WAYS = ['push', 'twirl-right', 'twirl-left', 'pinch', 'bloat', 'restore'] as const;
export type LiquifyWay = typeof LIQUIFY_WAYS[number];

/** For each node how far off its pixel lies, across and down, row by row; null where all of them stay. */
type FieldTile = Float32Array | null;

/**
 * Where each point of a page takes its pixel from: from beside it, by what is
 * said here. A value: a change is another field, which shares every tile that
 * is as it was.
 */
export class BendField {
  readonly cols: number;
  readonly rows: number;

  constructor(readonly width: number, readonly height: number, readonly tiles: readonly FieldTile[]) {
    ({ cols: this.cols, rows: this.rows } = tilesOver(width, height));
  }

  /** Nothing is bent. */
  static none(width: number, height: number): BendField {
    const { cols, rows } = tilesOver(width, height);
    return new BendField(width, height, new Array<FieldTile>(cols * rows).fill(null));
  }

  get isFlat(): boolean { return this.tiles.every(tile => !tile); }
}

/** The last node along a side: on the page's edge, or the first beyond it. */
const lastNode = (side: number) => Math.ceil(side / NODE);
const tilesOver = (width: number, height: number) => ({ cols: (lastNode(width) >> SHIFT) + 1, rows: (lastNode(height) >> SHIFT) + 1 });

/** Bytes of all the tiles that these fields have, those they share counted once. */
export function fieldBytes(fields: readonly BendField[]): number {
  return new Set(fields.flatMap(({ tiles }) => tiles.filter(tile => tile))).size * FIELD_TILE_BYTES;
}

/** The pixels for which nodes of a tile count: a box of them, first and last. */
function pixelsAbout({ cols, width, height }: BendField, index: number, { x0, y0, x1, y1 }: NodeBox): PixelRect | null {
  const col = index % cols << SHIFT, row = Math.floor(index / cols) << SHIFT;
  const left = Math.max(0, (col + x0 - 1) * NODE), top = Math.max(0, (row + y0 - 1) * NODE);
  const w = Math.min(width, (col + x1 + 1) * NODE) - left, h = Math.min(height, (row + y1 + 1) * NODE) - top;
  return w > 0 && h > 0 ? { x: left, y: top, w, h } : null;
}

/** Where one field gives other pixels than another of the same page. */
export function fieldChanges(from: BendField, to: BendField): PixelRect[] {
  const changes: PixelRect[] = [];
  to.tiles.forEach((tile, index) => {
    const was = from.tiles[index];
    if (tile === was) return;
    const box = noNodes();
    for (let i = 0; i < NUMBERS; i += 2) {
      if ((tile ? tile[i] : 0) !== (was ? was[i] : 0) || (tile ? tile[i + 1] : 0) !== (was ? was[i + 1] : 0)) include(box, i >> 1 & WITHIN, i >> 1 + SHIFT);
    }
    const rect = pixelsAbout(to, index, box);
    if (rect) changes.push(rect);
  });
  return changes;
}

/** Nodes of a tile, from the first column and row to the last. */
interface NodeBox { x0: number; y0: number; x1: number; y1: number }

const noNodes = (): NodeBox => ({ x0: SIDE, y0: SIDE, x1: -1, y1: -1 });

function include(box: NodeBox, x: number, y: number) {
  if (x < box.x0) box.x0 = x;
  if (x > box.x1) box.x1 = x;
  if (y < box.y0) box.y0 = y;
  if (y > box.y1) box.y1 = y;
}

/** How far each node of a tile is to be moved in a step, or how much of it is to be restored, by all the copies together. */
interface Sums { numbers: Float32Array; box: NodeBox }

export interface BendBrush {
  way: LiquifyWay;
  /** Across, in document pixels. */
  size: number;
  /** 0 to 1. */
  strength: number;
  /** The copies it is laid in, itself first. */
  symmetry: readonly SymmetryTransform[];
}

/** Where the pointer is, and how hard it presses, 0 to 1. */
export interface BendPoint { x: number; y: number; pressure: number }

/** One place of the brush in a step: the copy's middle, which way it goes, and whether it is a mirror image. */
interface Copy { x: number; y: number; vx: number; vy: number; mirrored: boolean }

/**
 * One press of the brush on a field, which stays as it is; what the press
 * makes of it is another. What it has to do waits for `lay`, which can do it a
 * bit at a time.
 */
export class Bend {
  private _tiles: FieldTile[];
  /** The tiles this press has made, which it may write on again once a step is through with them. */
  private _own = new Set<Float32Array>();
  private _spare: Float32Array[] = [];
  private _spareSums: Float32Array[] = [];
  /** Where the brush is, and what is left of the pointer's way. */
  private _at: BendPoint;
  private _way: BendPoint[] = [];
  /** Steps that time has yet to do, how long each takes in seconds, and how far they are apart. */
  private _due = { steps: 0, seconds: 0, apart: 0 };
  private _step: Iterator<void> | null = null;
  private _touched: PixelRect[] = [];
  private _hasWorked = false;
  private readonly _radius: number;

  constructor(private _field: BendField, private _brush: BendBrush, start: BendPoint) {
    this._tiles = [..._field.tiles];
    this._radius = _brush.size / 2;
    this._at = start;
  }

  /** Whether time bends, and not the pointer's way. */
  get goesByTime(): boolean { return this._brush.way !== 'push'; }

  /** Whether anything has been done at all, be it for nothing. */
  get hasWorked(): boolean { return this._hasWorked; }

  /** The field as it is now, up to the last whole step. */
  get field(): BendField { return new BendField(this._field.width, this._field.height, this._tiles); }

  /** The pointer has gone there. */
  moveTo(point: BendPoint) {
    this._way.push(point);
  }

  /** Time has gone by. What it does is a frame's at most, also where a busy page has left the last one's undone. */
  pass(ms: number) {
    if (!this.goesByTime || this._due.steps > 0 || !(ms > 0)) return;
    let length = 0, from = this._at;
    for (const to of this._way) {
      length += Math.hypot(to.x - from.x, to.y - from.y);
      from = to;
    }
    const steps = Math.max(1, Math.ceil(length / (this._radius * REACH_STEP)));
    this._due = { steps, seconds: Math.min(MOST_AT_ONCE, ms) / 1000 / steps, apart: length / steps };
  }

  /** Does what there is to do, for `ms` or a little longer, and says whether any of it is left. Throws where there is no memory for it. */
  lay(ms = Infinity): boolean {
    const until = performance.now() + ms;
    while (this._step ??= this._next()) {
      while (!this._step.next().done) if (performance.now() >= until) return true;
      this._step = null;
      if (performance.now() >= until) return this._isLeft;
    }
    return false;
  }

  /** What there is left to do won't be done. */
  dropWaiting() {
    this._way = [];
    this._due.steps = 0;
    this._step = null;
  }

  /** Where pixels are others since this was last asked. The boxes may overlap. */
  takeTouched(): PixelRect[] {
    const touched = this._touched;
    this._touched = [];
    return touched;
  }

  /** The field it leaves, to be kept: what is moved by next to nothing is where it was, and tiles of nothing else are none. */
  finish(): BendField {
    const tiles = this._tiles.map(tile => {
      if (!tile || !this._own.has(tile)) return tile;
      let isMoved = false;
      for (let i = 0; i < NUMBERS; i += 2) {
        if (Math.abs(tile[i]) >= LEAST || Math.abs(tile[i + 1]) >= LEAST) isMoved = true;
        else tile[i] = tile[i + 1] = 0;
      }
      return isMoved ? tile : null;
    });
    this._own.clear();
    this._spare = this._spareSums = [];
    return new BendField(this._field.width, this._field.height, tiles);
  }

  private get _isLeft(): boolean { return this.goesByTime ? this._due.steps > 0 : this._way.length > 0; }

  /** The next step, if there is one to do. */
  private _next(): Iterator<void> | null {
    if (!this._isLeft) return null;
    const from = this._at;
    if (this.goesByTime) {
      const { steps, seconds, apart } = this._due;
      this._due.steps--;
      this._at = this._goOn(steps === 1 ? Infinity : apart);
      return this._work(0, 0, seconds);
    }
    this._at = this._goOn(this._radius * PUSH_STEP);
    const vx = this._at.x - from.x, vy = this._at.y - from.y;
    return vx || vy ? this._work(vx, vy, 1) : this._next();
  }

  /** Takes so much off the way, or what is left of it, and says where that leads. */
  private _goOn(length: number): BendPoint {
    let at = this._at;
    while (this._way.length) {
      const [to] = this._way, far = Math.hypot(to.x - at.x, to.y - at.y);
      if (far > length) {
        const t = length / far;
        return { x: at.x + (to.x - at.x) * t, y: at.y + (to.y - at.y) * t, pressure: at.pressure + (to.pressure - at.pressure) * t };
      }
      length -= far;
      at = to;
      this._way.shift();
    }
    return at;
  }

  /** One step of all copies: first what they do together is added up, then the field is looked up by that. */
  private *_work(vx: number, vy: number, amount: number): Generator<void, void> {
    this._hasWorked = true;
    const { x, y, pressure } = this._at;
    const copies = this._brush.symmetry.map((t): Copy => ({
      ...applyTransform(t, x, y), vx: t.a * vx + t.c * vy, vy: t.b * vx + t.d * vy, mirrored: t.a * t.d - t.b * t.c < 0,
    }));
    const share = amount * this._brush.strength * pressure * Math.min(1, COPIES_TOGETHER / mostTogether(copies, this._radius));
    const sums = new Map<number, Sums>();
    for (const copy of copies) {
      this._add(sums, copy, share);
      yield;
    }
    const made: [index: number, tile: Float32Array][] = [];
    for (const [index, { numbers, box }] of sums) {
      const tile = this._brush.way === 'restore' ? this._restored(index, numbers, box) : this._moved(index, numbers, box);
      if (tile) made.push([index, tile]);
      yield;
    }
    for (const [index, tile] of made) {
      const was = this._tiles[index], rect = pixelsAbout(this._field, index, sums.get(index)!.box);
      this._tiles[index] = tile;
      this._own.add(tile);
      // Nothing reads what was there before the step any more.
      if (was && this._own.delete(was)) this._spare.push(was);
      if (rect) this._touched.push(rect);
    }
    for (const { numbers, box: { x0, y0, x1, y1 } } of sums.values()) {
      for (let row = y0; row <= y1; row++) numbers.fill(0, row * ROW + x0 * 2, row * ROW + (x1 + 1) * 2);
      this._spareSums.push(numbers);
    }
  }

  /** Adds what one copy does to the nodes within it. */
  private _add(sums: Map<number, Sums>, { x, y, vx, vy, mirrored }: Copy, share: number) {
    const { width, height, cols } = this._field, { way } = this._brush, radius = this._radius, square = radius * radius;
    const angle = way === 'twirl-right' || way === 'twirl-left' ? TURN * share * ((way === 'twirl-right') === mirrored ? 1 : -1) : 0;
    const draw = way === 'pinch' ? DRAW * share : way === 'bloat' ? -DRAW * share : 0;
    const restore = Math.min(1, RESTORE * share);
    const last = Math.min(lastNode(height), Math.floor((y + radius) / NODE));
    for (let row = Math.max(0, Math.ceil((y - radius) / NODE)); row <= last; row++) {
      const dy = row * NODE - y, half = Math.sqrt(Math.max(0, square - dy * dy));
      const from = Math.max(0, Math.ceil((x - half) / NODE)), to = Math.min(lastNode(width), Math.floor((x + half) / NODE));
      for (let col = from; col <= to;) {
        const index = (row >> SHIFT) * cols + (col >> SHIFT), end = Math.min(to, col | WITHIN);
        let sum = sums.get(index);
        if (!sum) sums.set(index, sum = { numbers: this._spareSums.pop() ?? new Float32Array(NUMBERS), box: noNodes() });
        const { numbers, box } = sum;
        include(box, col & WITHIN, row & WITHIN);
        include(box, end & WITHIN, row & WITHIN);
        for (let i = (row & WITHIN) * ROW + (col & WITHIN) * 2; col <= end; col++, i += 2) {
          const dx = col * NODE - x, rest = 1 - (dx * dx + dy * dy) / square, weight = rest * rest;
          if (way === 'push') {
            numbers[i] -= vx * share * weight;
            numbers[i + 1] -= vy * share * weight;
          } else if (way === 'restore') {
            numbers[i] += restore * weight;
          } else if (draw) {
            numbers[i] += dx * draw * weight;
            numbers[i + 1] += dy * draw * weight;
          } else {
            // (A frame turns by less than a tenth, for which this is exact.)
            const a = angle * weight, s = a * (1 - a * a / 6 * (1 - a * a / 20)), c = -a * a / 2 * (1 - a * a / 12);
            numbers[i] += dx * c - dy * s;
            numbers[i + 1] += dx * s + dy * c;
          }
        }
      }
    }
  }

  /** A tile to write on that is what this one is now, or nothing but zeros. */
  private _copyOf(index: number): Float32Array {
    const was = this._tiles[index], tile = this._spare.pop();
    if (!tile) return was ? was.slice() : new Float32Array(NUMBERS);
    if (was) tile.set(was);
    else tile.fill(0);
    return tile;
  }

  /** A tile as it is once each of its nodes takes what lies so far off, with what that has been moved by. */
  private _moved(index: number, by: Float32Array, { x0, y0, x1, y1 }: NodeBox): Float32Array {
    const { cols, width, height } = this._field, tiles = this._tiles, tile = this._copyOf(index);
    const left = index % cols << SHIFT, top = Math.floor(index / cols) << SHIFT;
    const lastX = lastNode(width), lastY = lastNode(height);
    const at = (x: number, y: number, axis: number) => tiles[(y >> SHIFT) * cols + (x >> SHIFT)]?.[(y & WITHIN) * ROW + (x & WITHIN) * 2 + axis] ?? 0;
    let known = -1, from: FieldTile = null;
    for (let row = y0; row <= y1; row++) {
      for (let col = x0, i = row * ROW + x0 * 2; col <= x1; col++, i += 2) {
        const dx = by[i], dy = by[i + 1];
        if (dx === 0 && dy === 0) continue;
        // Beyond the page it goes on as it is at the edge.
        const x = Math.max(0, Math.min(lastX, left + col + dx / NODE)), y = Math.max(0, Math.min(lastY, top + row + dy / NODE));
        const nx = Math.floor(x), ny = Math.floor(y), fx = x - nx, fy = y - ny;
        if ((nx & WITHIN) < WITHIN && (ny & WITHIN) < WITHIN) {
          const there = (ny >> SHIFT) * cols + (nx >> SHIFT);
          if (there !== known) from = tiles[known = there];
          if (!from) {
            tile[i] = dx;
            tile[i + 1] = dy;
            continue;
          }
          const k = (ny & WITHIN) * ROW + (nx & WITHIN) * 2, a = (1 - fx) * (1 - fy), b = fx * (1 - fy), c = (1 - fx) * fy, d = fx * fy;
          tile[i] = dx + from[k] * a + from[k + 2] * b + from[k + ROW] * c + from[k + ROW + 2] * d;
          tile[i + 1] = dy + from[k + 1] * a + from[k + 3] * b + from[k + ROW + 1] * c + from[k + ROW + 3] * d;
          continue;
        }
        const right = Math.min(lastX, nx + 1), below = Math.min(lastY, ny + 1);
        for (let axis = 0; axis < 2; axis++) {
          tile[i + axis] = by[i + axis]
            + (at(nx, ny, axis) * (1 - fx) + at(right, ny, axis) * fx) * (1 - fy) + (at(nx, below, axis) * (1 - fx) + at(right, below, axis) * fx) * fy;
        }
      }
    }
    return tile;
  }

  /** One as it is once so much of what its nodes are moved by is taken back; null where none of them is moved. */
  private _restored(index: number, share: Float32Array, { x0, y0, x1, y1 }: NodeBox): Float32Array | null {
    if (!this._tiles[index]) return null;
    const tile = this._copyOf(index);
    for (let row = y0; row <= y1; row++) {
      for (let i = row * ROW + x0 * 2, end = row * ROW + x1 * 2; i <= end; i += 2) {
        const left = 1 - Math.min(1, share[i]);
        tile[i] *= left;
        tile[i + 1] *= left;
      }
    }
    return tile;
  }
}

/**
 * How many of these circles there are at most over one spot. That is a crossing
 * of two of them, or they are all but one; and as each copy sees the others as
 * the first does, one of the two can be that.
 */
function mostTogether(copies: readonly Copy[], radius: number): number {
  if (copies.length <= COPIES_TOGETHER) return 1;
  const over = (x: number, y: number) => copies.reduce((n, copy) => n + (Math.hypot(copy.x - x, copy.y - y) <= radius * (1 + 1e-9) ? 1 : 0), 0);
  const [first] = copies;
  let most = over(first.x, first.y);
  for (const { x, y } of copies) {
    const dx = x - first.x, dy = y - first.y, apart = Math.hypot(dx, dy);
    if (apart === 0 || apart > 2 * radius) continue;
    const off = Math.sqrt(radius * radius - apart * apart / 4) / apart;
    for (const side of [off, -off]) most = Math.max(most, over(first.x + dx / 2 - dy * side, first.y + dy / 2 + dx * side));
  }
  return most;
}

/** The pixels that are bent, as they were: tiles of 256² that are read as they are needed, a word for each pixel. */
export interface Originals {
  /** A tile, row by row, each as long as it is within the page. */
  words(col: number, row: number): Uint32Array;
}

/** The numbers of a row of nodes, from `first` on. */
function readNodes({ tiles, cols }: BendField, row: number, first: number, into: Float32Array) {
  const start = (row >> SHIFT) * cols, line = (row & WITHIN) * ROW;
  for (let i = 0, col = first; i < into.length; col++, i += 2) {
    const tile = tiles[start + (col >> SHIFT)], k = line + (col & WITHIN) * 2, dx = tile ? tile[k] : 0, dy = tile ? tile[k + 1] : 0;
    const isMoved = Math.abs(dx) >= LEAST || Math.abs(dy) >= LEAST;
    into[i] = isMoved ? dx : 0;
    into[i + 1] = isMoved ? dy : 0;
  }
}

/** How many samples a side of a cell needs that is so long where it comes from. */
function samplesFor(long: number): number {
  return long <= STRETCHED * NODE ? 1 : Math.min(MOST_SAMPLES, Math.ceil(long / NODE));
}

/** A pixel of the originals, wherever it is on the page. */
function wordAt(originals: Originals, width: number, x: number, y: number): number {
  const col = x >> PIXEL_SHIFT, stride = Math.min(PIXEL_TILE, width - (col << PIXEL_SHIFT));
  return originals.words(col, y >> PIXEL_SHIFT)[(y & PIXEL_WITHIN) * stride + (x & PIXEL_WITHIN)];
}

/**
 * The pixels of `part`, which lies within one tile, as `field` has them.
 * However often something was bent, they are made of the originals in one go,
 * so that nothing gets blurred by being bent again. Where nothing is moved they
 * are the originals, to the byte.
 */
export function bentPixels(field: BendField, originals: Originals, { x: left, y: top, w, h }: PixelRect): ImageData {
  const { width, height } = field, lastX = width - 1, lastY = height - 1;
  const image = new ImageData(w, h), out = new Uint32Array(image.data.buffer);

  // The tile that was read from last, which is that of the next pixel most of the time.
  let nearCol = left >> PIXEL_SHIFT, nearRow = top >> PIXEL_SHIFT, near = originals.words(nearCol, nearRow);
  let stride = Math.min(PIXEL_TILE, width - (nearCol << PIXEL_SHIFT));
  for (let y = 0; y < h; y++) {
    const start = (top + y & PIXEL_WITHIN) * stride + (left & PIXEL_WITHIN);
    out.set(near.subarray(start, start + w), y * w);
  }

  const firstCell = left >> 2, lastCell = left + w - 1 >> 2;
  let above = new Float32Array((lastCell - firstCell + 2) * 2), below = new Float32Array(above.length);
  readNodes(field, top >> 2, firstCell, below);
  for (let cellRow = top >> 2; cellRow <= top + h - 1 >> 2; cellRow++) {
    [above, below] = [below, above];
    readNodes(field, cellRow + 1, firstCell, below);
    const y0 = Math.max(top, cellRow * NODE), y1 = Math.min(top + h, (cellRow + 1) * NODE);
    for (let cell = firstCell, i = 0; cell <= lastCell; cell++, i += 2) {
      const ax = above[i], ay = above[i + 1], bx = above[i + 2], by = above[i + 3], cx = below[i], cy = below[i + 1], dx = below[i + 2], dy = below[i + 3];
      if (!ax && !ay && !bx && !by && !cx && !cy && !dx && !dy) continue;
      const across = samplesFor(Math.max(Math.hypot(NODE + bx - ax, by - ay), Math.hypot(NODE + dx - cx, dy - cy)));
      const down = samplesFor(Math.max(Math.hypot(cx - ax, NODE + cy - ay), Math.hypot(dx - bx, NODE + dy - by)));
      const samples = across * down, x0 = Math.max(left, cell * NODE), x1 = Math.min(left + w, (cell + 1) * NODE);
      for (let y = y0; y < y1; y++) {
        for (let x = x0, k = (y - top) * w + x0 - left; x < x1; x++, k++) {
          // Each colour by its alpha. (All of it stands here and not in functions of its own, or it would take four times as long.)
          let red = 0, green = 0, blue = 0, alpha = 0;
          for (let sample = 0; sample < samples; sample++) {
            // Where the sample lies in the pixel, and in the cell.
            const inX = samples === 1 ? 0.5 : (sample % across + 0.5) / across, inY = samples === 1 ? 0.5 : ((sample / across | 0) + 0.5) / down;
            const fx = (x - cell * NODE + inX) / NODE, fy = (y - cellRow * NODE + inY) / NODE;
            const fromX = x + inX - 0.5 + (ax + (bx - ax) * fx) * (1 - fy) + (cx + (dx - cx) * fx) * fy;
            const fromY = y + inY - 0.5 + (ay + (by - ay) * fx) * (1 - fy) + (cy + (dy - cy) * fx) * fy;
            // Beyond the page it goes on as it is at the edge.
            const px = fromX <= 0 ? 0 : fromX >= lastX ? lastX : fromX, py = fromY <= 0 ? 0 : fromY >= lastY ? lastY : fromY;
            const px0 = px | 0, py0 = py | 0, inTileX = px0 & PIXEL_WITHIN, inTileY = py0 & PIXEL_WITHIN;
            if (px0 >> PIXEL_SHIFT !== nearCol || py0 >> PIXEL_SHIFT !== nearRow) {
              near = originals.words(nearCol = px0 >> PIXEL_SHIFT, nearRow = py0 >> PIXEL_SHIFT);
              stride = Math.min(PIXEL_TILE, width - (nearCol << PIXEL_SHIFT));
            }
            const at = inTileY * stride + inTileX, tl = near[at];
            let tr: number, bl: number, br: number;
            if (inTileX < PIXEL_WITHIN && inTileY < PIXEL_WITHIN && px0 < lastX && py0 < lastY) {
              tr = near[at + 1];
              bl = near[at + stride];
              br = near[at + stride + 1];
            } else {
              const next = Math.min(lastX, px0 + 1), under = Math.min(lastY, py0 + 1);
              tr = wordAt(originals, width, next, py0);
              bl = wordAt(originals, width, px0, under);
              br = wordAt(originals, width, next, under);
            }
            if (tl === tr && tl === bl && tl === br) {
              // An even area, which most of a drawing is.
              if (samples === 1) {
                out[k] = tl;
                alpha = -1;
                break;
              }
              const whole = tl >>> 24;
              red += (tl & 255) * whole;
              green += (tl >>> 8 & 255) * whole;
              blue += (tl >>> 16 & 255) * whole;
              alpha += whole;
              continue;
            }
            const gx = px - px0, gy = py - py0;
            const a = (tl >>> 24) * (1 - gx) * (1 - gy), b = (tr >>> 24) * gx * (1 - gy), c = (bl >>> 24) * (1 - gx) * gy, d = (br >>> 24) * gx * gy;
            red += (tl & 255) * a + (tr & 255) * b + (bl & 255) * c + (br & 255) * d;
            green += (tl >>> 8 & 255) * a + (tr >>> 8 & 255) * b + (bl >>> 8 & 255) * c + (br >>> 8 & 255) * d;
            blue += (tl >>> 16 & 255) * a + (tr >>> 16 & 255) * b + (bl >>> 16 & 255) * c + (br >>> 16 & 255) * d;
            alpha += a + b + c + d;
          }
          if (alpha < 0) continue;
          const opaque = alpha / samples + 0.5 | 0;
          // What is too faint for a byte has no colour either.
          out[k] = opaque === 0 ? 0 : opaque << 24 | (blue / alpha + 0.5 | 0) << 16 | (green / alpha + 0.5 | 0) << 8 | (red / alpha + 0.5 | 0);
        }
      }
    }
  }
  return image;
}
