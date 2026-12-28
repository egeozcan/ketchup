// A gradient at work on a layer or a mask: how it lies there by now, step by
// step, and the pixels that this gives, always made of those there were before.
// (docs/plans/2026-12-27-smudge-liquify-gradients-filters-plan.md, §4)

import { Gradient, layGradient, type GradientLine } from '../engine/gradient.js';
import type { Mask } from '../engine/mask.js';
import type { PatchStep } from '../types.js';
import { OpenSteps, type OpenChange, type OpenPart, type OpenWork } from '../components/open-work.js';
import { colourStops, sameGradient, stopsAlong, uses, type GradientPaint, type GradientSettings } from '../utils/gradients.js';
import { diffBounds, intersectRect, type PixelRect } from '../utils/image-diff.js';

/** A gradient on the page: all that its pixels depend on, besides those that were there. */
export interface LaidGradient extends GradientSettings {
  readonly line: GradientLine;
  /** The drawing's two colours as it was laid, for the stops that go by them. */
  readonly paint: GradientPaint;
}

/** What is said while there is none on the page. */
export const ASKS_FOR_DRAG = 'Drag to lay a gradient';

/** Shorter than that it is none, in document pixels. */
export const MIN_LENGTH = 2;

/** It is worked out in tiles of this size: each is a part of the step it will be. */
const TILE = 512;

/** What it is laid on. It stays the same for as long as the work is open, as any change to it is a step, which ends that. */
export interface GradientTarget {
  width: number;
  height: number;
  /** Gives what is there of a part of the document. */
  read(x: number, y: number, w: number, h: number): ImageData;
  /** What limits where anything changes; null for nowhere. */
  selection: Mask | null;
  alphaLocked: boolean;
  /** Its colours are greys there, by how bright they are. */
  isMask: boolean;
}

export const lengthOf = ({ from, to }: GradientLine): number => Math.hypot(to.x - from.x, to.y - from.y);

const sameLine = (a: GradientLine, b: GradientLine) => a.from.x === b.from.x && a.from.y === b.from.y && a.to.x === b.to.x && a.to.y === b.to.y;

/** Whether both have the very same pixels. (One of the drawing's colours that no stop goes by doesn't matter.) */
export const sameLaid = (a: LaidGradient, b: LaidGradient): boolean => (
  a === b || (sameLine(a.line, b.line) && sameGradient(a, b)
    && (['stroke', 'fill'] as const).every(colour => a.paint[colour] === b.paint[colour] || !uses(a.stops, colour))));

/** What the engine takes for it. */
export const gradientOf = ({ kind, line, opacity, paint, ...settings }: LaidGradient, isMask: boolean): Gradient => (
  new Gradient(kind, line, colourStops(stopsAlong(settings), paint, isMask), opacity));

/** The pixels of a tile, or as much of one as is selected, before and with the gradient. */
interface LaidTile {
  before: ImageData;
  after: ImageData;
}
type Tiles = ReadonlyMap<PixelRect, LaidTile>;

export class GradientWork implements OpenWork {
  readonly tool = 'gradient';
  newest: PatchStep | null = null;
  /** What shows in place of what is laid for as long as something is held: the pointer, or a control that sets it. */
  held: LaidGradient | null = null;
  /** Where it can change anything, tile by tile. */
  private readonly _rects: readonly PixelRect[];
  private readonly _before = new Map<PixelRect, ImageData>();
  /** (A state is a few hundred bytes.) */
  private readonly _steps = new OpenSteps<LaidGradient | null>(null, () => 0);
  /** The tiles whose pixels are others by now, as they are on the layer. */
  private _laid: Tiles = new Map();
  /** Those there were as it was called off. */
  private _calledOff: Tiles = new Map();

  constructor(private _of: GradientTarget) {
    const { width, height, selection } = _of, rects: PixelRect[] = [];
    for (let y = 0; y < height; y += TILE) {
      for (let x = 0; x < width; x += TILE) {
        const tile = { x, y, w: Math.min(TILE, width - x), h: Math.min(TILE, height - y) };
        const rect = selection ? selection.bounds && intersectRect(tile, selection.bounds) : tile;
        if (rect && (!selection || selection.touches(rect))) rects.push(rect);
      }
    }
    this._rects = rects;
  }

  /** How it lies on the layer; null while there is none. */
  get now(): LaidGradient | null { return this._steps.now; }

  get hint(): string { return !this.now ? ASKS_FOR_DRAG : this._laid.size ? 'Drag again to replace it, Done to keep it' : 'Drag again to replace it'; }

  /** Whether there was nothing at all wherever it is laid. */
  get wasEmpty(): boolean {
    const { selection } = this._of;
    return [...this._before].every(([{ x, y, w, h }, { data }]) => {
      const selected = selection?.read(x, y, w, h);
      for (let i = 0; i < w * h; i++) if (data[i * 4 + 3] && (!selected || selected[i])) return false;
      return true;
    });
  }

  /** How it shows. */
  get shown(): LaidGradient | null { return this.held ?? this.now; }

  /** How many pixels it is worked out for. */
  get size(): number { return this._rects.reduce((n, { w, h }) => n + w * h, 0); }

  /** Lays it so, in place of how it was; null where it lies like that. */
  lay(to: LaidGradient): OpenChange | null {
    const { now } = this;
    return now && sameLaid(now, to) ? null : this._change(this._tilesOf(to), () => this._steps.push(to));
  }

  // --- What has been done ---

  get state(): number { return this._steps.id; }
  get canUndo(): boolean { return this._steps.last !== undefined; }
  get canRedo(): boolean { return this._steps.next !== undefined; }

  pixels(): number { return this.size; }

  undo(): OpenChange {
    const { last } = this._steps;
    return this._change(last ? this._tilesOf(last) : new Map(), () => this._steps.back());
  }

  redo(): OpenChange { return this._change(this._tilesOf(this._steps.next!), () => this._steps.forth()); }

  cancel(): OpenChange {
    const calledOff = this._laid;
    return this._change(new Map(), () => { this._calledOff = calledOff; });
  }

  resume(): OpenChange {
    return this._change(this._calledOff, () => { this._calledOff = new Map(); });
  }

  /** What was there before, on a canvas that has what is laid. */
  putBefore(ctx: CanvasRenderingContext2D) {
    for (const [{ x, y }, { before }] of this._laid) ctx.putImageData(before, x, y);
  }

  private _tilesOf(to: LaidGradient): Tiles {
    const gradient = gradientOf(to, this._of.isMask), tiles = new Map<PixelRect, LaidTile>();
    for (const rect of this._rects) {
      const { x, y, w, h } = rect;
      let before = this._before.get(rect);
      if (!before) this._before.set(rect, before = this._of.read(x, y, w, h));
      const after = layGradient(before, x, y, gradient, this._of), now = this._laid.get(rect);
      if (!diffBounds(before, after)) continue;
      // One that comes out as it was is the same one, by which a save knows that it has it.
      tiles.set(rect, now && !diffBounds(now.after, after) ? now : { before, after });
    }
    return tiles;
  }

  private _change(tiles: Tiles, done: () => void): OpenChange {
    const parts: OpenPart[] = [];
    for (const at of this._rects) {
      const was = this._laid.get(at), is = tiles.get(at), { x, y } = at;
      if (was === is) continue;
      const before = was?.after ?? is!.before, after = is?.after ?? was!.before, rect = diffBounds(before, after);
      if (rect) parts.push({ x, y, before, after, rect: { ...rect, x: x + rect.x, y: y + rect.y } });
    }
    return {
      parts,
      patches: this._rects.flatMap(at => {
        const tile = tiles.get(at);
        return tile ? [{ x: at.x, y: at.y, ...tile }] : [];
      }),
      done: () => {
        this._laid = tiles;
        this.held = null;
        done();
      },
    };
  }
}
