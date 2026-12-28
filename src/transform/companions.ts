// src/transform/companions.ts
//
// What goes along with a transform and isn't lifted for it: the masks linked to
// a layer whose pixels float and to its filters, and of a group everything in it. All of it goes
// by what is done to the transform's box, but from its own place, however far
// beyond that box it reaches.

import { maskBox, maskContent, sameMask, translateMask } from '../engine/layer-mask.js';
import { maskOfStrength, transformedMask } from '../engine/mask-transform.js';
import { drawInTiles } from '../engine/stack-renderer.js';
import type { LiveContent, LivePart } from '../engine/stack-source.js';
import type { Layer, LayerMask, PatchStep, PixelLayer } from '../types.js';
import { shifted } from '../utils/before-long-work.js';
import { allocateLayerCanvas } from '../utils/document-transform.js';
import { changedPixelPatch, intersectRect, unionRect, type PixelRect } from '../utils/image-diff.js';
import { goingWith, oneStep, prepareMove, type Going, type Prepared } from '../utils/move-layers.js';
import { boundsOf, boundsUnder } from './transform-math.js';
import type { TransformManager } from './transform-manager.js';
import type { Warp } from './warp.js';

/** A layer's mask that goes along. */
export class MaskCompanion {
  /** Where there is anything on it. */
  readonly box: PixelRect | null;
  private _page: PixelRect;
  /** In perspective, so much of it as goes along. */
  private _warp: { of: PixelRect; warp: Warp } | null = null;
  private _made: { key: string; mask: LayerMask } | null = null;

  constructor(readonly before: LayerMask, private _float: TransformManager) {
    this.box = maskBox(before);
    this._page = { x: 0, y: 0, w: before.mask.width, h: before.mask.height };
  }

  /** The mask as it goes along, for the picture; null while it is where it was, or where that doesn't show. */
  live(exact: boolean): LivePart | null {
    const { _float: float, box } = this;
    if (!box || !this.before.enabled || !float.hasChanged()) return null;
    const key = float.getStateKey(), offset = float.wholePixelMove();
    if (offset) return { key, region: [box, { ...box, x: box.x + offset.x, y: box.y + offset.y }], offset };
    if (!float.inPerspective) {
      const matrix = float.documentMatrix();
      return { key, region: [box, boundsUnder(matrix, box)], matrix };
    }
    const part = this._inPerspective();
    if (!part) return { key, region: [box], replaces: true };
    const { warp, corners } = part, budget = exact ? Infinity : warp.budget(float.dragging);
    const scale = exact ? 1 : warp.get(corners, this._page, budget)?.scale ?? 1;
    return {
      key: `${key}|${scale}`, region: [box, boundsOf(corners)], replaces: true,
      draw: ctx => warp.draw(ctx, corners, this._page, budget),
    };
  }

  /** The mask as committing the transform leaves it, the same one each time until that changes. */
  committed(): LayerMask {
    const key = this._float.getStateKey();
    if (this._made?.key !== key) this._made = { key, mask: this._make() };
    return this._made.mask;
  }

  dispose() {
    if (this._warp) this._float.dropWarp(this._warp.warp);
    this._warp = null;
  }

  private _make(): LayerMask {
    const { before, _float: float } = this;
    if (!this.box || !float.hasChanged()) return before;
    const move = float.wholePixelMove();
    const after = move ? translateMask(before, move.x, move.y) : float.inPerspective ? this._warped() : transformedMask(before, float.documentMatrix());
    return sameMask(before, after) ? before : after;
  }

  private _warped(): LayerMask {
    const part = this._inPerspective(), warped = part?.warp.get(part.corners, this._page, Infinity);
    if (!warped) return maskOfStrength(this.before, null, 0, 0);
    const { canvas, x, y } = warped;
    return maskOfStrength(this.before, canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height), x, y);
  }

  private _inPerspective() {
    const beyond = this._float.beyond(this.box!);
    if (!beyond) return null;
    const { rect, corners } = beyond, of = this._warp?.of;
    if (of?.x !== rect.x || of.y !== rect.y || of.w !== rect.w || of.h !== rect.h) {
      this.dispose();
      this._warp = { of: rect, warp: this._float.warp(maskContent(this.before, rect)!.image) };
    }
    return { warp: this._warp!.warp, corners };
  }
}

/** Those of the masks that go along with a float or a box, by their layers. */
export const maskCompanions = (masks: Going['masks'], float: TransformManager): ReadonlyMap<string, MaskCompanion> => (
  new Map(masks.map(({ id, mask }) => [id, new MaskCompanion(mask, float)])));

/** The masks that go along as committing the transform leaves them, by their layers. */
export const committedMasks = (companions: ReadonlyMap<string, MaskCompanion>): ReadonlyMap<string, LayerMask> => (
  new Map([...companions].map(([id, companion]) => [id, companion.committed()])));

/**
 * Everything in a group, or an empty layer's mask, under a transform whose box
 * has nothing in it itself. No layer is touched until it is committed: if the
 * page goes meanwhile only the transform is lost.
 */
export class Together {
  private _masks: ReadonlyMap<string, MaskCompanion>;

  constructor(
    /** What goes along, by the item that was chosen; layers may be other objects by the time it is committed. */
    private _id: string, private _isGroup: boolean, { masks }: Going,
    /** Where each layer has anything on it. */
    private _boxes: ReadonlyMap<string, PixelRect>, private _box: TransformManager,
  ) {
    this._masks = maskCompanions(masks, _box);
  }

  /** The group that is shown transformed, if that is what it is and it isn't where it was. */
  get group(): string | null { return this._isGroup && this._box.hasChanged() ? this._id : null; }

  live(exact: boolean): LiveContent | null {
    const { _box: float } = this;
    if (!float.hasChanged()) return null;
    const key = float.getStateKey(), offset = float.wholePixelMove(), matrix = float.documentMatrix();
    const parts = new Map<string, { pixels?: LivePart; mask?: LivePart }>();
    for (const [id, box] of this._boxes) {
      parts.set(id, { pixels: { key, region: [box, boundsUnder(matrix, box)], ...(offset ? { offset } : { matrix, box }) } });
    }
    for (const [id, companion] of this._masks) {
      const mask = companion.live(exact);
      if (mask) parts.set(id, { ...parts.get(id), mask });
    }
    return { of: ({ id }) => parts.get(id) ?? null, ...(this._isGroup ? { whole: { id: this._id, matrix } } : {}) };
  }

  /**
   * What committing it takes, one step for all; null if that changes nothing.
   * Throws a RangeError if there is no memory for all of it.
   */
  prepare(layers: readonly Layer[], holds: (layer: PixelLayer) => string): Prepared | null {
    if (!this._box.hasChanged()) return null;
    const going = goingWith(layers, this._id), move = this._box.wholePixelMove();
    // By whole pixels it is what the Move tool does, which takes much less to undo.
    if (move) return prepareMove(going, move, holds);
    const patches = this._patches(going.layers);
    const masks = going.masks.flatMap(layer => {
      const after = this._masks.get(layer.id)?.committed() ?? layer.mask;
      return after === layer.mask ? [] : [{ layer, before: layer.mask, after }];
    });
    const entry = oneStep(patches, masks.map(({ layer, before, after }) => ({ layerId: layer.id, before, after })));
    return entry && {
      entry,
      carryOut() {
        for (const { layerId, x, y, after } of patches) {
          going.layers.find(({ id }) => id === layerId)!.canvas.getContext('2d')!.putImageData(after, x, y);
        }
        for (const { layer, after } of masks) layer.mask = after;
      },
    };
  }

  /** How many pixels of a page this large committing it goes through, by `LongWork`'s measure. */
  pixels(page: PixelRect): number {
    const { _box: float } = this;
    if (!float.hasChanged()) return 0;
    // By whole pixels each layer is only drawn once.
    if (float.wholePixelMove()) return shifted(this._boxes.size * page.w * page.h);
    const matrix = float.documentMatrix(), masks = [...this._masks.values()].map(({ box }) => box).filter(box => box !== null);
    return [...this._boxes.values(), ...masks].reduce((n, box) => {
      const lands = intersectRect(boundsUnder(matrix, box), page), { w, h } = lands ? unionRect(box, lands) : box;
      return n + w * h;
    }, 0);
  }

  /** The masks that go along as committing it leaves them, by their layers. */
  committedMasks(): ReadonlyMap<string, LayerMask> { return committedMasks(this._masks); }

  dispose() {
    for (const companion of this._masks.values()) companion.dispose();
  }

  /** What changes on each layer: what it has on it is drawn by the matrix, as it was for the picture, on a canvas all of them share. */
  private _patches(layers: readonly PixelLayer[]): PatchStep[] {
    if (!this._boxes.size || !layers.length) return [];
    const { width, height } = layers[0].canvas, page = { x: 0, y: 0, w: width, h: height };
    const matrix = this._box.documentMatrix();
    const spare = allocateLayerCanvas(width, height), ctx = spare.getContext('2d')!;
    try {
      return layers.flatMap((layer): PatchStep[] => {
        const box = this._boxes.get(layer.id);
        if (!box) return [];
        const lands = intersectRect(boundsUnder(matrix, box), page), { x, y, w, h } = lands ? unionRect(box, lands) : box;
        const before = layer.canvas.getContext('2d')!.getImageData(x, y, w, h);
        ctx.clearRect(0, 0, width, height);
        if (lands) drawInTiles(ctx, { image: layer.canvas, x: 0, y: 0, matrix, box }, lands);
        const patch = changedPixelPatch(before, ctx.getImageData(x, y, w, h), x, y);
        return patch ? [{ type: 'patch', layerId: layer.id, ...patch }] : [];
      });
    } finally {
      spare.width = spare.height = 0;
    }
  }
}
