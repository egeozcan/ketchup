// "Pick from the drawing": the next press on the canvas takes a colour,
// whatever tool is in use and whatever is under way, and all of that stays as
// it is.

import type { Point } from '../types.js';
import { colourName } from '../utils/colour.js';
import { toDocument, toView } from '../utils/view.js';
import { LOUPE_HEIGHT, LOUPE_SIZE, loupeBeside } from './loupe.js';
import type { SymmetryView } from './symmetry-overlay.js';

/** What a colour is for: lines, fills with one tap and text, what shapes enclose and a brush varies towards, the chosen stop of the gradient, or one of a gradient map. */
export type ColourUse = 'stroke' | 'fill' | 'stop' | 'map';

/** Is told once how picking a colour has ended: by that colour, or by null as it was called off. */
export type PickEnded = (colour: string | null) => void;

export interface ColourPickHost {
  view(): SymmetryView;
  /** The colour there is at a point of the document; null where there is none. */
  colourAt(p: Point): string | null;
  /** Has the loupe show the document round `p`, with its corner at `at` in the view; null takes it away. */
  show(loupe: { p: Point; at: Point } | null): void;
  /** Brings a point of the document into the middle of the view. */
  centreOn(p: Point): void;
  /** The colour that was asked for. */
  taken(of: ColourUse, colour: string): void;
  /** Something for screen readers. */
  tell(text: string): void;
  /** It waits for a colour now, or no longer. */
  changed(): void;
}

/** So long the loupe rests until its colour is told, in ms. */
const RESTS_MS = 500;

const within = (n: number, least: number, most: number): number => Math.max(least, Math.min(most, n));

export class ColourPick {
  private _of: ColourUse | null = null;
  /** The pointer whose press is the pick's. */
  private _pointer: number | null = null;
  /** Where the loupe is: beside a pointer in the view, or on a pixel of the document that arrow keys have gone to. */
  private _at: { pointer: Point } | { pixel: Point } | null = null;
  private _timer: ReturnType<typeof setTimeout> | undefined;
  /** The last try was where there is no colour, so it goes on waiting. */
  private _missed = false;

  constructor(private _host: ColourPickHost) {}

  /** What it is to be the colour of; null while nothing is picked. */
  get of(): ColourUse | null { return this._of; }

  get on(): boolean { return this._of !== null; }

  get missed(): boolean { return this.on && this._missed; }

  start(of: ColourUse, ended: PickEnded | null = null) {
    this._end(null);
    this._forget();
    this._of = of;
    this._ended = ended;
    this._missed = false;
    this._host.changed();
  }

  /** Returns whether there was anything to call off. */
  callOff(): boolean {
    if (!this.on) return false;
    // (A press that is still down goes on being this one's, so that it means nothing else.)
    this._of = null;
    this._forget();
    this._host.changed();
    this._end(null);
    return true;
  }

  private _ended: PickEnded | null = null;

  private _end(colour: string | null) {
    const ended = this._ended;
    this._ended = null;
    ended?.(colour);
  }

  private _forget() {
    clearTimeout(this._timer);
    this._at = null;
    this._host.show(null);
  }

  // ── By pointer, whose places are in the view ──────────────

  press(id: number, at: Point) {
    this._pointer = id;
    this._move(at);
  }

  /** Whether the press of this pointer is the pick's. */
  has(id: number): boolean { return id === this._pointer; }

  /** One that is down, or only over the canvas, which a finger can't be. */
  move(id: number, at: Point, touch: boolean) {
    if (this.on && (this._pointer === null ? !touch : this.has(id))) this._move(at);
  }

  private _move(pointer: Point) {
    clearTimeout(this._timer);
    this._at = { pointer };
    this.update();
  }

  /** Takes the colour where the pointer is let go of, if there is any. Returns whether the press was the pick's. (A finger is nowhere then.) */
  release(id: number, at: Point, touch: boolean): boolean {
    if (!this.has(id)) return false;
    this._pointer = null;
    const { width, height } = this._host.view(), isIn = at.x >= 0 && at.y >= 0 && at.x <= width && at.y <= height;
    if (this.on && isIn) this._take({ pointer: at });
    if (this.on && touch) this._forget();
    return true;
  }

  /** The press has become a pinch, or was taken away: it means nothing. */
  letGo() {
    this._pointer = null;
    if (this.on) this._forget();
  }

  /** The pointer has left the canvas. */
  leave() {
    if (this._at && 'pointer' in this._at) this._forget();
  }

  // ── By key ────────────────────────────────────────────────

  /** Goes on by this on the page, from where the loupe is, or from the middle of the view. */
  nudge(by: Point) {
    const view = this._host.view(), { width, height, docWidth, docHeight } = view;
    const from = this._at ? this._pointOf(this._at) : toDocument(view, { x: width / 2, y: height / 2 });
    const pixel = { x: within(Math.floor(from.x) + by.x, 0, docWidth - 1), y: within(Math.floor(from.y) + by.y, 0, docHeight - 1) };
    this._at = { pixel };
    const p = this._pointOf(this._at), seen = toView(view, p);
    if (seen.x < 0 || seen.y < 0 || seen.x > width || seen.y > height) this._host.centreOn(p);
    this.update();
    clearTimeout(this._timer);
    this._timer = setTimeout(() => {
      const colour = this._host.colourAt(p);
      this._host.tell(colour ? `${colourName(colour)}, ${colour}` : 'No colour here');
    }, RESTS_MS);
  }

  /** Takes the colour that the loupe shows. */
  confirm() {
    if (this._at) this._take(this._at);
  }

  // ──────────────────────────────────────────────────────────

  private _pointOf(at: NonNullable<ColourPick['_at']>): Point {
    return 'pixel' in at ? { x: at.pixel.x + 0.5, y: at.pixel.y + 0.5 } : toDocument(this._host.view(), at.pointer);
  }

  private _take(at: NonNullable<ColourPick['_at']>) {
    const of = this._of!, colour = this._host.colourAt(this._pointOf(at));
    if (!colour) {
      this._missed = true;
      this._host.changed();
      return;
    }
    this._end(colour);
    this.callOff();
    this._host.taken(of, colour);
  }

  /** Shows the loupe where it is as the drawing and the view are now. */
  update() {
    if (!this._at) return;
    const view = this._host.view(), p = this._pointOf(this._at);
    if ('pointer' in this._at) {
      this._host.show({ p, at: loupeBeside(this._at.pointer, view.width) });
      return;
    }
    // With the pixel under its middle, but all of it in view.
    const { x, y } = toView(view, p);
    this._host.show({ p, at: {
      x: within(x - LOUPE_SIZE / 2, 1, view.width - LOUPE_SIZE - 1), y: within(y - LOUPE_SIZE / 2, 1, view.height - LOUPE_HEIGHT - 1),
    } });
  }
}
