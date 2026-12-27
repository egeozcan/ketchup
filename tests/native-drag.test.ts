import type { CSSResult } from 'lit';
import { expect, it } from 'vitest';
import { DrawingApp } from '../src/components/drawing-app.ts';
import { installWholeApp, start } from './whole-app.ts';

// A press that the browser takes for a drag of its own, of text that is
// selected, never comes to a tool. So nothing of the editor may be selected by
// a stroke that begins beside the canvas, and no drag begin on the canvas.

installWholeApp();

it('no press on the canvas drags what is selected on the page around it', async () => {
  const { app } = await start(), drag = new Event('dragstart', { bubbles: true, cancelable: true, composed: true });
  app.canvas.mainCanvas.dispatchEvent(drag);
  expect(drag.defaultPrevented).toBe(true);
});

it('a press that begins beside the canvas selects nothing, but messages can still be copied', () => {
  // (jsdom lays nothing out: tried in a browser.)
  const { cssText } = DrawingApp.styles as CSSResult, app = cssText.slice(cssText.indexOf('\n    .app {')).split('}')[0];
  for (const prefix of ['', '-webkit-']) {
    expect(app).toContain(`\n      ${prefix}user-select: none;`);
    expect(cssText).toMatch(new RegExp(`\\.read-only,\\n    \\.notices span,[^}]*\\n      ${prefix}user-select: text;`));
  }
});
