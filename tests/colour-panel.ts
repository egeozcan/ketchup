import type { ColorPicker } from '../src/components/color-picker.ts';
import { MockBackend } from '../src/storage/testing/mock-backend.ts';
import type { ToolType } from '../src/types.ts';
import { settle, start } from './whole-app.ts';

/** The whole editor with what its colour panel is tested by; `stored` has it standalone, on that backend or on one of its own. */
export async function openColours({ stored = false }: { stored?: boolean | MockBackend } = {}) {
  const s = await start(stored === true ? new MockBackend() : stored || undefined), { app } = s, { canvas } = app;
  // As on the app's own page.
  app.tabIndex = 0;
  // jsdom lays nothing out.
  Object.defineProperties(canvas, { _vw: { value: 600, configurable: true }, _vh: { value: 400, configurable: true } });
  canvas._view = { zoom: 1, panX: 0, panY: 0, angle: 0, mirrored: false };
  const deep = (...path: string[]) => path.reduce((el: any, selector) => el?.shadowRoot.querySelector(selector), app) as any;
  const drawn = async () => { await app.updateComplete; await settle(3); };
  const bar = () => deep('tool-settings') ?? deep('app-toolbar', 'tool-settings');
  const picker = (): ColorPicker | null => bar()?.shadowRoot.querySelector('color-picker') ?? null;
  const focused = () => {
    let el = document.activeElement;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    return (el ?? document.body) as HTMLElement;
  };
  const press = (el: HTMLElement) => {
    el.dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true }));
    el.focus();
    el.dispatchEvent(new Event('pointerup', { bubbles: true, composed: true }));
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, detail: 1 }));
  };
  const key = async (name: string, more: KeyboardEventInit = {}) => {
    const e = new KeyboardEvent('keydown', { key: name, code: name === ' ' ? 'Space' : name, bubbles: true, composed: true, cancelable: true, ...more });
    focused().dispatchEvent(e);
    await drawn();
    return e;
  };
  const tool = async (activeTool: ToolType) => { s.context().setTool(activeTool); await drawn(); };
  return { ...s, canvas, deep, drawn, bar, picker, focused, press, key, tool };
}
