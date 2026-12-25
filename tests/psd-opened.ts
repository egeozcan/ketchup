import { readPsd, type PsdPlan, type PsdResult } from '../src/engine/psd/index.ts';
import type { Mask } from '../src/engine/mask.ts';
import { isPixelLayer, type Layer, type LayerMask } from '../src/types.ts';
import { HeldBlobs, type ProjectContents } from '../src/utils/project-contents.ts';
import { deserializeLayers } from '../src/utils/storage-serialization.ts';
import { psdFile, type PsdSpec } from './psd-writer.ts';
import { textOf } from './stack-text.ts';

/** A project that came of a PSD, with its layers as they are once it is open. */
export class Opened {
  constructor(readonly plan: PsdPlan, readonly result: PsdResult, readonly layers: readonly Layer[]) {}

  get width(): number { return this.result.contents.state.canvasWidth; }
  get height(): number { return this.result.contents.state.canvasHeight; }
  get looks(): string[] { return this.result.notes.looks; }
  get becomes(): string[] { return this.result.notes.becomes; }
  get also(): string[] { return this.result.notes.also; }
  /** Its layers and how they stand, by their names. */
  get stack(): string { return textOf(this.layers, 'name'); }

  layer(name: string): Layer {
    const found = this.layers.filter(layer => layer.name === name);
    if (found.length !== 1) throw new Error(`${found.length} layers are called ${name}`);
    return found[0];
  }

  /** All pixels of a layer. */
  pixels(name: string): Uint8ClampedArray {
    const layer = this.layer(name);
    if (!isPixelLayer(layer)) throw new Error(`${name} has no pixels`);
    return layer.canvas.getContext('2d')!.getImageData(0, 0, this.width, this.height).data;
  }

  pixel(name: string, x: number, y: number): number[] {
    return [...this.pixels(name).slice((y * this.width + x) * 4, (y * this.width + x + 1) * 4)];
  }

  layerMask(name: string): LayerMask {
    const { mask } = this.layer(name);
    if (!mask) throw new Error(`${name} has no mask`);
    return mask;
  }

  mask(name: string): Mask {
    return this.layerMask(name).mask;
  }

  /** A pixel of the picture that the layers make on white. */
  shown(x: number, y: number): number[] {
    const { data, width } = this.result.picture!;
    return [...data.slice((y * width + x) * 4, (y * width + x) * 4 + 3)];
  }
}

export async function layersOf({ state, blobs }: ProjectContents): Promise<readonly Layer[]> {
  const held = new HeldBlobs();
  for (const [ref, blob] of blobs) held.blobs.set(ref, blob);
  return (await deserializeLayers(state.layers, state.canvasWidth, state.canvasHeight, held, { strict: true })).layers;
}

export const planOf = async (spec: PsdSpec): Promise<PsdPlan> => readPsd(await psdFile(spec), { name: 'Test' });

/** With its layers. */
export async function opened(spec: PsdSpec | Blob, options: { scale?: number } = {}): Promise<Opened> {
  const plan = spec instanceof Blob ? await readPsd(spec, { name: 'Test' }) : await planOf(spec), result = await plan.layers(options);
  return new Opened(plan, result, await layersOf(result.contents));
}

/** As its own picture. */
export async function openedFlat(spec: PsdSpec | Blob): Promise<Opened> {
  const plan = spec instanceof Blob ? await readPsd(spec, { name: 'Test' }) : await planOf(spec), result = await plan.flat();
  return new Opened(plan, result, await layersOf(result.contents));
}
