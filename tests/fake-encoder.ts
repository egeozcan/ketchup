import { vi } from 'vitest';

/** An encoded frame as the fake one makes it: the number of the frame, and then what a pixel of it was. */
export interface FakeChunk { timestamp: number; type: 'key' | 'delta'; byteLength: number; copyTo(to: Uint8Array): void }

export interface FakeOptions {
  /** Which codecs there is an encoder for. */
  supported?: (codec: string) => boolean;
  /** Whether H.264 comes with what its decoder has to know. */
  describes?: boolean;
  /** Breaks as it is given that frame, if it is for such a codec. */
  breaks?: (frame: number, codec: string) => boolean;
  /** The order in which frames come out, of so many together. */
  order?: readonly number[];
  /** Tells when it has taken one from those that wait. */
  tells?: boolean;
}

const isOpen = new Set<object>();

/** A browser with WebCodecs, which jsdom isn't. Says what was made of them, and what is still open. */
export function installFakeEncoder({ supported = () => true, describes = true, breaks = () => false, order = [0], tells = true }: FakeOptions = {}) {
  const encoders: FakeEncoder[] = [], frames: { timestamp: number; duration: number; init: VideoFrameBufferInit; isKey: boolean }[] = [], asked: VideoEncoderConfig[] = [];
  isOpen.clear();
  let mostWaiting = 0;

  class FakeFrame {
    timestamp: number;
    constructor(readonly data: Uint8Array, readonly init: VideoFrameBufferInit) {
      if (data.length !== init.codedWidth * init.codedHeight * 3 / 2) throw new TypeError('data is not large enough');
      this.timestamp = init.timestamp;
      // It takes a copy, as the browser does.
      this.data = data.slice(0, 1);
      isOpen.add(this);
    }
    close() {
      isOpen.delete(this);
    }
  }

  class FakeEncoder {
    static async isConfigSupported(config: VideoEncoderConfig) {
      asked.push(config);
      return { supported: supported(config.codec), config };
    }
    state = 'unconfigured';
    encodeQueueSize = 0;
    ondequeue: (() => void) | null = null;
    config!: VideoEncoderConfig;
    private _waiting: FakeChunk[] = [];
    private _flushed: (() => void)[] = [];
    private _stop: ((error: unknown) => void)[] = [];
    private _hasBegun = false;

    constructor(private _init: VideoEncoderInit) {
      encoders.push(this);
      isOpen.add(this);
    }
    configure(config: VideoEncoderConfig) {
      this.config = config;
      this.state = 'configured';
    }
    encode(frame: FakeFrame, { keyFrame }: { keyFrame: boolean }) {
      if (this.state !== 'configured') throw new DOMException('Closed', 'InvalidStateError');
      const n = Math.round(frame.timestamp * 30 / 1e6);
      frames.push({ timestamp: frame.timestamp, duration: frame.init.duration!, init: frame.init, isKey: keyFrame });
      if (breaks(n, this.config.codec)) {
        const error = new DOMException('The encoder broke', 'EncodingError');
        setTimeout(() => {
          this._end(error);
          this._init.error(error);
        });
        return;
      }
      const bytes = Uint8Array.of(n >> 8, n, frame.data[0]);
      this._waiting.push({ timestamp: frame.timestamp, type: keyFrame ? 'key' : 'delta', byteLength: 3, copyTo: to => to.set(bytes) });
      mostWaiting = Math.max(mostWaiting, ++this.encodeQueueSize);
      setTimeout(() => {
        if (this.state !== 'configured') return;
        this.encodeQueueSize--;
        if (this._waiting.length >= order.length) this._give(order);
        if (this.encodeQueueSize === 0) this._flushed.splice(0).forEach(done => done());
        if (tells) this.ondequeue?.();
      });
    }
    private _give(these: readonly number[]) {
      const chunks = this._waiting.splice(0, these.length);
      for (const i of these) {
        const decoderConfig = { codec: this.config.codec, ...(describes && this.config.avc ? { description: Uint8Array.of(9, 1, 100, 0, 40, 9).subarray(1, 5) } : {}) };
        this._init.output(chunks[i] as unknown as EncodedVideoChunk, this._hasBegun ? {} : { decoderConfig });
        this._hasBegun = true;
      }
    }
    async flush() {
      if (this.encodeQueueSize) await new Promise<void>((resolve, reject) => { this._flushed.push(resolve); this._stop.push(reject); });
      if (this.state !== 'configured') throw new DOMException('Closed', 'AbortError');
      this._give(this._waiting.map((_, i) => i));
    }
    private _end(error: unknown) {
      this.state = 'closed';
      this.encodeQueueSize = 0;
      isOpen.delete(this);
      this._stop.splice(0).forEach(stop => stop(error));
    }
    close() {
      if (this.state === 'closed') throw new DOMException('Closed', 'InvalidStateError');
      this._end(new DOMException('Closed', 'AbortError'));
    }
  }

  vi.stubGlobal('VideoEncoder', FakeEncoder);
  vi.stubGlobal('VideoFrame', FakeFrame);
  return {
    encoders, frames, asked,
    /** Encoders and frames that nobody has closed. */
    open: () => isOpen.size,
    mostWaiting: () => mostWaiting,
  };
}
