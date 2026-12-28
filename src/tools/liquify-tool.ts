// Liquify at work on a layer or a mask: how it has been bent so far, press by
// press, and the pixels that this gives, always made of those there were before.
// (docs/plans/2026-12-27-smudge-liquify-gradients-filters-plan.md, §3)

import { Bend, BendField, bentPixels, fieldBytes, fieldChanges, PIXEL_TILE, type BendBrush, type BendPoint } from '../engine/liquify.js';
import type { Mask } from '../engine/mask.js';
import { limitPixels } from '../engine/mask-limit.js';
import type { PatchStep } from '../types.js';
import { OpenSteps, type OpenChange, type OpenPart, type OpenWork } from '../components/open-work.js';
import { cropImageData, diffBounds, intersectRect, unionRect, type PixelRect } from '../utils/image-diff.js';

/** What is bent. It stays the same for as long as the work is open, as any change to it is a step, which ends that. */
export interface LiquifyTarget {
  width: number;
  height: number;
  /** Gives what is there of a part of the document. */
  read(x: number, y: number, w: number, h: number): ImageData;
  /** What limits where anything changes; null for nowhere. */
  selection: Mask | null;
  /** Its outline stays, and only the colours are bent. */
  alphaLocked: boolean;
}

/** Pixels of tiles by their number, row by row. */
type Tiles = ReadonlyMap<number, ImageData>;

/** One press, from which nothing is kept before it is let go of. */
interface Press {
  bend: Bend;
  tiles: Map<number, ImageData>;
  /** Where its pixels have been made. */
  box: PixelRect | null;
  /** The same since that was last asked. */
  fresh: PixelRect[];
}

const wordsOf = ({ data }: ImageData) => new Uint32Array(data.buffer, data.byteOffset, data.length / 4);
const copyOf = ({ data, width, height }: ImageData) => new ImageData(new Uint8ClampedArray(data), width, height);

/** `bent` in the outline of what was there before: its colour laid over that one's by its alpha, and of no pixel more or less. */
function keepOutline(bent: ImageData, before: ImageData) {
  const to = bent.data, from = before.data, words = wordsOf(bent), was = wordsOf(before);
  for (let i = 0, k = 0; i < words.length; i++, k += 4) {
    const alpha = to[k + 3];
    if (from[k + 3] === 0 || alpha === 0) words[i] = was[i];
    else if (words[i] !== was[i]) {
      for (let c = k; c < k + 3; c++) to[c] = (to[c] * alpha + from[c] * (255 - alpha)) / 255 + 0.5;
      to[k + 3] = from[k + 3];
    }
  }
}

export class LiquifyWork implements OpenWork {
  readonly tool = 'liquify';
  newest: PatchStep | null = null;
  private readonly _cols: number;
  /** What there was before anything was bent, of each tile that was needed. */
  private _originals = new Map<number, { image: ImageData; words: Uint32Array }>();
  private _steps: OpenSteps<BendField>;
  /** The tiles whose pixels are others by now, as they are on the layer. */
  private _bent: Tiles = new Map();
  /** Those there were as it was called off. */
  private _calledOff: Tiles = new Map();
  private _press: Press | null = null;

  constructor(private _of: LiquifyTarget) {
    this._cols = Math.ceil(_of.width / PIXEL_TILE);
    this._steps = new OpenSteps(BendField.none(_of.width, _of.height), fieldBytes);
  }

  get hint(): string { return this._steps.now.isFlat ? 'Liquify: nothing is bent now' : 'Liquify: Done keeps it as one step'; }

  // --- A press ---

  get isPressed(): boolean { return this._press !== null; }

  /** Whether the press goes on while the pointer rests, as time does the bending. */
  get goesByTime(): boolean { return this._press?.bend.goesByTime === true; }

  /** Where the press has bent anything so far. */
  get box(): PixelRect | null { return this._press?.box ?? null; }

  begin(brush: BendBrush, at: BendPoint) {
    this._press = { bend: new Bend(this._steps.now, brush, at), tiles: new Map(), box: null, fresh: [] };
  }

  moveTo(point: BendPoint) { this._press?.bend.moveTo(point); }

  pass(ms: number) { this._press?.bend.pass(ms); }

  /** Bends for about `ms`, makes the pixels of that, and says whether anything is left to do. Throws where there is no memory for it. */
  lay(ms = Infinity): boolean {
    const press = this._press;
    if (!press) return false;
    const isLeft = press.bend.lay(ms), { field } = press.bend;
    for (const [index, part] of this._byTile(press.bend.takeTouched())) {
      let tile = press.tiles.get(index);
      if (!tile) press.tiles.set(index, tile = copyOf(this._now(index)));
      this._make(field, index, part, tile);
      press.box = press.box ? unionRect(press.box, part) : part;
      press.fresh.push(part);
    }
    return isLeft;
  }

  /** What hasn't been done yet of the press won't be. */
  dropWaiting() { this._press?.bend.dropWaiting(); }

  /** Where the pixels of the press are others since this was last asked. */
  takeFresh(): PixelRect[] {
    const fresh = this._press?.fresh ?? [];
    if (this._press) this._press.fresh = [];
    return fresh;
  }

  /** Puts these parts on a canvas of the document's size, as they are now, as far as they are bent. */
  put(ctx: CanvasRenderingContext2D, parts: readonly PixelRect[]) {
    for (const [index, part] of this._byTile(parts)) {
      const image = this._press?.tiles.get(index) ?? this._bent.get(index), { x, y } = this._rect(index);
      if (image) ctx.putImageData(image, x, y, part.x - x, part.y - y, part.w, part.h);
    }
  }

  /** The press is taken back. */
  drop() { this._press = null; }

  /** What the press has come to; null if that is nothing. Either way it is over once that is `done`, or dropped. */
  release(): OpenChange | null {
    const press = this._press!;
    this.lay();
    const field = press.bend.finish(), change = this._change(this._with(press.tiles), () => {
      this._steps.push(field);
      this._press = null;
    });
    return change.parts.length ? change : null;
  }

  /** Why nothing came of the press that is still there: it did nothing yet, there is nothing to be bent where it went, or only what isn't selected. */
  get missed(): 'nothing' | 'unselected' | null {
    const press = this._press, { selection } = this._of;
    if (!press?.bend.hasWorked) return null;
    const { field } = press.bend, isBent = selection && fieldChanges(this._steps.now, field).some(rect => (
      this._byTile([rect], null).some(([index, part]) => {
        const { x, y } = this._rect(index), was = cropImageData(this._original(index).image, { ...part, x: part.x - x, y: part.y - y });
        return diffBounds(was, this._made(field, index, part, was)) !== null;
      })));
    return isBent ? 'unselected' : 'nothing';
  }

  // --- What has been done ---

  get state(): number { return this._steps.id; }
  get canUndo(): boolean { return this._steps.last !== undefined; }
  get canRedo(): boolean { return this._steps.next !== undefined; }

  pixels(way: 'undo' | 'redo'): number {
    const to = way === 'undo' ? this._steps.last : this._steps.next;
    return to ? fieldChanges(this._steps.now, to).reduce((n, { w, h }) => n + w * h, 0) : 0;
  }

  undo(): OpenChange { return this._goTo(this._steps.last!, () => this._steps.back()); }
  redo(): OpenChange { return this._goTo(this._steps.next!, () => this._steps.forth()); }

  reset(): OpenChange | null {
    const { width, height } = this._of;
    return this._steps.now.isFlat ? null : this._change(new Map(), () => this._steps.push(BendField.none(width, height)));
  }

  cancel(): OpenChange {
    const calledOff = this._bent;
    return this._change(new Map(), () => { this._calledOff = calledOff; });
  }

  resume(): OpenChange {
    return this._change(this._calledOff, () => { this._calledOff = new Map(); });
  }

  /** Makes the pixels anew where another state has others. */
  private _goTo(field: BendField, done: () => void): OpenChange {
    const tiles = new Map<number, ImageData>();
    if (field.isFlat) return this._change(tiles, done);
    for (const [index, part] of this._byTile(fieldChanges(this._steps.now, field))) {
      const tile = copyOf(this._now(index));
      this._make(field, index, part, tile);
      tiles.set(index, tile);
    }
    return this._change(this._with(tiles), done);
  }

  /** What is bent with these tiles in place of what there is: those in which nothing changes are the same ones, and what is as it was before all that is none. */
  private _with(tiles: Tiles): Tiles {
    const bent = new Map(this._bent);
    for (const [index, tile] of tiles) {
      const now = this._bent.get(index);
      if (!diffBounds(this._original(index).image, tile)) bent.delete(index);
      else if (!now || diffBounds(now, tile)) bent.set(index, tile);
    }
    return bent;
  }

  private _change(bent: Tiles, done: () => void): OpenChange {
    const parts: OpenPart[] = [];
    for (const index of new Set([...this._bent.keys(), ...bent.keys()])) {
      const before = this._now(index), after = bent.get(index) ?? this._original(index).image, { x, y } = this._rect(index);
      const rect = before === after ? null : diffBounds(before, after);
      if (rect) parts.push({ x, y, before, after, rect: { ...rect, x: x + rect.x, y: y + rect.y } });
    }
    return {
      parts,
      patches: [...bent.keys()].sort((a, b) => a - b).map(index => {
        const { x, y } = this._rect(index);
        return { x, y, before: this._original(index).image, after: bent.get(index)! };
      }),
      done: () => {
        this._bent = bent;
        done();
      },
    };
  }

  // --- Tiles ---

  private _rect(index: number): PixelRect {
    const x = index % this._cols * PIXEL_TILE, y = Math.floor(index / this._cols) * PIXEL_TILE;
    return { x, y, w: Math.min(PIXEL_TILE, this._of.width - x), h: Math.min(PIXEL_TILE, this._of.height - y) };
  }

  /** Read as it is first needed, by when nothing of it has been bent yet: whatever is asks for it before. */
  private _original(index: number): { image: ImageData; words: Uint32Array } {
    let tile = this._originals.get(index);
    if (!tile) {
      const { x, y, w, h } = this._rect(index), image = this._of.read(x, y, w, h);
      this._originals.set(index, tile = { image, words: wordsOf(image) });
    }
    return tile;
  }

  /** What is on the layer, but for the press under way. */
  private _now(index: number): ImageData { return this._bent.get(index) ?? this._original(index).image; }

  /** Boxes cut into one for each tile that they reach into, as far as anything may change there. */
  private _byTile(rects: readonly PixelRect[], within = this._of.selection): [index: number, part: PixelRect][] {
    const parts = new Map<number, PixelRect>();
    for (const rect of rects) {
      const box = within ? within.bounds && intersectRect(rect, within.bounds) : rect;
      if (!box) continue;
      for (let row = Math.floor(box.y / PIXEL_TILE); row * PIXEL_TILE < box.y + box.h; row++) {
        for (let col = Math.floor(box.x / PIXEL_TILE); col * PIXEL_TILE < box.x + box.w; col++) {
          const index = row * this._cols + col, part = intersectRect(box, this._rect(index)), there = parts.get(index);
          if (part) parts.set(index, there ? unionRect(there, part) : part);
        }
      }
    }
    return [...parts];
  }

  /** What a field makes of a part of a tile, in which there `was` something, with nothing to limit it but the layer's outline. */
  private _made(field: BendField, index: number, part: PixelRect, was: ImageData): ImageData {
    const bent = bentPixels(field, { words: (col, row) => this._original(row * this._cols + col).words }, part);
    if (this._of.alphaLocked) keepOutline(bent, was);
    return bent;
  }

  /** Makes that on the tile. */
  private _make(field: BendField, index: number, part: PixelRect, tile: ImageData) {
    const { x, y } = this._rect(index), left = part.x - x, top = part.y - y, { selection } = this._of;
    const was = cropImageData(this._original(index).image, { ...part, x: left, y: top }), bent = this._made(field, index, part, was);
    if (selection) for (const _ of limitPixels(was, bent, part.x, part.y, selection));
    const from = wordsOf(bent), to = wordsOf(tile);
    for (let row = 0; row < part.h; row++) to.set(from.subarray(row * part.w, (row + 1) * part.w), (top + row) * tile.width + left);
  }
}
