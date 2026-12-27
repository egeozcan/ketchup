import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ColourUse } from '../src/components/colour-pick.ts';
import type { ToolType } from '../src/types.ts';
import { toView } from '../src/utils/view.ts';
import { installStreams, makeBrush } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { H, PAN, W, ZOOM, selectionEditor, stroke } from './selection-editor.ts';

// A colour picked from the drawing with anything under way, which stays as it
// is, and the colours that are remembered for having been painted with; with
// the real app and canvas. The page is at 400% in the middle of the view.

const RED = [200, 10, 20, 255], BLUE = [10, 20, 200, 255];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  installStreams();
  installPixelCanvas();
  localStorage.clear();
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** On a see-through layer a red box from 10, 10 to 40, 40 and a blue one from 60, 10 to 90, 40. */
async function editor(tool: ToolType = 'pencil') {
  const s = await selectionEditor({ tool }), { app, c } = s;
  s.fill(10, 10, 30, 30, RED);
  s.fill(60, 10, 30, 30, BLUE);
  const ctx = () => app._buildContextValue(), pick = (of: ColourUse = 'stroke') => ctx().pickFromDrawing(of);
  return {
    ...s, ctx, pick,
    colours: () => [app._state.strokeColor, app._state.fillColor],
    waits: () => c._pick.on as boolean,
    says: () => [c._pickText ?? s.message(), c._chipShown],
    /** All but the colours. */
    rest: () => JSON.stringify([app._state.activeTool, s.steps(), s.pixels(), c._cropRect, s.box(), c._textEditing && c._typedText(), c._textAreaEl && [c._textAreaEl.selectionStart, c._textAreaEl.selectionEnd]]),
    loupe: () => (c._pick._at && ('pixel' in c._pick._at ? c._pick._at.pixel : 'by the pointer')),
  };
}

describe('the next press on the canvas', () => {
  it('gives a colour that is for neither to whoever asked, once, or nothing where it is called off', async () => {
    const s = await editor(), told: (string | null)[] = [], ask = () => s.ctx().pickFromDrawing('map', (colour: string | null) => told.push(colour));
    ask();
    s.send('Down', 20, 20);
    s.send('Up', 20, 20);
    expect([told, s.colours(), s.says()[0]]).toEqual([['#c80a14'], ['#000000', '#ff0000'], 'Stop: #c80a14']);
    ask();
    s.canvas.callOffPick();
    expect(told).toEqual(['#c80a14', null]);
    // Another that asks takes its place, and where none can be picked it is over at once.
    ask();
    s.pick('fill');
    expect(told).toEqual(['#c80a14', null, null]);
    s.canvas.callOffPick();
    s.app._state = { ...s.app._state, childMode: true };
    ask();
    expect(told).toHaveLength(4);
  });

  it.each([['stroke', 0], ['fill', 1]] as const)('gives the %s the colour that lies where it is let go of, and changes nothing else', async (of, i) => {
    const s = await editor(), before = s.rest();
    s.pick(of);
    expect([s.waits(), s.says(), s.colours()]).toEqual([true, [`Click the colour for the ${of}`, true], ['#000000', '#ff0000']]);
    s.send('Down', 20, 20);
    s.send('Move', 40, 20);
    expect(s.colours()).toEqual(['#000000', '#ff0000']);
    s.send('Up', 70, 20);
    const now = ['#000000', '#ff0000'];
    now[i] = '#0a14c8';
    expect([s.colours(), s.waits(), s.rest()]).toEqual([now, false, before]);
    expect([s.says(), s.c._selectionTool.swatch, s.status()]).toEqual([[`${of === 'fill' ? 'Fill' : 'Stroke'}: #0a14c8`, true], '#0a14c8', `${of === 'fill' ? 'Fill' : 'Stroke'}: #0a14c8`]);
    vi.advanceTimersByTime(5100);
    expect(s.says()).toEqual([null, false]);
  });

  it('is the tool\'s again after that, but not the second of a double click', async () => {
    const s = await editor(), steps = s.steps();
    s.pick();
    s.click(20, 20);
    s.click(20, 20);
    expect([s.steps(), s.waits()]).toEqual([steps, false]);
    // One that goes somewhere is a stroke, as is one elsewhere, or later.
    s.pick();
    s.click(20, 20);
    s.send('Down', 20, 20);
    expect(s.c._drawing).toBe(false);
    s.send('Move', 30, 30);
    expect(s.c._drawing).toBe(true);
    s.send('Up', 30, 30);
    s.pick();
    s.click(70, 20);
    s.send('Down', 100, 80);
    expect(s.c._drawing).toBe(true);
    s.send('Up', 100, 80);
    s.pick();
    s.click(70, 20);
    s.advance(400);
    s.send('Down', 70, 20);
    expect(s.c._drawing).toBe(true);
    s.send('Up', 70, 20);
  });

  it('says that there is none where nothing was taken, until there is or it is called off', async () => {
    const s = await editor();
    s.pick();
    for (const all of [true, false]) {
      s.app._state = { ...s.app._state, eyedropperSampleAll: all };
      // (With all of them a see-through place is white, as it is exported.)
      s.click(all ? -5 : 50, 60);
      const says = `No colour there${all ? '' : ' on this layer'}. Click the colour for the stroke`;
      expect([s.waits(), s.says(), s.status()]).toEqual([true, [says, true], `${says}. Or go there with the arrow keys and press Enter`]);
    }
    // The loupe stays where a mouse is, and goes with a finger.
    expect(s.loupe()).toBe('by the pointer');
    s.send('Down', 50, 60, { type: 'touch' });
    expect(s.loupe()).toBe('by the pointer');
    s.send('Up', 50, 60, { type: 'touch' });
    expect([s.waits(), s.loupe()]).toEqual([true, null]);
    s.key('Escape');
    s.pick();
    expect(s.says()[0]).toMatch(/^(Tap|Click) the colour for the stroke$/);
    s.click(70, 20);
    expect(s.says()[0]).toBe('Stroke: #0a14c8');
  });

  it('gives nothing beside the page, and it goes on waiting', async () => {
    const s = await editor();
    s.pick();
    s.click(-5, 20);
    s.drag(20, 20, 400, 0);
    expect([s.colours()[0], s.waits(), s.steps()]).toEqual(['#000000', true, 2]);
    s.click(20, 20);
    expect([s.colours()[0], s.waits()]).toEqual(['#c80a14', false]);
  });

  it('by a finger has the loupe from the press on, and gives nothing if it becomes a pinch', async () => {
    const s = await editor(), show = vi.spyOn(s.c, '_showLoupe'), shown = () => show.mock.lastCall?.[0] ?? null, zoom = s.c._zoom;
    s.pick();
    s.send('Down', 20, 20, { type: 'touch' });
    expect(shown()).toMatchObject({ p: { x: 20, y: 20 } });
    s.send('Down', 60, 60, { id: 2, type: 'touch' });
    expect(shown()).toBeNull();
    s.send('Move', 80, 80, { id: 2, type: 'touch' });
    expect(s.c._zoom).toBeGreaterThan(zoom);
    s.send('Up', 80, 80, { id: 2, type: 'touch' });
    // The one that is left shows nothing, and picks nothing.
    s.send('Move', 21, 21, { type: 'touch' });
    s.send('Up', 21, 21, { type: 'touch' });
    expect([shown(), s.colours()[0], s.waits(), s.steps()]).toEqual([null, '#000000', true, 2]);
    s.c._view = { ...s.c._view, zoom: ZOOM, panX: PAN.x, panY: PAN.y };
    s.click(70, 20, { type: 'touch' } as never);
    expect([s.colours()[0], s.waits()]).toEqual(['#0a14c8', false]);
  });

  it('that was taken away gives nothing', async () => {
    const s = await editor();
    s.pick();
    s.send('Down', 20, 20, { type: 'touch' });
    s.send('Cancel', 20, 20, { type: 'touch' });
    expect([s.colours()[0], s.waits()]).toEqual(['#000000', true]);
  });

  it('that lasts as it is called off means nothing any more', async () => {
    const s = await editor(), before = s.rest();
    s.pick();
    s.send('Down', 20, 20);
    s.key('Escape');
    s.send('Move', 60, 60);
    s.send('Up', 60, 60);
    expect([s.colours(), s.waits(), s.rest()]).toEqual([['#000000', '#ff0000'], false, before]);
  });

  it('hits the same pixel however the page lies', async () => {
    const s = await editor();
    let tried = 0;
    for (const view of [{ angle: 90 }, { angle: 17 }, { angle: 0, mirrored: true }, { angle: -120, mirrored: true }]) {
      s.c._view = { zoom: ZOOM, panX: 250, panY: 180, mirrored: false, ...view };
      const at = (x: number, y: number) => { const { x: vx, y: vy } = toView(s.c._view, { x, y }); return [(vx - PAN.x) / ZOOM, (vy - PAN.y) / ZOOM] as const; };
      for (const [x, y, hex] of [[10.5, 10.5, '#c80a14'], [9.5, 10.5, '#ffffff'], [89.5, 39.5, '#0a14c8'], [90.5, 39.5, '#ffffff']] as const) {
        // It may lie out of view.
        const [vx, vy] = at(x, y), inView = { x: vx * ZOOM + PAN.x, y: vy * ZOOM + PAN.y };
        if (inView.x < 0 || inView.y < 0 || inView.x > 560 || inView.y > 400) continue;
        s.pick('fill');
        s.click(vx, vy);
        expect([view, x, s.colours()[1]]).toEqual([view, x, hex]);
        tried++;
      }
    }
    expect(tried).toBe(8);
  });

  it.each<ToolType>(['eyedropper', 'pencil'])('is said to have none by the eyedropper as well, with Alt too (%s), once in a drag and until there is one', async tool => {
    const s = await editor(tool), alt = tool === 'pencil' ? { altKey: true } : {}, say = vi.spyOn(s.c._selectionTool, 'say');
    s.ctx().setEyedropperSampleAll(false);
    s.send('Down', 50, 60, alt);
    expect([s.message(), s.status(), s.colours()[0]]).toEqual(['No colour there on this layer', 'No colour there on this layer', '#000000']);
    s.send('Move', 50, 70, alt);
    expect(say).toHaveBeenCalledTimes(1);
    s.send('Move', 20, 20, alt);
    expect([s.message(), s.colours()[0]]).toEqual([null, '#c80a14']);
    s.send('Up', 20, 20, alt);
    s.ctx().setEyedropperSampleAll(true);
    s.click(-5, 60, alt);
    expect([s.message(), s.colours()[0]]).toEqual(['No colour there', '#c80a14']);
  });

  it('takes from this layer alone what the eyedropper would, too', async () => {
    const s = await editor();
    s.pick();
    s.click(100, 80);
    expect(s.colours()[0]).toBe('#ffffff');
    s.ctx().setEyedropperSampleAll(false);
    s.pick();
    // Nothing there.
    s.click(100, 80);
    expect(s.waits()).toBe(true);
    s.click(20, 20);
    expect(s.colours()[0]).toBe('#c80a14');
  });
});

describe('with something under way', () => {
  it('a float, of which it takes the ✓ for what it shows, stays where it is', async () => {
    const s = await editor('select');
    s.select(10, 10, 30, 30);
    s.drag(25, 25, 30, 20);
    s.tool('move');
    const before = s.rest(), tm = s.c._transformManager;
    expect(s.box()).toEqual([40, 30, 30, 30, 0]);
    s.pick('fill');
    expect(s.says()).toEqual(['Click the colour for the fill', true]);
    // As the float shows, not as the layer is.
    s.click(50, 45);
    expect([s.colours()[1], s.rest(), s.c._transformManager]).toEqual(['#c80a14', before, tm]);
    s.tool('select');
    vi.spyOn(tm, 'hitTestButton').mockReturnValue('commit');
    s.pick('fill');
    s.click(70, 12);
    expect([s.colours()[1], s.box(), s.c._transformManager]).toEqual(['#0a14c8', [40, 30, 30, 30, 0], tm]);
  });

  it('a crop, whose buttons the chip stands above, stays set up', async () => {
    const s = await editor('crop');
    s.drag(5, 5, 60, 50);
    const before = s.rest(), crop = { ...s.c._cropRect };
    expect(crop).toEqual({ x: 5, y: 5, w: 60, h: 50 });
    expect(s.c._chipShown).toBe(false);
    s.pick();
    expect(s.says()).toEqual(['Click the colour for the stroke', true]);
    s.click(20, 20);
    expect([s.colours()[0], s.rest(), s.says()]).toEqual(['#c80a14', before, ['Stroke: #c80a14', true]]);
    // Its handles are among what the chip keeps off.
    expect(s.c._grips()).toHaveLength(8);
  });

  it('text keeps its caret, has the keyboard again, and the new colour', async () => {
    const s = await editor('text');
    const field = document.createElement('textarea');
    document.body.append(field);
    s.c._textAreaEl = field;
    s.click(50, 60);
    field.value = 'hello';
    field.setSelectionRange(2, 4);
    const before = s.rest();
    s.pick();
    expect(s.says()[0]).toBe('Click the colour for the text');
    field.blur();
    // Keys of the view aren't typed meanwhile, nor is Enter.
    s.key('4');
    expect(s.c._view.angle).toBe(-15);
    s.key('5');
    expect([s.c._view.angle, s.waits(), document.activeElement]).toEqual([0, true, document.body]);
    s.click(20, 20);
    expect([s.colours()[0], s.rest(), document.activeElement, s.says()[0]]).toEqual(['#c80a14', before, field, 'Text: #c80a14']);
    expect(s.c._paint.stroke).toBe('#c80a14');
    field.remove();
  });

  it('a polygon keeps its corners', async () => {
    const s = await editor('select');
    s.ctx().setSelectOptions({ shape: 'polygon' });
    s.click(50, 50);
    s.click(80, 50);
    s.pick('fill');
    s.click(20, 20);
    expect([s.colours()[1], s.c._selectionTool.corners]).toEqual(['#c80a14', 2]);
  });

  it('doesn\'t begin mid-gesture, in Child Mode or where nothing can be changed, and ends there', async () => {
    const s = await editor();
    s.send('Down', 50, 50);
    s.pick();
    expect(s.waits()).toBe(false);
    s.send('Up', 50, 50);
    for (const change of [() => { s.app._state = { ...s.app._state, childMode: true }; }, () => { s.app._readOnly = true; s.app._state = { ...s.app._state }; }]) {
      s.app._state = { ...s.app._state, childMode: false };
      s.pick();
      expect(s.waits()).toBe(true);
      change();
      s.c.willUpdate(new Map());
      expect(s.waits()).toBe(false);
      s.pick();
      expect(s.waits()).toBe(false);
    }
  });
});

describe('by keyboard', () => {
  it('arrows show the loupe in the middle of the view and move it over the page, and Enter takes what it shows', async () => {
    const s = await editor(), before = s.rest();
    s.pick();
    // The view's middle is the page's.
    expect([s.key('ArrowLeft').defaultPrevented, s.loupe()]).toEqual([true, { x: W / 2 - 1, y: H / 2 }]);
    s.key('ArrowUp', { shiftKey: true });
    s.key('ArrowRight');
    expect(s.loupe()).toEqual({ x: 60, y: 35 });
    expect(s.key('Enter').defaultPrevented).toBe(true);
    expect([s.colours()[0], s.waits(), s.rest()]).toEqual(['#0a14c8', false, before]);
  });

  it('it goes by the screen, whichever way the page lies, and no further than the page', async () => {
    const s = await editor();
    s.c._view = { zoom: ZOOM, panX: 280 + 45 * ZOOM, panY: 200 - 60 * ZOOM, angle: 90, mirrored: false };
    s.pick();
    s.key('ArrowRight');
    // To the right is up on the page.
    expect(s.loupe()).toEqual({ x: 60, y: 44 });
    for (let i = 0; i < 9; i++) s.key('ArrowRight', { shiftKey: true });
    expect(s.loupe()).toEqual({ x: 60, y: 0 });
  });

  it('the view goes along where it would leave it', async () => {
    const s = await editor();
    s.c._view = { zoom: 10, panX: 0, panY: 0, angle: 0, mirrored: false };
    s.pick();
    for (let i = 0; i < 2; i++) s.key('ArrowRight', { shiftKey: true });
    expect([s.loupe(), s.c._view.panX]).toEqual([{ x: 48, y: 20 }, 0]);
    s.key('ArrowRight', { shiftKey: true });
    // It is in the middle now.
    expect([s.loupe(), s.c._view.panX]).toEqual([{ x: 58, y: 20 }, 280 - 585]);
  });

  it('the colour is told once the loupe rests, and what is waited for from the start', async () => {
    const s = await editor();
    s.pick('fill');
    expect(s.status()).toBe('Click the colour for the fill. Or go there with the arrow keys and press Enter');
    s.key('ArrowRight');
    s.key('ArrowUp', { shiftKey: true });
    vi.advanceTimersByTime(450);
    expect(s.status()).toMatch(/^Click/);
    vi.advanceTimersByTime(100);
    expect(s.status()).toBe('Blue, #0a14c8');
    s.key('Escape');
    expect(s.status()).toBe('');
  });

  it('Enter does nothing while it is still held from the button, nor without a loupe', async () => {
    const s = await editor();
    s.pick();
    s.key('ArrowUp', { shiftKey: true });
    expect([s.key('Enter', { repeat: true } as never).defaultPrevented, s.waits()]).toEqual([true, true]);
    s.key('Escape');
    s.pick();
    expect([s.key('Enter').defaultPrevented, s.waits()]).toEqual([true, true]);
  });

  it('modifiers and the keys of the view leave it waiting; Escape calls it off, and any other key too, which then does what it does', async () => {
    const s = await editor(), again = () => { if (!s.waits()) s.pick(); };
    s.pick();
    for (const [key, held] of [['Shift', { shiftKey: true }], ['Control', { ctrlKey: true }], ['4'], ['6'], ['n'], ['n'], ['0', { ctrlKey: true }], ['+', { ctrlKey: true }], [' ']] as [string, object?][]) {
      s.key(key, held);
      expect([key, s.waits()]).toEqual([key, true]);
    }
    expect(s.key('Escape').defaultPrevented).toBe(true);
    expect(s.waits()).toBe(false);
    again();
    s.key('e');
    expect([s.waits(), s.app._state.activeTool]).toEqual([false, 'eraser']);
    s.tool('pencil');
    again();
    s.key('z', { ctrlKey: true });
    expect([s.waits(), s.c._historyIndex]).toEqual([false, 0]);
    expect(s.colours()[0]).toBe('#000000');
  });

  it('Escape for the pick is nobody else\'s: a float stays', async () => {
    const s = await editor('select');
    s.select(10, 10, 30, 30);
    s.drag(25, 25, 30, 20);
    s.tool('move');
    s.pick();
    s.key('Escape');
    expect([s.waits(), s.box()]).toEqual([false, [40, 30, 30, 30, 0]]);
    s.key('Escape');
    expect(s.box()).toBeNull();
  });

  it('another tool, and whatever finishes work, end it, but not a save', async () => {
    const s = await editor();
    s.pick();
    s.tool('rectangle');
    expect(s.waits()).toBe(false);
    s.pick();
    s.canvas.finishWork({ keepCrop: true });
    expect(s.waits()).toBe(true);
    s.canvas.finishWork();
    expect(s.waits()).toBe(false);
  });
});

it.each(['rectangle', 'crop', 'text', 'move'] as ToolType[])('the ring of the brush goes as %s is chosen by key, and while a colour is being picked', async tool => {
  const s = await editor(), ring = vi.spyOn(s.c, '_renderBrushCursor'), clear = vi.spyOn(s.c, '_clearPreview');
  s.c._pointerOnCanvas = true;
  s.send('Move', 50, 50);
  expect(ring).toHaveBeenCalledTimes(1);
  s.pick();
  s.send('Move', 60, 50);
  s.c.willUpdate(new Map());
  expect(ring).toHaveBeenCalledTimes(1);
  s.key('Escape');
  expect(ring).toHaveBeenCalledTimes(2);
  s.tool(tool);
  clear.mockClear();
  s.c.willUpdate(new Map());
  s.c.willUpdate(new Map());
  // Once, and never again for nothing.
  expect([ring.mock.calls.length, clear.mock.calls.length]).toEqual([2, 1]);
});

describe('the recent colours', () => {
  const recent = (s: Awaited<ReturnType<typeof editor>>): string[] => s.app._colours.recent;
  /** (This canvas draws no paths.) */
  const drawShapes = (s: Awaited<ReturnType<typeof editor>>) => {
    s.c._drawShape = (ctx: CanvasRenderingContext2D) => { ctx.fillStyle = s.c._paint.stroke; ctx.fillRect(20, 50, 30, 20); };
  };

  it('are those that were painted with, newest first, and are kept for all drawings', async () => {
    const s = await editor('rectangle');
    drawShapes(s);
    s.ctx().setStrokeColor('#111111');
    s.ctx().setStrokeColor('#222222');
    expect(recent(s)).toEqual([]);
    s.drag(20, 50, 30, 20);
    expect(recent(s)).toEqual(['#222222']);
    s.ctx().setUseFill(true);
    s.ctx().setStrokeColor('#212121');
    s.ctx().setFillColor('#333333');
    s.drag(20, 50, 30, 20);
    expect(recent(s)).toEqual(['#212121', '#333333', '#222222']);
    // A line encloses nothing.
    s.ctx().setStrokeColor('#222222');
    s.ctx().setFillColor('#444444');
    s.tool('line');
    s.drag(20, 50, 30, 20);
    expect(recent(s)).toEqual(['#222222', '#212121', '#333333']);
    s.tool('fill');
    s.ctx().setStrokeColor('#555555');
    s.click(100, 80);
    s.canvas.finishPendingFill();
    s.tool('pencil');
    s.ctx().setStrokeColor('#666666');
    stroke(s, [60, 60], [80, 60]);
    expect(recent(s)).toEqual(['#666666', '#555555', '#222222', '#212121', '#333333']);
    s.select(50, 60, 20, 20);
    s.ctx().setStrokeColor('#777777');
    s.ctx().selectionCommand('fill');
    expect(recent(s)[0]).toBe('#777777');
    expect(JSON.parse(localStorage.getItem('ketchup-colours')!).recent).toEqual(recent(s));
  });

  it('have both of a brush that varies towards the second', async () => {
    const s = await editor();
    s.app._state = { ...s.app._state, brush: makeBrush({ color: { fgBg: 0.5 } }) };
    s.ctx().setStrokeColor('#111111');
    s.ctx().setFillColor('#222222');
    stroke(s, [50, 50], [70, 50]);
    expect(recent(s)).toEqual(['#111111', '#222222']);
  });

  it('have none of what paints none: the eraser, a mask, a brush that clears, Child Mode, or a stroke outside the selection', async () => {
    const s = await editor('eraser'), size = 12;
    s.app._state = { ...s.app._state, brush: makeBrush({ size }) };
    const recorded = (paint: () => void) => { const before = s.steps(); paint(); return s.steps() - before; };
    expect(recorded(() => stroke(s, [15, 15], [30, 15]))).toBe(1);
    s.tool('pencil');
    s.app._state = { ...s.app._state, brush: makeBrush({ size, blendMode: 'clear' }) };
    expect(recorded(() => stroke(s, [15, 35], [30, 35]))).toBe(1);
    s.app._state = { ...s.app._state, brush: makeBrush({ size }) };
    s.select(10, 10, 5, 5);
    expect(recorded(() => stroke(s, [60, 60], [80, 60]))).toBe(0);
    s.canvas.setSelection(null);
    s.app._state = { ...s.app._state, childMode: true };
    expect(recorded(() => stroke(s, [60, 60], [80, 60]))).toBe(1);
    s.app._state = { ...s.app._state, childMode: false };
    s.ctx().layerCommand('add-mask');
    expect(recorded(() => stroke(s, [60, 75], [80, 75]))).toBe(1);
    expect(recent(s)).toEqual([]);
  });
});
