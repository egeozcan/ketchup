// Whole numbers in as few bytes as they need: seven bits in each, the lowest
// first, and the eighth says that there are more.

import { PixelDecodeError } from '../utils/canvas-helpers.js';

export class VarintWriter {
  private _bytes = new Uint8Array(256);
  length = 0;

  /** From 0 to 2³¹ − 1. */
  add(value: number) {
    if (this.length + 5 > this._bytes.length) {
      const longer = new Uint8Array(2 * this._bytes.length);
      longer.set(this._bytes);
      this._bytes = longer;
    }
    for (; value > 127; value >>= 7) this._bytes[this.length++] = value & 127 | 128;
    this._bytes[this.length++] = value;
  }

  /** One with a sign: 0, -1, 1, -2, ... */
  addSigned(value: number) {
    this.add(value < 0 ? -2 * value - 1 : 2 * value);
  }

  get bytes(): Uint8Array<ArrayBuffer> {
    return this._bytes.subarray(0, this.length);
  }
}

export class VarintReader {
  constructor(private _bytes: Uint8Array, public at = 0) {}

  next(): number {
    let value = 0;
    for (let shift = 0; shift < 35; shift += 7) {
      if (this.at >= this._bytes.length) throw new PixelDecodeError('Recorded frame is truncated');
      const byte = this._bytes[this.at++];
      value += (byte & 127) * 2 ** shift;
      if (byte < 128) return value;
    }
    throw new PixelDecodeError('Recorded frame has a number that is too large');
  }

  nextSigned(): number {
    const value = this.next();
    return value % 2 ? -(value + 1) / 2 : value / 2;
  }
}
