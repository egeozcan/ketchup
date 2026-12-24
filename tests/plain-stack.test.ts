import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Layer } from '../src/types.ts';
import { installStreams } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { H, press, selectionEditor, W } from './selection-editor.ts';

// A drawing of plain layers is drawn, recorded and stored as it was before
// there was a renderer for stacks of layers: what is expected here was written
// down by this very test on the code of that time.

/** Each frame: what is drawn on the display, from which canvases, and what it then shows. Then each step, and the exported picture. */
const EXPECTED = [
  'open: below(0,0) l3(0,0) above(0,0) 8ffc966a',
  'stroke: below(0,0) l3(0,0) other(4,9,66,44,4,9,66,44) above(0,0) 31469a44',
  'stroke laid: below(0,0) l3(0,0) above(0,0) 35362561',
  'panned: below(0,0) l3(0,0) above(0,0) 4200f9a4',
  'shape: below(0,0) l3(0,0) above(0,0) 35362561',
  'shape laid: below(0,0) l3(0,0) above(0,0) 79173c9e',
  'see-through: below(0,0) l3*0.5(0,0) above(0,0) c871dba8',
  'float: below(0,0) other*0.5(0,0,120,90,0,0,120,90) above(0,0) 71ee064e',
  'float laid: below(0,0) l3*0.5(0,0) above(0,0) 71ee064e',
  'hidden: l2(0,0) l3*0.5(0,0) above(0,0) ba5c432e',
  'on top: below(0,0) l3*0.5(0,0) 4ca127a5',
  'merged: below(0,0) l5(0,0) aa508cfe',
  'added: below(0,0) new(0,0) e1b162af',
  'undone: below(0,0) l3*0.5(0,0) above(0,0) 625be934',
  'redone: l2(0,0) l3*0.5(0,0) above(0,0) ba5c432e',
  'patch l3 7,12,60,38 0b76f845 5a059abd',
  'patch l3 60,10,40,30 3a5b0a55 1c339f45',
  'opacity l3  1',
  'patch l3 20,60,70,10 e4336e05 27551fa5',
  'selection   null',
  'patch l3 30,20,51,39 ef56a200 631692a8',
  'visibility l1  true',
  'reorder 2 4 null',
  'merge   null',
  'add-layer new  null',
  '5999490c',
];

const STORED = {
  layers: [
    '{"id":"l1","name":"Layer 1","visible":false,"opacity":1,"blendMode":"normal","alphaLocked":false,"imageBlobRef":"#0","pixelHash":"120x90:db4b7792:5cdc2edf"}',
    '{"id":"l2","name":"Layer 2","visible":true,"opacity":1,"blendMode":"normal","alphaLocked":false,"imageBlobRef":"#1","pixelHash":"120x90:43829025:52faa8a9"}',
    '{"id":"l3","name":"Layer 3","visible":true,"opacity":0.5,"blendMode":"normal","alphaLocked":false,"imageBlobRef":"#2","pixelHash":"120x90:7a15a06e:600ae28e"}',
    '{"id":"l4","name":"Layer 4","visible":true,"opacity":1,"blendMode":"normal","alphaLocked":false,"imageBlobRef":"#3","pixelHash":"120x90:b6015bd2:991ac9d0"}',
    '{"id":"l5","name":"Layer 5","visible":true,"opacity":1,"blendMode":"normal","alphaLocked":false,"imageBlobRef":"#4","pixelHash":"120x90:90b4c142:50fd3b59"}',
  ],
  state: 'activeLayerId,canvasHeight,canvasWidth,historyIndex,historyKeys,layers,layersPanelOpen,panX,panY,projectId,selection,toolSettings,viewportHeight,viewportWidth,zoom',
  steps: '721e1c4d,3dc050d6,edb4b407,d6b18644,a4c02bc6,805507ff,4d91fc92,bc5f5689,e4d934ef,69efbfe0',
};

/** FNV-1a, as eight hex digits. */
const hash = (bytes: ArrayLike<number>) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
};
const data = (canvas: HTMLCanvasElement) => canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;

beforeEach(() => {
  installStreams();
  installPixelCanvas();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function session() {
  const s = await selectionEditor({ layers: 5, live: true, tool: 'pencil' }), { app, c, canvas } = s;
  const ctx = () => app._buildContextValue(), layers = (): (Layer & { canvas: HTMLCanvasElement })[] => app._state.layers;
  layers().forEach(({ canvas }, i) => {
    const image = new ImageData(60 + i * 10, 50);
    for (let p = 0; p < image.data.length; p += 4) image.data.set([40 * i, 255 - 50 * i, (p / 4) % 60 * 4, i ? 120 + 30 * i : 255], p);
    canvas.getContext('2d')!.putImageData(image, i * 9, i * 7);
  });
  app._state = { ...app._state, activeLayerId: 'l3', strokeColor: '#2060c0', fillColor: '#c04020', useFill: true, brush: { ...app._state.brush, size: 20 } };

  const frames: string[] = [], display = c.mainCanvas.getContext('2d') as CanvasRenderingContext2D;
  /** Draws a frame, and notes what it draws of which canvases, and what comes of it. */
  const frame = (what: string, content = false) => {
    const drawn: string[] = [], draw = display.drawImage.bind(display) as (...args: unknown[]) => void;
    display.drawImage = ((source: HTMLCanvasElement, ...args: number[]) => {
      const layer = layers().find(l => l.canvas === source), id = layer && (/^l\d$/.test(layer.id) ? layer.id : layer.name);
      const name = id ?? (source === c._layerStackBelow ? 'below' : source === c._layerStackAbove ? 'above' : source === c._baseCache ? 'base' : 'other');
      drawn.push(`${name}${display.globalAlpha === 1 ? '' : `*${display.globalAlpha}`}(${args.join()})`);
      draw(source, ...args);
    }) as typeof display.drawImage;
    c._composite(content);
    delete (display as { drawImage?: unknown }).drawImage;
    frames.push(`${what}: ${drawn.join(' ')} ${hash(data(c.mainCanvas))}`);
  };
  /** The steps recorded up to now, with what they hold. */
  const steps = () => canvas.getHistory().slice(0, (c._historyIndex as number) + 1).map((e: any) => (
    e.type === 'patch' ? `patch ${e.layerId} ${[e.x, e.y, e.after.width, e.after.height].join()} ${hash(e.before.data)} ${hash(e.after.data)}`
      : [e.type, e.layerId ?? e.layer?.name ?? e.fromIndex, e.toIndex ?? '', JSON.stringify(e.before?.data ? hash(e.before.data) : e.before ?? null)].join(' ')));

  frame('open', true);
  press(s, [20, 25], [90, 50]);
  frame('stroke');
  s.send('Up', 90, 50);
  frame('stroke laid', true);
  c._panX = 7;
  frame('panned');
  c._panX = 0;
  s.tool('rectangle');
  s.send('Down', 60, 10);
  s.send('Move', 100, 40);
  frame('shape');
  s.send('Up', 100, 40);
  frame('shape laid', true);
  ctx().setLayerOpacity('l3', 0.5);
  canvas.pushLayerOperation({ type: 'opacity', layerId: 'l3', before: 1, after: 0.5 });
  frame('see-through', true);
  press(s, [20, 60], [90, 70]);
  s.send('Up', 90, 70);
  s.tool('select');
  s.select(30, 20, 30, 30);
  s.drag(40, 30, 21, 9);
  frame('float');
  s.key('Enter');
  frame('float laid', true);
  ctx().setLayerVisibility('l1', false);
  frame('hidden', true);
  ctx().moveLayers(['l3'], { parent: null, above: s.app._state.layers.at(-1).id });
  frame('on top', true);
  ctx().layerCommand('merge', ['l3']);
  frame('merged', true);
  ctx().addLayer('new');
  frame('added', true);
  const recorded = steps();
  for (let i = 0; i < 6; i++) canvas.undo();
  frame('undone', true);
  for (let i = 0; i < 3; i++) canvas.redo();
  frame('redone', true);
  return { s, frames, recorded, flat: hash(data(canvas.renderFlattened('#ffffff'))) };
}

it('is drawn from the same canvases in the same order, to the same pixels, with the same steps', async () => {
  const { frames, recorded, flat } = await session();
  expect([...frames, ...recorded, flat]).toEqual(EXPECTED);
});

it('is stored in the same records', async () => {
  const { s } = await session();
  await s.save();
  const names = new Map<string, string>();
  /** Every id of a blob or an entry by its order of appearance: they are made up anew each time. */
  const plain = (record: unknown) => JSON.stringify(record, (key, value) => {
    if (/At$|modified/.test(key)) return undefined;
    if (typeof value === 'string' && /^[0-9a-f-]{36}$|^(blob|mock)/.test(value)) {
      if (!names.has(value)) names.set(value, `#${names.size}`);
      return names.get(value);
    }
    return value;
  });
  const state: any = await s.state(), records = await s.records();
  expect({
    layers: state.layers.map(plain),
    state: Object.keys(state).sort().join(),
    steps: records.map(record => hash(new TextEncoder().encode(plain(record)))).join(),
  }).toEqual(STORED);
});
