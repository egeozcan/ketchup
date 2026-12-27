import { describe, expect, it } from 'vitest';
import { histogramOf, histogramPath } from '../src/engine/histogram.ts';

const counts = (of: Record<number, number>) => Float64Array.from({ length: 256 }, (_, v) => of[v] ?? 0);
/** How high it is at a value, of 100. */
const height = (path: string, v: number) => 100 - Number(new RegExp(`L${v} ([\\d.]+)h1`).exec(path)![1]);

describe('a histogram', () => {
  it('counts each colour by itself and all together, as much as the pixels show', () => {
    const made = histogramOf(new Uint8ClampedArray([10, 20, 20, 255, 10, 0, 255, 51, 200, 200, 200, 0]));
    expect(made.red[10]).toBeCloseTo(1.2);
    expect([made.green[20], made.blue[20], made.red[20]]).toEqual([1, 1, 0]);
    expect(made.blue[255]).toBeCloseTo(0.2);
    expect(made.rgb[20]).toBe(2);
    expect(made.rgb[200]).toBe(0);
  });

  it('counts brightness by the weights that Threshold and Gradient map go by', () => {
    const made = histogramOf(new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 51, 9, 9, 9, 255]));
    expect([made.brightness[77], made.brightness[150], made.brightness[9]]).toEqual([1, 1, 1]);
    expect(made.brightness[28]).toBeCloseTo(0.2);
    expect(made.brightness.reduce((sum, v) => sum + v)).toBeCloseTo(3.2);
  });

  it('is drawn as high as the box, by the square root', () => {
    const path = histogramPath(counts({ 60: 400, 90: 100 }));
    expect([height(path, 60), height(path, 90), height(path, 91)]).toEqual([100, 50, 0]);
  });

  it('isn\'t flattened by white paper or black lines, which it cuts off', () => {
    const path = histogramPath(counts({ 0: 900, 60: 4, 255: 1e6 }));
    expect([height(path, 0), height(path, 60), height(path, 255)]).toEqual([100, 100, 100]);
    // Where there is nothing else, they are what there is.
    expect(height(histogramPath(counts({ 0: 25, 255: 100 })), 0)).toBe(50);
    expect(histogramPath(counts({}))).toBe('');
  });
});
