// src/engine/blur.ts
//
// The filters that look around them: Blur, Sharpen and Pixelate. All of it is
// plain arithmetic on pixels, as a canvas has no blur that is the same in
// every browser, or in a tile as in the whole. A tile comes out to the byte as
// it does in the whole: whatever is averaged lies on a grid of the page, and
// nothing is a running sum.
//
// Beyond its edges a page goes on mirrored, as often as it takes. A row of
// values, be they pixels, those of a reduced picture or cells, stands for a
// strip just as long as the page's side, and its last value for what is left
// of that. Mirroring and averaging can change places, so that is the same edge
// in every picture, and the mirrored page is one again after a filter.

import type { Cells, Filter, Pixels } from './adjustments.js';
import type { PixelRect } from '../utils/image-diff.js';

// ── The grid that is averaged on ────────────────────────────

/** Where the lines of a grid with cells of `side` lie: on whole pixels, whatever that is. */
const lineAt = (i: number, side: number): number => Math.round(i * side);

/** The cell that a pixel is in. */
export function cellAt(pixel: number, side: number): number {
  let cell = Math.floor(pixel / side);
  while (lineAt(cell, side) > pixel) cell--;
  while (lineAt(cell + 1, side) <= pixel) cell++;
  return cell;
}

/** The cells that `rect` of a picture reaches into. */
export function cellsIn({ x, y, w, h }: PixelRect, side: number): PixelRect {
  const left = cellAt(x, side), top = cellAt(y, side);
  return { x: left, y: top, w: cellAt(x + w - 1, side) - left + 1, h: cellAt(y + h - 1, side) - top + 1 };
}

/** The pixels of some cells, also where there is no picture any more. */
export function pixelsOf({ x, y, w, h }: PixelRect, side: number): PixelRect {
  const left = lineAt(x, side), top = lineAt(y, side);
  return { x: left, y: top, w: lineAt(x + w, side) - left, h: lineAt(y + h, side) - top };
}

/** What a mean is multiplied by for 16 bits. */
const TO_16_BITS = 257;

/**
 * Averages pixels to cells, `box` of which are written to `cells`: the
 * premultiplied mean of what there is of each in `pixels`, by how much of the
 * page each pixel stands for.
 */
export function average(pixels: Pixels, cells: Cells, box: PixelRect) {
  const { data, x: left, y: top, w, h, page } = pixels, { side } = cells;
  // How much there is of the picture's last column, and of its last row.
  const lastColumn = Math.ceil(page.width) - 1, lastRow = Math.ceil(page.height) - 1;
  const ofColumn = page.width - lastColumn, ofRow = page.height - lastRow, isPart = ofColumn < 1;
  const columns = Array.from({ length: box.w + 1 }, (_, i) => Math.max(left, Math.min(left + w, lineAt(box.x + i, side))) - left);
  const sums = new Float64Array(box.w * 4);
  for (let row = 0; row < box.h; row++) {
    const from = Math.max(top, lineAt(box.y + row, side)), to = Math.min(top + h, lineAt(box.y + row + 1, side));
    sums.fill(0);
    let high = 0;
    for (let y = from; y < to; y++) {
      const share = y === lastRow ? ofRow : 1;
      high += share;
      for (let cell = 0, i = ((y - top) * w + columns[0]) * 4; cell < box.w; cell++) {
        let red = 0, green = 0, blue = 0, alpha = 0;
        for (const end = ((y - top) * w + columns[cell + 1]) * 4; i < end; i += 4) {
          let a = data[i + 3];
          if (!a) continue;
          if (isPart && left + (i >> 2) % w === lastColumn) a *= ofColumn;
          red += data[i] * a;
          green += data[i + 1] * a;
          blue += data[i + 2] * a;
          alpha += a;
        }
        const at = cell * 4;
        sums[at] += red * share;
        sums[at + 1] += green * share;
        sums[at + 2] += blue * share;
        sums[at + 3] += alpha * share;
      }
    }
    for (let cell = 0, to = ((box.y + row - cells.y) * cells.w + box.x - cells.x) * 4; cell < box.w; cell++, to += 4) {
      const wide = columns[cell + 1] - columns[cell], area = high * (isPart && left + columns[cell + 1] > lastColumn ? wide - 1 + ofColumn : wide);
      const by = area > 0 ? TO_16_BITS / area : 0, at = cell * 4;
      cells.data[to] = sums[at] * by / 255 + 0.5;
      cells.data[to + 1] = sums[at + 1] * by / 255 + 0.5;
      cells.data[to + 2] = sums[at + 2] * by / 255 + 0.5;
      cells.data[to + 3] = sums[at + 3] * by + 0.5;
    }
  }
}

const isCells = (input: Pixels | Cells): input is Cells => 'side' in input;

/** A filter's input in cells of `side`, which it is already where they are far (`Filter.cells`). */
function inCells(input: Pixels | Cells, side: number): Cells {
  if (isCells(input)) return input;
  const box = cellsIn(input, side), cells = { side, ...box, data: new Uint16Array(box.w * box.h * 4) };
  average(input, cells, box);
  return cells;
}

// ── Convolving ──────────────────────────────────────────────

/**
 * Four numbers to a place, premultiplied. `x`, `y`, `w` and `h` say which
 * places of the page they are, and `page` how long its sides are, in places.
 */
interface Values extends PixelRect {
  data: Float32Array | Uint16Array;
  page: { width: number; height: number };
}

/** Straight pixels as such values, 0 to 255. */
function premultiplied({ data, x, y, w, h, page }: Pixels): Values {
  const made = new Float32Array(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a === 0) continue;
    const by = a / 255;
    made[i] = data[i] * by;
    made[i + 1] = data[i + 1] * by;
    made[i + 2] = data[i + 2] * by;
    made[i + 3] = a;
  }
  return { data: made, x, y, w, h, page };
}

/**
 * What stands at a place of a row that stands for a strip of `side` and goes
 * on as its mirror image: which of the row's values, and how much of each. At
 * the last place that is the value itself for the part on the page, and the
 * mirrored strip for the rest.
 */
export function mirroredAt(place: number, side: number): [index: number, share: number][] {
  const shares = new Map<number, number>(), twice = 2 * side;
  const add = (from: number, to: number) => {
    for (let index = Math.floor(from); index < to; index++) {
      const share = Math.min(index + 1, to) - Math.max(index, from);
      if (share > 0) shares.set(index, (shares.get(index) ?? 0) + share);
    }
  };
  for (let strip = Math.floor(place / twice) * twice; strip < place + 1; strip += twice) {
    const from = Math.max(place - strip, 0), to = Math.min(place + 1 - strip, twice);
    add(from, Math.min(to, side));
    add(twice - to, Math.min(twice - from, side));
  }
  return [...shares];
}

/** Where to find what stands at the places from `from` on: which of the values that are there, from `first` on, or how several are mixed. */
interface Places {
  /** -1 for one that is mixed. */
  at: Int32Array;
  mixed: Map<number, readonly (readonly [index: number, share: number])[]>;
}

function placesFrom(from: number, count: number, side: number, first: number, there: number): Places {
  const at = new Int32Array(count), mixed: Places['mixed'] = new Map(), last = Math.ceil(side) - 1;
  // (What isn't there is only asked for along the rim of a tile's margin, where nothing has to be right.)
  const within = (index: number) => Math.max(0, Math.min(there - 1, index - first));
  for (let i = 0; i < count; i++) {
    const place = from + i;
    if (place >= 0 && (place < last || (place === last && side === last + 1))) {
      at[i] = within(place);
      continue;
    }
    const shares = mirroredAt(place, side);
    at[i] = shares.length === 1 ? within(shares[0][0]) : -1;
    if (at[i] < 0) mixed.set(i, shares.map(([index, share]) => [within(index), share]));
  }
  return { at, mixed };
}

function hasCoverage(data: Values['data'], from: number, to: number): boolean {
  for (let i = from + 3; i < to; i += 4) if (data[i] > 0) return true;
  return false;
}

/** `values` convolved with a kernel, given from its middle on, along rows and columns: what comes of it at the places `out`, in rows of four numbers each. */
function convolve(values: Values, kernel: Float32Array, out: PixelRect): Float32Array {
  const reach = kernel.length - 1, middle = kernel[0], { data } = values, width = out.w * 4;
  const columns = placesFrom(out.x - reach, out.w + 2 * reach, values.page.width, values.x, values.w);
  const rows = placesFrom(out.y - reach, out.h + 2 * reach, values.page.height, values.y, values.h);
  const used = [...rows.at, ...[...rows.mixed.values()].flat().map(([index]) => index)].filter(index => index >= 0);
  const first = used.reduce((a, b) => Math.min(a, b)), count = used.reduce((a, b) => Math.max(a, b)) - first + 1;
  const made = new Float32Array(out.h * width);
  // Of nothing nothing comes, as over much of a page round a drawing on a layer of its own.
  if (!hasCoverage(data, first * values.w * 4, (first + count) * values.w * 4)) return made;
  // Along the rows, and behind them those that are mixed of several.
  const along = new Float32Array((count + rows.mixed.size) * width), line = new Float32Array((out.w + 2 * reach) * 4);
  /** Places that follow each other in the values as they do in the line. */
  const runs: { at: number; from: number; count: number }[] = [];
  columns.at.forEach((from, at) => {
    const last = runs.at(-1);
    if (from >= 0 && last && from === last.from + last.count && at === last.at + last.count) last.count++;
    else if (from >= 0) runs.push({ at, from, count: 1 });
  });
  for (let y = 0; y < count; y++) {
    const row = (first + y) * values.w * 4;
    for (const { at, from, count } of runs) {
      if (count > 1) line.set(data.subarray(row + from * 4, row + (from + count) * 4), at * 4);
      else for (let c = 0; c < 4; c++) line[at * 4 + c] = data[row + from * 4 + c];
    }
    for (const [at, shares] of columns.mixed) {
      for (let c = 0; c < 4; c++) line[at * 4 + c] = shares.reduce((sum, [from, share]) => sum + data[row + from * 4 + c] * share, 0);
    }
    for (let x = 0, to = y * width, at = reach * 4; x < out.w; x++, to += 4, at += 4) {
      let red = line[at] * middle, green = line[at + 1] * middle, blue = line[at + 2] * middle, alpha = line[at + 3] * middle;
      for (let i = 1, l = at - 4, r = at + 4; i <= reach; i++, l -= 4, r += 4) {
        const by = kernel[i];
        red += (line[l] + line[r]) * by;
        green += (line[l + 1] + line[r + 1]) * by;
        blue += (line[l + 2] + line[r + 2]) * by;
        alpha += (line[l + 3] + line[r + 3]) * by;
      }
      along[to] = red;
      along[to + 1] = green;
      along[to + 2] = blue;
      along[to + 3] = alpha;
    }
  }
  const from = Int32Array.from(rows.at, index => (index - first) * width);
  let behind = count;
  for (const [i, shares] of rows.mixed) {
    const at = from[i] = behind++ * width;
    for (const [index, share] of shares) for (let x = 0, row = (index - first) * width; x < width; x++) along[at + x] += along[row + x] * share;
  }
  // Down the columns, four places to either side at a time.
  for (let y = 0; y < out.h; y++) {
    const to = y * width, at = from[y + reach];
    for (let x = 0; x < width; x++) made[to + x] = along[at + x] * middle;
    let i = 1;
    for (; i + 3 <= reach; i += 4) {
      const [a, b, c, d] = [0, 1, 2, 3].map(j => from[y + reach - i - j]), [e, f, g, h] = [0, 1, 2, 3].map(j => from[y + reach + i + j]);
      const k = kernel[i], l = kernel[i + 1], m = kernel[i + 2], n = kernel[i + 3];
      for (let x = 0; x < width; x++) {
        made[to + x] += (along[a + x] + along[e + x]) * k + (along[b + x] + along[f + x]) * l + (along[c + x] + along[g + x]) * m + (along[d + x] + along[h + x]) * n;
      }
    }
    for (; i <= reach; i++) {
      const a = from[y + reach - i], b = from[y + reach + i], by = kernel[i];
      for (let x = 0; x < width; x++) made[to + x] += (along[a + x] + along[b + x]) * by;
    }
  }
  return made;
}

/** A Gaussian from its middle on, cut at three times its radius and made to add up to 1. */
function gaussian(radius: number): Float32Array {
  const kernel = Float64Array.from({ length: Math.ceil(3 * radius) + 1 }, (_, i) => Math.exp(-i * i / (2 * radius * radius)));
  const sum = kernel.reduce((sum, value) => sum + 2 * value, -kernel[0]);
  return Float32Array.from(kernel, value => value / sum);
}

// ── Back to pixels ──────────────────────────────────────────

/** Coverage, in levels, below which too little is left around a pixel to give it a colour. */
const LEAST_COVERAGE = 0.25;

/**
 * Writes a row of premultiplied numbers, of which `full` is all there is, as
 * straight pixels from `to` on. With `own` those pixels keep the coverage they
 * have there, and one around which next to nothing is left its colour, too.
 */
function put(row: Float32Array, full: number, made: Uint8ClampedArray, to: number, own: Uint8ClampedArray | null) {
  const least = LEAST_COVERAGE * full / 255, toAlpha = 255 / full;
  for (let i = 0; i < row.length; i += 4, to += 4) {
    const alpha = row[i + 3], by = 255 / alpha;
    if (own) {
      if (!own[to + 3]) continue;
      made[to + 3] = own[to + 3];
      if (alpha < least) {
        made[to] = own[to];
        made[to + 1] = own[to + 1];
        made[to + 2] = own[to + 2];
        continue;
      }
    } else {
      if (alpha * toAlpha < 0.5) continue;
      made[to + 3] = alpha * toAlpha;
    }
    made[to] = row[i] * by;
    made[to + 1] = row[i + 1] * by;
    made[to + 2] = row[i + 2] * by;
  }
}

/** Values at the middles of the cells `at`, enlarged to the pixels of `below` by going straight from one to the next. */
function enlarged(values: Float32Array, at: PixelRect, side: number, below: Pixels, own: Uint8ClampedArray | null): Uint8ClampedArray {
  const { x, y, w, h } = below, made = new Uint8ClampedArray(w * h * 4), width = at.w * 4;
  const line = new Float32Array(width), row = new Float32Array(w * 4), left = new Int32Array(w), share = new Float32Array(w);
  for (let i = 0; i < w; i++) {
    const place = (x + i + 0.5) / side - 0.5, cell = Math.floor(place);
    left[i] = (cell - at.x) * 4;
    share[i] = place - cell;
  }
  for (let j = 0; j < h; j++) {
    const place = (y + j + 0.5) / side - 0.5, cell = Math.floor(place), down = place - cell, above = (cell - at.y) * width, under = above + width;
    for (let i = 0; i < width; i++) line[i] = values[above + i] + (values[under + i] - values[above + i]) * down;
    for (let i = 0, to = 0; i < w; i++, to += 4) {
      const l = left[i], by = share[i];
      row[to] = line[l] + (line[l + 4] - line[l]) * by;
      row[to + 1] = line[l + 1] + (line[l + 5] - line[l + 1]) * by;
      row[to + 2] = line[l + 2] + (line[l + 6] - line[l + 2]) * by;
      row[to + 3] = line[l + 3] + (line[l + 7] - line[l + 3]) * by;
    }
    put(row, 255 * TO_16_BITS, made, j * w * 4, own);
  }
  return made;
}

// ── The filters ─────────────────────────────────────────────

/** From this side on cells are worth keeping (`Filter.cells`): 512² of a page around a tile would take longer than the tile. */
const LEAST_KEPT = 4;
/** A blur below this is none. */
const LEAST_RADIUS = 0.3;
const LARGEST_CELL = 32;
/** From how many cells of radius on they may be twice as large: fewer show on hard edges, by up to 8 levels just above 3, where small cells take no time to speak of. */
const MOST_CELLS = { near: 3, far: 4 };

/** Pixels need not be whole at the end of a reduced picture, where a mirrored place then takes one more. */
const reachOf = (pixels: number, scale: number) => (scale < 1 ? pixels + 1 : pixels);

/** `Filter.work` of convolving with a kernel that reaches so far. (An ordinary adjustment takes 5 ms for a million pixels here.) */
const convolving = (reach: number) => 8 + 2.7 * reach;

/**
 * A Gaussian whose standard deviation is `radius`. A wide one is that of the
 * means of cells, enlarged again; what those two blur by themselves is taken
 * off its radius.
 */
export function blurOf({ radius, keepOutline }: { radius: number; keepOutline: boolean }, scale: number): Filter | null {
  const wide = radius * scale;
  if (wide < LEAST_RADIUS) return null;
  let side = 1;
  while (wide / side >= (side < LEAST_KEPT ? MOST_CELLS.near : MOST_CELLS.far) && side < LARGEST_CELL) side *= 2;
  const kernel = gaussian(side === 1 ? wide : Math.sqrt((wide * wide - (side * side - 1) / 12 - side * side / 6) / (side * side)));
  const around = kernel.length;
  return {
    reach: reachOf(side === 1 ? around - 1 : side * (around + 1), scale),
    cells: side < LEAST_KEPT ? null : { side, around }, covers: !keepOutline, edges: !keepOutline, spreads: true,
    // By cells they are enlarged as well and, where they aren't kept, averaged.
    work: side === 1 ? convolving(around - 1) : convolving(around - 1) / (side * side) + (side < LEAST_KEPT ? 5 : 3),
    run(below, input) {
      const own = keepOutline ? below.data : null, { w, h } = below;
      if (side === 1) {
        const values = convolve(premultiplied(input as Pixels), kernel, below), made = new Uint8ClampedArray(w * h * 4);
        for (let y = 0; y < h; y++) put(values.subarray(y * w * 4, (y + 1) * w * 4), 255, made, y * w * 4, own);
        return made;
      }
      const cells = inCells(input, side), { page } = below, first = (from: number) => Math.floor((from + 0.5) / side - 0.5);
      const at = { x: first(below.x), y: first(below.y), w: first(below.x + w - 1) - first(below.x) + 2, h: first(below.y + h - 1) - first(below.y) + 2 };
      return enlarged(convolve({ ...cells, page: { width: page.width / side, height: page.height / side } }, kernel, at), at, side, below, own);
    },
  };
}

/** Adds to each pixel what it differs from its blurred surroundings. Always by the pixels themselves: it would make the error of cells that much larger, too. */
export function sharpenOf({ amount, radius }: { amount: number; radius: number }, scale: number): Filter | null {
  if (!amount || radius * scale < LEAST_RADIUS) return null;
  const kernel = gaussian(radius * scale), by = amount / 100;
  return {
    reach: reachOf(kernel.length - 1, scale), cells: null, covers: false, edges: false, spreads: false, work: convolving(kernel.length - 1),
    run(below, input) {
      const { data } = input as Pixels, around = convolve(premultiplied(input as Pixels), kernel, below), made = new Uint8ClampedArray(data);
      for (let i = 0; i < data.length; i += 4) {
        if (!data[i + 3]) continue;
        const colour = by * 255 / around[i + 3];
        made[i] = data[i] * (1 + by) - around[i] * colour;
        made[i + 1] = data[i + 1] * (1 + by) - around[i + 1] * colour;
        made[i + 2] = data[i + 2] * (1 + by) - around[i + 2] * colour;
      }
      return made;
    },
  };
}

/** Gives each cell of a grid from the page's corner on its mean. In a reduced picture that is the same grid, its lines on whole pixels. */
export function pixelateOf({ size, keepOutline }: { size: number; keepOutline: boolean }, scale: number): Filter | null {
  const side = size * scale;
  if (side <= 1) return null;
  return {
    reach: Math.ceil(side) - 1, cells: side < LEAST_KEPT ? null : { side, around: 0 }, covers: !keepOutline, edges: !keepOutline, spreads: true,
    work: (side < LEAST_KEPT ? 3 : 1) + (keepOutline ? 1 : 0),
    run(below, input) {
      const { x, y, w, h } = below, cells = inCells(input, side), box = cellsIn(below, side), full = 255 * TO_16_BITS;
      const made = new Uint8ClampedArray(w * h * 4), row = new Float32Array(w * 4), own = keepOutline ? below.data : null;
      for (let cellY = box.y; cellY < box.y + box.h; cellY++) {
        for (let cellX = box.x; cellX < box.x + box.w; cellX++) {
          const from = ((cellY - cells.y) * cells.w + cellX - cells.x) * 4;
          for (let to = Math.max(0, lineAt(cellX, side) - x) * 4, end = Math.min(w, lineAt(cellX + 1, side) - x) * 4; to < end; to += 4) {
            for (let c = 0; c < 4; c++) row[to + c] = cells.data[from + c];
          }
        }
        const top = Math.max(0, lineAt(cellY, side) - y), bottom = Math.min(h, lineAt(cellY + 1, side) - y), first = top * w * 4;
        if (own) for (let at = top; at < bottom; at++) put(row, full, made, at * w * 4, own);
        else {
          put(row, full, made, first, null);
          for (let at = top + 1; at < bottom; at++) made.copyWithin(at * w * 4, first, first + w * 4);
        }
      }
      return made;
    },
  };
}
