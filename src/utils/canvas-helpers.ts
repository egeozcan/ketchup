// src/utils/canvas-helpers.ts

export async function canvasToBlob(canvas: HTMLCanvasElement, type = 'image/png', quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('canvas.toBlob returned null'));
    }, type, quality);
  });
}

// ---------------------------------------------------------------------------
// Lossless stored pixel format
//
// Canvas toBlob/drawImage go through premultiplied alpha, which shifts
// semi-transparent pixels. Stored layer pixels and history ImageData are
// therefore written as raw RGBA, deflate-compressed, behind a 16 byte header:
// magic "KTCH", u32 version, u32 width, u32 height (big endian).
// Canvas stores premultiplied internally, so only the encode/decode boundary
// is lossless: what matters is that getImageData -> encode -> decode ->
// putImageData reproduces the ImageData exactly (no drawImage in between).
// Old projects hold PNG blobs; decoding sniffs the magic and reads both.
// Without CompressionStream, encoding falls back to PNG.
// ---------------------------------------------------------------------------

const RAW_MAGIC = [0x4b, 0x54, 0x43, 0x48]; // "KTCH"
const RAW_VERSION = 1;
export const RAW_HEADER_BYTES = 16;

const MAX_RAW_DIMENSION = 16384; // the app's largest canvas side

/** How much is deflated or inflated at a time, and what that may inflate to on average: a few milliseconds of each. */
const PIECE_BYTES = 1 << 18, INFLATED_PIECE_BYTES = 1 << 22;

/**
 * Stored pixel data that is corrupt or malformed (bad header or size, truncated
 * or invalid deflate stream, undecodable PNG), as opposed to a failure to read
 * it from storage. Only this is a reason to drop a history entry on load.
 */
export class PixelDecodeError extends Error {
  override name = 'PixelDecodeError';
  constructor(message: string, public readonly cause?: unknown) {
    super(message);
  }
}

/** This browser can't inflate what is stored deflated (Safari before 16.4). */
export class NoInflateError extends Error {
  override name = 'NoInflateError';
}

/** A blob that can no longer be read from storage (DOMException NotFoundError / NotReadableError). */
function isBlobReadError(err: unknown): boolean {
  const name = (err as { name?: string } | null)?.name;
  return name === 'NotFoundError' || name === 'NotReadableError';
}

function canDecompress(): boolean {
  return typeof DecompressionStream !== 'undefined' && typeof Blob !== 'undefined' &&
    typeof Blob.prototype.stream === 'function';
}

function hasCompressionApis(): boolean {
  return typeof CompressionStream !== 'undefined' && canDecompress();
}

const COMPRESSION_TEST_TIMEOUT_MS = 3000;

// Cached only once the self-test reached a verdict (round trip matched or
// not); a timeout or an exception may be transient, so those aren't cached.
let compressionVerdict: boolean | null = null;
let compressionTest: Promise<boolean> | null = null;
// A timed-out test isn't repeated at once, or every save would wait it out again.
const COMPRESSION_RETRY_AFTER_MS = 60000;
let compressionTimedOutAt = -Infinity;

/**
 * One-time round trip of 64 KB of data that compresses to ~24 KB, all of it
 * written at the final flush (fewer than 16383 deflate symbols, so no block is
 * emitted earlier). Safari 16.4-16.5 truncates output when the flush exceeds
 * 16 KB (WebKit bug 254021), which would corrupt stored blobs; this catches it.
 */
export function canCompress(): Promise<boolean> {
  if (compressionVerdict !== null) return Promise.resolve(compressionVerdict);
  if (!hasCompressionApis()) return Promise.resolve(false);
  if (!compressionTest) {
    if (Date.now() - compressionTimedOutAt < COMPRESSION_RETRY_AFTER_MS) return Promise.resolve(false);
    const test = new Promise<boolean>((resolve) => {
      // The test starts (and its timeout with it) once the caller's
      // synchronous work is done, so that doesn't count against it. A
      // microtask, not a timer: hidden tabs throttle timers (to ~1 s), which
      // would slow the save made as the page is hidden.
      queueMicrotask(() => {
        const abort = new AbortController();
        let settled = false;
        // A stream that never resolves must not stall saves: past the timeout
        // the test is cancelled and this call falls back to PNG without
        // caching a verdict.
        const timer = setTimeout(() => {
          settled = true;
          compressionTimedOutAt = Date.now();
          abort.abort();
          resolve(false);
        }, COMPRESSION_TEST_TIMEOUT_MS);
        void runCompressionSelfTest(abort.signal).then((verdict) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (verdict !== null) compressionVerdict = verdict;
          else compressionTimedOutAt = Date.now();
          resolve(verdict === true);
        });
      });
    });
    compressionTest = test;
    void test.then(() => { compressionTest = null; });
  }
  return compressionTest;
}

/** Reads a stream to the end; aborting `signal` cancels it (and what feeds it). */
async function readAll(stream: ReadableStream<Uint8Array>, signal: AbortSignal): Promise<Uint8Array> {
  const reader = stream.getReader();
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener('abort', cancel);
  try {
    const chunks: Uint8Array[] = [];
    let length = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      length += value.length;
    }
    const out = new Uint8Array(length);
    let off = 0;
    for (const c of chunks) { out.set(c, off); off += c.length; }
    return out;
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

/**
 * true/false is a verdict on the round trip; null means the test itself failed
 * to run or was cancelled (a cancelled read ends early, which is no verdict).
 */
async function runCompressionSelfTest(signal: AbortSignal): Promise<boolean | null> {
  try {
    const n = 1 << 16;
    const data = new Uint8Array(n);
    let x = 12345;
    const next = () => (x = (Math.imul(x, 1664525) + 1013904223) >>> 0);
    let i = 0;
    for (; i < 4096; i++) data[i] = next() >>> 24;
    // 4-11 byte copies from earlier offsets: stays under one 16383-symbol
    // deflate block, so everything is written at the flush, whatever the chunking.
    while (i < n) {
      const len = 4 + (next() >>> 29);
      const src = i - 1 - (next() % Math.min(i - 1, 30000));
      for (let k = 0; k < len && i < n; k++) data[i++] = data[src + k];
    }
    const packed = await readAll(
      new Blob([data]).stream().pipeThrough(new CompressionStream('deflate'), { signal }), signal);
    if (signal.aborted) return null;
    let back: Uint8Array;
    try {
      back = await readAll(
        new Blob([packed as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'), { signal }),
        signal);
    } catch {
      if (signal.aborted) return null;
      return false; // a stream that can't read back what it wrote is untrustworthy
    }
    if (signal.aborted) return null;
    if (back.length !== n) return false;
    for (let j = 0; j < n; j++) if (back[j] !== data[j]) return false;
    return true;
  } catch {
    return null;
  }
}

function checkRawSize(width: number, height: number) {
  if (!(width > 0 && height > 0) || width > MAX_RAW_DIMENSION || height > MAX_RAW_DIMENSION) {
    throw new PixelDecodeError(`Stored pixel data has invalid dimensions ${width}x${height}`);
  }
}

/**
 * `source` in pieces of `size` bytes, each read when it is asked for, in a task
 * of its own. A browser deflates or inflates a piece in one go, on this thread,
 * and a blob's own stream hands over 2 MB at once, which can take it 200 ms.
 */
function inPieces(source: Blob, size: number, onProgress?: (share: number) => void): ReadableStream<Uint8Array<ArrayBuffer>> {
  let at = 0;
  return new ReadableStream<Uint8Array<ArrayBuffer>>({
    async pull(controller) {
      onProgress?.(Math.min(1, at / source.size));
      if (at >= source.size) {
        controller.close();
        return;
      }
      const piece = source.slice(at, at + size);
      at += size;
      controller.enqueue(new Uint8Array(await piece.arrayBuffer()));
    },
  }, { highWaterMark: 0 });
}

/** Everything in `parts` as one deflate stream, the same whatever the size of a piece. Only for a browser that `canCompress()` trusts with it. */
export function deflate(parts: BlobPart[], onProgress?: (share: number) => void, pieceBytes = PIECE_BYTES): Promise<Blob> {
  return new Response(inPieces(new Blob(parts), pieceBytes, onProgress).pipeThrough(new CompressionStream('deflate'))).blob();
}

/**
 * The `length` bytes that were deflated into `source`. Data that isn't deflate,
 * or holds more or less than that, is a PixelDecodeError; a blob that can't be
 * read from storage fails with the browser's own error.
 */
export async function inflate(source: Blob | Uint8Array<ArrayBuffer>, length: number): Promise<Uint8Array<ArrayBuffer>> {
  if (!canDecompress()) throw new NoInflateError('DecompressionStream is unavailable');
  const out = new Uint8Array(length);
  await inflateTo(source, length, (piece, at) => out.set(piece, at));
  return out;
}

/** What was deflated into `source`, as it comes out, which should be `length` bytes in all. */
export function inflated(source: Blob | Uint8Array<ArrayBuffer>, length: number): ReadableStreamDefaultReader<Uint8Array<ArrayBuffer>> {
  if (!canDecompress()) throw new NoInflateError('DecompressionStream is unavailable');
  const size = source instanceof Uint8Array ? source.length : source.size;
  // (What is in memory and small doesn't need the way by a blob.)
  const stream = source instanceof Uint8Array && size <= PIECE_BYTES ? new ReadableStream<Uint8Array<ArrayBuffer>>({
    start(controller) {
      controller.enqueue(source);
      controller.close();
    },
  }) : inPieces(source instanceof Uint8Array ? new Blob([source]) : source, Math.min(PIECE_BYTES, Math.ceil(size / Math.ceil(length / INFLATED_PIECE_BYTES))));
  return stream.pipeThrough(new DecompressionStream('deflate')).getReader();
}

/** As `inflate`, but hands `take` the bytes piece by piece, each with its place, and keeps none. */
export async function inflateTo(
  source: Blob | Uint8Array<ArrayBuffer>, length: number, take: (piece: Uint8Array<ArrayBuffer>, at: number) => void,
): Promise<void> {
  const reader = inflated(source, length);
  let off = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (off + value.length > length) throw new PixelDecodeError('Stored pixel data is larger than expected');
      take(value, off);
      off += value.length;
    }
    if (off !== length) throw new PixelDecodeError('Stored pixel data is truncated');
  } catch (err) {
    await reader.cancel().catch(() => undefined);
    // A blob read failure (missing or unreadable storage) isn't a decode error, nor is want of memory.
    if (err instanceof PixelDecodeError || err instanceof RangeError || isBlobReadError(err)) throw err;
    // Otherwise the stream rejecting (a TypeError) means the deflate data is invalid.
    throw new PixelDecodeError('Stored pixel data is not valid deflate', err);
  }
}

async function encodeRaw(imageData: ImageData, onProgress?: (share: number) => void): Promise<Blob> {
  const header = new ArrayBuffer(RAW_HEADER_BYTES);
  const view = new DataView(header);
  RAW_MAGIC.forEach((b, i) => view.setUint8(i, b));
  view.setUint32(4, RAW_VERSION);
  view.setUint32(8, imageData.width);
  view.setUint32(12, imageData.height);
  const compressed = await deflate([imageData.data as unknown as BlobPart], onProgress);
  return new Blob([header, compressed], { type: 'application/octet-stream' });
}

/** Parsed header when the blob is in the raw format, null for anything else (PNG). */
async function readRawHeader(blob: Blob) {
  if (blob.size < RAW_HEADER_BYTES) return null;
  // Sparse undo can have hundreds of small images. Fetch header and payload
  // together for those, and keep large layers streaming.
  const small = blob.size <= 64 * 1024;
  const bytes = await blob.slice(0, small ? blob.size : RAW_HEADER_BYTES).arrayBuffer();
  const view = new DataView(bytes);
  for (let i = 0; i < 4; i++) if (view.getUint8(i) !== RAW_MAGIC[i]) return null;
  if (view.getUint32(4) !== RAW_VERSION) throw new Error('Unsupported stored pixel format version');
  return {
    width: view.getUint32(8), height: view.getUint32(12),
    body: small ? new Uint8Array(bytes, RAW_HEADER_BYTES) : undefined,
  };
}

async function decodeRaw(blob: Blob, raw: { width: number; height: number; body?: Uint8Array<ArrayBuffer> }): Promise<ImageData> {
  const { width, height, body } = raw;
  checkRawSize(width, height);
  const pixels = await inflate(body ?? blob.slice(RAW_HEADER_BYTES), width * height * 4);
  return new ImageData(new Uint8ClampedArray(pixels.buffer), width, height);
}

/** A picture as a page shows it, also of kinds that `createImageBitmap` doesn't take, such as SVG. */
export async function loadImage(blob: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blob);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new PixelDecodeError('The picture could not be decoded'));
      image.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Any picture that the browser can read; a PixelDecodeError for what it can't make sense of. */
export async function decodePicture(blob: Blob): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(blob);
  } catch (err) {
    // Only an undecodable image (InvalidStateError) is a format error; the
    // rest (out of memory, a read failure) may be transient.
    if ((err as { name?: string } | null)?.name !== 'InvalidStateError') throw err;
    throw new PixelDecodeError('Stored image could not be decoded', err);
  }
}

/** The size in the header of an image stored raw, from the first bytes of its blob; null if those aren't of one, or not of a size and version there are. */
export function rawImageSize(head: DataView): { width: number; height: number } | null {
  if (head.byteLength < RAW_HEADER_BYTES || RAW_MAGIC.some((b, i) => head.getUint8(i) !== b) || head.getUint32(4) !== RAW_VERSION) return null;
  const width = head.getUint32(8), height = head.getUint32(12);
  return width > 0 && height > 0 && width <= MAX_RAW_DIMENSION && height <= MAX_RAW_DIMENSION ? { width, height } : null;
}

/** Decodes a stored image and keeps nothing of it: throws what loading it would. */
export async function checkImage(blob: Blob): Promise<void> {
  const raw = await readRawHeader(blob);
  if (!raw) {
    (await decodePicture(blob)).close();
    return;
  }
  checkRawSize(raw.width, raw.height);
  await inflateTo(raw.body ?? blob.slice(RAW_HEADER_BYTES), raw.width * raw.height * 4, () => {});
}

/** Editable layers and their undo snapshots are read on every stroke.
 * The context options must be set on the first getContext call. */
export function createLayerCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d', { willReadFrequently: true });
  return canvas;
}

/** Frees what a canvas takes at once rather than whenever it is collected: browsers limit what all those of a page take together. */
export function freeCanvas(canvas: HTMLCanvasElement) {
  canvas.width = canvas.height = 0;
}

/** Its context, or, where the browser has no room for it beside the page's others, a RangeError and nothing left of it. */
export function contextOf(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d');
  if (ctx) return ctx;
  const { width, height } = canvas;
  freeCanvas(canvas);
  throw new RangeError(`This browser cannot make a ${width}\u00d7${height} canvas`);
}

/** A layer's canvas that has a context; a RangeError without room for one. */
export function makeLayerCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = createLayerCanvas(width, height);
  contextOf(canvas);
  return canvas;
}

/** Longest side of the small picture that a project has in lists. */
const THUMBNAIL_SIDE = 256;

/** On white, as a list shows it; null where there can't be one, as it can be done without. */
export async function smallPicture(image: CanvasImageSource | ImageData, width: number, height: number): Promise<Blob | null> {
  const scale = Math.min(1, THUMBNAIL_SIDE / Math.max(width, height));
  let own: HTMLCanvasElement | null = null;
  try {
    if (image instanceof ImageData) {
      own = makeLayerCanvas(width, height);
      contextOf(own).putImageData(image, 0, 0);
    }
    const canvas = makeLayerCanvas(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(own ?? image as CanvasImageSource, 0, 0, canvas.width, canvas.height);
    return await canvasToBlob(canvas).finally(() => freeCanvas(canvas));
  } catch (err) {
    console.warn('Could not make a small picture:', err);
    return null;
  } finally {
    if (own) freeCanvas(own);
  }
}

/** Whether a bottom layer is paper to draw on: most of its edge is painted, though some may be erased. */
export function hasPaper(canvas: HTMLCanvasElement): boolean {
  const { width, height } = canvas;
  const ctx = canvas.getContext('2d')!;
  let painted = 0;
  for (const [x, y, w, h] of [[0, 0, width, 1], [0, height - 1, width, 1], [0, 0, 1, height], [width - 1, 0, 1, height]]) {
    const { data } = ctx.getImageData(x, y, w, h);
    for (let i = 3; i < data.length; i += 4) if (data[i] > 127) painted++;
  }
  return painted > width + height;
}

/** Decode a stored pixel blob (raw format or legacy PNG) to ImageData of width x height. */
export async function blobToImageData(
  blob: Blob,
  width: number,
  height: number,
): Promise<ImageData> {
  const raw = await readRawHeader(blob);
  if (raw?.width === width && raw.height === height) return decodeRaw(blob, raw);
  // A PNG, or of another size than the record says (shouldn't happen): clipped or padded on a canvas.
  const image = raw ? await decodeRaw(blob, raw) : await decodePicture(blob);
  const canvas = document.createElement('canvas');
  try {
    canvas.width = width;
    canvas.height = height;
    const ctx = contextOf(canvas);
    layImage(ctx, image);
    return ctx.getImageData(0, 0, width, height);
  } finally {
    freeCanvas(canvas);
    if (!(image instanceof ImageData)) image.close();
  }
}

/** putImageData is the only canvas touch for what is stored raw, so no extra rounding on load. */
function layImage(ctx: CanvasRenderingContext2D, image: ImageData | ImageBitmap) {
  if (image instanceof ImageData) ctx.putImageData(image, 0, 0);
  else ctx.drawImage(image, 0, 0);
}

/** Whether there is nothing at all in an image: laid on a new canvas it would only take up memory. */
function isBlank({ data }: ImageData): boolean {
  const pixels = new Uint32Array(data.buffer, data.byteOffset, data.length / 4);
  for (let i = 0; i < pixels.length; i++) if (pixels[i] !== 0) return false;
  return true;
}

/**
 * Decode a stored pixel blob (raw format or legacy PNG) onto a new canvas of
 * width x height, and onto `others`, which are new and as large. If that fails
 * nothing is left of the canvas.
 */
export async function blobToCanvas(
  blob: Blob,
  width: number,
  height: number,
  others: readonly HTMLCanvasElement[] = [],
): Promise<HTMLCanvasElement> {
  const canvas = makeLayerCanvas(width, height);
  let image: ImageData | ImageBitmap | undefined;
  try {
    const raw = await readRawHeader(blob);
    image = raw ? await decodeRaw(blob, raw) : await decodePicture(blob);
    if (image instanceof ImageData && isBlank(image)) return canvas;
    for (const each of [canvas, ...others]) layImage(contextOf(each), image);
    return canvas;
  } catch (err) {
    freeCanvas(canvas);
    throw err;
  } finally {
    if (image && !(image instanceof ImageData)) image.close();
  }
}

// Raw deflate output above this share of the pixel bytes means photo-like
// content, where PNG's per-row filters usually compress much better.
const PNG_TRY_RATIO = 0.25;
/** From how many bytes of pixels on it is worth a canvas to have an image encoded quickly: deflating 4 MB takes 0.1 s. */
const QUICK_FROM_BYTES = 4 * 1024 * 1024;

/** Every pixel fully opaque: then a canvas round trip (premultiplied) is exact. */
function isOpaque(imageData: ImageData): boolean {
  const d = imageData.data;
  for (let i = 3; i < d.length; i += 4) if (d[i] !== 255) return false;
  return true;
}

/**
 * Encode ImageData for storage: lossless raw+deflate where available, else PNG.
 * An opaque image that deflates poorly is stored as PNG when that is smaller;
 * PNG is lossless only without transparency, and loading reads both.
 *
 * With `quickly`, for what someone waits for, a large opaque one is a PNG at once,
 * though that can be somewhat larger: browsers make one several times as fast
 * as they deflate, a photo of 12 megapixels in 0.3 s instead of 1.5 s.
 */
export async function imageDataToBlob(imageData: ImageData, { quickly = false, onProgress }: { quickly?: boolean; onProgress?: (share: number) => void } = {}): Promise<Blob> {
  if (await canCompress()) {
    const png = quickly && imageData.data.length >= QUICK_FROM_BYTES && isOpaque(imageData) && await encodePng(imageData).catch(() => null);
    if (png) return png;
    const raw = await encodeRaw(imageData, onProgress);
    if (!quickly && raw.size > imageData.data.length * PNG_TRY_RATIO && isOpaque(imageData)) {
      const png = await encodePng(imageData).catch(() => null);
      if (png && png.size < raw.size) return png;
    }
    return raw;
  }
  return encodePng(imageData);
}

async function encodePng(imageData: ImageData): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = imageData.width;
  canvas.height = imageData.height;
  contextOf(canvas).putImageData(imageData, 0, 0);
  return canvasToBlob(canvas).finally(() => freeCanvas(canvas));
}
