import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FileProblem, NO_VIDEO_ENCODER, VIDEO_NOT_FINISHED } from '../src/files/file-problem.ts';
import { Film } from '../src/time-lapse/film.ts';
import { makeVideo, type VideoOf } from '../src/time-lapse/video/make-video.ts';
import { installFakeEncoder } from './fake-encoder.ts';
import { installStreams } from './helpers.ts';
import { readMp4 } from './mp4-reader.ts';
import { Recording, pathAlong, type Colour } from './time-lapse-recording.ts';

const WHITE: Colour = [255, 255, 255, 255], BLACK: Colour = [0, 0, 0, 255], NOTHING: Colour = [0, 0, 0, 0];

beforeEach(() => {
  installStreams();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A page of 270 × 240 (few pixels, but not too few), across the top of which goes a line, and then some more. */
async function drawn({ page = WHITE, strokes = 3, ms = 1000 } = {}) {
  const recording = new Recording();
  await recording.begin('start', 270, 240, () => page);
  for (let i = 0; i < strokes; i++) {
    await recording.frame({ x: 0, y: 20 * i, w: 270, h: 8 }, () => BLACK, { strokes: [pathAlong([[0, 20 * i + 4], [270, 20 * i + 4]], 4)], ms });
  }
  return recording;
}
const of = (source: VideoOf['source'], over: Partial<VideoOf> = {}): VideoOf => ({ source, seconds: null, background: 255, last: null, ...over });
const bytesOf = async (file: Blob) => new Uint8Array(await file.arrayBuffer());

describe('a video', () => {
  it('is as long as the film, with each of its pictures at its time', async () => {
    const fake = installFakeEncoder(), source = await drawn(), film = new Film(source, { ...of(source), show() {} }), progress: number[] = [];
    const { file, width, height, seconds, playsAnywhere } = await makeVideo(of(source), { onProgress: (done, total) => progress.push(done / total) });
    const frames = Math.round(film.length * 30);
    expect([width, height, seconds, playsAnywhere]).toEqual([1080, 960, frames / 30, true]);
    expect(fake.frames).toHaveLength(frames);
    expect(fake.frames.map(({ timestamp }) => timestamp)).toEqual(fake.frames.map((_, i) => Math.round(i * 1e6 / 30)));
    expect(fake.frames.every(({ timestamp, duration }, i) => timestamp + duration === Math.round((i + 1) * 1e6 / 30))).toBe(true);
    expect(fake.frames[0].init).toMatchObject({ format: 'I420', codedWidth: 1080, codedHeight: 960, colorSpace: { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false } });
    expect(fake.frames.flatMap(({ isKey }, i) => (isKey ? [i] : []))).toEqual(Array.from({ length: Math.ceil(frames / 60) }, (_, i) => 60 * i));
    expect([progress.length, progress[progress.length - 1]]).toEqual([frames, 1]);
    expect(progress.every((share, i) => !i || share > progress[i - 1])).toBe(true);

    const bytes = await bytesOf(file), mp4 = readMp4(bytes);
    expect([file.type, mp4.codec, mp4.size, mp4.avcC]).toEqual(['video/mp4', 'avc1', [1080, 960], [1, 100, 0, 40]]);
    expect(mp4.samples).toHaveLength(frames);
    // The first pixel of each picture, as a film gives it for that time.
    for (const [i, { offset, at }] of mp4.samples.entries()) {
      await film.seek(i / 30);
      expect([(bytes[offset] << 8) + bytes[offset + 1], at, bytes[offset + 2]]).toEqual([i, i / 30, Math.round(16 + 219 * film.picture.data[0] / 255)]);
    }
    expect(bytes[mp4.samples[0].offset + 2]).toBe(235);
    expect(bytes[mp4.samples[frames - 1].offset + 2]).toBe(16);
    film.close();
    expect(fake.open()).toBe(0);
  });

  it('ends with the drawing, on the background that was chosen', async () => {
    const source = await drawn({ page: NOTHING }), last = { width: 270, height: 240, data: new Uint8ClampedArray(270 * 240 * 4).fill(255) };
    installFakeEncoder();
    const bytes = await bytesOf((await makeVideo(of(source, { background: 0, last }))).file), { samples } = readMp4(bytes);
    expect([samples[0], samples[samples.length - 1]].map(({ offset }) => bytes[offset + 2])).toEqual([16, 235]);
  });

  it('is asked for in 8 Mb/s of the largest size, in proportion below, and of half of that for a long one', async () => {
    const { asked } = installFakeEncoder({ breaks: () => true, supported: codec => codec.startsWith('avc1.64') }), share = 1080 * 960 / (1920 * 1080), source = await drawn({ ms: 30_000 });
    for (const seconds of [60, null]) await makeVideo(of(source, { seconds })).catch(() => {});
    expect(new Film(source, { ...of(source), show() {} }).length).toBeGreaterThan(60);
    expect(asked[0]).toMatchObject({ codec: 'avc1.640028', width: 1080, height: 960, framerate: 30, latencyMode: 'quality', avc: { format: 'avc' } });
    expect(asked.filter(({ codec }) => codec === 'avc1.640028').map(({ bitrate }) => bitrate)).toEqual([Math.round(8e6 * share), Math.round(4e6 * share)]);
  });

  it('never has more than four pictures wait, also where the browser doesn’t say when there is room', async () => {
    const source = await drawn({ strokes: 1 });
    for (const tells of [true, false]) {
      const fake = installFakeEncoder({ tells });
      await makeVideo(of(source, { seconds: 1 }));
      expect(fake.mostWaiting()).toBe(4);
    }
  });

  it('shows frames in their order that come out in another', async () => {
    installFakeEncoder({ order: [0, 3, 1, 2] });
    const bytes = await bytesOf((await makeVideo(of(await drawn()))).file), { samples, isEdited } = readMp4(bytes);
    expect(isEdited).toBe(true);
    expect(samples.map(({ offset, at }) => at * 30 - (bytes[offset] << 8) - bytes[offset + 1]).every(off => Math.abs(off) < 1e-9)).toBe(true);
    expect(Math.min(...samples.map(({ at }) => at))).toBe(0);
  });

  it('keeps a phone awake for as long', async () => {
    installFakeEncoder();
    const release = vi.fn(async () => {}), request = vi.fn(async () => ({ release }));
    vi.stubGlobal('navigator', Object.create(navigator, { wakeLock: { value: { request } } }));
    await makeVideo(of(await drawn({ strokes: 1 }), { seconds: 1 }));
    expect(request).toHaveBeenCalledExactlyOnceWith('screen');
    expect(release).toHaveBeenCalledOnce();
    // It is only a favour.
    request.mockRejectedValueOnce(new DOMException('No', 'NotAllowedError'));
    await expect(makeVideo(of(await drawn({ strokes: 1 }), { seconds: 1 }))).resolves.toBeDefined();
  });
});

describe('the encoder', () => {
  const ORDER = ['avc1.640028', 'avc1.4D0028', 'avc1.42E028', 'vp09.00.40.08'];

  it('is the first of four that there is, VP9 last, which not every app plays', async () => {
    const source = await drawn({ strokes: 1 });
    for (const [n, codec] of ORDER.entries()) {
      const { asked, encoders } = installFakeEncoder({ supported: one => ORDER.indexOf(one) >= n });
      const { file, playsAnywhere } = await makeVideo(of(source, { seconds: 1 }));
      expect(asked.map(config => config.codec)).toEqual(ORDER.slice(0, n + 1));
      expect(encoders.map(({ config }) => config.codec)).toEqual([codec]);
      expect([playsAnywhere, readMp4(await bytesOf(file)).codec]).toEqual(n < 3 ? [true, 'avc1'] : [false, 'vp09']);
      if (n === 3) expect(asked[3].avc).toBeUndefined();
    }
  });

  it('gives way to the next where nothing comes of it, from the beginning', async () => {
    const source = await drawn({ strokes: 1 });
    for (const options of [{ breaks: (frame: number, codec: string) => frame === 0 && codec.startsWith('avc1') }, { describes: false }]) {
      const fake = installFakeEncoder(options), { file, playsAnywhere } = await makeVideo(of(source, { seconds: 1 })), { samples } = readMp4(await bytesOf(file));
      expect(fake.encoders.map(({ config }) => config.codec)).toEqual(ORDER);
      expect([playsAnywhere, samples.length, fake.open()]).toEqual([false, 30, 0]);
    }
  });

  it('says so where there is none', async () => {
    const source = await drawn({ strokes: 1 });
    vi.stubGlobal('VideoEncoder', undefined);
    await expect(makeVideo(of(source))).rejects.toThrow(NO_VIDEO_ENCODER);
    const { encoders, asked } = installFakeEncoder({ supported: () => false });
    await expect(makeVideo(of(source))).rejects.toThrow(NO_VIDEO_ENCODER);
    expect([encoders.length, asked.length]).toEqual([0, 4]);
    // One that doesn't know a codec at all may say so by failing.
    vi.spyOn(VideoEncoder, 'isConfigSupported').mockRejectedValue(new TypeError('Unknown codec'));
    await expect(makeVideo(of(source))).rejects.toThrow(NO_VIDEO_ENCODER);
  });

  it('says that the video couldn’t be finished where it breaks on the way, or none of them begins', async () => {
    const source = await drawn();
    for (const breaks of [(frame: number) => frame === 50, () => true]) {
      const fake = installFakeEncoder({ breaks });
      const failure = await makeVideo(of(source)).catch(error => error);
      expect(failure).toBeInstanceOf(FileProblem);
      expect(failure.message).toBe(VIDEO_NOT_FINISHED);
      expect(failure.cause).toBeDefined();
      expect(fake.open()).toBe(0);
    }
  });

  it('says the same where the film can’t be played on, for want of memory say', async () => {
    const source = await drawn(), fake = installFakeEncoder();
    vi.spyOn(Film.prototype as any, '_begin').mockRejectedValueOnce(new RangeError('Array buffer allocation failed'));
    await expect(makeVideo(of(source))).rejects.toThrow(VIDEO_NOT_FINISHED);
    expect(fake.open()).toBe(0);
  });
});

describe('one that is called off', () => {
  /** Calls it off as soon as `when` says, and gives what it ended with. */
  async function calledOff(when: (fake: ReturnType<typeof installFakeEncoder>) => boolean, source: Recording, fake = installFakeEncoder()) {
    const making = new AbortController(), reason = new DOMException('Called off', 'AbortError'), video = makeVideo(of(source), { signal: making.signal }).catch(error => error);
    await vi.waitFor(() => { if (!when(fake)) throw new Error('Not yet'); }, { interval: 1, timeout: 5000 });
    making.abort(reason);
    expect(await video).toBe(reason);
    return fake;
  }

  it('leaves nothing running, wherever it is', async () => {
    const source = await drawn(), closed = vi.spyOn(Film.prototype, 'close');
    const stages: [string, (fake: ReturnType<typeof installFakeEncoder>) => boolean][] = [
      ['before it begins', () => true], ['as it asks for an encoder', ({ asked }) => asked.length > 0], ['with the first frame', ({ frames }) => frames.length > 0], ['on the way', ({ frames }) => frames.length > 40],
    ];
    for (const [stage, when] of stages) {
      closed.mockClear();
      const fake = await calledOff(when, source), frames = fake.frames.length;
      expect([stage, fake.open(), fake.encoders.length <= 1]).toEqual([stage, 0, true]);
      await new Promise(resolve => setTimeout(resolve, 20));
      expect([stage, fake.frames.length]).toEqual([stage, frames]);
      if (stage !== 'before it begins') expect(closed).toHaveBeenCalled();
    }
    expect(console.error).not.toHaveBeenCalled();
    expect(console.warn).not.toHaveBeenCalled();
  });

  it('does so too while it waits for the encoder, or for a part of the film', async () => {
    // One that never gets on with it.
    const stuck = installFakeEncoder();
    vi.spyOn((globalThis as any).VideoEncoder.prototype, 'encode').mockImplementation(function (this: any) { this.encodeQueueSize++; });
    await calledOff(({ encoders }) => encoders[0]?.encodeQueueSize === 4, await drawn(), stuck);
    expect(stuck.open()).toBe(0);
    vi.restoreAllMocks();
    const source = await drawn(), wait = new Promise<never>(() => {});
    source.record = () => wait;
    const fake = installFakeEncoder(), making = new AbortController(), video = makeVideo(of(source), { signal: making.signal }).catch(error => error);
    await new Promise(resolve => setTimeout(resolve, 20));
    making.abort();
    expect(await Promise.race([video, new Promise(resolve => setTimeout(resolve, 1000, 'still at it'))])).toMatchObject({ name: 'AbortError' });
    expect(fake.open()).toBe(0);
  });

  it('isn’t even begun with a signal that is over', async () => {
    const { asked } = installFakeEncoder();
    await expect(makeVideo(of(await drawn()), { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' });
    expect(asked).toEqual([]);
  });
});
