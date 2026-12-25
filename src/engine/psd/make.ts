// Makes the layers of a PSD: what a project stores of each, one after the
// other, and small ones by which the drawing can be looked at at once.

import type { BlobRef, SerializedLayer } from '../../storage/types.js';
import type { Layer } from '../../types.js';
import { freeCanvas, imageDataToBlob, makeLayerCanvas } from '../../utils/canvas-helpers.js';
import { HeldBlobs } from '../../utils/project-contents.js';
import type { Slices } from '../../utils/slices.js';
import { serializeLayerMask, serializeLayerMeta } from '../../utils/storage-serialization.js';
import type { BlendMode } from '../types.js';
import type { FileColours } from './colour.js';
import { paintsOnNothing, pictureOf } from './compare.js';
import type { PlannedLayer } from './layers.js';
import { bytesOf, makeMask } from './masks.js';
import type { Notes } from './notes.js';
import type { Grid, Page } from './page.js';
import { pixelsOf } from './pixels.js';
import type { PsdStructure } from './read.js';

/** A layer and the group it is in. */
export interface ListedLayer {
  layer: PlannedLayer;
  parent?: string;
}

/** The layers as a project lists them: what is in a group, and then that. */
export const listOf = (layers: readonly PlannedLayer[], parent?: string): ListedLayer[] => (
  layers.flatMap(layer => [...listOf(layer.children, layer.id), { layer, ...(parent === undefined ? {} : { parent }) }]));

/** What a project says of a layer, with this canvas if it has pixels. */
export function layerOf({ layer: planned, parent }: ListedLayer, canvas: HTMLCanvasElement): Layer {
  const { id, noted: { name }, visible, opacity, kind, blendMode, alphaLocked, closed, clipped, adjustment } = planned;
  const common = { id, name, visible, opacity, ...(parent === undefined ? {} : { parent }), ...(clipped ? { clipped } : {}) };
  if (kind === 'group') return { ...common, kind, blendMode, ...(closed ? { closed } : {}) };
  // Only a group is passed through.
  const own = { ...common, blendMode: blendMode as BlendMode };
  return kind === 'adjustment' ? { ...own, kind, adjustment: adjustment! } : { ...own, alphaLocked, canvas };
}

/** What has been made of the layers; `free` its canvases. */
export class MadeLayers {
  readonly records: SerializedLayer[] = [];
  readonly blobs = new HeldBlobs();
  /** The same, of only the pixels of the grid. */
  private _small: Layer[] = [];
  private _empty: HTMLCanvasElement;
  private _blankPage: Promise<BlobRef> | null = null;

  constructor(private _structure: PsdStructure, private _colours: FileColours, private _page: Page, private _grid: Grid, private _notes: Notes) {
    this._empty = makeLayerCanvas(_grid.width, _grid.height);
  }

  /** Makes all, or says that their masks take more than `room`, which only shows as they are made. */
  async make(list: readonly ListedLayer[], room: number, slices: Slices): Promise<boolean> {
    slices.progress(0, list.length);
    for (const [i, listed] of list.entries()) {
      const { layer: { kind, content, mask, noted } } = listed;
      const pixels = kind === 'pixels' ? await this._pixels(content, slices) : null;
      const small = layerOf(listed, pixels?.canvas ?? this._empty), record = { ...serializeLayerMeta(small), ...pixels?.record } as SerializedLayer;
      let isWhole = pixels?.isWhole !== false;
      if (mask) {
        const made = await makeMask(mask, this._page, this._grid, this._structure, slices);
        room -= bytesOf(made.mask.mask);
        if (room < 0) return false;
        isWhole &&= made.isWhole;
        record.mask = await serializeLayerMask(made.mask, this.blobs);
        small.mask = made.small;
      }
      if (!isWhole) this._notes.add('damaged', noted);
      this.records.push(record);
      this._small.push(small);
      slices.progress(i + 1, list.length);
      await slices.pause();
    }
    return true;
  }

  private async _pixels(content: PlannedLayer['content'], slices: Slices): Promise<{ record: Pick<SerializedLayer, 'imageBlobRef' | 'patches'>; canvas?: HTMLCanvasElement; isWhole: boolean }> {
    const { _page: page, blobs } = this, small = this._grid.image();
    const pixels = content && await pixelsOf(content, page, this._structure, this._colours, this._grid, small, slices);
    if (!pixels) return { record: { imageBlobRef: await this._blank() }, isWhole: true };
    const { place: { x, y, w, h }, image, isWhole } = pixels, blobRef = await blobs.put(await imageDataToBlob(image, { quickly: true }));
    const canvas = makeLayerCanvas(small.width, small.height);
    canvas.getContext('2d')!.putImageData(small, 0, 0);
    // One with little on it is a blank page and that.
    const record = w === page.width && h === page.height ? { imageBlobRef: blobRef }
      : { imageBlobRef: await this._blank(), patches: [{ x, y, width: w, height: h, blobRef }] };
    return { record, canvas, isWhole };
  }

  /** A page with nothing on it, which all layers share. */
  private _blank(): Promise<BlobRef> {
    const { width, height } = this._page;
    return this._blankPage ??= imageDataToBlob(new ImageData(width, height)).then(blob => this.blobs.put(blob));
  }

  /** What they make, by the pixels of the grid. */
  picture(slices: Slices): Promise<ImageData> {
    return pictureOf(this._small, this._grid.width, this._grid.height, slices);
  }

  /** Whether one paints where nothing is below it. */
  paintsOnNothing(id: string, slices: Slices): Promise<boolean> {
    return paintsOnNothing(this._small, id, this._grid.width, this._grid.height, slices);
  }

  free() {
    for (const canvas of new Set([this._empty, ...this._small.flatMap(layer => (layer.kind ? [] : [layer.canvas]))])) freeCanvas(canvas);
  }
}
