import { describe, expect, it, vi } from 'vitest';
import { dialogOf } from './files-app.ts';
import { installPictures } from './pictures.ts';
import { backendOf, installWholeApp, settle, start } from './whole-app.ts';

// The second press of a double click, or tap, on a button of a dialog or over
// the canvas, in the whole app: by then something else is in its place.

installWholeApp();

const NEVER = new Promise<never>(() => {});

async function app() {
  installPictures();
  const s = await start(await backendOf()), canvas = s.app.canvas, main = canvas.mainCanvas as HTMLCanvasElement;
  for (const name of ['setPointerCapture', 'releasePointerCapture']) Object.defineProperty(main, name, { configurable: true, value: vi.fn() });
  canvas.composite();
  const started = vi.spyOn(canvas._engine, 'begin');
  const send = (on: Element, type: string, x: number, y: number, at: number, pointerType: string, detail = 1) => {
    const e = new MouseEvent(type, { clientX: x, clientY: y, detail, buttons: type === 'pointerup' ? 0 : 1, bubbles: true, composed: true, cancelable: true });
    for (const [k, value] of Object.entries({ pointerId: 1, pointerType, pressure: 0.5, isPrimary: true, timeStamp: at })) Object.defineProperty(e, k, { value });
    on.dispatchEvent(e);
  };
  return {
    ...s, started, main, send,
    /** A press and release, and the click of it. */
    async press(on: Element, at: number, { x = 60, y = 50, by = 'mouse' } = {}) {
      send(on, 'pointerdown', x, y, at, by);
      send(on, 'pointerup', x, y, at, by);
      send(on, 'click', x, y, at, by);
      await settle();
    },
  };
}

/** A dialog that asks about a file, and then goes on opening it. */
async function asking(s: Awaited<ReturnType<typeof app>>) {
  const shown = dialogOf(s, 'open-file-dialog'), signal = shown.dialog.start('Dragon.psd') as AbortSignal;
  const goesOn = vi.fn();
  void shown.dialog.ask({ sentences: ['Really?'], goOn: 'Open' }).then(goesOn);
  await shown.dialog.updateComplete;
  await settle();
  return { ...shown, signal, goesOn };
}

describe('the second press of a double click on a dialog\u2019s button', () => {
  it.each([['mouse', 60, 50], ['touch', 78, 38]])('doesn\u2019t call off what the first began (%s)', async (by, x, y) => {
    const s = await app(), { dialog, button, signal, goesOn } = await asking(s);
    await s.press(button('Open'), 1000, { by });
    expect(goesOn).toHaveBeenCalledWith(true);
    const cancel = button('Cancel');
    expect(button('Open')).toBeUndefined();
    await s.press(cancel, 1250, { x, y, by });
    // Nor the third.
    await s.press(cancel, 1390, { x, y, by });
    expect([dialog.busy, signal.aborted]).toEqual([true, false]);
    await s.press(cancel, 1401, { x, y, by });
    expect([dialog.busy, signal.aborted]).toEqual([false, true]);
  });

  it('is one of its own elsewhere, or by a key', async () => {
    const s = await app();
    for (const second of [
      (cancel: Element) => s.press(cancel, 1100, { x: 90 }),
      async (cancel: Element) => { s.send(cancel, 'click', 0, 0, 1100, '', 0); },
    ]) {
      const { button, signal } = await asking(s);
      await s.press(button('Open'), 1000);
      await second(button('Cancel'));
      expect(signal.aborted).toBe(true);
    }
  });

  it('counts where the button is still there', async () => {
    const s = await app();
    s.context().projectCommand('new');
    const { dialog, button } = dialogOf(s, 'new-project-dialog');
    await dialog.updateComplete;
    const swap = dialog.shadowRoot.querySelector('.swap'), pressed = vi.fn();
    swap.addEventListener('click', pressed);
    await s.press(swap, 1000);
    await s.press(swap, 1100);
    expect(pressed).toHaveBeenCalledTimes(2);
    button('Cancel').click();
  });

  it('draws nothing where the dialog has closed, unless it is a drag', async () => {
    const s = await app(), close = async (at: number) => {
      s.app._saveFileDialog.show({ project: { id: 'p', name: 'P' }, waitingFor: '', timeLapse: async () => 0, contents: () => NEVER, downloaded: () => {}, isOut: () => {} });
      const { dialog, button } = dialogOf(s, 'save-file-dialog');
      await dialog.updateComplete;
      await settle();
      await s.press(button('Cancel'), at);
      expect(dialog.open).toBe(false);
    };
    await close(1000);
    await s.press(s.main, 1200);
    expect(s.started).not.toHaveBeenCalled();
    // Nor does it press a tool.
    const tool = s.app.shadowRoot.querySelector('app-toolbar').shadowRoot.querySelector('button[title^="Eraser"]');
    await s.press(tool, 1300);
    expect(s.app._state.activeTool).toBe('pencil');
    await s.press(s.main, 1450);
    expect(s.started).toHaveBeenCalledTimes(1);

    await close(2000);
    await s.press(s.main, 2100, { x: 20 });
    expect(s.started).toHaveBeenCalledTimes(2);

    await close(3000);
    s.send(s.main, 'pointerdown', 60, 50, 3100, 'mouse');
    s.send(s.main, 'pointermove', 70, 50, 3110, 'mouse');
    s.send(s.main, 'pointerup', 70, 50, 3120, 'mouse');
    expect(s.started).toHaveBeenCalledTimes(3);
    await s.press(tool, 3500);
    expect(s.app._state.activeTool).toBe('eraser');
  });
});

describe('the second press of a double click on a button over the canvas', () => {
  it.each(['mouse', 'touch'])('neither begins anew what the first ended, nor takes off what it says (%s)', async by => {
    const s = await app(), canvas = s.app.canvas;
    s.context().setTool('gradient');
    await settle();
    const lay = async (at: number) => {
      for (const [type, x] of [['pointerdown', 20], ['pointermove', 40], ['pointermove', 70], ['pointerup', 70]] as const) s.send(s.main, type, x, 30, at, by);
      await settle();
      expect(canvas.hasOpenWork).toBe(true);
    };
    const button = (label: string) => [...canvas.shadowRoot.querySelectorAll('button')].find((b: HTMLElement) => b.textContent!.trim() === label) as HTMLButtonElement | undefined;
    const steps = () => canvas.getHistory().length, before = steps();
    await lay(1000);
    await s.press(button('Done')!, 2000, { by });
    await s.press(s.main, 2150, { by });
    expect([canvas.hasOpenWork, steps()]).toEqual([false, before + 1]);

    await lay(3000);
    await s.press(button('Cancel')!, 4000, { by });
    await s.press(s.main, 4150, { by });
    expect([canvas.hasOpenWork, steps(), button('Bring back')]).toEqual([false, before + 1, expect.anything()]);
    // One of its own does.
    await s.press(s.main, 4500, { by });
    expect(button('Bring back')).toBeUndefined();
  });
});
