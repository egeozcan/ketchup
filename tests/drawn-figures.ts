import type { Rng } from '../src/engine/rng.ts';
import type { Point } from '../src/types.ts';

// Figures, letters and scribbles as a hand draws them, for what recognises
// clean shapes: each by the random numbers it is given, so always the same.

const gauss = (rng: Rng) => Math.sqrt(-2 * Math.log(1 - rng.next())) * Math.cos(2 * Math.PI * rng.next());

/** As a hand would have drawn it: it goes to and fro slowly by about `amp` px, and trembles a little. */
export function byHand(path: readonly Point[], amp: number, rng: Rng): Point[] {
  const waves = Array.from({ length: 5 }, (_, k) => ({ x: gauss(rng) / (k + 1), y: gauss(rng) / (k + 1), at: rng.next() * 6.3, k: k + 1 }));
  return path.map((p, i) => {
    let dx = gauss(rng) * 0.15, dy = gauss(rng) * 0.15;
    for (const { x, y, at, k } of waves) {
      const wave = Math.sin(k * Math.PI * i / path.length + at);
      dx += x * wave;
      dy += y * wave;
    }
    return { x: p.x + dx * amp, y: p.y + dy * amp };
  });
}

/** How far a point is from the straight way between two. */
export function offSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x, dy = b.y - a.y, length = dx * dx + dy * dy, t = length ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

/** Turned by so many radians about the origin, and put somewhere. */
export const laid = (path: readonly Point[], angle: number, at: Point = { x: 500, y: 500 }): Point[] =>
  path.map(({ x, y }) => ({ x: at.x + x * Math.cos(angle) - y * Math.sin(angle), y: at.y + x * Math.sin(angle) + y * Math.cos(angle) }));

/** Straight lines from corner to corner. */
export function sides(...corners: [number, number][]): Point[] {
  const out: Point[] = [];
  for (let i = 0; i + 1 < corners.length; i++) {
    const [[ax, ay], [bx, by]] = [corners[i], corners[i + 1]];
    for (let k = 0; k < 40; k++) out.push({ x: ax + (bx - ax) * k / 40, y: ay + (by - ay) * k / 40 });
  }
  const [x, y] = corners.at(-1)!;
  return [...out, { x, y }];
}

/** Part of an ellipse about the origin. */
export const round = (rx: number, ry: number, from: number, sweep: number): Point[] =>
  Array.from({ length: 121 }, (_, i) => ({ x: rx * Math.cos(from + sweep * i / 120), y: ry * Math.sin(from + sweep * i / 120) }));

/** Bézier curves that go on from each other. */
function curves(...c: [number, number][]): Point[] {
  const out: Point[] = [];
  for (let i = 0; i + 3 < c.length; i += 3) {
    for (let k = 0; k < 40; k++) {
      const u = k / 40, v = 1 - u, on = (axis: 0 | 1) => v * v * v * c[i][axis] + 3 * v * v * u * c[i + 1][axis] + 3 * v * u * u * c[i + 2][axis] + u * u * u * c[i + 3][axis];
      out.push({ x: on(0), y: on(1) });
    }
  }
  return out;
}

/** What is clearly a figure, of 260 px or so. */
export const FIGURES: Record<string, (rng: Rng) => Point[]> = {
  line: () => sides([0, 0], [260, 0]),
  arc: rng => round(150, 150, 0, 1 + 3 * rng.next()),
  ellipse: rng => round(150, 60 + 90 * rng.next(), rng.next() * 6, 5.9 + 0.6 * rng.next()),
  triangle: () => sides([0, 0], [220, 20], [100, 190], [3, 4]),
  rectangle: rng => {
    const h = 90 + 100 * rng.next();
    return sides([0, 0], [220, 0], [220, h], [0, h], [2, 5]);
  },
  polygon: rng => {
    const n = 5 + Math.floor(rng.next() * 2);
    return sides(...Array.from({ length: n + 1 }, (_, i): [number, number] => [130 * Math.cos(i * 2 * Math.PI / n), 130 * Math.sin(i * 2 * Math.PI / n)]));
  },
};

/** What isn't, and must stay as it was drawn. */
export const SCRIBBLES: Record<string, (rng: Rng) => Point[]> = {
  S: () => curves([150, 0], [0, -30], [0, 100], [80, 110], [180, 120], [160, 240], [0, 200]),
  e: () => curves([10, 100], [80, 100], [150, 90], [140, 40], [120, -20], [0, 0], [0, 100], [0, 180], [90, 200], [150, 150]),
  2: () => curves([0, 50], [20, -20], [130, -20], [120, 60], [110, 110], [30, 150], [0, 200], [50, 200], [100, 200], [140, 200]),
  8: () => curves([70, 100], [-10, 60], [20, 0], [70, 0], [120, 0], [150, 60], [70, 100], [-20, 140], [0, 220], [70, 220], [150, 220], [160, 140], [70, 100]),
  a: () => curves([130, 20], [60, -10], [0, 40], [10, 90], [20, 150], [110, 130], [130, 20], [130, 60], [125, 110], [150, 130]),
  L: () => sides([0, 0], [0, 200], [120, 200]),
  zigzag: () => sides([0, 0], [40, 120], [60, 5], [100, 125], [120, 0]),
  hatching: () => sides([0, 0], [150, 10], [0, 20], [150, 30], [0, 40]),
  spiral: () => Array.from({ length: 300 }, (_, i) => ({ x: (20 + i / 2) * Math.cos(i / 25), y: (20 + i / 2) * Math.sin(i / 25) })),
  heart: () => curves([100, 60], [80, -20], [-20, 0], [0, 80], [10, 130], [70, 160], [100, 200], [130, 160], [190, 130], [200, 80], [220, 0], [120, -20], [100, 60]),
  'a random walk': rng => {
    let x = 0, y = 0, angle = rng.next() * 6;
    return Array.from({ length: 80 }, () => {
      angle += gauss(rng) * 0.5;
      return { x: x += 5 * Math.cos(angle), y: y += 5 * Math.sin(angle) };
    });
  },
};
