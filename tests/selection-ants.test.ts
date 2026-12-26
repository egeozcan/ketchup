import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SelectionAnts } from '../src/components/selection-ants.ts';
import { Mask } from '../src/engine/mask.ts';
import { rasterise } from '../src/engine/mask-ops.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { uprightView } from '../src/utils/view.ts';

const VIEW = { width: 60, height: 40, ...uprightView(1, 0, 0) };
let reduced: { matches: boolean; addEventListener: ReturnType<typeof vi.fn>; removeEventListener: ReturnType<typeof vi.fn> };
let hidden = false;

function setup() {
  const canvas = document.createElement('canvas');
  const host = {
    shown: canvas as HTMLCanvasElement | null,
    selection: Mask.rect(100, 80, { x: 10, y: 8, w: 30, h: 20 }) as Mask | null,
    at: { ...VIEW },
    marches: true,
    shades: false,
    canvas: () => host.shown,
    mask: () => host.selection,
    view: () => host.at,
    marching: () => host.marches,
    shaded: () => host.shades,
  };
  const ants = new SelectionAnts(host);
  /** The canvas as rows of characters: black, white or nothing. */
  const shows = () => {
    const { data, width } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    const pixels = Array.from({ length: data.length / 4 }, (_, i) => data[i * 4 + 3] ? (data[i * 4] ? 'w' : 'b') : ' ').join('');
    return pixels.match(new RegExp(`.{${width}}`, 'g')) ?? [];
  };
  return { canvas, host, ants, shows };
}

beforeEach(() => {
  vi.useFakeTimers();
  installPixelCanvas();
  reduced = { matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() };
  vi.stubGlobal('matchMedia', vi.fn(() => reduced));
  hidden = false;
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('marching ants', () => {
  it('run along the inner side of what is selected, in dashes of four that move a pixel a tick', () => {
    const { canvas, ants, shows } = setup();
    ants.update();
    expect([canvas.width, canvas.height, canvas.style.width]).toEqual([60, 40, '60px']);
    const rows = shows();
    expect(rows[7].trim()).toBe('');
    expect(rows[8]).toMatch(/^ {10}[bw]{30} {20}$/);
    expect(rows[27]).toMatch(/^ {10}[bw]{30} {20}$/);
    expect(rows[28].trim()).toBe('');
    expect(rows[15]).toMatch(/^ {10}[bw] {28}[bw] {20}$/);
    expect(rows[8].trim()).toMatch(/^[bw]{0,4}(?:b{4}w{4}|w{4}b{4})+/);
    vi.advanceTimersByTime(125);
    // Every dash is one further round: right along the top, down the right side, up the left one.
    expect(shows()[8].slice(11, 40)).toBe(rows[8].slice(10, 39));
    expect(shows()[16][39]).toBe(rows[15][39]);
    expect(shows()[14][10]).toBe(rows[15][10]);
    vi.advanceTimersByTime(125 * 7);
    expect(shows()).toEqual(rows);
  });

  it('have dashes along an outline in any direction, none of it without them', () => {
    const { canvas, host, ants } = setup();
    host.selection = rasterise(100, 80, [{ x: 30, y: 2 }, { x: 58, y: 20 }, { x: 30, y: 38 }, { x: 2, y: 20 }], false);
    ants.update();
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, 60, 40);
    const near = (at: number, colour: number) => [-3, -2, -1, 0, 1, 2, 3].some(dy => [-3, -2, -1, 0, 1, 2, 3].some(dx => {
      const i = (at + dy * 60 + dx) * 4;
      return data[i + 3] === 255 && data[i] === colour;
    }));
    let seen = 0;
    for (let at = 0; at < 60 * 40; at++) {
      if (!data[at * 4 + 3]) continue;
      seen++;
      expect(near(at, 0) && near(at, 255)).toBe(true);
    }
    expect(seen).toBeGreaterThan(80);
    ants.stop();
  });

  it('are moved with the view at once and drawn for it at the next tick', () => {
    const { canvas, host, ants, shows } = setup();
    ants.update();
    const before = shows();
    host.at = { ...VIEW, zoom: 2, panX: -10, panY: 4 };
    ants.update();
    expect(canvas.style.transform).toBe('translate(-10px, 4px) scale(2)');
    expect(shows()).toEqual(before);
    vi.advanceTimersByTime(125);
    expect(canvas.style.transform).toBe('');
    // From (10, 8) to (40, 28) in the document.
    expect(shows()[20]).toMatch(/^ {10}[bw]{50}$/);
    expect(shows()[19].trim()).toBe('');
    // There and back between ticks: where they were.
    host.at = { ...host.at, panX: 0 };
    ants.update();
    host.at = { ...host.at, panX: -10 };
    ants.update();
    expect(canvas.style.transform).toBe('');
  });

  it('follow a change of what is selected, or of the view\'s size, at once', () => {
    const { canvas, host, ants, shows } = setup();
    ants.update();
    host.selection = Mask.rect(100, 80, { x: 20, y: 30, w: 5, h: 5 });
    ants.update();
    expect(shows()[8].trim()).toBe('');
    expect(shows()[30]).toMatch(/^ {20}[bw]{5} {35}$/);
    host.at = { ...VIEW, width: 50 };
    ants.update();
    expect(canvas.width).toBe(50);
    expect(shows()[30]).toMatch(/^ {20}[bw]{5} {25}$/);
  });

  it('stop, with everything let go, when nothing is selected or their canvas is gone', () => {
    const { canvas, host, ants } = setup();
    const add = vi.spyOn(document, 'addEventListener'), remove = vi.spyOn(document, 'removeEventListener');
    host.selection = null;
    ants.update();
    expect(ants.ticking).toBe(false);
    expect(add).not.toHaveBeenCalled();
    host.selection = Mask.rect(100, 80, { x: 10, y: 8, w: 30, h: 20 });
    ants.update();
    ants.update();
    expect(ants.ticking).toBe(true);
    expect(add).toHaveBeenCalledTimes(1);
    host.selection = null;
    ants.update();
    expect(ants.ticking).toBe(false);
    expect([canvas.width, canvas.style.display]).toEqual([0, 'none']);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(reduced.removeEventListener).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);

    host.selection = Mask.rect(100, 80, { x: 10, y: 8, w: 30, h: 20 });
    ants.update();
    expect([canvas.width, canvas.style.display, ants.ticking]).toEqual([60, '', true]);
    host.shown = null;
    vi.advanceTimersByTime(125);
    expect(vi.getTimerCount()).toBe(0);
    ants.stop();
    expect(remove).toHaveBeenCalledTimes(2);
  });

  it('wait while the page is hidden, and go on when it shows', () => {
    const { ants, shows } = setup();
    ants.update();
    const before = shows();
    hidden = true;
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(1000);
    expect(shows()).toEqual(before);
    expect(vi.getTimerCount()).toBe(0);
    hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(125);
    expect(shows()).not.toEqual(before);
    ants.stop();
  });

  it('stand still during a stroke and where less motion is asked for, but follow the view', () => {
    const { host, ants, shows } = setup();
    host.marches = false;
    ants.update();
    expect(ants.ticking).toBe(false);
    const before = shows();
    host.at = { ...VIEW, panX: 3 };
    ants.update();
    vi.advanceTimersByTime(125);
    expect(shows()[8]).toMatch(/^ {13}[bw]{30}/);
    expect(ants.ticking).toBe(false);
    host.at = { ...VIEW };
    ants.update();
    vi.advanceTimersByTime(125);
    expect(shows()).toEqual(before);

    host.marches = true;
    reduced.matches = true;
    ants.update();
    expect(ants.ticking).toBe(false);
    // Turned off while they stand, they go.
    reduced.matches = false;
    reduced.addEventListener.mock.calls[0][1]();
    expect(ants.ticking).toBe(true);
    ants.stop();
  });

  it('are read off less often while the view moves the longer that takes, and march on in time', () => {
    const { host, ants } = setup();
    // Every reading takes 20 ms.
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now += 20);
    const set = vi.spyOn(globalThis, 'setTimeout');
    ants.update();
    expect(set).toHaveBeenLastCalledWith(expect.anything(), 125);
    host.marches = false;
    vi.advanceTimersByTime(125);
    host.at = { ...VIEW, panX: 5 };
    ants.update();
    expect(set).toHaveBeenLastCalledWith(expect.anything(), 200);
    ants.stop();
  });

  it('have what isn\'t selected shaded where that is asked for, by how little it is, on the document alone', () => {
    const { canvas, host, ants, shows } = setup();
    // Selected in full, by half, and not at all; the document ends in view.
    const tile = new Uint8Array(256 * 256);
    for (let y = 8; y < 28; y++) tile.fill(255, y * 256 + 10, y * 256 + 30).fill(128, y * 256 + 30, y * 256 + 40);
    host.selection = Mask.tiles(50, 32, [tile]);
    ants.update();
    const plain = shows(), at = (x: number, y: number) => [...canvas.getContext('2d')!.getImageData(x, y, 1, 1).data];
    host.shades = true;
    ants.update();
    const colour = at(2, 2);
    expect(colour[3]).toBe(153);
    expect(at(49, 31)).toEqual(colour);
    expect([at(50, 31), at(49, 32), at(20, 15)].map(p => p[3])).toEqual([0, 0, 0]);
    expect(at(35, 15)).toEqual([...colour.slice(0, 3), 76]);
    // The outline is over it as it was, and marches on through it.
    expect(at(10, 15)).toEqual(plain[15][10] === 'w' ? [255, 255, 255, 255] : [0, 0, 0, 255]);
    vi.advanceTimersByTime(125 * 4);
    expect(at(10, 15)).toEqual(plain[15][10] === 'w' ? [0, 0, 0, 255] : [255, 255, 255, 255]);
    expect(at(9, 15)).toEqual(colour);
    // It is drawn for the view as that is, once it is.
    host.at = { ...VIEW, panX: 5, zoom: 0.5 };
    ants.update();
    vi.advanceTimersByTime(2000);
    expect([at(4, 2), at(5, 2), at(29, 15), at(30, 15)].map(p => p[3])).toEqual([0, 153, 153, 0]);
    host.at = { ...VIEW };
    host.shades = false;
    ants.update();
    vi.advanceTimersByTime(2000);
    expect(shows().map(row => row.replace(/\S/g, 'x'))).toEqual(plain.map(row => row.replace(/\S/g, 'x')));
    ants.stop();
    host.shades = true;
    ants.update();
    expect(at(2, 2)).toEqual(colour);
  });

  it('have no tick to wait for where no outline is in view', () => {
    const { host, ants } = setup();
    host.at = { ...VIEW, panX: -500 };
    ants.update();
    expect(ants.ticking).toBe(false);
    host.at = { ...VIEW };
    ants.update();
    vi.advanceTimersByTime(125);
    expect(ants.ticking).toBe(true);
    ants.stop();
  });
});
