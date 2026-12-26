// How an earlier page of a drawing, or a recording at half its size, is shown
// in a film of another size: as large as fits, in the middle.

import type { PixelRect } from '../utils/image-diff.js';
import type { Picture } from './picture-codec.js';

interface Size {
  width: number;
  height: number;
}

/** By how much a page may be stretched, rather than leave a line of a pixel or two beside it. */
const MOST_STRETCHED = 0.004;

/** Which pixels of one side are how much of each of the other's, one after the other. */
interface Side {
  /** Where what is shown begins and how much there is of it. */
  offset: number;
  length: number;
  /** For each pixel shown the first of the page's that counts, and where its weights begin (one more of these than there are pixels). */
  from: Int32Array;
  at: Int32Array;
  weights: Float64Array;
}

/** What is made smaller is averaged, what is made larger is mixed from the two nearest. */
function side(page: number, length: number, whole: number): Side {
  const scale = page / length, from = new Int32Array(length), at = new Int32Array(length + 1), weights: number[] = [];
  const [first, share] = scale > 1
    ? [(middle: number) => middle - scale / 2, (k: number, middle: number) => Math.min(k + 1, middle + scale / 2) - Math.max(k, middle - scale / 2)]
    : [(middle: number) => middle - 0.5, (k: number, middle: number) => 1 - Math.abs(k + 0.5 - middle)];
  for (let i = 0; i < length; i++) {
    const middle = (i + 0.5) * scale, own: number[] = [];
    from[i] = Math.max(0, Math.floor(first(middle)));
    for (let k = from[i]; k < page && share(k, middle) > 1e-9; k++) own.push(share(k, middle));
    const sum = own.reduce((a, b) => a + b, 0);
    for (const w of own) weights.push(w / sum);
    at[i + 1] = weights.length;
  }
  return { offset: Math.floor((whole - length) / 2), length, from, at, weights: Float64Array.from(weights) };
}

export class PageFit {
  private _across: Side;
  private _down: Side;

  constructor(private _page: Size, private _film: Size) {
    const { width, height } = _page, scale = Math.min(_film.width / width, _film.height / height);
    const isHalf = Math.ceil(_film.width / 2) === width && Math.ceil(_film.height / 2) === height;
    const length = (own: number, whole: number) => {
      const fitted = Math.max(1, Math.round(own * scale));
      return isHalf || whole - fitted <= 1 + MOST_STRETCHED * whole ? whole : fitted;
    };
    this._across = side(width, length(width, _film.width), _film.width);
    this._down = side(height, length(height, _film.height), _film.height);
  }

  /** Shows `rect` of the page, both opaque, and says where that is. */
  draw({ data }: Picture, film: Picture, rect: PixelRect): PixelRect {
    const across = this._across, down = this._down, x = shownBy(across, rect.x, rect.w), y = shownBy(down, rect.y, rect.h);
    for (let j = y.first; j < y.end; j++) {
      let to = ((down.offset + j) * this._film.width + across.offset + x.first) * 4;
      for (let i = x.first; i < x.end; i++, to += 4) {
        let r = 0, g = 0, b = 0;
        for (let v = down.at[j], row = down.from[j]; v < down.at[j + 1]; v++, row++) {
          let at = (row * this._page.width + across.from[i]) * 4;
          for (let u = across.at[i]; u < across.at[i + 1]; u++, at += 4) {
            const w = down.weights[v] * across.weights[u];
            r += w * data[at];
            g += w * data[at + 1];
            b += w * data[at + 2];
          }
        }
        film.data[to] = r;
        film.data[to + 1] = g;
        film.data[to + 2] = b;
        film.data[to + 3] = 255;
      }
    }
    return { x: across.offset + x.first, y: down.offset + y.first, w: x.end - x.first, h: y.end - y.first };
  }
}

/** Which pixels shown have anything of the `length` from `first` on of the page's. */
function shownBy({ from, at, length: shown }: Side, first: number, length: number): { first: number; end: number } {
  let start = 0, end = shown;
  while (start < end && from[start] + at[start + 1] - at[start] <= first) start++;
  while (end > start && from[end - 1] >= first + length) end--;
  return { first: start, end };
}
