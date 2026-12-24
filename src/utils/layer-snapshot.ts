import { isPixelLayer, type Layer, type LayerSnapshot, type PixelLayer, type PixelLayerSnapshot } from '../types.js';
import { allocateLayerCanvas } from './document-transform.js';

export function snapshotLayer(layer: PixelLayer): PixelLayerSnapshot;
export function snapshotLayer(layer: Layer): LayerSnapshot;
/** A layer as history keeps it: with its pixels as they are now. */
export function snapshotLayer(layer: Layer): LayerSnapshot {
  if (!isPixelLayer(layer)) return { ...layer };
  const { canvas, ...rest } = layer;
  return {
    ...rest, alphaLocked: layer.alphaLocked === true,
    imageData: canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height),
  };
}

/** The layer a snapshot is of, on a canvas of its own; a RangeError where there is no memory for that. */
export function layerFromSnapshot(snapshot: LayerSnapshot): Layer {
  if (snapshot.kind) return { ...snapshot };
  const { imageData, ...rest } = snapshot;
  const canvas = allocateLayerCanvas(imageData.width, imageData.height);
  canvas.getContext('2d')!.putImageData(imageData, 0, 0);
  return { ...rest, blendMode: snapshot.blendMode ?? 'normal', alphaLocked: snapshot.alphaLocked === true, canvas };
}
