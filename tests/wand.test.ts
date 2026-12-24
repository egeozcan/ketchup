import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runToEnd, type PixelSource } from '../src/engine/mask-ops.ts';
import { flattenedPixels, selectAlike } from '../src/tools/wand.ts';
import { makeLayer } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';

// The wand against its definition, on an image larger than a mask's tile.

const W = 560, H = 300;
let seed = 11;
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
/** Rings and spots of a few reds that lie close together, on nothing. */
const spots = Array.from({ length: 40 }, () => ({ x: random() * W, y: random() * H, r: 10 + random() * 60, red: 200 + Math.floor(random() * 4) * 18 }));
const image = new Uint8ClampedArray(W * H * 4);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const spot = spots.find(s => Math.abs(Math.hypot(x - s.x, y - s.y) - s.r) < 5 || Math.hypot(x - s.x, y - s.y) < s.r / 3);
  if (spot) image.set([spot.red, 0, 0, 255], (y * W + x) * 4);
}
const source: PixelSource = {
  width: W, height: H,
  read(x, y, w, h) {
    const part = new ImageData(w, h);
    for (let row = 0; row < h; row++) part.data.set(image.subarray(((y + row) * W + x) * 4, ((y + row) * W + x + w) * 4), row * w * 4);
    return part;
  },
};

/** Which pixels are to be selected, by looking at each. */
function expected(x: number, y: number, tolerance: number, connected: boolean): Uint8Array {
  const at = (y * W + x) * 4, wanted = new Uint8Array(W * H);
  const like = (i: number) => [0, 1, 2, 3].every(c => Math.abs(image[i * 4 + c] - image[at + c]) <= tolerance);
  if (!connected) return wanted.map((_, i) => (like(i) ? 255 : 0));
  const next = [y * W + x];
  while (next.length) {
    const i = next.pop()!;
    if (wanted[i] || !like(i)) continue;
    wanted[i] = 255;
    if (i % W) next.push(i - 1);
    if (i % W < W - 1) next.push(i + 1);
    if (i >= W) next.push(i - W);
    if (i < W * (H - 1)) next.push(i + W);
  }
  return wanted;
}

describe('the wand', () => {
  const first = spots[0], points = [[Math.floor(first.x), Math.floor(first.y)], [1, 1], [255, 255], [256, 140], [W - 1, H - 1], [300, 20]];

  it.each([true, false])('selects by its definition, connected: %s', connected => {
    for (const [x, y] of points) for (const tolerance of [0, 20, 60]) {
      const mask = runToEnd(selectAlike(source, x, y, { tolerance, connected, smooth: false }));
      expect(mask.read(0, 0, W, H).join() === expected(x, y, tolerance, connected).join(), `${x}, ${y} with ${tolerance}`).toBe(true);
    }
  });

  it('smooth only adds, and only right beside', () => {
    for (const connected of [true, false]) {
      const [x, y] = points[0], hard = expected(x, y, 20, connected);
      const smooth = runToEnd(selectAlike(source, x, y, { tolerance: 20, connected, smooth: true })).read(0, 0, W, H);
      let added = 0;
      for (let i = 0; i < hard.length; i++) {
        const [px, py] = [i % W, Math.floor(i / W)];
        let beside = false;
        for (let v = Math.max(0, py - 1); v <= Math.min(H - 1, py + 1); v++) {
          for (let u = Math.max(0, px - 1); u <= Math.min(W - 1, px + 1); u++) beside ||= hard[v * W + u] === 255;
        }
        const right = hard[i] ? smooth[i] === 255 : beside ? smooth[i] > 0 && smooth[i] < 255 : smooth[i] === 0;
        if (!right) throw new Error(`${px}, ${py}: ${hard[i]} became ${smooth[i]}`);
        if (!hard[i] && smooth[i]) added++;
      }
      expect(added).toBeGreaterThan(0);
    }
  });
});

describe('the pixels of all layers', () => {
  beforeEach(installPixelCanvas);
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('are what they look like together, whichever part is read first', () => {
    const layers = [makeLayer(300, 40), makeLayer(300, 40, { opacity: 0.5 })];
    const paint = (i: number, colour: string, ...box: [number, number, number, number]) => {
      const ctx = layers[i].canvas.getContext('2d')!;
      ctx.fillStyle = colour;
      ctx.fillRect(...box);
    };
    paint(0, '#ff0000', 0, 0, 280, 20);
    paint(1, '#0000ff', 260, 10, 40, 30);
    const all = flattenedPixels(layers, 300, 40);
    // (Each read another size, since the mock's canvas is emptied only by one that differs.)
    let size = 0;
    const at = (x: number, y: number) => [...all.read(x, y, ++size, 1).data.slice(0, 4)];
    expect([all.width, all.height]).toEqual([300, 40]);
    expect(all.read(256, 0, 44, 40).data.length).toBe(44 * 40 * 4);
    expect(at(10, 10)).toEqual([255, 0, 0, 255]);
    expect(at(270, 15).map(v => Math.round(v / 10))).toEqual([13, 0, 13, 26]);
    expect(at(290, 30)[2]).toBe(255);
    expect(at(290, 30)[3]).toBeCloseTo(128, -1);
    expect(at(10, 30)).toEqual([0, 0, 0, 0]);
  });

  it('have their blend modes, and nothing of layers that are hidden', () => {
    const layers = [makeLayer(300, 40, { id: 'a' }), makeLayer(300, 40, { id: 'b', blendMode: 'difference' }), makeLayer(300, 40, { id: 'c', visible: false })];
    layers.forEach(({ canvas }, i) => {
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = ['#c86432', '#326432', '#ffffff'][i];
      ctx.fillRect(i * 20, 0, 260, 40);
    });
    const all = flattenedPixels(layers, 300, 40), at = (x: number, w: number) => [...all.read(x, 5, w, 1).data.slice(0, 4)];
    expect([at(10, 1), at(100, 2), at(270, 3), at(290, 4)]).toEqual([[200, 100, 50, 255], [150, 0, 0, 255], [50, 100, 50, 255], [0, 0, 0, 0]]);
  });
});
