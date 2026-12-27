import type { Point } from '../types.js';
import { isSquare, wrapAngle, type View } from './view.js';

/** What the turning keys and buttons go by, in degrees. */
const STEP = 15;
/** How near to upright or a quarter turn a gesture has to come for the page to lie there exactly. */
const CATCH = 5;
/** Nearer to the middle of the view, in CSS pixels, a hair's breadth would be a turn. */
const STILL = 24;

/**
 * How far two fingers have to go round each other before they turn the page,
 * along the circle through them: by pixels, as an angle alone would be too
 * little for fingers close together, and by degrees, as pixels alone would be
 * for those far apart. Whoever only pinches turns them a little as well.
 */
const MEANT = { pixels: 28, degrees: 10 };
/** For a page that already lies at an angle of its own. */
const MEANT_TURNED = { pixels: 10, degrees: 4 };

/** The next multiple of 15° to the right (1) or left (-1) of an angle. */
export function nextStep(angle: number, way: 1 | -1): number {
  // A page at 14.9999° is at 15°.
  return wrapAngle(way > 0 ? (Math.floor(angle / STEP + 1e-6) + 1) * STEP : (Math.ceil(angle / STEP - 1e-6) - 1) * STEP);
}

/** An angle that a gesture came to: one of the quarter turns where it is near. */
export function caught(angle: number): number {
  const quarter = Math.round(angle / 90) * 90;
  return wrapAngle(Math.abs(angle - quarter) <= CATCH ? quarter : angle);
}

const degreesOf = (from: Point, to: Point): number => Math.atan2(to.y - from.y, to.x - from.x) * 180 / Math.PI;

/** Two fingers that may turn the view, from the angle that it has as they come down. */
export class FingerTurn {
  /** By how much they have gone round since, and where they were last. */
  private _turned = 0;
  private _last: number;
  /** The least distance that they had. */
  private _least: number;
  /** What they had turned when it was plain that it was meant, which isn't caught up with. */
  private _begunAt: number | null = null;

  constructor(p: Point, q: Point, private _from: Pick<View, 'angle'>) {
    this._last = degreesOf(p, q);
    this._least = Math.hypot(q.x - p.x, q.y - p.y);
  }

  /** The angle that the view has with the fingers here; null as long as they don't turn it. */
  to(p: Point, q: Point): number | null {
    const now = degreesOf(p, q);
    this._turned += wrapAngle(now - this._last);
    this._last = now;
    this._least = Math.min(this._least, Math.hypot(q.x - p.x, q.y - p.y));
    if (this._begunAt === null) {
      const { pixels, degrees } = isSquare(this._from) ? MEANT : MEANT_TURNED, by = Math.abs(this._turned);
      if (by < degrees || by * Math.PI / 180 * this._least / 2 < pixels) return null;
      this._begunAt = this._turned;
    }
    return caught(this._from.angle + this._turned - this._begunAt);
  }
}

/** A drag about the middle of the view, which turns it by the way that the pointer goes round. */
export class DragTurn {
  private _turned = 0;
  /** Null while it is too near to the middle, and until it was somewhere else. */
  private _last: number | null = null;

  constructor(private _middle: Point, start: Point, private _from: Pick<View, 'angle'>) {
    this.to(start);
  }

  /** The angle that the view has with the pointer here. */
  to(p: Point): number {
    const isNear = Math.hypot(p.x - this._middle.x, p.y - this._middle.y) < STILL, now = isNear ? null : degreesOf(this._middle, p);
    if (now !== null && this._last !== null) this._turned += wrapAngle(now - this._last);
    this._last = now;
    return this._turned === 0 ? this._from.angle : caught(this._from.angle + this._turned);
  }
}

/** An angle as people read it: whole, or in tenths where a whole one would be 0 or `exact` is asked for. */
export function degreesText(angle: number, exact = false): string {
  const tenths = Math.round(angle * 10) / 10, shown = exact || Math.abs(angle) < 0.5 ? tenths : Math.round(angle);
  // What is only just turned is still turned.
  return `${angle !== 0 && shown === 0 ? (angle < 0 ? '\u2212' : '') + '0.1' : String(shown).replace('-', '\u2212')}\u00b0`;
}

/** An angle that was typed, in tenths; null where it is none. */
export function typedAngle(text: string): number | null {
  const plain = text.replace(/\u00b0/g, '').replace('\u2212', '-').replace(',', '.').trim(), angle = Number(plain);
  return plain === '' || !Number.isFinite(angle) ? null : wrapAngle(Math.round(angle * 10) / 10);
}

/** What is said of how the page lies. */
export function viewText({ angle, mirrored }: Pick<View, 'angle' | 'mirrored'>): string {
  if (angle === 0) return mirrored ? 'View mirrored' : 'View upright';
  return `View ${mirrored ? 'mirrored and ' : ''}turned by ${degreesText(angle)}`;
}
