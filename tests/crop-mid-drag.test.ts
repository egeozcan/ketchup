import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { storedContents } from '../src/utils/project-contents.ts';
import { installStreams } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { H, W, selectionEditor } from './selection-editor.ts';

// Enter while the frame of a crop is still being dragged.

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

const size = ({ app, layer }: { app: any; layer: () => { canvas: HTMLCanvasElement } }) => [app._state.documentWidth, app._state.documentHeight, layer().canvas.width, layer().canvas.height];

it('cuts whole pixels, a mask as well, and the rest of the drag is nothing', async () => {
  const s = await selectionEditor({ tool: 'crop' });
  s.app._buildContextValue().layerCommand('add-mask');
  s.send('Down', 10.4, 10.3);
  s.send('Move', 40.7, 50.6);
  s.key('Enter');
  expect([size(s), s.layer().mask!.mask.width, s.layer().mask!.mask.height, s.c._cropRect]).toEqual([[30, 40, 30, 40], 30, 40, null]);
  s.send('Move', 60, 60);
  s.send('Up', 60, 60);
  expect([s.c._cropRect, s.c.isGestureActive()]).toEqual([null, false]);
  // By a handle, too.
  s.send('Down', 5, 5);
  s.send('Move', 20, 20);
  s.send('Up', 20, 20);
  s.send('Down', 20, 20);
  s.send('Move', 24.4, 25.6);
  s.key('Enter');
  expect([size(s), s.types()]).toEqual([[19, 21, 19, 21], ['mask', 'crop', 'crop']]);
});

it('a page that was stored with a fraction of a pixel by such a crop has whole ones, now and after its undo and redo', async () => {
  const s = await selectionEditor({ tool: 'crop' });
  s.drag(10, 10, 30, 40);
  s.key('Enter');
  await s.save();
  const state = await s.state(), [entry] = await s.records();
  await s.backend.state.save({ ...state, canvasWidth: 30.3, canvasHeight: 40.6 });
  await s.backend.history.replaceAll(s.project.id, [{ ...entry, entry: { ...entry.entry, afterWidth: 30.3, afterHeight: 40.6 } } as never]);
  // In a file, where a page has to be of whole pixels.
  const { state: copied } = await storedContents(s.backend, s.project.id);
  expect([copied.canvasWidth, copied.canvasHeight]).toEqual([30, 40]);
  const again = await s.reload();
  expect(size(again)).toEqual([30, 40, 30, 40]);
  again.canvas.undo();
  expect(size(again)).toEqual([W, H, W, H]);
  again.canvas.redo();
  expect(size(again)).toEqual([30, 40, 30, 40]);
});
