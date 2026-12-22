import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  drawScaled, encodeImage, exportFileName, exportSizeProblem, formatFileSize, loadExportSettings, saveExportSettings,
  scaledSize, summarizePixels, supportedExportFormats,
} from '../src/utils/export-image.ts';
import { DrawingCanvas } from '../src/components/drawing-canvas.ts';
import { makeCanvas, makeLayer, makeState } from './helpers.ts';

const DEFAULTS = { format: 'png', quality: 90, scale: 1, transparent: false, keepSeeThrough: true } as const;

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('export settings', () => {
  it('come back as saved', () => {
    const settings = { format: 'webp', quality: 55, scale: 0.5, transparent: true, keepSeeThrough: false } as const;
    saveExportSettings(settings);
    expect(loadExportSettings()).toEqual(settings);
  });

  it('fall back to the defaults, each on its own, where what is stored is not a choice', () => {
    expect(loadExportSettings()).toEqual(DEFAULTS);
    for (const bad of ['{', 'null', '7', '[]', '{"format":"toString","quality":"90","scale":1.5,"transparent":1}', '{"quality":3}', '{"quality":101}']) {
      localStorage.setItem('ketchup-export', bad);
      expect(loadExportSettings(), bad).toEqual(DEFAULTS);
    }
    localStorage.setItem('ketchup-export', '{"format":"gif","scale":3}');
    expect(loadExportSettings()).toEqual({ ...DEFAULTS, scale: 3 });
  });

  it('do without storage', () => {
    vi.stubGlobal('localStorage', { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, clear() {} });
    expect(loadExportSettings()).toEqual(DEFAULTS);
    expect(() => saveExportSettings(DEFAULTS)).not.toThrow();
  });
});

describe('export names and sizes', () => {
  it('replaces an image extension typed by the format\'s', () => {
    expect(exportFileName('cat', 'jpeg')).toBe('cat.jpg');
    expect(exportFileName('cat.PNG ', 'jpeg')).toBe('cat.jpg');
    expect(exportFileName('v1.2', 'webp')).toBe('v1.2.webp');
    expect(exportFileName('.png', 'png')).toBe('drawing.png');
    expect(exportFileName('', 'png')).toBe('drawing.png');
  });

  it('writes file sizes as a file manager does', () => {
    expect(formatFileSize(512)).toBe('512 bytes');
    expect(formatFileSize(84_400)).toBe('84 KB');
    expect(formatFileSize(999_700)).toBe('1.0 MB');
    expect(formatFileSize(12_345_678)).toBe('12 MB');
  });

  it('rounds scaled sizes, never to nothing', () => {
    expect(scaledSize(801, 1, 0.5)).toEqual({ width: 401, height: 1 });
  });

  it('knows each format\'s largest side', () => {
    expect(exportSizeProblem(16384, 10, 'png')).toBeNull();
    expect(exportSizeProblem(16385, 10, 'png')).toContain('16384');
    expect(exportSizeProblem(16384, 10, 'webp')).toContain('16383');
  });

  it('asks the browser about areas not every one can make', () => {
    // The mock canvas reads back blank, as a browser past its limit does.
    expect(exportSizeProblem(5000, 5000, 'png')).toContain('too large for this browser');
    vi.spyOn(CanvasRenderingContext2D.prototype, 'getImageData').mockReturnValue(new ImageData(new Uint8ClampedArray([0, 0, 0, 255]), 1, 1));
    expect(exportSizeProblem(5001, 5000, 'png')).toBeNull();
  });

  it('lists only the formats the browser writes', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL')
      .mockImplementation(type => (type === 'image/jpeg' ? 'data:image/jpeg;base64,' : 'data:image/png;base64,'));
    expect(supportedExportFormats()).toEqual(['png', 'jpeg']);
  });
});

describe('drawScaled', () => {
  it('shrinks in halves, enlarges in one go, over the background', () => {
    const made: string[] = [];
    const create = (w: number, h: number) => { made.push(`${w}x${h}`); return makeCanvas(w, h); };
    const out = drawScaled(makeCanvas(1000, 500), 200, 100, null, create);
    expect(made).toEqual(['500x250', '250x125', '200x100']);
    expect([out.width, out.height]).toEqual([200, 100]);

    made.length = 0;
    const fill = vi.spyOn(CanvasRenderingContext2D.prototype, 'fillRect');
    drawScaled(makeCanvas(100, 50), 50, 25, '#ffffff', create);
    expect(made).toEqual(['50x25']);
    expect(fill).toHaveBeenCalledWith(0, 0, 50, 25);
    made.length = 0;
    drawScaled(makeCanvas(100, 50), 300, 150, null, create);
    expect(made).toEqual(['300x150']);
  });

  it('stands on its own, since a worker runs its source', () => {
    const alone = new Function(`return (${drawScaled.toString()})`)() as typeof drawScaled;
    expect(alone(makeCanvas(100, 100), 20, 20, '#fff', (w, h) => makeCanvas(w, h)).width).toBe(20);
  });
});

describe('encodeImage', () => {
  const options = { width: 4, height: 4, format: 'jpeg', quality: 80, background: '#ffffff' } as const;
  const toBlob = (type: string | null) => vi.spyOn(HTMLCanvasElement.prototype, 'toBlob')
    .mockImplementation((cb) => cb(type ? new Blob(['x'], { type }) : null));

  it('encodes on the main thread where there is no worker', async () => {
    const spy = toBlob('image/jpeg');
    const blob = await encodeImage(makeCanvas(8, 8), options).blob;
    expect(blob.type).toBe('image/jpeg');
    expect(spy).toHaveBeenCalledWith(expect.any(Function), 'image/jpeg', 0.8);
  });

  it('takes neither nothing nor another format for an answer', async () => {
    toBlob(null);
    await expect(encodeImage(makeCanvas(8, 8), options).blob).rejects.toThrow('image/jpeg');
    toBlob('image/png');
    await expect(encodeImage(makeCanvas(8, 8), options).blob).rejects.toThrow('image/jpeg');
  });

  it('uses a worker, ends it when cancelled, and falls back when it fails', async () => {
    const workers: any[] = [];
    vi.stubGlobal('OffscreenCanvas', class {});
    vi.stubGlobal('createImageBitmap', async () => ({ close() {} }));
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:w', revokeObjectURL: vi.fn() }));
    vi.stubGlobal('Worker', class { postMessage = vi.fn(); terminate = vi.fn(); constructor() { workers.push(this); } });
    const main = toBlob('image/jpeg');

    const answered = encodeImage(makeCanvas(8, 8), options);
    await vi.waitFor(() => expect(workers).toHaveLength(1));
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:w');
    const blob = new Blob(['y'], { type: 'image/jpeg' });
    workers[0].onmessage({ data: { blob } });
    await expect(answered.blob).resolves.toBe(blob);
    expect(workers[0].terminate).toHaveBeenCalled();

    const cancelled = encodeImage(makeCanvas(8, 8), options);
    await vi.waitFor(() => expect(workers).toHaveLength(2));
    cancelled.cancel();
    expect(workers[1].terminate).toHaveBeenCalled();
    await expect(cancelled.blob).rejects.toMatchObject({ name: 'AbortError' });
    expect(main).not.toHaveBeenCalled();

    const failing = encodeImage(makeCanvas(8, 8), options);
    await vi.waitFor(() => expect(workers).toHaveLength(3));
    workers[2].onerror();
    await expect(failing.blob).resolves.toMatchObject({ type: 'image/jpeg' });
    expect(main).toHaveBeenCalled();
  });
});

describe('summarizePixels', () => {
  const look = (...pixels: number[][]) => {
    vi.spyOn(CanvasRenderingContext2D.prototype, 'getImageData')
      .mockReturnValue(new ImageData(new Uint8ClampedArray(pixels.flat()), pixels.length, 1));
    return summarizePixels(makeCanvas(pixels.length, 1));
  };

  it('tells opaque, blank and plain apart', () => {
    expect(look([255, 255, 255, 255], [255, 255, 255, 255])).toEqual({ opaque: true, blank: false, plain: true });
    expect(look([255, 255, 255, 255], [0, 0, 0, 255])).toEqual({ opaque: true, blank: false, plain: false });
    // Not a transparency anyone sees.
    expect(look([255, 255, 255, 255], [0, 0, 0, 252]).opaque).toBe(true);
    expect(look([255, 255, 255, 255], [0, 0, 0, 239])).toEqual({ opaque: false, blank: false, plain: false });
    expect(look([0, 0, 0, 0], [0, 0, 0, 0])).toEqual({ opaque: false, blank: true, plain: true });
  });
});

describe('DrawingCanvas.renderFlattened', () => {
  it('skips the layers to leave out, as it does hidden ones', () => {
    const canvas = new DrawingCanvas();
    const layers = [makeLayer(4, 4, { id: 'a' }), makeLayer(4, 4, { id: 'b' }), makeLayer(4, 4, { id: 'c', visible: false })];
    (canvas as any)._ctx = { value: { state: makeState({ layers, activeLayerId: 'b', documentWidth: 4, documentHeight: 4 }) } };
    const draw = vi.spyOn(CanvasRenderingContext2D.prototype, 'drawImage');
    canvas.renderFlattened(null, new Set(['a']));
    expect(draw.mock.calls.map(([image]) => image)).toEqual([layers[1].canvas]);

    // Reduced, each layer still covers the copy to its edges.
    draw.mockClear();
    const small = canvas.renderFlattened(null, new Set(['a']), 2);
    expect([small.width, small.height]).toEqual([2, 2]);
    expect(draw).toHaveBeenCalledWith(layers[1].canvas, 0, 0, 2, 2);
  });
});
