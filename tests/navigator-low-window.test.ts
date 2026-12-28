import { ContextProvider } from '@lit/context';
import { afterEach, expect, it, vi } from 'vitest';
import { NavigatorPanel } from '../src/components/navigator-panel.ts';
import { drawingContext, type DrawingContextValue } from '../src/contexts/drawing-context.ts';
import { makeState } from './helpers.ts';

// In a window at most 500 px high the navigator is folded away, or it would
// leave the layers list below it hardly a row.

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

async function navigator(low: boolean) {
  const query = Object.assign(new EventTarget(), { matches: low });
  vi.stubGlobal('matchMedia', (text: string) => (text === '(max-height: 500px)' ? query : new EventTarget()));
  const host = document.createElement('div'), panel = new NavigatorPanel(), drawSmall = vi.fn();
  new ContextProvider(host, { context: drawingContext, initialValue: { state: makeState({}), isMobile: false, drawSmall } as unknown as DrawingContextValue });
  host.append(panel);
  document.body.append(host);
  await panel.updateComplete;
  const root = panel.shadowRoot!;
  return {
    panel, host, root, header: () => root.querySelector<HTMLElement>('.header')!, open: () => !!root.querySelector('.minimap-container'),
    turn: async (matches: boolean) => {
      query.matches = matches;
      query.dispatchEvent(new Event('change'));
      await panel.updateComplete;
    },
  };
}

it('is folded in a low window, with its heading as the button that opens it', async () => {
  const s = await navigator(true), schedule = vi.spyOn((s.panel as any)._minimapScheduler, 'schedule');
  expect([s.open(), s.header().localName, s.header().getAttribute('aria-expanded')]).toEqual([false, 'button', 'false']);
  s.header().click();
  await s.panel.updateComplete;
  expect([s.open(), s.header().getAttribute('aria-expanded')]).toEqual([true, 'true']);
  // Nothing was drawn for it while it was folded.
  expect(schedule).toHaveBeenCalled();
  s.header().click();
  await s.panel.updateComplete;
  expect(s.open()).toBe(false);
});

it('follows the window, and is no button in one that has room', async () => {
  const s = await navigator(false);
  expect([s.open(), s.header().localName]).toEqual([true, 'div']);
  await s.turn(true);
  expect(s.open()).toBe(false);
  s.header().click();
  await s.turn(false);
  expect([s.open(), s.header().localName]).toEqual([true, 'div']);
  await s.turn(true);
  expect(s.open()).toBe(false);
  // Turned while the editor was out of its page.
  s.panel.remove();
  await s.turn(false);
  s.host.append(s.panel);
  await s.panel.updateComplete;
  expect(s.open()).toBe(true);
});

it('shows what is in view by a frame alone, or all of a drawing that is in view would have a tint', async () => {
  const s = await navigator(false), ctx = document.createElement('canvas').getContext('2d')!, panel = s.panel as any;
  const drawn = (angle: number) => {
    vi.spyOn(panel, '_viewport', 'get').mockReturnValue({ zoom: 1, panX: 10, panY: 10, angle, mirrored: false, viewportWidth: 400, viewportHeight: 300 });
    const calls = (['fill', 'fillRect', 'stroke', 'strokeRect'] as const).map(name => vi.spyOn(ctx, name).mockClear());
    panel._drawViewportRect(ctx, 0.25, 200, 150);
    return calls.map(call => call.mock.calls.length > 0);
  };
  expect(drawn(0)).toEqual([false, false, false, true]);
  expect(drawn(30)).toEqual([false, false, true, false]);
});
