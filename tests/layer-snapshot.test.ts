import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PixelLayer } from '../src/types.ts';
import { layerFromSnapshot, snapshotLayer } from '../src/utils/layer-snapshot.ts';
import { makeGroup, makeLayer } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';

beforeEach(installPixelCanvas);
afterEach(() => { vi.restoreAllMocks(); });

it('a layer comes back from its snapshot as it was, on a canvas of its own', () => {
  const layer = makeLayer(6, 4, { id: 'a', name: 'Ink', visible: false, opacity: 0.4, blendMode: 'color-burn', alphaLocked: true, clipped: true, parent: 'g' });
  const pixels = () => [...layer.canvas.getContext('2d')!.getImageData(0, 0, 6, 4).data];
  layer.canvas.getContext('2d')!.fillStyle = '#30a0ff';
  layer.canvas.getContext('2d')!.fillRect(1, 1, 3, 2);
  const before = pixels(), snapshot = snapshotLayer(layer);
  layer.canvas.getContext('2d')!.clearRect(0, 0, 6, 4);
  const back = layerFromSnapshot(snapshot) as PixelLayer, { canvas, ...rest } = back, { canvas: was, ...expected } = layer;
  expect(rest).toEqual(expected);
  expect(canvas).not.toBe(was);
  expect([canvas.width, canvas.height]).toEqual([6, 4]);
  expect([...canvas.getContext('2d')!.getImageData(0, 0, 6, 4).data]).toEqual(before);
  expect(pixels()).not.toEqual(before);
});

it('one from before there were blend modes and locks has neither', () => {
  const { blendMode, alphaLocked, ...older } = snapshotLayer(makeLayer(2, 2));
  expect([blendMode, alphaLocked]).toEqual(['normal', false]);
  expect(layerFromSnapshot(older as ReturnType<typeof snapshotLayer>)).toMatchObject({ blendMode: 'normal', alphaLocked: false });
});

it('a group is all in its snapshot, which later changes to it leave alone', () => {
  const group = makeGroup('g', { opacity: 0.5 }), snapshot = snapshotLayer(group);
  group.opacity = 1;
  expect(layerFromSnapshot(snapshot)).toEqual({ ...group, opacity: 0.5 });
});
