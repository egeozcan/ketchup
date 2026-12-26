import { describe, expect, it } from 'vitest';
import type { Picture } from '../src/time-lapse/picture-codec.ts';
import { VideoPicture } from '../src/time-lapse/video/i420.ts';
import { finish } from './time-lapse-recording.ts';

type Rgb = readonly [number, number, number];

function picture(width: number, height: number, colour: (x: number, y: number) => Rgb): Picture {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i += 4) data.set([...colour(x, y), 255], i);
  return { width, height, data };
}
const whole = ({ width: w, height: h }: Picture) => ({ x: 0, y: 0, w, h });
/** What is at a pixel of the video: its brightness, and the colour of the four that it is one of. */
const at = ({ data, width, height }: VideoPicture, x: number, y: number) => {
  const colour = (y >> 1) * width / 2 + (x >> 1);
  return [data[y * width + x], data[width * height + colour], data[width * height * 5 / 4 + colour]];
};

describe('a picture for a video', () => {
  it('has the colours of BT.709 in its limited range', () => {
    // Those of the standard's colour bars.
    const bars = [
      [[255, 255, 255], [235, 128, 128]], [[0, 0, 0], [16, 128, 128]], [[255, 0, 0], [63, 102, 240]], [[0, 255, 0], [173, 42, 26]],
      [[0, 0, 255], [32, 240, 118]], [[255, 255, 0], [219, 16, 138]], [[0, 255, 255], [188, 154, 16]], [[255, 0, 255], [78, 214, 230]],
    ] as const;
    for (const [rgb, yuv] of bars) {
      const of = picture(1200, 1200, () => rgb), video = new VideoPicture(of, 0);
      finish(video.draw(whole(of)));
      expect([at(video, 0, 0), at(video, 1199, 1199)]).toEqual([yuv, yuv]);
    }
    // And greys have no colour.
    const greys = picture(1200, 1200, x => [x >> 1 & 255, x >> 1 & 255, x >> 1 & 255]), video = new VideoPicture(greys, 0);
    finish(video.draw(whole(greys)));
    for (let level = 0; level < 256; level++) expect(at(video, 2 * level, 0)).toEqual([Math.round(16 + 219 * level / 255), 128, 128]);
  });

  it('is as near to the exact numbers as whole ones can be, with the colour of four pixels together', () => {
    const levels = [0, 51, 102, 153, 204, 255], colours = levels.flatMap(r => levels.flatMap(g => levels.map(b => [r, g, b] as const)));
    const of = picture(1200, 1200, (x, y) => colours[(x * 7 + y * 13) % colours.length]), video = new VideoPicture(of, 0);
    finish(video.draw(whole(of)));
    const rgb = (x: number, y: number) => [...of.data.subarray((y * 1200 + x) * 4, (y * 1200 + x) * 4 + 3)].map(value => value / 255);
    const luma = ([r, g, b]: number[]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
    let furthest = 0;
    for (let y = 0; y < 40; y += 2) for (let x = 0; x < 200; x += 2) {
      const four = [rgb(x, y), rgb(x + 1, y), rgb(x, y + 1), rgb(x + 1, y + 1)], mean = [0, 1, 2].map(k => four.reduce((sum, p) => sum + p[k], 0) / 4), [luminance, u, v] = at(video, x, y);
      furthest = Math.max(furthest, Math.abs(luminance - (16 + 219 * luma(four[0]))), Math.abs(u - (128 + 224 * (mean[2] - luma(mean)) / 1.8556)), Math.abs(v - (128 + 224 * (mean[0] - luma(mean)) / 1.5748)));
    }
    expect(furthest).toBeLessThan(0.51);
  });

  it('is brought up to date only where it changed', () => {
    const of = picture(1100, 1100, () => [255, 255, 255]), video = new VideoPicture(of, 0);
    finish(video.draw(whole(of)));
    for (let y = 0; y < 1100; y++) for (let x = 0; x < 1100; x++) of.data.set([0, 0, 0], (y * 1100 + x) * 4);
    finish(video.draw({ x: 11, y: 21, w: 4, h: 3 }));
    // With all of the twos by twos that have any of it.
    const dark: number[][] = [];
    for (let y = 0; y < 1100; y++) for (let x = 0; x < 1100; x++) if (video.data[y * 1100 + x] !== 235) dark.push([x, y]);
    expect([dark.length, dark[0], dark[dark.length - 1]]).toEqual([6 * 4, [10, 20], [15, 23]]);
  });

  it('has the last row and column of an odd side twice', () => {
    const of = picture(1079, 801, (x, y) => (x === 1078 || y === 800 ? [0, 0, 0] : [255, 255, 255])), video = new VideoPicture(of, 255);
    expect([video.width, video.height, video.data.length]).toEqual([1080, 802, 1080 * 802 * 1.5]);
    finish(video.draw(whole(of)));
    expect([1077, 1078, 1079].map(x => at(video, x, 10)[0])).toEqual([235, 16, 16]);
    expect([799, 800, 801].map(y => at(video, 10, y)[0])).toEqual([235, 16, 16]);
  });

  it('shows few pixels as large as they go, with hard edges', () => {
    const of = picture(33, 33, (x, y) => ((x + y) % 2 ? [255, 255, 255] : [0, 0, 0])), video = new VideoPicture(of, 255);
    expect([video.width, video.height]).toEqual([1056, 1056]);
    finish(video.draw({ x: 0, y: 0, w: 33, h: 33 }));
    for (const [x, y] of [[0, 0], [31, 31], [32, 31], [32, 32], [1055, 1055], [1055, 0]]) expect(at(video, x, y)[0]).toBe(((x >> 5) + (y >> 5)) % 2 ? 235 : 16);
    // A single pixel is as many times as large.
    of.data.set([255, 255, 255], (2 * 33 + 4) * 4);
    of.data.set([255, 255, 255], (2 * 33 + 8) * 4);
    finish(video.draw({ x: 8, y: 2, w: 1, h: 1 }));
    expect([at(video, 4 * 32, 2 * 32)[0], at(video, 8 * 32, 2 * 32)[0], at(video, 9 * 32 - 1, 3 * 32 - 1)[0]]).toEqual([16, 235, 235]);
  });

  it('has the background beside it where a side would be too short for an encoder', () => {
    for (const [background, level] of [[255, 235], [0, 16]] as const) {
      const of = picture(1920, 95, () => [128, 128, 128]), video = new VideoPicture(of, background), column = Array.from({ length: 240 }, (_, y) => y);
      expect([video.width, video.height]).toEqual([1920, 240]);
      finish(video.draw(whole(of)));
      // 96 rows in the middle.
      const rows = column.filter(y => at(video, 700, y)[0] !== level);
      expect([rows[0], rows[rows.length - 1], rows.length]).toEqual([72, 167, 96]);
      expect(column.every(y => at(video, 700, y)[1] === 128)).toBe(true);
    }
  });

  it('lets the page have its turn', () => {
    const of = picture(1080, 1920, () => [1, 2, 3]);
    expect([...new VideoPicture(of, 0).draw(whole(of))].length).toBeGreaterThan(5);
  });
});
