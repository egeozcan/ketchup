// What a stroke or a figure does that follows the guides: which line it is
// along or which plane it lies on, from the way the pointer goes.

import { chooseFamily, onLine, planeOf, quadBetween, type Guide, type Plane, type Quad } from '../engine/guides.js';
import type { Point, ToolType } from '../types.js';

/** So far a pointer has to go, in pixels of the screen, for its direction to be meant; and so near to a vanishing point the lines to it have no way of their own. */
const MEANT_PX = 8;
/** Nearer than this many degrees to the edge of a plane its name stays, or it would flicker. */
const EDGE = 3;
/** So long, in ms, a plane has to be the same for screen readers to be told of it. */
const SETTLED_MS = 500;

/** The tools whose work can follow the guides; Shift, as they begin, turns that round. */
export function followsGuides(tool: ToolType): boolean {
  return tool === 'pencil' || tool === 'eraser' || tool === 'smudge' || tool === 'line' || tool === 'rectangle' || tool === 'circle';
}

const distance = (p: Point, q: Point): number => Math.hypot(p.x - q.x, p.y - q.y);

/** A stroke of the brush that goes along one line, the one nearest to the way it sets out. */
export class GuidedStroke {
  private _way: Point | null = null;

  /** `scale`: pixels of the screen per pixel of the document. */
  constructor(private _guide: Guide, private _start: Point, private _scale: () => number) {}

  /** Whether it is along a line by now, and no dot. */
  get chosen(): boolean { return this._way !== null; }

  /** `sample` put on that line, or null as long as it isn't plain which one is meant: the brush waits where it was put down. */
  follow<T extends Point>(sample: T): T | null {
    const near = MEANT_PX / this._scale();
    if (!this._way && distance(sample, this._start) >= near) this._way = chooseFamily(this._guide, this._start, sample, near);
    return this._way && { ...sample, ...onLine(this._start, this._way, sample) };
  }
}

/** A line, a rectangle or an ellipse that is dragged along the guides. Its line or plane is chosen anew as the pointer moves. */
export class GuidedFigure {
  /** The last one that there was: where the pointer goes to where there is none, that stays. */
  private _quad: Quad | null = null;

  constructor(private _guide: Guide, private _start: Point, private _scale: () => number) {}

  lineTo(p: Point): Point {
    return onLine(this._start, chooseFamily(this._guide, this._start, p, MEANT_PX / this._scale()), p);
  }

  /** The plane that a drag to `p` is on; null while it is too short to say. */
  planeAt(p: Point): Plane | null {
    const near = MEANT_PX / this._scale();
    return distance(p, this._start) >= near ? planeOf(this._guide, this._start, p, near) : null;
  }

  /** The corners of the figure dragged to `p`. */
  quadTo(p: Point, page: { width: number; height: number }, equal: boolean): Quad {
    const plane = planeOf(this._guide, this._start, p, MEANT_PX / this._scale()), quad = plane && quadBetween(this._guide, plane, this._start, p, page, equal);
    if (quad) this._quad = quad;
    const dot = { ...this._start, w: 1 };
    return this._quad ?? [dot, dot, dot, dot];
  }
}

/** What the plane is called that a figure lies on, for as long as it is dragged. */
export class PlaneName {
  /** Null for none. */
  text: string | null = null;
  private _told: string | null = null;
  private _timer: ReturnType<typeof setTimeout> | undefined;

  /** `changed`: another name is to be seen. `say` has it told in place of the one that was told `before`, if any; null that there is none any more. */
  constructor(private _changed: () => void, private _say: (text: string | null, before: string | null) => void) {}

  show(plane: Plane | null) {
    if (!plane || (this.text !== null && plane.off < EDGE) || plane.name === this.text) return;
    this._set(plane.name);
  }

  end() {
    if (this.text !== null) this._set(null);
  }

  private _set(text: string | null) {
    clearTimeout(this._timer);
    this.text = text;
    if (text === null) this._tell(null);
    else this._timer = setTimeout(() => this._tell(text), SETTLED_MS);
    this._changed();
  }

  private _tell(text: string | null) {
    this._say(text, this._told);
    this._told = text;
  }
}
