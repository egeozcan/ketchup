/** Big-endian bytes one after the other, as much as there is to write: the counterpart of `ByteReader`. */
export class ByteWriter {
  private _bytes = new Uint8Array(1024);
  private _view = new DataView(this._bytes.buffer);
  private _length = 0;

  get length(): number {
    return this._length;
  }

  /** Where the next `n` bytes go, which there is room for then. */
  private _next(n: number): number {
    const at = this._length;
    this._length += n;
    if (this._length > this._bytes.length) {
      const larger = new Uint8Array(Math.max(this._length, this._bytes.length * 2));
      larger.set(this._bytes.subarray(0, at));
      this._bytes = larger;
      this._view = new DataView(larger.buffer);
    }
    return at;
  }

  private _put(n: number, set: (view: DataView, at: number) => void) {
    const at = this._next(n);
    // (Which may have made another of it.)
    set(this._view, at);
  }

  u8(...values: number[]) {
    for (const value of values) this._put(1, (view, at) => view.setUint8(at, value));
  }

  u16(...values: number[]) {
    for (const value of values) this._put(2, (view, at) => view.setUint16(at, value));
  }

  i16(...values: number[]) {
    for (const value of values) this._put(2, (view, at) => view.setInt16(at, value));
  }

  u32(...values: number[]) {
    for (const value of values) this._put(4, (view, at) => view.setUint32(at, value));
  }

  i32(...values: number[]) {
    for (const value of values) this._put(4, (view, at) => view.setInt32(at, value));
  }

  f32(...values: number[]) {
    for (const value of values) this._put(4, (view, at) => view.setFloat32(at, value));
  }

  bytes(bytes: ArrayLike<number>) {
    const at = this._next(bytes.length);
    this._bytes.set(bytes, at);
  }

  /** Characters of one byte each, as tags are. */
  text(text: string) {
    for (let i = 0; i < text.length; i++) this.u8(text.charCodeAt(i));
  }

  /** A UTF-16 text with its length in front. */
  unicode(text: string) {
    this.u32(text.length);
    for (let i = 0; i < text.length; i++) this.u16(text.charCodeAt(i));
  }

  /** Bytes of nothing until the length is a multiple of `to`, counted from `from`. */
  pad(to: number, from = 0) {
    while ((this._length - from) % to) this.u8(0);
  }

  /** What `write` writes, filled up to a multiple of `to`, with its length in four bytes in front. */
  section(write: () => void, to = 1) {
    const at = this._next(4);
    write();
    this.pad(to, at + 4);
    this._view.setUint32(at, this._length - at - 4);
  }

  /** What has been written. */
  done(): Uint8Array<ArrayBuffer> {
    return this._bytes.slice(0, this._length);
  }
}
