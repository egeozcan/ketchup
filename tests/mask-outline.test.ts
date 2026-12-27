import { describe, expect, it } from 'vitest';
import { Mask, MASK_TILE, MASK_TILE_BYTES, type MaskTile } from '../src/engine/mask.ts';
import { outline, prepareOutline, type OutlineView } from '../src/engine/mask-outline.ts';
import { shade } from '../src/engine/mask-shade.ts';
import { asUpright, laidAt, placed, toDocument, toView, uprightView, viewLinear } from '../src/utils/view.ts';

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

describe('in a view that is turned or mirrored', () => {
  let seed = 11;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const blobs = Array.from({ length: 9 }, () => ({ x: random() * 560, y: random() * 300, r: 8 + random() * 60 }));
  const spotted = maskOf(560, 300, (x, y) => blobs.some(b => Math.hypot(x - b.x, y - b.y) < b.r) ? 255 : (x * 7 + y * 13) % 89 === 0 ? 90 : (x * 5 + y) % 97 === 0 ? 200 : 0);
  /** A view with a point of the page in its middle. */
  const seen = (zoom: number, angle: number, mirrored: boolean, at: { x: number; y: number }, width: number, height: number): OutlineView => ({
    ...placed({ zoom, panX: 0, panY: 0, angle, mirrored }, at, { x: width / 2, y: height / 2 }), width, height,
  });

  /** What each pixel of the view has, by the definition, one after the other: 1 in, 2 out, 3 both. */
  function whatHas(mask: Mask, view: OutlineView, square: boolean): (x: number, y: number) => number {
    const { zoom } = view, reach = square ? 1 : Math.SQRT2, cell = 2 ** Math.max(0, Math.floor(Math.log2(1 / (zoom * reach))));
    const cells = new Map<string, number>();
    if (zoom < 1) {
      for (let y = 0; y < mask.height; y++) {
        for (let x = 0; x < mask.width; x++) {
          const at = toView(view, { x: (Math.floor(x / cell) + 0.5) * cell, y: (Math.floor(y / cell) + 0.5) * cell });
          const key = `${Math.floor(at.x)},${Math.floor(at.y)}`;
          cells.set(key, (cells.get(key) ?? 0) | (mask.at(x, y) >= mask.level ? 1 : 2));
        }
      }
    }
    return (x, y) => {
      const has = cells.get(`${x},${y}`) ?? 0, p = toDocument(view, { x: x + 0.5, y: y + 0.5 }), px = Math.floor(p.x), py = Math.floor(p.y);
      // Where the middles of cells lie further apart than pixels of the view, what is under its middle counts too.
      if ((zoom < 1 && cell * zoom * reach <= 1) || px < 0 || py < 0 || px >= mask.width || py >= mask.height) return has;
      return has | (mask.at(px, py) >= mask.level ? 1 : 2);
    };
  }
  function byDefinition(mask: Mask, view: OutlineView, square: boolean): string[] {
    const at = whatHas(mask, view, square);
    return Array.from({ length: view.height }, (_, y) => Array.from({ length: view.width }, (_, x) => {
      const here = at(x, y);
      return here === 3 || (here === 1 && !(at(x - 1, y) & at(x + 1, y) & at(x, y - 1) & at(x, y + 1) & 1)) ? '#' : '.';
    }).join(''));
  }

  it('is what the definition says, across tiles, zooms and angles', () => {
    for (const zoom of [3.3, 1, 0.85, 0.6, 0.31, 0.12]) {
      for (const [angle, mirrored] of [[17, false], [-133.7, true], [45, false]] as const) {
        const view = seen(zoom, angle, mirrored, { x: 250 + random() * 20, y: 150 + random() * 20 }, 130, 100);
        const rows = drawn(spotted, view);
        expect(rows, `at ${zoom}, ${angle}`).toEqual(byDefinition(spotted, view, false));
        expect(rows.join('')).toContain('#');
      }
    }
  });

  it('is that of the upright view, turned with it, where the page lies square', () => {
    for (const zoom of [3.3, 1, 0.77, 0.31]) {
      for (const [angle, mirrored] of [[90, false], [180, false], [-90, true], [0, true]] as const) {
        const view = seen(zoom, angle, mirrored, { x: 261.3, y: 144.8 }, 130, 100), { a, b, c, d } = viewLinear(view);
        const { view: upright, width, height } = asUpright(view, 130, 100), rows = drawn(spotted, { ...upright, width, height });
        const turned = Array.from({ length: 100 }, () => new Array<string>(130));
        rows.forEach((row, y) => [...row].forEach((what, x) => {
          turned[b * x + d * y + laidAt(b, d, width, height) - (b + d < 0 ? 1 : 0)][a * x + c * y + laidAt(a, c, width, height) - (a + c < 0 ? 1 : 0)] = what;
        }));
        expect(drawn(spotted, view), `at ${zoom}, ${angle}`).toEqual(turned.map(row => row.join('')));
      }
    }
  });

  it('runs along the page\'s edge alone when all is selected: no pixel of the view on it is passed over', () => {
    const all = Mask.rect(700, 500, { x: 0, y: 0, w: 700, h: 500 });
    for (const zoom of [2, 1, 0.9, 0.75, 0.72, 0.7, 0.5, 0.36, 0.2, 0.11, 0.03]) {
      for (const angle of [17, 45, 90, -160]) {
        const side = Math.ceil(900 * zoom) + 10, view = seen(zoom, angle, false, { x: 350.3, y: 250.7 }, side, side);
        const far = [...outline(all, view)].filter(at => {
          const p = toDocument(view, { x: at % side + 0.5, y: Math.floor(at / side) + 0.5 });
          return Math.min(p.x, p.y, 700 - p.x, 500 - p.y) * zoom > 3;
        });
        expect(far, `at ${zoom}, ${angle}`).toEqual([]);
      }
    }
  });

  it('keeps a line one pixel thin unbroken however far it is zoomed out', () => {
    const mask = maskOf(600, 600, (x, y) => (y === 300 ? 255 : 0)), { cos, sin, PI } = Math;
    for (const zoom of [0.95, 0.7, 0.4, 0.13, 0.031]) {
      for (const angle of [17, 60, 90]) {
        const side = Math.ceil(600 * zoom * (Math.abs(cos(angle * PI / 180)) + Math.abs(sin(angle * PI / 180))));
        const rows = drawn(mask, seen(zoom, angle, false, { x: 300, y: 300.5 }, side, side));
        const across = angle < 45 ? Array.from({ length: side }, (_, x) => rows.some(row => row[x] === '#')) : rows.map(row => row.includes('#'));
        const long = Math.max(cos(angle * PI / 180), sin(angle * PI / 180)) * 600 * zoom;
        expect(across.filter(Boolean).length, `at ${zoom}, ${angle}`).toBeGreaterThan(long - 2);
        // Without a gap on the way.
        expect(across.lastIndexOf(true) - across.indexOf(true) + 1).toBe(across.filter(Boolean).length);
      }
    }
  });

  it('is shaded by how much is covered of the page\'s pixel under each of the view\'s, but beside the page and on the outline', () => {
    const colours = Uint32Array.from({ length: 256 }, (_, i) => 1000 + i);
    for (const zoom of [3.3, 1, 0.4]) {
      for (const [angle, mirrored] of [[17, false], [90, false], [0, true], [-133.7, true]] as const) {
        const view = seen(zoom, angle, mirrored, { x: 60, y: 40 }, 130, 100), pixels = new Uint32Array(130 * 100), lined = outline(spotted, view);
        for (const at of lined) pixels[at] = 7;
        const wanted = pixels.map((has, at) => {
          const p = toDocument(view, { x: at % 130 + 0.5, y: Math.floor(at / 130) + 0.5 }), x = Math.floor(p.x), y = Math.floor(p.y);
          return has || (x < 0 || y < 0 || x >= 560 || y >= 300 ? 0 : 1000 + spotted.at(x, y));
        });
        shade(spotted, view, pixels, colours);
        expect(pixels.reduce((n, has, at) => n + Number(has !== wanted[at]), 0), `at ${zoom}, ${angle}`).toBe(0);
        expect(new Set(pixels).size).toBeGreaterThan(3);
      }
    }
  });
});
