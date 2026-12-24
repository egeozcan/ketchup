import { nothing, render } from 'lit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Mask } from '../src/engine/mask.ts';
import { combine, ellipsePoints, rasterise, runToEnd, soften } from '../src/engine/mask-ops.ts';
import { ProjectService } from '../src/storage/project-service.ts';
import { installStreams } from './helpers.ts';
import { CHAR, installPixelCanvas } from './pixel-canvas.ts';
import { H, W, selectionEditor } from './selection-editor.ts';

// Typed text and what is selected: what lands, what is said of text that
// can't, and that it is never lost unasked.

type Editor = Awaited<ReturnType<typeof setup>>;
const INK = [0x20, 0xa0, 0x60, 255], NONE = [0, 0, 0, 0];
const OUTSIDE = 'This text is outside the selection', AWAY = "Your text isn't in the drawing yet";

async function setup(options: Parameters<typeof selectionEditor>[0] = {}) {
  const s = await selectionEditor({ tool: 'text', ...options });
  s.app._state = { ...s.app._state, strokeColor: '#20a060' };
  // It gets its text field as it enters a page, but isn't in one: nothing is rendered.
  s.c.scheduleUpdate = () => {};
  s.canvas.connectedCallback();
  const ta = s.c._textAreaEl as HTMLTextAreaElement;
  return {
    ...s, ta,
    /** Presses for a text box at a document point and types in it. */
    write(x: number, y: number, text: string) {
      s.click(x, y);
      this.type(text);
    },
    type(text: string) {
      ta.value = text;
      ta.setSelectionRange(text.length, text.length);
      ta.dispatchEvent(new Event('input'));
    },
    escape: () => { ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })); },
    /** Chooses a tool, and has the canvas update as it then would. */
    use(tool: Parameters<typeof s.tool>[0]) {
      s.tool(tool);
      s.c.willUpdate(new Map());
    },
    update: () => { s.c.willUpdate(new Map()); },
    /** The chip as it is on the page: what it says, its buttons, and a press on one of them. */
    chip() {
      if (!s.c._chipShown) return null;
      const div = document.createElement('div');
      render(s.c._renderChip(), div);
      return [...div.querySelectorAll('.text, button')].map(e => e.textContent!.replace(/[\s\u2715]+/g, ' ').trim());
    },
    press(label: string) {
      const div = document.createElement('div');
      render(s.c._renderChip(), div);
      [...div.querySelectorAll('button')].find(b => b.textContent!.trim().startsWith(label))!.click();
      s.c.willUpdate(new Map());
    },
    open: () => (s.canvas.isTextEditing() ? ta.value : null),
  };
}

beforeEach(() => {
  installStreams();
  installPixelCanvas();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('text in a selection', () => {
  it('is cut off by it, as one step within it, and shows the rest at a quarter while it is typed', async () => {
    const s = await setup({ live: true });
    const mask = runToEnd(soften(rasterise(W, H, ellipsePoints({ x: 30, y: 10, w: 40, h: 40 }), true), 6, 'empty'));
    s.canvas.setSelection(mask);
    const steps = s.steps();
    s.write(20, 28, 'Many words here');
    const seen = s.c.previewCanvas.getContext('2d').getImageData(0, 0, W, H).data.slice();
    s.click(100, 80);
    const now = s.layer().canvas.getContext('2d')!.getImageData(0, 0, W, H).data, cover = mask.read(0, 0, W, H);
    let landed = 0;
    [...'Many words here'].forEach((c, i) => {
      for (let x = 20 + i * CHAR.step; x < 20 + i * CHAR.step + CHAR.w; x++) {
        const at = 32 * W + x, m = cover[at] / 255;
        if (now[at * 4 + 3]) landed++;
        expect(Math.abs(now[at * 4 + 3] - (c === ' ' ? 0 : 255 * m))).toBeLessThanOrEqual(1);
        if (c !== ' ') expect(Math.abs(seen[at * 4 + 3] - 255 * (m + 0.25 * (1 - m)))).toBeLessThanOrEqual(2);
      }
    });
    expect(landed).toBeGreaterThan(10);
    expect(s.steps()).toBe(steps + 1);
    expect(s.open()).toBeNull();
    const entry = s.canvas.getHistory().at(-1) as any;
    expect(entry.x >= mask.bounds!.x && entry.x + entry.after.width <= mask.bounds!.x + mask.bounds!.w).toBe(true);
    s.canvas.undo();
    expect(s.pixels()).toBe(Array(W * H * 4).fill(0).join());
  });

  it('is as ever with nothing selected, all of it, or in Child Mode', async () => {
    for (const how of ['none', 'all', 'child'] as const) {
      const s = await setup();
      if (how === 'all') s.select(0, 0, W, H);
      if (how === 'child') { s.select(0, 0, 10, 10); s.app._state = { ...s.app._state, childMode: true }; }
      s.write(40, 40, 'Hi');
      expect(s.c._unplaced).toBeNull();
      s.click(5, 80);
      expect([s.at(40, 40), s.at(46, 47), s.open()]).toEqual([INK, INK, null]);
    }
  });
});

describe('text of which nothing would land', () => {
  it('is said to be outside while that is so: as it is typed, and as the selection changes', async () => {
    const s = await setup();
    s.select(10, 10, 20, 20);
    s.click(34, 12);
    expect(s.chip()).toEqual(['Selection', 'Deselect']);
    s.type('a');
    expect(s.chip()).toEqual([OUTSIDE, 'Deselect', 'Discard text']);
    expect(s.c._selectionTool.status).toBe(OUTSIDE);
    s.type('');
    expect(s.chip()).toEqual(['Selection', 'Deselect']);
    expect(s.c._selectionTool.status).toBe('');
    s.type('a');
    s.select(10, 10, 30, 20);
    expect(s.chip()).toEqual(['Selection', 'Deselect']);
    s.canvas.undo();
  });

  it('goes by its lines, not by one box around them', async () => {
    const s = await setup();
    // Beside the short second line, below the long first one, and left of nothing.
    s.select(60, 40, 40, 30);
    s.write(10, 12, 'A long first line\nab');
    expect(s.c._unplaced).toBe('text');
    s.type('A long first line\nab and more here');
    expect(s.c._unplaced).toBeNull();
    // A line of spaces under it is none.
    s.type('A long first line\n                    ');
    expect(s.c._unplaced).toBe('text');
  });

  it('survives a click outside, Undo, a hidden page, an export and a save, and lands whole after Deselect', async () => {
    const s = await setup();
    s.fill(0, 0, 4, 4, INK);
    s.select(10, 10, 20, 20);
    const steps = s.steps();
    s.write(50, 50, 'Keep');
    s.click(100, 80);
    expect(s.open()).toBe('Keep');
    s.canvas.undo();
    expect([s.open(), s.canvas.getHistoryIndex()]).toEqual(['Keep', steps - 2]);
    // What was undone can't be redone while text is typed, as ever.
    expect(s.canvas.selection).toBeNull();
    s.select(10, 10, 20, 20);
    s.app._onVisibilityChange();
    s.canvas.finishWork();
    s.canvas.finishWork({ keepCrop: true });
    await s.save();
    expect(s.open()).toBe('Keep');
    expect(s.at(50, 50)).toEqual(NONE);
    s.press('Deselect');
    expect([s.open(), s.c._unplaced]).toEqual(['Keep', null]);
    const now = s.steps();
    s.click(100, 80);
    expect([s.open(), s.at(50, 50), s.at(68, 57), s.steps()]).toEqual([null, INK, INK, now + 1]);
  });

  it('lands whole after two presses of Escape, from its field or from elsewhere in the app', async () => {
    for (const from of ['field', 'app'] as const) {
      const s = await setup();
      s.select(10, 10, 20, 20);
      s.write(50, 50, 'Hi');
      const escape = () => { if (from === 'field') s.escape(); else expect(s.key('Escape').defaultPrevented).toBe(true); };
      escape();
      expect([s.open(), s.canvas.selection]).toEqual(['Hi', null]);
      escape();
      expect([s.open(), s.at(50, 50)]).toEqual([null, INK]);
      expect(s.types()).toEqual(['selection', 'selection', 'patch']);
    }
  });

  it('is found out by the commit where only its box reaches the selection', async () => {
    const s = await setup();
    // In the gap between two characters, which their line's box takes in.
    s.select(50 + CHAR.w, 50, 1, 8);
    s.write(50, 50, 'Hi');
    expect(s.c._unplaced).toBeNull();
    s.click(100, 80);
    expect([s.open(), s.c._unplaced]).toEqual(['Hi', 'text']);
    // Until something about it changes.
    s.type('Hiq');
    expect(s.c._unplaced).toBeNull();
  });

  it('that lands but changes nothing closes', async () => {
    const s = await setup();
    s.fill(40, 40, 40, 20, INK);
    s.select(40, 40, 40, 20);
    const steps = s.steps();
    s.write(45, 45, 'Hi');
    s.click(5, 5);
    expect([s.open(), s.steps(), s.message()]).toEqual([null, steps, null]);
  });

  it('of nothing but spaces and line breaks is none: it lights nothing and closes', async () => {
    const s = await setup();
    s.select(10, 10, 20, 20);
    const steps = s.steps();
    for (const close of [() => s.click(100, 80), () => s.escape(), () => s.use('pencil')]) {
      s.write(50, 50, ' \n  ');
      expect([s.c._unplaced, s.canvas.hasPendingText(), s.canvas.hasUnplacedText(), s.app.modified]).toEqual([null, false, false, false]);
      close();
      expect([s.open(), s.c._textAway, s.steps(), s.c._unplaced]).toEqual([null, null, steps, null]);
      expect(s.bounds()).toEqual([10, 10, 20, 20]);
    }
  });
});

describe('text put away', () => {
  async function away() {
    const s = await setup();
    s.fill(0, 0, 4, 4, INK);
    s.select(10, 10, 20, 20);
    s.write(50, 50, 'Keep it');
    s.ta.setSelectionRange(2, 4);
    s.use('pencil');
    return s;
  }

  it('is off the screen with another tool, is told of under every tool, and comes back as it was', async () => {
    const s = await away();
    expect([s.open(), s.at(50, 50)]).toEqual([null, NONE]);
    for (const tool of ['pencil', 'select', 'hand', 'fill'] as const) {
      s.use(tool);
      expect(s.chip()).toEqual([AWAY, 'Edit text', 'Deselect', 'Discard text']);
    }
    s.canvas.deselect();
    expect(s.chip()).toEqual([AWAY, 'Edit text', 'Discard text']);
    s.canvas.undo();
    s.press('Edit text');
    expect(s.app._state.activeTool).toBe('text');
    expect([s.open(), s.ta.selectionStart, s.ta.selectionEnd, s.c._textPosition]).toEqual(['Keep it', 2, 4, { x: 50, y: 50 }]);
    expect(s.chip()).toEqual([OUTSIDE, 'Deselect', 'Discard text']);
    s.press('Deselect');
    s.click(100, 80);
    expect(s.at(50, 50)).toEqual(INK);
    expect(s.canvas.hasUnplacedText()).toBe(false);
  });

  it('shows at once when Text is chosen again, though the handles of the selection go with that', async () => {
    const s = await away();
    s.use('select');
    const { width, height } = s.c.previewCanvas;
    const shown = () => {
      const { data } = s.c.previewCanvas.getContext('2d').getImageData(0, 0, width, height);
      return data.reduce((n: number, v: number, i: number) => n + (i % 4 === 3 && v > 0 && data[i - 3] === INK[0] && data[i - 2] === INK[1] ? 1 : 0), 0);
    };
    expect(shown()).toBe(0);
    s.use('text');
    expect(shown()).toBeGreaterThan(0);
  });

  it('has a chip of two lines on a phone while it has two buttons, and says where it ends for the notices to be below it', async () => {
    const s = await setup();
    let bottom = 0;
    s.canvas.addEventListener('selection-chip', e => { ({ bottom } = (e as CustomEvent).detail); });
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) { return this.classList.contains('long') ? 80 : 40; });
    const root = s.c.shadowRoot ?? s.canvas.attachShadow({ mode: 'open' }), place = root.appendChild(document.createElement('div'));
    /** Lines, from where it ends: 12 px from the top. */
    const lines = () => {
      render(s.c._chipShown ? s.c._renderChip() : nothing, place, { host: s.canvas });
      s.c.updated();
      return bottom && (bottom - 12) / 40;
    };
    s.app._isMobile = true;
    expect(lines()).toBe(0);
    s.select(10, 10, 20, 20);
    expect(lines()).toBe(1);
    s.write(50, 50, 'Keep');
    expect(lines()).toBe(2);
    // While it says something else for a moment, that and Deselect fit on one.
    s.c._selectionTool.say('News');
    expect(s.chip()).toEqual(['News', 'Deselect']);
    expect(lines()).toBe(1);
    s.c._selectionTool.hush();
    s.app._isMobile = false;
    s.app._state = { ...s.app._state };
    lines();
    expect(bottom).toBe(s.c._vh - 12);
    s.press('Discard text');
    s.canvas.deselect();
    expect(lines()).toBe(0);
  });

  it('goes with Discard text, put away or open, and only it', async () => {
    const s = await away(), steps = s.steps();
    s.press('Discard text');
    expect([s.canvas.hasUnplacedText(), s.chip()]).toEqual([false, ['Selection', 'Deselect']]);
    s.use('text');
    expect(s.open()).toBeNull();
    s.write(50, 50, 'Other');
    s.press('Discard text');
    expect([s.open(), s.canvas.hasUnplacedText(), s.steps(), s.bounds()]).toEqual([null, false, steps, [10, 10, 20, 20]]);
  });

  it('leaves Undo and Redo free, which open text doesn\'t', async () => {
    const s = await away();
    s.canvas.undo();
    s.canvas.undo();
    expect(s.canvas.getHistoryIndex()).toBe(-1);
    s.canvas.redo();
    s.canvas.redo();
    expect(s.canvas.getHistoryIndex()).toBe(1);
    s.canvas.undo();
    s.use('text');
    // Nothing is selected now, so it would land, and end what can be redone.
    s.canvas.redo();
    expect([s.open(), s.canvas.getHistoryIndex()]).toEqual(['Keep it', 0]);
  });

  it('makes way for a float, and waits for its end', async () => {
    const s = await setup();
    s.fill(12, 12, 5, 5, INK);
    s.select(10, 10, 20, 20);
    s.key('c', { ctrlKey: true });
    s.write(50, 50, 'Keep');
    s.c._startFloat(new ImageData(5, 5), { x: 12, y: 12, w: 5, h: 5 }, 'inserted', 'stay');
    s.update();
    expect([s.open(), s.c._textAway?.text]).toEqual([null, 'Keep']);
    s.canvas.cancelTransform();
    s.update();
    expect(s.open()).toBe('Keep');
  });

  it('waits unseen in Child Mode, and through the editor leaving its page', async () => {
    const s = await away();
    s.app._state = { ...s.app._state, childMode: true };
    s.update();
    expect([s.chip(), s.canvas.hasUnplacedText()]).toEqual([null, true]);
    s.app._state = { ...s.app._state, childMode: false };
    s.use('text');
    expect(s.open()).toBe('Keep it');
    s.canvas.disconnectedCallback();
    expect([s.canvas.isTextEditing(), s.c._textAway.text]).toEqual([false, 'Keep it']);
    s.canvas.connectedCallback();
    s.update();
    expect([s.canvas.isTextEditing(), s.c._textAreaEl.value]).toEqual([true, 'Keep it']);
  });

  it('goes where its place goes as the drawing is turned, flipped and cropped, and stays on the page', async () => {
    const s = await away();
    const at = () => { const { x, y } = s.c._textAway.position; return [x, y]; };
    s.app._buildContextValue().imageCommand('rotate-right');
    expect([s.app._state.documentWidth, s.app._state.documentHeight, ...at()]).toEqual([H, W, H - 50, 50]);
    s.canvas.undo();
    expect(at()).toEqual([50, 50]);
    s.app._buildContextValue().imageCommand('flip-horizontal');
    expect(at()).toEqual([W - 50, 50]);
    s.c._cropRectValue = { x: 0, y: 0, w: 60, h: 60 };
    s.canvas.commitCrop();
    expect(s.app._state.documentWidth).toBe(60);
    // Its place was cut off: it stands where the first of it shows.
    expect(at()).toEqual([60 - s.app._state.fontSize, 60 - s.app._state.fontSize]);
  });

  it('is dropped with its document', async () => {
    const s = await away();
    s.canvas.setHistory([], -1);
    expect(s.canvas.hasUnplacedText()).toBe(false);
    s.use('text');
    s.write(50, 50, 'Again');
    s.canvas.setHistory([], -1);
    expect([s.open(), s.canvas.hasUnplacedText()]).toEqual([null, false]);
  });
});

describe('leaving with text that isn\'t in the drawing', () => {
  const leaves = (s: Editor) => {
    const e = { preventDefault: vi.fn() };
    s.app._onBeforeUnload(e);
    return e.preventDefault.mock.calls.length === 0;
  };
  /** Everything else saved. */
  async function waiting(put: 'open' | 'away') {
    const s = await setup();
    s.fill(0, 0, 4, 4, INK);
    s.select(10, 10, 20, 20);
    s.write(50, 50, 'Keep');
    if (put === 'away') s.use('pencil');
    await s.save();
    s.app._dirty = false;
    return s;
  }

  it.each(['open', 'away'] as const)('asks first: %s', async put => {
    const s = await waiting(put);
    expect(leaves(s)).toBe(false);

    const ask = vi.spyOn(s.app, '_confirm').mockResolvedValue(false);
    await expect(s.app._beginSwitch(++s.app._switchRequest)).resolves.toBe(false);
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({ message: "The text you typed isn't in the drawing yet. Discard it?" }));
    expect(s.canvas.hasUnplacedText()).toBe(true);
    ask.mockResolvedValue(true);
    await expect(s.app._beginSwitch(++s.app._switchRequest)).resolves.toBe(true);
    expect(s.canvas.hasUnplacedText()).toBe(false);
    expect(leaves(s)).toBe(true);
  });

  it('doesn\'t where the project is being deleted', async () => {
    for (const put of ['open', 'away'] as const) {
      const s = await waiting(put), ask = vi.spyOn(s.app, '_confirm');
      await expect(s.app._beginSwitch(++s.app._switchRequest, true)).resolves.toBe(true);
      expect(ask).not.toHaveBeenCalled();
      expect(s.canvas.hasUnplacedText()).toBe(false);
    }
  });

  it('has a reload for an update wait', async () => {
    const s = await waiting('away');
    s.app._reload = vi.fn();
    s.app._updateReady = true;
    s.app._reloadIfIdle();
    expect(s.app._reload).not.toHaveBeenCalled();
    s.canvas.discardText();
    s.app._reloadIfIdle();
    expect(s.app._reload).toHaveBeenCalled();
  });

  it('counts as modified, also once a host has saved; put away it is no unsaved work, which would hold the project', async () => {
    for (const put of ['open', 'away'] as const) {
      const s = await waiting(put);
      s.app.markSaved();
      expect(s.app.modified).toBe(true);
      expect(s.app._hasUnsavedWork()).toBe(put === 'open');
      s.canvas.discardText();
      expect(s.app.modified).toBe(false);
    }
  });

  it.each([['open', true], ['away', true], ['open', false], ['away', false]] as const)('is as it was where opening another document failed: %s, saved in storage: %s', async (put, stored) => {
    const s = await waiting(put);
    if (!stored) Object.defineProperty(s.app, '_autosave', { value: false });
    s.app._projectService = new ProjectService(s.app._backend);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(s.app._replaceDocument(16, 8, null, 'Failing', () => { throw new Error('paint'); })).rejects.toThrow('paint');
    expect([s.canvas.hasUnplacedText(), s.open()]).toEqual([true, put === 'open' ? 'Keep' : null]);
    expect(s.app.modified).toBe(true);
    if (put === 'away') s.use('text');
    expect(s.open()).toBe('Keep');
  });

  it('is dropped where the project goes elsewhere', async () => {
    for (const put of ['open', 'away'] as const) {
      const s = await waiting(put);
      s.canvas.finishWork({ keepCrop: true, final: true });
      expect([s.canvas.hasUnplacedText(), s.canvas.isTextEditing()]).toEqual([false, false]);
    }
    // What can land does.
    const s = await setup();
    s.write(50, 50, 'Hi');
    s.canvas.finishWork({ final: true });
    expect(s.at(50, 50)).toEqual(INK);
  });
});

it('Alt+Backspace takes a word off text being typed, whose field had lost the keyboard, and fills nothing', async () => {
  const s = await setup();
  s.select(10, 10, 20, 20);
  s.write(12, 12, 'Two words');
  const steps = s.steps(), focus = vi.spyOn(s.ta, 'focus');
  s.key('Backspace', { altKey: true });
  expect(focus).toHaveBeenCalled();
  expect([s.steps(), s.open(), s.at(25, 25)]).toEqual([steps, 'Two words', NONE]);
});

it('a selection in two parts takes text that reaches either', async () => {
  const s = await setup();
  s.canvas.setSelection(combine(Mask.rect(W, H, { x: 0, y: 0, w: 20, h: 90 }), Mask.rect(W, H, { x: 100, y: 0, w: 20, h: 90 }), 'add'));
  s.write(50, 50, 'Hi');
  expect(s.c._unplaced).toBe('text');
  s.type('Hi there, you');
  expect(s.c._unplaced).toBeNull();
  s.click(5, 5);
  expect([s.at(50, 50), s.at(100, 50)]).toEqual([NONE, INK]);
});
