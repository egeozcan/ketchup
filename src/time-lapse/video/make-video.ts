// Makes a video of a film: an MP4, as that is what every player and service
// takes, with the browser's own encoder. (A `MediaRecorder` would take as long
// as the film, and can't be told a format or when each picture is shown.) It
// is loaded when somebody asks for one.

import { FileProblem, NO_VIDEO_ENCODER, VIDEO_NOT_FINISHED } from '../../files/file-problem.js';
import { unionRect, type PixelRect } from '../../utils/image-diff.js';
import { Slices, type SliceOptions } from '../../utils/slices.js';
import { Film, type FilmOptions, type FilmSource } from '../film.js';
import { VideoPicture } from './i420.js';
import { FRAME_RATE, Mp4File } from './mp4.js';

/** What it is made of: a film as somebody watches it. */
export interface VideoOf extends Pick<FilmOptions, 'seconds' | 'background' | 'last'> {
  source: FilmSource;
}

export interface MadeVideo {
  file: Blob;
  width: number;
  height: number;
  seconds: number;
  /** H.264. The other codec there may be, VP9, not every app plays. */
  playsAnywhere: boolean;
}

/** H.264 as High, Main and Baseline, then VP9, which a browser may have where the system lacks the other. All of level 4, which 1920 × 1080 at 30 frames a second needs. */
const CODECS = ['avc1.640028', 'avc1.4D0028', 'avc1.42E028', 'vp09.00.40.08'];
/** What is asked for of 1920 × 1080 pixels, in bits a second, and what of a long film's share of that. */
const BITRATE = 8_000_000, LONG_SHARE = 0.5;
/** From more seconds than that on a film is long. */
const LONG = 60;
/** A frame that can be shown without those before it comes every two seconds, for whoever goes to and fro in the film. */
const KEY_EVERY = 2 * FRAME_RATE;
/** How many frames wait in the encoder at the most: each is 3 MB. */
const MOST_WAITING = 4;

/** How long a slice of the work is, in ms. */
const AT_ONCE = 6;

/** The colours of `i420.ts`. */
const COLOURS: VideoColorSpaceInit = { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false };

/** Microseconds, in which encoders count. */
const timeOf = (frame: number): number => Math.round(frame * 1e6 / FRAME_RATE);

/** How long it waits at the most before it looks again whether the encoder has room, in ms: not every browser tells. */
const LOOK_AGAIN = 100;

/** An encoder of which nothing came. */
class NotBegun extends Error {
  constructor(readonly cause: unknown) {
    super('An encoder doesn\'t begin');
  }
}

/** An encoder at work on a film. */
class Encoding {
  /** Why it can't go on. */
  failure: unknown = null;
  private _file = new Mp4File();
  private _encoder: VideoEncoder;
  private _description: Uint8Array | undefined;
  private _goOn = () => {};

  constructor(private _config: VideoEncoderConfig) {
    this._encoder = new VideoEncoder({
      output: (chunk, metadata) => {
        this._take(chunk, metadata);
        this._goOn();
      },
      error: error => {
        this.failure ??= error;
        this._goOn();
      },
    });
    this._encoder.ondequeue = () => this._goOn();
    this._encoder.configure(_config);
  }

  /** Whether anything has come of it. */
  get hasBegun(): boolean {
    return !this._file.isEmpty;
  }

  private _take(chunk: EncodedVideoChunk, metadata?: EncodedVideoChunkMetadata) {
    if (this._file.isEmpty) {
      const description = metadata?.decoderConfig?.description;
      if (description) this._description = ArrayBuffer.isView(description) ? new Uint8Array(description.buffer, description.byteOffset, description.byteLength).slice() : new Uint8Array(description).slice();
      // Nobody could play it without.
      else if (this._config.avc) this.failure ??= new Error('The encoder doesn\'t say how its video is decoded');
      if (this.failure) return;
    }
    const data = new Uint8Array(chunk.byteLength);
    chunk.copyTo(data);
    this._file.add(data, Math.round(chunk.timestamp * FRAME_RATE / 1e6), chunk.type === 'key');
  }

  /** Has it take the picture for a frame, once it has room for that. */
  async encode({ data, width, height }: VideoPicture, frame: number): Promise<void> {
    while (!this.failure && this._encoder.state === 'configured' && this._encoder.encodeQueueSize >= MOST_WAITING) await this._hears();
    if (this.failure) throw this.failure;
    if (this._encoder.state !== 'configured') return;
    const timestamp = timeOf(frame), picture = new VideoFrame(data, {
      format: 'I420', codedWidth: width, codedHeight: height, timestamp, duration: timeOf(frame + 1) - timestamp, colorSpace: COLOURS,
    });
    try {
      this._encoder.encode(picture, { keyFrame: frame % KEY_EVERY === 0 });
    } finally {
      picture.close();
    }
  }

  private async _hears() {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await new Promise<void>(resolve => {
      this._goOn = resolve;
      timer = setTimeout(resolve, LOOK_AGAIN);
    });
    clearTimeout(timer);
  }

  /** The file, once it has done all that it took. */
  async finish(frames: number): Promise<Blob> {
    await this._encoder.flush();
    if (!this.failure && !this.hasBegun) this.failure = new Error('Nothing came of the encoder');
    if (this.failure) throw this.failure;
    const { width, height, codec } = this._config;
    return this._file.finish({ width, height, codec, description: this._description, frames });
  }

  /** Lets go of the encoder, and drops what it hasn't done. */
  close() {
    if (this._encoder.state !== 'closed') this._encoder.close();
    this._goOn();
  }
}

const isSupported = async (config: VideoEncoderConfig): Promise<boolean> => (
  VideoEncoder.isConfigSupported(config).then(({ supported }) => supported === true, () => false));

/** Makes it with one codec; null if this browser has no encoder for that, and a `NotBegun` if it has one of which nothing comes. */
async function makeWith(codec: string, { source, ...look }: VideoOf, options: SliceOptions): Promise<MadeVideo | null> {
  // (A film also reads ahead, beside this.)
  const slices = new Slices({ ...options, ms: AT_ONCE }), { signal } = options;
  let changed: PixelRect | null = null, encoding: Encoding | null = null;
  const film = new Film(source, { ...look, slices, show: rect => { changed = changed ? unionRect(changed, rect) : rect; } });
  const stop = () => {
    film.close();
    encoding?.close();
  };
  signal?.addEventListener('abort', stop);
  try {
    const picture = new VideoPicture(film.picture, look.background), { width, height } = picture, isAvc = codec.startsWith('avc1');
    const bitrate = Math.round(BITRATE * width * height / (1920 * 1080) * (film.length > LONG ? LONG_SHARE : 1));
    const config: VideoEncoderConfig = { codec, width, height, bitrate, framerate: FRAME_RATE, latencyMode: 'quality', ...(isAvc ? { avc: { format: 'avc' } } : {}) };
    const canBegin = await isSupported(config);
    signal?.throwIfAborted();
    if (!canBegin) return null;
    encoding = new Encoding(config);
    const frames = Math.max(1, Math.round(film.length * FRAME_RATE));
    for (let frame = 0; frame < frames; frame++) {
      await film.seek(frame / FRAME_RATE);
      signal?.throwIfAborted();
      if (film.failure) throw film.failure;
      const rect: PixelRect | null = changed;
      changed = null;
      if (rect) await slices.run(picture.draw(rect));
      await encoding.encode(picture, frame);
      slices.progress(frame + 1, frames);
      await slices.pause();
    }
    const file = await encoding.finish(frames);
    signal?.throwIfAborted();
    return { file, width, height, seconds: frames / FRAME_RATE, playsAnywhere: isAvc };
  } catch (error) {
    signal?.throwIfAborted();
    throw encoding && !encoding.hasBegun ? new NotBegun(error) : error;
  } finally {
    signal?.removeEventListener('abort', stop);
    stop();
  }
}

/** A phone that goes to sleep takes the encoder away. */
async function stayAwake(): Promise<() => void> {
  try {
    const lock = await navigator.wakeLock.request('screen');
    return () => { void lock.release().catch(() => {}); };
  } catch {
    return () => {};
  }
}

/**
 * Makes an MP4 of a film, without sound, exactly 30 frames a second, a few
 * milliseconds at a time. Whatever goes wrong is a `FileProblem`, with
 * `NO_VIDEO_ENCODER` where the browser has no encoder for it.
 */
export async function makeVideo(of: VideoOf, options: SliceOptions = {}): Promise<MadeVideo> {
  if (typeof VideoEncoder === 'undefined') throw new FileProblem(NO_VIDEO_ENCODER);
  const rest = await stayAwake();
  try {
    options.signal?.throwIfAborted();
    let failure: NotBegun | null = null;
    for (const codec of CODECS) {
      try {
        const made = await makeWith(codec, of, options);
        if (made) return made;
      } catch (error) {
        // The next may.
        if (!(error instanceof NotBegun)) throw error;
        console.warn(`Nothing comes of the encoder for ${codec}:`, error.cause);
        failure = error;
      }
    }
    throw failure ?? new FileProblem(NO_VIDEO_ENCODER);
  } catch (error) {
    if (error instanceof FileProblem || options.signal?.aborted) throw error;
    console.error('A video couldn\'t be finished:', error);
    throw Object.assign(new FileProblem(VIDEO_NOT_FINISHED), { cause: error });
  } finally {
    rest();
  }
}
