import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NO_GUIDES, normalizeGuides } from '../src/engine/guides.ts';
import * as symmetricShapes from '../src/tools/symmetric-shapes.ts';
import type { ToolType } from '../src/types.ts';
import { asSeen, placed, toView, type View } from '../src/utils/view.ts';
import { installStreams, makeCanvas } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { H, W, ZOOM, selectionEditor } from './selection-editor.ts';

// Every tool does to the page what the pointer does to it on the screen,
// however the page lies there: what was done upright and what is done at an
// angle, by the same points of the page, comes to the same.

beforeEach(() => {
  installStreams();
  installPixelCanvas();
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const SIZE = { width: 900, height: 900 }, MIDDLE = { x: 450, y: 450 };
type Held = { shiftKey?: boolean; altKey?: boolean; type?: string };

/** An editor in whose view the page lies at an angle, its middle in the middle, and hands that go by the page. */
async function editor(tool: ToolType, angle: number, mirrored: boolean) {
  const s = await selectionEditor({ tool, view: SIZE });
  const view: View = placed({ zoom: ZOOM, panX: 0, panY: 0, angle, mirrored }, { x: W / 2, y: H / 2 }, MIDDLE);
  s.c._view = view;
  // A page with a red block, and one of blue that begins beside it.
  s.fill(20, 20, 30, 20, [255, 0, 0, 255]);
  s.fill(50, 20, 10, 40, [0, 0, 255, 255]);
  let now = 1000;
  const sendAt = (what: 'Down' | 'Move' | 'Up', at: { x: number; y: number }, { type = 'mouse', ...held }: Held = {}) => {
    now += 600;
    s.c[`_onPointer${what}`]({
      pointerId: 1, pointerType: type, isPrimary: true, button: what === 'Move' ? -1 : 0, buttons: what === 'Up' ? 0 : 1,
      clientX: at.x, clientY: at.y, pressure: 0.5, tiltX: 0, tiltY: 0, twist: 0, timeStamp: now,
      shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, ...held,
      preventDefault() {}, stopPropagation() {}, getCoalescedEvents: () => [],
    });
  };
  const seen = (x: number, y: number) => toView(view, { x, y });
  return {
    ...s, view, sendAt, seen,
    drag(points: [number, number][], held?: Held) {
      sendAt('Down', seen(...points[0]), held);
      for (const p of points.slice(1)) sendAt('Move', seen(...p), held);
      sendAt('Up', seen(...points.at(-1)!), held);
    },
    click(x: number, y: number, held?: Held) {
      sendAt('Down', seen(x, y), held);
      sendAt('Up', seen(x, y), held);
    },
    /** Drags what is drawn at a point of the view by so much of the page. */
    pull(at: { x: number; y: number }, dx: number, dy: number, held?: Held) {
      const by = asSeen(view, { x: dx * ZOOM, y: dy * ZOOM });
      sendAt('Down', at, held);
      sendAt('Move', { x: at.x + by.x / 2, y: at.y + by.y / 2 }, held);
      sendAt('Move', { x: at.x + by.x, y: at.y + by.y }, held);
      sendAt('Up', { x: at.x + by.x, y: at.y + by.y }, held);
    },
    set: (state: object) => { s.app._state = { ...s.app._state, ...state }; },
  };
}
type Editor = Awaited<ReturnType<typeof editor>>;

const VIEWS: [number, boolean][] = [[17, false], [90, false], [-90, true], [180, false], [0, true], [-133.7, true], [71.3, false]];
/** What a run gives must be the same in every view; numbers to a millionth, pixels to the byte. */
async function sameInEvery(tool: ToolType, run: (s: Editor) => unknown) {
  const round = (value: unknown): unknown => (typeof value === 'number' ? Math.round(value * 1e6) / 1e6 + 0
    : Array.isArray(value) ? value.map(round) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, round(v)])) : value);
  const expected = round(await run(await editor(tool, 0, false)));
  for (const [angle, mirrored] of VIEWS) expect(round(await run(await editor(tool, angle, mirrored))), `at ${angle}°${mirrored ? ', mirrored' : ''}`).toEqual(expected);
  return expected as any;
}
const did = (s: Editor) => [s.types().slice(2), s.pixels()];

describe('in every view', () => {
  it('a fill goes into the pixel under the pointer, to its very corner', async () => {
    for (const [x, y] of [[49.99, 39.99], [50.01, 20.01], [19.99, 30]]) {
      const [types, pixels] = await sameInEvery('fill', s => {
        s.set({ strokeColor: '#00ff00', fillTolerance: 0 });
        s.click(x, y);
        return [s.types().slice(2), s.pixels(), s.at(Math.floor(x), Math.floor(y))];
      });
      expect([types, pixels.length > 0]).toEqual([['patch'], true]);
    }
  });

  it('the eyedropper takes the pixel under the pointer, and shows those around it as they are seen', async () => {
    const [red, blue] = await sameInEvery('eyedropper', s => [[49.9, 30.1], [50.1, 30.1]].map(([x, y]) => {
      s.click(x, y);
      return s.app._state.strokeColor;
    }));
    expect([red, blue]).toEqual(['#ff0000', '#0000ff']);
  });

  it('the wand, rectangles, ellipses, lassos and polygons select the same', async () => {
    const shapes: [string, (s: Editor) => void][] = [
      ['wand', s => s.click(49.9, 20.1)],
      ['rect', s => s.drag([[10.2, 12.4], [30, 30], [70.6, 41.1]])],
      ['rect', s => { s.sendAt('Down', s.seen(10, 10)); s.sendAt('Move', s.seen(30, 20), { shiftKey: true }); s.sendAt('Move', s.seen(60, 40), { shiftKey: true }); s.sendAt('Up', s.seen(60, 40), { shiftKey: true }); }],
      ['ellipse', s => s.drag([[10, 12], [30, 30], [70, 41]])],
      ['lasso', s => s.drag([[10, 10], [60, 15], [50, 60], [20, 50]])],
      ['polygon', s => { for (const [x, y] of [[10, 10], [60, 15], [50, 60]]) s.click(x, y); s.key('Enter'); }],
    ];
    for (const [shape, draw] of shapes) {
      const [covered] = await sameInEvery('select', async s => {
        s.set({ selectOptions: { ...s.app._state.selectOptions, shape, smooth: false } });
        draw(s);
        await s.c._selectionTool.jobs.settled();
        return [s.selected()];
      });
      expect(covered, shape).toContain('255');
    }
  });

  it('selected pixels are lifted, moved, and pulled by each handle, along the page', async () => {
    const boxes = await sameInEvery('select', s => {
      const made: unknown[] = [];
      s.select(20, 20, 30, 30);
      s.drag([[30, 30], [33, 31], [42, 36]]);
      made.push(s.box());
      const grips = () => s.c._transformManager.grips().slice(2);
      for (let i = 0; i < grips().length; i++) {
        s.pull(grips()[i], 8, 4);
        made.push(s.box());
        s.pull(grips()[i], -4, 8, { shiftKey: true });
        made.push(s.box());
      }
      return made;
    });
    // Eight sides and corners, and the one it is turned by.
    expect(boxes).toHaveLength(1 + 2 * 9);
    expect(boxes[0]).toEqual([32, 26, 30, 30, 0]);
    expect(new Set(boxes.map((b: number[]) => b.join())).size).toBeGreaterThan(12);
    expect(boxes.at(-1)[4]).not.toBe(0);
  });

  it('a float is laid down by its tick where that is seen, and called off by its cross', async () => {
    const [laid, off] = await sameInEvery('select', s => {
      const done: unknown[] = [];
      for (const button of [0, 1]) {
        s.select(20, 20, 30, 30);
        s.drag([[30, 30], [33, 31], [42, 36]]);
        const at = s.c._transformManager.grips()[button];
        s.sendAt('Down', at);
        s.sendAt('Up', at);
        done.push([s.box(), did(s), s.bounds()]);
      }
      return done;
    });
    expect([laid[0], laid[1][0].at(-1), laid[2]]).toEqual([null, 'patch', [32, 26, 30, 30]]);
    expect([off[0], off[1][1]]).toEqual([null, laid[1][1]]);
  });

  it('the move tool moves the layer along the page', async () => {
    const [types] = await sameInEvery('move', s => {
      s.drag([[30, 30], [35, 31], [41, 27]]);
      return did(s);
    });
    expect(types).toEqual(['patch']);
  });

  it('an arrow key moves what is selected by a pixel of the page, along the side that lies nearest to it', async () => {
    const goes = async (angle: number, mirrored: boolean, key: string) => {
      const s = await editor('select', angle, mirrored);
      s.select(20, 20, 30, 20);
      s.key(key);
      const [x, y] = s.box()!;
      return [x - 20, y - 20];
    };
    expect(await goes(0, false, 'ArrowRight')).toEqual([1, 0]);
    expect(await goes(90, false, 'ArrowRight')).toEqual([0, -1]);
    expect(await goes(-60, false, 'ArrowRight')).toEqual([0, 1]);
    expect(await goes(17, true, 'ArrowRight')).toEqual([-1, 0]);
    expect(await goes(180, false, 'ArrowUp')).toEqual([0, 1]);
  });

  it('a crop is drawn, pulled by each handle and moved along the page, and cuts whole pixels', async () => {
    const rects = await sameInEvery('crop', s => {
      const made: unknown[] = [];
      s.drag([[20, 20], [40, 30], [80, 60]]);
      made.push({ ...s.c._cropRect });
      for (const [x, y] of [[0, 0], [0.5, 0], [1, 0], [1, 0.5], [1, 1], [0.5, 1], [0, 1], [0, 0.5], [0.4, 0.4]]) {
        const r = s.c._cropRect;
        s.pull(s.seen(r.x + x * r.w, r.y + y * r.h), 3, 5);
        made.push({ ...s.c._cropRect });
      }
      s.canvas.commitCrop?.();
      made.push([s.app._state.documentWidth, s.app._state.documentHeight]);
      return made;
    });
    expect(rects[0]).toEqual({ x: 20, y: 20, w: 60, h: 40 });
    expect(new Set(rects.map((r: object) => JSON.stringify(r))).size).toBeGreaterThan(8);
    expect(rects.at(-1).every(Number.isInteger)).toBe(true);
  });

  it('rectangles are drawn along the page', async () => {
    const drawn = vi.spyOn(symmetricShapes, 'drawSymmetricShape');
    await sameInEvery('rectangle', s => {
      s.set({ useFill: true, fillColor: '#00ff00', strokeColor: '#00ff00', brushSize: 2 });
      s.drag([[70, 10], [80, 20], [100, 44]]);
      return drawn.mock.calls.at(-1)!.slice(1);
    });
  });

  it('strokes, lines, rectangles and ellipses follow the guides by where they run on the page', async () => {
    const drawn = vi.spyOn(symmetricShapes, 'drawGuidedShape'), straight = vi.spyOn(symmetricShapes, 'drawSymmetricShape');
    localStorage.setItem('ketchup-guides-told', '1');
    const guides = (kind: 'two' | 'isometric') => normalizeGuides({ ...NO_GUIDES, on: true, kind }, W, H);
    for (const kind of ['two', 'isometric'] as const) {
      for (const tool of ['rectangle', 'circle'] as const) {
        const [, , quad] = await sameInEvery(tool, s => {
          s.set({ guides: guides(kind), strokeColor: '#00ff00', brushSize: 2 });
          s.drag([[60, 70], [70, 60], [85, 58.5]]);
          return drawn.mock.calls.at(-1)!.slice(1, 4);
        });
        expect(quad).toHaveLength(4);
      }
      const [, , , end] = await sameInEvery('line', s => {
        s.set({ guides: guides(kind), strokeColor: '#00ff00', brushSize: 2 });
        s.drag([[60, 70], [70, 60], [100, 61]]);
        return straight.mock.calls.at(-1)!.slice(1, 5);
      });
      expect(end).not.toEqual({ x: 100, y: 61 });
      const samples = await sameInEvery('pencil', s => {
        s.set({ guides: guides(kind) });
        const fed = vi.spyOn(s.c._engine, 'stroke');
        // At 400%: the second is 8 px of the screen away, at any angle.
        s.drag([[60, 70], [61.9, 70], [62.1, 69.9], [80, 66], [100, 61]]);
        return fed.mock.calls.map(([x, y]) => [x, y]);
      });
      expect(samples).toHaveLength(4);
    }
  });

  it('text begins where it is pressed, a press in it sets the caret, and it lands along the page', async () => {
    const [caret, end, types] = await sameInEvery('text', s => {
      s.c._textAreaEl = document.createElement('textarea');
      s.click(10, 60);
      s.c._textAreaEl.value = 'abcdef';
      s.c._renderTextPreview();
      s.click(10 + 11, 64);
      const caret = s.c._textAreaEl.selectionStart, { x, y } = s.c._textPosition;
      s.canvas.commitPendingText();
      return [caret, [x, y], ...did(s)];
    });
    expect([caret, end, types]).toEqual([2, [10, 60], ['patch']]);
  });

  it('a stamp comes down with its middle under the pointer, upright on the page', async () => {
    const [box] = await sameInEvery('stamp', s => {
      const image = Object.assign(makeCanvas(20, 10), { naturalWidth: 20, naturalHeight: 10 });
      s.set({ stampImage: image, stampSize: 40 });
      s.click(60, 40);
      return [s.box()];
    });
    expect(box).toEqual([40, 30, 40, 20, 0]);
  });

  it('the centre of symmetry is pulled by the handle that is seen beside the page', async () => {
    const [count, centre] = await sameInEvery('pencil', s => {
      s.set({ symmetry: { ...s.app._state.symmetry, mode: 'four', guides: true } });
      const handles = s.c._symmetryOverlay.handles();
      s.pull(handles[0], 9, 0);
      s.pull(s.c._symmetryOverlay.handles().at(-1), 0, 6);
      return [handles.length, s.app._state.symmetry.centre];
    });
    expect(count).toBeGreaterThan(1);
    expect([centre.x, centre.y]).not.toEqual([W / 2, H / 2]);
  });
});
