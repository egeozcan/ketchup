// Pictures of a film as an encoder of videos takes them: the brightness of
// each pixel (Y), and two values for the colour of each two by two (U, V). The
// arithmetic is that of BT.709 in its limited range, which is what the file
// says it is, in whole numbers of our own: so the colours of a video don't
// depend on what a browser makes of RGB.

import type { PixelRect } from '../../utils/image-diff.js';
import { enlargement, type Picture } from '../picture-codec.js';

/** Encoders in hardware refuse videos with shorter sides. */
const LEAST_SIDE = 240;
/** How many pixels are converted between pauses: about a millisecond. */
const PIXELS_AT_ONCE = 1 << 18;

// Shares of 65536. Those of a colour add up to nothing, so that grey stays grey.
const YR = 11966, YG = 40254, YB = 4064;
const UR = -6596, UG = -22189, UB = 28785;
const VR = 28785, VG = -26145, VB = -2640;
/** What is added before the share is taken: where the range begins, and a half to round by. (Colours are of the sum of four pixels.) */
const Y_FROM = (16 << 16) + (1 << 15), UV_FROM = (128 << 18) + (1 << 17);

/** How the picture lies on one side of the video. */
interface Side {
  length: number;
  /** Where the picture begins, an even number. */
  start: number;
  /** Which of its pixels is on each of the video's from there on, of which there are an even number: a last one that is over has the one before it again. */
  from: Int32Array;
}

function side(pixels: number, times: number): Side {
  const shown = even(pixels * times), length = Math.max(LEAST_SIDE, shown);
  return { length, start: (length - shown) / 2 & ~1, from: Int32Array.from({ length: shown }, (_, i) => Math.min(pixels - 1, Math.floor(i / times))) };
}

/** The next even number, or itself. */
const even = (n: number): number => n + (n & 1);

/** A picture as it is in a video, brought up to date part by part. One of few pixels is enlarged with them as they are; one that is too narrow has the background beside it. */
export class VideoPicture {
  /** All of Y, all of U, then all of V. */
  readonly data: Uint8Array<ArrayBuffer>;
  private _times: number;
  private _across: Side;
  private _down: Side;

  /** The picture is opaque, and the background black or white. */
  constructor(private _picture: Picture, background: 0 | 255) {
    this._times = enlargement(_picture);
    this._across = side(_picture.width, this._times);
    this._down = side(_picture.height, this._times);
    const pixels = this.width * this.height;
    this.data = new Uint8Array(pixels * 3 / 2).fill(128);
    this.data.fill((YR + YG + YB) * background + Y_FROM >> 16, 0, pixels);
  }

  get width(): number {
    return this._across.length;
  }

  get height(): number {
    return this._down.length;
  }

  /** Takes over a part of the picture. */
  * draw({ x, y, w, h }: PixelRect): Generator<void, void> {
    const { data: to, _times: times, _across: across, _down: down, _picture: { data, width: pictureWidth } } = this, width = across.length;
    // As many whole twos as have any of it.
    const left = x * times & ~1, right = even((x + w) * times), bottom = even((y + h) * times), from = across.from;
    const u = width * down.length, v = u * 5 / 4, half = width / 2;
    for (let j = y * times & ~1, done = 0; j < bottom; j += 2) {
      const upper = down.from[j] * pictureWidth, lower = down.from[j + 1] * pictureWidth;
      let at = (down.start + j) * width + across.start + left, colour = (down.start + j) / 2 * half + (across.start + left) / 2;
      for (let i = left; i < right; i += 2, at += 2, colour++) {
        const a = (upper + from[i]) * 4, b = (upper + from[i + 1]) * 4, c = (lower + from[i]) * 4, d = (lower + from[i + 1]) * 4;
        const ar = data[a], ag = data[a + 1], ab = data[a + 2], br = data[b], bg = data[b + 1], bb = data[b + 2];
        const cr = data[c], cg = data[c + 1], cb = data[c + 2], dr = data[d], dg = data[d + 1], db = data[d + 2];
        to[at] = YR * ar + YG * ag + YB * ab + Y_FROM >> 16;
        to[at + 1] = YR * br + YG * bg + YB * bb + Y_FROM >> 16;
        to[at + width] = YR * cr + YG * cg + YB * cb + Y_FROM >> 16;
        to[at + width + 1] = YR * dr + YG * dg + YB * db + Y_FROM >> 16;
        const r = ar + br + cr + dr, g = ag + bg + cg + dg, blue = ab + bb + cb + db;
        to[u + colour] = UR * r + UG * g + UB * blue + UV_FROM >> 18;
        to[v + colour] = VR * r + VG * g + VB * blue + UV_FROM >> 18;
      }
      done += 2 * (right - left);
      if (done < PIXELS_AT_ONCE) continue;
      done = 0;
      yield;
    }
  }
}
