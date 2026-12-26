import { describe, expect, it } from 'vitest';
import { Mask, MASK_TILE, MASK_TILE_BYTES, type MaskTile } from '../src/engine/mask.ts';
import { outline, prepareOutline, type OutlineView } from '../src/engine/mask-outline.ts';
import { uprightView } from '../src/utils/view.ts';

/** A mask from a function of the pixel. */
function maskOf(width: number, height: number, coverage: (x: number, y: number) => number): Mask {
  const cols = Math.ceil(width / MASK_TILE), rows = Math.ceil(height / MASK_TILE);
  const tiles: MaskTile[] = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      // What lies beyond the document must not count, so it is the opposite of empty.
      const tile = new Uint8Array(MASK_TILE_BYTES).fill(255);
      for (let y = 0; y < MASK_TILE && row * MASK_TILE + y < height; y++) {
        for (let x = 0; x < MASK_TILE && col * MASK_TILE + x < width; x++) {
          tile[y * MASK_TILE + x] = coverage(col * MASK_TILE + x, row * MASK_TILE + y);
        }
      }
      tiles.push(tile);
    }
  }
  return Mask.tiles(width, height, tiles);
}

/** Row by row, `#` where the outline runs. */
function drawn(mask: Mask, view: OutlineView): string[] {
  const rows = Array.from({ length: view.height }, () => new Array(view.width).fill('.'));
  for (const at of outline(mask, view)) rows[Math.floor(at / view.width)][at % view.width] = '#';
  return rows.map(row => row.join(''));
}

/** The same by the definition, pixel by pixel. */
function expected(mask: Mask, view: OutlineView): string[] {
  const { zoom, panX, panY, width, height } = view;
  const shift = Math.max(0, Math.floor(Math.log2(1 / zoom))), cell = 1 << shift;
  const has = new Map<string, number>();
  const add = (x: number, y: number, inside: boolean) => {
    const key = `${x},${y}`;
    has.set(key, (has.get(key) ?? 0) | (inside ? 1 : 2));
  };
  if (zoom >= 1) {
    for (let y = -1; y <= height; y++) {
      for (let x = -1; x <= width; x++) {
        const px = Math.floor((x + 0.5 - panX) / zoom), py = Math.floor((y + 0.5 - panY) / zoom);
        if (px >= 0 && py >= 0 && px < mask.width && py < mask.height) add(x, y, mask.at(px, py) >= mask.level);
      }
    }
  } else {
    for (let y = 0; y < mask.height; y++) {
      for (let x = 0; x < mask.width; x++) {
        const middle = (v: number, pan: number) => Math.floor(((v >> shift) + 0.5) * cell * zoom + pan);
        add(middle(x, panX), middle(y, panY), mask.at(x, y) >= mask.level);
      }
    }
  }
  const at = (x: number, y: number) => has.get(`${x},${y}`) ?? 0;
  return Array.from({ length: height }, (_, y) => Array.from({ length: width }, (_, x) => {
    const beside = at(x - 1, y) & at(x + 1, y) & at(x, y - 1) & at(x, y + 1) & 1;
    return at(x, y) === 3 || (at(x, y) === 1 && !beside) ? '#' : '.';
  }).join(''));
}

describe('outline', () => {
  it('runs one pixel wide along the inner side of a rectangle', () => {
    const mask = Mask.rect(12, 8, { x: 2, y: 1, w: 6, h: 4 });
    expect(drawn(mask, { ...uprightView(1, 0, 0), width: 12, height: 8 })).toEqual([
      '............',
      '..######....',
      '..#....#....',
      '..#....#....',
      '..######....',
      '............',
      '............',
      '............',
    ]);
  });

  it('follows the sides of the document\'s pixels when zoomed in', () => {
    const mask = maskOf(2, 2, (x, y) => x + y < 2 ? 255 : 0);
    expect(drawn(mask, { ...uprightView(4, 1, 0), width: 10, height: 8 })).toEqual([
      '.########.',
      '.#......#.',
      '.#......#.',
      '.#...####.',
      '.#..#.....',
      '.#..#.....',
      '.#..#.....',
      '.####.....',
    ]);
  });

  it('runs along the document\'s edge where that is what ends the selection', () => {
    const mask = Mask.rect(6, 5, { x: 0, y: 0, w: 6, h: 5 });
    expect(drawn(mask, { ...uprightView(1, 1, 1), width: 8, height: 7 })).toEqual([
      '........',
      '.######.',
      '.#....#.',
      '.#....#.',
      '.#....#.',
      '.######.',
      '........',
    ]);
  });

  it('leaves off what is beyond the view, without closing the outline there', () => {
    const mask = Mask.rect(40, 40, { x: 0, y: 0, w: 40, h: 40 });
    expect(drawn(mask, { ...uprightView(1, -10, 2), width: 6, height: 5 })).toEqual([
      '......', '......', '######', '......', '......',
    ]);
    expect(outline(mask, { ...uprightView(1, -10, -10), width: 6, height: 5 })).toHaveLength(0);
    expect(outline(mask, { ...uprightView(1, 100, 0), width: 6, height: 5 })).toHaveLength(0);
  });

  it('keeps a line one pixel thin unbroken however far it is zoomed out', () => {
    // A slanting line of single pixels, from corner to corner.
    const mask = maskOf(600, 600, (x, y) => x === Math.floor(y / 2) ? 255 : 0);
    for (const zoom of [0.7, 0.4, 0.13, 0.031]) {
      const side = Math.ceil(600 * zoom);
      const rows = drawn(mask, { ...uprightView(zoom, 0, 0), width: side, height: side });
      expect(rows.filter(row => row.includes('#')), `at ${zoom}`).toHaveLength(side);
    }
  });

  it('shows a selection of a single pixel at any zoom', () => {
    const mask = Mask.rect(3000, 3000, { x: 1999, y: 1023, w: 1, h: 1 });
    for (const zoom of [8, 1, 0.9, 0.5, 0.1, 0.02]) {
      const view = { ...uprightView(zoom, 5.25 - 1990 * zoom, 3.5 - 1015 * zoom), width: 140, height: 90 };
      expect(outline(mask, view).length, `at ${zoom}`).toBeGreaterThan(0);
    }
  });

  it('goes by the mask\'s own level, so one too soft to reach half still has an outline', () => {
    const soft = maskOf(8, 6, (x, y) => x > 1 && x < 6 && y > 0 && y < 5 ? (x === 2 ? 40 : 100) : 0);
    expect(drawn(soft, { ...uprightView(1, 0, 0), width: 8, height: 6 })).toEqual([
      '........', '...###..', '...#.#..', '...#.#..', '...###..', '........',
    ]);
  });

  it('is what the definition says, across tiles, zooms and pans', () => {
    let seed = 7;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const blobs = Array.from({ length: 9 }, () => ({ x: random() * 560, y: random() * 300, r: 8 + random() * 60 }));
    const mask = maskOf(560, 300, (x, y) => blobs.some(b => Math.hypot(x - b.x, y - b.y) < b.r) ? 255 : (x * 7 + y * 13) % 89 === 0 ? 200 : 0);
    for (const zoom of [3.3, 1, 0.77, 0.5, 0.31, 0.1]) {
      for (const [panX, panY] of [[0, 0], [-41.5, 13.25], [30.4, -60.75]]) {
        const view = { ...uprightView(zoom, panX, panY), width: 150, height: 110 };
        expect(drawn(mask, view), `at ${zoom}, ${panX}, ${panY}`).toEqual(expected(mask, view));
      }
    }
  });

  it('goes over a tile again for another level', () => {
    // The same array in two masks: 100 is out where something reaches 255, and in where nothing does.
    const tile = new Uint8Array(MASK_TILE_BYTES);
    for (let y = 100; y < 120; y++) tile.fill(100, y * MASK_TILE + 100, y * MASK_TILE + 120);
    const view = { ...uprightView(0.25, 0, 0), width: 128, height: 64 };
    const soft = Mask.tiles(512, 256, [tile, 0]), hard = Mask.tiles(512, 256, [tile, 255]);
    const inFirst = (mask: Mask) => [...outline(mask, view)].filter(at => at % 128 < 64).length;
    expect(inFirst(soft)).toBeGreaterThan(0);
    expect(inFirst(hard)).toBe(0);
    expect(inFirst(soft)).toBeGreaterThan(0);
  });

  it('needs no look at the coverage any more once that has been gone over, a tile at a time', () => {
    const make = () => maskOf(600, 300, (x, y) => (Math.hypot(x - 250, y - 140) < 90 ? 255 : 0));
    const view = { ...uprightView(0.2, 0, 0), width: 120, height: 60 };
    const mask = make(), shown = drawn(make(), view), data = mask.tiles.filter(t => typeof t !== 'number') as Uint8Array[];
    expect(data.length).toBeGreaterThan(1);
    expect([...prepareOutline(mask, view)]).toHaveLength(data.length);
    for (const tile of data) tile.fill(0);
    expect(drawn(mask, view)).toEqual(shown);
    // Zoomed in, only what shows is looked at anyway.
    expect([...prepareOutline(make(), uprightView(1, 0, 0))]).toHaveLength(0);
  });
});
