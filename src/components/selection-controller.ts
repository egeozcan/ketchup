import type { Point, ToolType } from '../types.js';
import type { PixelRect } from '../utils/image-diff.js';
import { Mask } from '../engine/mask.js';
import {
  combine, ellipsePoints, fromAlpha, grow, rasterise, shrink, soften, translate, type PixelSource,
} from '../engine/mask-ops.js';
import { prepareOutline, type OutlineView } from '../engine/mask-outline.js';
import {
  drawPointerLabel, drawPolygonCorners, drawSelectionBox, drawSelectionEllipse, drawSelectionLine,
} from '../tools/select.js';
import { modeForKeys, type SelectMode, type SelectOptions, type SelectionShape } from '../tools/selection-options.js';
import { selectAlike } from '../tools/wand.js';
import {
  drawHandles, drawRotationHandle, getHandleCursor, gripsOf, hitTestHandle, hitTestRotationHandle, type Grip,
} from '../transform/transform-handles.js';
import {
  HANDLE_CONFIG_DESKTOP, HANDLE_CONFIG_TOUCH, clickSlop, type GrabKind, type TransformModifiers,
} from '../transform/transform-types.js';
import { WORKING, type EdgeCommand } from './selection-commands.js';
import { SelectionJobs } from './selection-jobs.js';
import { SELECT_CURSORS } from './selection-cursors.js';
import { applyView, toDocument, toView } from '../utils/view.js';

/** How long a message stays on the chip. */
const MESSAGE_MS = 5000;
/** Two presses closer than this in time and place are a double click. */
const DOUBLE_CLICK_MS = 500;
/** How near (CSS pixels) a press has to be to a polygon's first point to close it. */
const CLOSING_REACH = 8;
const CLOSING_REACH_TOUCH = 22;

const EMPTY_LAYER = 'This layer is empty';
const EMPTY_MASK = 'This mask shows nothing';
const NOTHING_LEFT = 'Nothing is selected any more';
const NO_MODIFIERS: TransformModifiers = { shift: false, ctrl: false, alt: false };

/** Where the document is in the view, in the view's CSS pixels. */
export interface SelectionView extends OutlineView {
  docWidth: number;
  docHeight: number;
}

/** Pixels to select by, which may change while a job reads them. */
export interface SelectionPixels {
  source: PixelSource;
  /** Changes with what `source` was made of. */
  key(): string;
}

export interface SelectionHost {
  tool(): ToolType;
  options(): SelectOptions;
  /** What a new shape does to the selection, unless keys held at its press say otherwise. */
  mode(): SelectMode;
  /** What is selected, as far as this editor shows it: null in Child Mode. */
  selection(): Mask | null;
  view(): SelectionView;
  /** The active layer, if it has pixels, and why it doesn't show, if it doesn't. */
  layer(): { id: string; hidden: string | null } | null;
  /** A layer's pixels, hidden or not, or with null those of all that is visible, as it looks together. Null if there is no such layer. */
  pixels(layerId: string | null): SelectionPixels | null;
  /** What is edited, a layer or its mask: another text for each. */
  edited(): string;
  /** Whether the selection's handles may show: nothing else is being worked on, and there is someone to press them. */
  editable(): boolean;
  /** Makes `mask` what is selected, as one step. */
  select(mask: Mask | null): void;
  /** Lifts the selected pixels and has `kind` of them dragged from a document point; false if there is nothing to lift. */
  lift(kind: GrabKind, from: Point, modifiers: TransformModifiers): boolean;
  /** What shows of the selection is different now: draw it again. */
  changed(): void;
  /** There is work for Undo to take back now, or none any more (`unfinished`). */
  workChanged(): void;
}

/** What a press will do once it is dragged. */
type Meaning = GrabKind | 'draw' | 'outline';

interface Press {
  meaning: Meaning;
  /** The shape in use when it began. */
  shape: SelectionShape;
  /** Where it began, and where it is now, in the view. */
  from: Point;
  at: Point;
  /** Where it began in the document: a wheel turned meanwhile moves the view, not that. */
  origin: Point;
  /** Where it has been in the document, for a lasso. */
  trail: Point[];
  touch: boolean;
  slop: number;
  /** When it began, in ms. */
  time: number;
  /** Held at the press; while it is dragged, those held now. */
  modifiers: TransformModifiers;
  /** What the keys held at the press make of the shape; null for what the mode says. */
  how: SelectMode | null;
  /** Whether Shift keeps the box square: not one held since before the press, if something is selected. */
  constrain: boolean;
  /** With the polygon and the wand a click does something wherever it is; */
  clicks: boolean;
  /** and if the press has only brought up the finger's handles, dragging it does nothing. */
  clickOnly: boolean;
  /** It is where the last corner was set, right after that: the second of a double click, if it is a click. */
  repeats: boolean;
  /** It has moved too far to be a click, and is a drag from then on, even if it comes back. */
  dragging: boolean;
}

/** A button beside a message, for as long as that shows. */
export interface Offer {
  /** What it is about, for screen readers. */
  of: string;
  label: string;
  run: () => void;
}

/** A polygon being set point by point. */
interface Polygon {
  /** Its corners so far, in the document. */
  points: Point[];
  /** What the keys held at the first press make of it; null for what the mode says. */
  how: SelectMode | null;
}

/** Where a drag along an axis goes: the longer way of the two. */
const alongAxis = ({ x, y }: Point): Point => (Math.abs(x) >= Math.abs(y) ? { x, y: 0 } : { x: 0, y });

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** The point nearest to `to` that lies in a multiple of 45° from `from`. */
function alongDiagonals(from: Point, to: Point): Point {
  const dx = to.x - from.x, dy = to.y - from.y;
  const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
  const [ux, uy] = [Math.cos(angle), Math.sin(angle)], length = dx * ux + dy * uy;
  return { x: from.x + ux * length, y: from.y + uy * length };
}

/**
 * The select tool: turns presses on the canvas into selections and lifts,
 * draws the handles of what is selected and the shape being drawn on the
 * preview canvas, runs what takes long, and has the message the chip shows.
 * The selection itself is the canvas's, whose history it is part of.
 */
export class SelectionController {
  /** Handles are sized for a finger; the last pointer on the canvas decides, at first the device's main one. */
  touchHandles = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  private _press: Press | null = null;
  private _polygon: Polygon | null = null;
  /** Where a mouse or pen is in the view between the presses of a polygon. */
  private _hover: { at: Point; shift: boolean } | null = null;
  /** The last corner's press, to know a double click by. */
  private _lastClick: { at: Point; time: number } | null = null;
  /** While the "Move outline" command is under way: how far it has gone, in document pixels, but for the drag that is on. */
  private _moved: Point | null = null;
  private _message: string | null = null;
  /** What was edited as it was said. */
  private _messageAbout = '';
  private _messageTimer: ReturnType<typeof setTimeout> | undefined;
  private _offer: Offer | null = null;
  private _swatch: string | null = null;
  /** What a screen reader is told: the last message, or change of what is selected. */
  status = '';
  /** What it was told of the message that shows. */
  private _told = '';
  /** Work on a selection that can take long. What needs its result waits in line here. */
  readonly jobs = new SelectionJobs(() => {
    if (this.jobs.busy) this.status = WORKING;
    else if (this.status === WORKING) this.status = '';
    this._host.workChanged();
    this._host.changed();
  });

  constructor(private _host: SelectionHost) {}

  // ── What shows ────────────────────────────────────────────

  get message(): string | null { return this._message; }

  /** What the message offers to do. */
  get offer(): Offer | null { return this._offer; }

  /** The colour the message is about. */
  get swatch(): string | null { return this._swatch; }

  /** Has the chip say `message` for a while, and with `offer` have that button, or with `swatch` a patch of that colour. */
  say(message: string, { offer = null, swatch = null, ms = MESSAGE_MS }: { offer?: Offer | null; swatch?: string | null; ms?: number } = {}) {
    this._forgetMessage();
    this._message = message;
    // (The button is easily missed, and gone before long.)
    this.status = this._told = offer ? `${message.replace(/\.$/, '')}. For a moment there is a button: ${offer.label}` : message;
    this._offer = offer;
    this._swatch = swatch;
    this._messageAbout = this._host.edited();
    this._messageTimer = setTimeout(() => this.hush(), ms);
    this._host.changed();
  }

  private _forgetMessage() {
    clearTimeout(this._messageTimer);
    this._message = this._offer = this._swatch = null;
  }

  /** Takes a message off before its time: what it was about is over. */
  hush() {
    if (this._message === null) return;
    // Said again later, it is news again.
    if (this.status === this._told) this.status = '';
    this._forgetMessage();
    this._host.changed();
  }

  /** Takes off a message with an offer: something else is done now. */
  dropOffer() {
    if (this._offer) this.hush();
  }

  /** Takes off one that was about something else than what is edited now. */
  hushOld() {
    if (this._message !== null && this._messageAbout !== this._host.edited()) this.hush();
  }

  /** Something else is selected now. */
  selectionChanged(mask: Mask | null) {
    this._forgetMessage();
    const text = mask?.bounds ? `${this._softens ? 'Edge softened. ' : ''}Selected ${mask.bounds.w} by ${mask.bounds.h} pixels` : 'Nothing selected';
    // Another one of the same size is news too, but to a screen reader the same words aren't.
    this._ofSelection = this.status = text === this.status ? `${text}\u00a0` : text;
    this._host.changed();
  }

  /** What was told last of what is selected. */
  private _ofSelection = '';
  /** It is changing by its edge being blurred, which often leaves its box as it was. */
  private _softens = false;

  /** Whether what is told is that, which Child Mode has nothing of. */
  get tellsOfSelection(): boolean { return this.status !== '' && this.status === this._ofSelection; }

  /** Forgets everything, for another document. */
  reset() {
    this.jobs.cancel();
    this.drop();
    this._forgetMessage();
    this._press = this._lastClick = null;
    this.status = '';
    this._host.changed();
  }

  /** The selection whose outline shows: none while another is drawn to take its place. */
  get outlined(): Mask | null {
    const p = this._press;
    const replacing = this._polygon ? this._mode(this._polygon.how) === 'new'
      : p?.dragging && p.meaning === 'draw' && p.shape !== 'wand' && this._mode(p.how) === 'new';
    return replacing ? null : this._host.selection();
  }

  /** How far the outline has been moved, in document pixels, which isn't a step yet. */
  get outlineOffset(): Point {
    const p = this._press, before = this._moved ?? { x: 0, y: 0 };
    if (!p?.dragging || p.meaning !== 'outline') return before;
    const to = this._toDocument(p.at);
    const by = { x: Math.round(to.x - p.origin.x), y: Math.round(to.y - p.origin.y) };
    const { x, y } = p.modifiers.shift ? alongAxis(by) : by;
    return { x: before.x + x, y: before.y + y };
  }

  /** What a shape does to the selection: with nothing selected, it always starts a new one. */
  private _mode(how: SelectMode | null): SelectMode {
    return this._host.selection() ? how ?? this._host.mode() : 'new';
  }

  /** The corners of the selection's box, if its handles show. */
  private _corners(): [Point, Point, Point, Point] | null {
    const bounds = this._host.selection()?.bounds;
    if (!bounds || this._press?.dragging || this._polygon || this._moved || this._host.mode() !== 'new'
      || this._host.tool() !== 'select' || !this._host.editable()) return null;
    const { x, y, w, h } = bounds;
    return [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
  }

  private _config() {
    return this.touchHandles ? HANDLE_CONFIG_TOUCH : HANDLE_CONFIG_DESKTOP;
  }

  /** The handles that show, for what must keep off them. */
  grips(): Grip[] {
    const corners = this._corners();
    return corners ? gripsOf(corners, this._config(), this._host.view()) : [];
  }

  /** What is drawn depends on this besides the drag under way, whose moves draw it anyway; '' when nothing is. */
  get key(): string {
    const corners = this._corners(), shape = this._press?.dragging && this._press.meaning === 'draw';
    if (!corners && !shape && !this._polygon) return '';
    const v = this._host.view();
    return [v.zoom, v.panX, v.panY, v.angle, v.mirrored, v.width, v.height, this.touchHandles, corners?.map(c => `${c.x} ${c.y}`)].join();
  }

  /** Draws the handles, or the shape under way, on `ctx`, which is in view pixels. */
  draw(ctx: CanvasRenderingContext2D) {
    const corners = this._corners(), v = this._host.view();
    if (corners) {
      ctx.save();
      applyView(ctx, v);
      if (!this._host.selection()!.solid) {
        // The box the handles are on, where the outline doesn't run along it.
        ctx.strokeStyle = 'rgba(74, 144, 217, 0.7)';
        ctx.lineWidth = 1 / v.zoom;
        ctx.strokeRect(corners[0].x, corners[0].y, corners[2].x - corners[0].x, corners[2].y - corners[0].y);
      }
      drawHandles(ctx, corners, this._config(), v.zoom);
      drawRotationHandle(ctx, corners, this._config(), v.zoom);
      ctx.restore();
    }
    const p = this._press;
    if (this._polygon) return this._drawPolygon(ctx, this._polygon);
    if (!p?.dragging || p.meaning !== 'draw') return;
    if (p.shape === 'lasso') return drawSelectionLine(ctx, p.trail.map(at => this._toView(at)));
    if (p.shape !== 'rectangle' && p.shape !== 'ellipse') return;
    const box = this._box(p);
    if (!box) return;
    if (p.shape === 'ellipse') drawSelectionEllipse(ctx, box, v);
    else drawSelectionBox(ctx, box, v);
    drawPointerLabel(ctx, `${box.w} \u00d7 ${box.h}`, p.at, p.touch, v.width, v.height);
  }

  /** The polygon, with the side to where the pointer is. */
  private _drawPolygon(ctx: CanvasRenderingContext2D, { points }: Polygon) {
    const corners = points.map(at => this._toView(at)), p = this._press;
    const at = p ? p.at : this._hover?.at, shift = p ? p.modifiers.shift : this._hover?.shift;
    const closes = !!at && points.length >= 3 && this._nearFirst(at);
    const next = !at ? [] : closes ? [corners[0]] : [this._toView(this._corner(at, !!shift))];
    drawSelectionLine(ctx, [...corners, ...next]);
    drawPolygonCorners(ctx, corners, this.touchHandles, closes);
  }

  /** The cursor at a point of the view. */
  cursorAt(at: Point, modifiers = NO_MODIFIERS): string {
    if (this._host.tool() === 'move') return 'move';
    const p = this._press;
    const meaning = p ? p.meaning : this._meaningOf(at, modifiers);
    const drawing = () => SELECT_CURSORS[this._mode(this._polygon ? this._polygon.how : p ? p.how : modeForKeys(modifiers))];
    switch (meaning) {
      case 'draw': return drawing();
      case 'outline':
      case 'inside': return 'move';
      case 'rotate': return p ? 'grabbing' : 'grab';
      default: {
        const corners = this._corners();
        return corners ? getHandleCursor(meaning, corners, this._host.view()) : drawing();
      }
    }
  }

  // ── Presses ───────────────────────────────────────────────

  private _toDocument(at: Point): Point { return toDocument(this._host.view(), at); }

  private _toView(at: Point): Point { return toView(this._host.view(), at); }

  /** What a press here will do when dragged. */
  private _meaningOf(at: Point, modifiers: TransformModifiers): Meaning {
    if (this._moved) return 'outline';
    const mask = this._host.selection();
    if (!mask || this._polygon) return 'draw';
    if (this._host.tool() === 'move') return 'inside';
    const p = this._toDocument(at), corners = this._corners();
    // A handle that shows is what is meant, also with Shift or Alt, which
    // then scale evenly or about the middle.
    if (corners) {
      const { zoom } = this._host.view(), config = this._config();
      if (hitTestRotationHandle(p, corners, config, zoom)) return 'rotate';
      const handle = hitTestHandle(p, corners, config, zoom);
      if (handle) return handle;
    }
    if (this._mode(modeForKeys(modifiers)) !== 'new' || mask.at(p.x, p.y) < mask.level) return 'draw';
    return modifiers.ctrl ? 'outline' : 'inside';
  }

  get pressed(): boolean { return this._press !== null; }

  /** `time`: the event's, in ms. */
  pointerDown(at: Point, pointerType: string, modifiers: TransformModifiers, time: number) {
    const touch = pointerType === 'touch', slop = clickSlop(pointerType);
    const shape = this._polygon ? 'polygon' : this._host.options().shape;
    const clicks = this._host.tool() === 'select' && !this._moved && (shape === 'polygon' || shape === 'wand');
    const meaning = this._meaningOf(at, modifiers);
    let clickOnly = false;
    if (touch !== this.touchHandles) {
      this.touchHandles = touch;
      this._host.changed();
      // The finger's larger handles put something else under it than what was
      // on screen: this press has only brought them up. A tap that picks or
      // sets a point does that wherever it is.
      if (touch && this._meaningOf(at, modifiers) !== meaning) {
        if (!clicks) return;
        clickOnly = true;
      }
    }
    const last = this._lastClick;
    this._press = {
      meaning, shape, at, from: at, origin: this._toDocument(at), trail: [this._toDocument(at)], touch, slop, modifiers,
      how: modeForKeys(modifiers), constrain: !this._host.selection(), clicks, clickOnly,
      repeats: shape === 'polygon' && !!last && time - last.time <= DOUBLE_CLICK_MS && distance(at, last.at) <= 2 * slop,
      time, dragging: false,
    };
    // The side to the new corner shows from the press on.
    if (this._polygon) this._host.changed();
  }

  /**
   * Follows the pointer, which came by `trail` in the view since the last
   * move. False once the press isn't this one's any more: it lifted pixels,
   * and this move is theirs.
   */
  pointerMove(at: Point, modifiers: TransformModifiers, trail: readonly Point[] = [at]): boolean {
    const p = this._press;
    if (!p) return false;
    p.at = at;
    if (!modifiers.shift) p.constrain = true;
    if (p.shape === 'lasso' && p.meaning === 'draw') {
      for (const point of trail) p.trail.push(this._toDocument(point));
    }
    if (!p.dragging) {
      if (distance(at, p.from) <= p.slop) return true;
      if (p.meaning !== 'draw' && p.meaning !== 'outline' && !p.clickOnly) {
        this._press = null;
        return !this._host.lift(p.meaning, p.origin, p.modifiers);
      }
      p.dragging = true;
    }
    p.modifiers = modifiers;
    this._host.changed();
    return true;
  }

  /** Ends the press where the last move left it. */
  pointerUp() {
    const p = this._press, offset = this.outlineOffset;
    if (!p) return;
    this._press = null;
    // The shape, or the outline's way to here, is drawn no more.
    if (p.dragging) this._host.changed();
    if (p.clicks && (p.meaning === 'draw' || !p.dragging)) {
      if (p.dragging && p.clickOnly) return;
      if (p.shape === 'polygon') this._setCorner(p);
      // A finger that slides has thought better of it, as with the fill.
      else if (!(p.dragging && p.touch)) this._pick(p.origin, this._mode(p.how));
      return;
    }
    if (p.meaning === 'outline') {
      if (this._moved) this._movedTo(offset);
      else this._translate(offset);
    } else if (p.meaning === 'draw') {
      this._apply(p.dragging ? this._drawn(p) : null, this._mode(p.how));
    }
  }

  /** Drops the press or drag under way, but no polygon it was to add to; returns whether it was a drag. */
  cancel(): boolean {
    const p = this._press;
    if (!p) return false;
    this._press = null;
    if (p.dragging || this._polygon) this._host.changed();
    return p.dragging;
  }

  /** Selects a shape. Nothing, from a click or a drag that came to nothing, only deselects, and only where the shape would have been a new selection. */
  private _apply(shape: Mask | null, how: SelectMode) {
    const selected = this._host.selection();
    if (!shape?.bounds) {
      if (selected && how === 'new') this._host.select(null);
      return;
    }
    const mask = selected && how !== 'new' ? combine(selected, shape, how) : shape;
    if (mask !== selected) this._replace(mask);
  }

  /** Selects what a change has left of the selection. */
  private _replace(mask: Mask) {
    this._host.select(mask);
    if (!mask.bounds) this.say(NOTHING_LEFT);
  }

  /** What was dragged out, on the document. */
  private _drawn(p: Press): Mask | null {
    const { docWidth, docHeight } = this._host.view(), { smooth } = this._host.options();
    if (p.shape === 'lasso') return p.trail.length < 3 ? null : rasterise(docWidth, docHeight, p.trail, smooth);
    const box = this._box(p);
    if (!box) return null;
    return p.shape === 'ellipse' ? rasterise(docWidth, docHeight, ellipsePoints(box), smooth) : Mask.rect(docWidth, docHeight, box);
  }

  /**
   * The box dragged out, on whole pixels; null if that is nothing. An
   * ellipse's goes on beside the document, a rectangle's ends there.
   */
  private _box(p: Press): PixelRect | null {
    const { zoom, docWidth, docHeight } = this._host.view();
    const { origin } = p, to = this._toDocument(p.at);
    let x = [Math.round(origin.x), Math.round(to.x)], y = [Math.round(origin.y), Math.round(to.y)];
    if (p.modifiers.shift && p.constrain) {
      const side = Math.round(Math.max(Math.abs(to.x - origin.x), Math.abs(to.y - origin.y)));
      x = [x[0], to.x < origin.x ? x[0] - side : x[0] + side];
      y = [y[0], to.y < origin.y ? y[0] - side : y[0] + side];
    }
    const flat = (at: number[]) => at[0] === at[1];
    if (flat(x) && flat(y)) return null;
    // Up close, a drag along a single row or column of pixels selects that;
    // further out nobody can aim at one.
    const pixelAt = (middle: number) => [Math.floor(middle), Math.floor(middle) + 1];
    if (zoom >= 1 && flat(x)) x = pixelAt((origin.x + to.x) / 2);
    if (zoom >= 1 && flat(y)) y = pixelAt((origin.y + to.y) / 2);
    let left = Math.min(...x), right = Math.max(...x), top = Math.min(...y), bottom = Math.max(...y);
    if (p.shape === 'rectangle') {
      left = Math.max(0, left);
      right = Math.min(docWidth, right);
      top = Math.max(0, top);
      bottom = Math.min(docHeight, bottom);
    }
    return right > left && bottom > top ? { x: left, y: top, w: right - left, h: bottom - top } : null;
  }

  // ── The outline alone ─────────────────────────────────────

  /** Whether "Move outline" is under way: until `finish` or `drop`, a drag anywhere moves the outline, and nothing else. */
  get moving(): boolean { return this._moved !== null; }

  /** Starts it, if anything is selected. */
  startMoving() {
    if (!this._host.selection()) return;
    this.hush();
    this._moved = { x: 0, y: 0 };
    this.status = 'Move the outline with the arrow keys, then press Enter';
    this._host.workChanged();
    this._host.changed();
  }

  /** Moves the outline further, by whole pixels. */
  moveBy({ x, y }: Point) {
    if (this._moved) this._movedTo({ x: this._moved.x + x, y: this._moved.y + y });
  }

  private _movedTo(offset: Point) {
    const before = this._moved;
    this._moved = offset;
    // Not for a click, which moves nothing.
    if (offset.x !== before?.x || offset.y !== before.y) this.status = `Outline moved by ${offset.x}, ${offset.y}`;
    this._host.changed();
  }

  /** Ends "Move outline" with the outline where it was; false if it isn't under way. */
  private _dropMoved(): boolean {
    if (!this._moved) return false;
    this.cancel();
    this._moved = null;
    this.status = '';
    this._host.workChanged();
    this._host.changed();
    return true;
  }

  /** Selects what the outline encloses after a move, as one step, or nothing where that isn't on the document. */
  private _translate({ x, y }: Point) {
    const mask = this._host.selection();
    if (mask && (x || y)) this._replace(translate(mask, x, y));
  }

  /** Keeps the outline where it has been moved to. */
  finishMoving() {
    const moved = this._moved;
    if (this._dropMoved()) this._translate(moved!);
  }

  // ── What is under way ─────────────────────────────────────

  /** Whether something is being selected or moved that isn't a step yet: a polygon, an outline, or a job. */
  get unfinished(): boolean { return this._polygon !== null || this.moving || this.jobs.running; }

  /** Ends a polygon or "Move outline" with what there is of it, as going on to anything else does. */
  finish() {
    this.finishPolygon();
    this.finishMoving();
  }

  /** Forgets a polygon or a move of the outline; false if there is neither. */
  drop(): boolean { return this.dropPolygon() || this._dropMoved(); }

  /** Calls off what is under way: a job, or a polygon or move of the outline, or a drag. False if there is nothing. */
  callOff(): boolean { return this.jobs.cancel() || this.drop() || this.cancel(); }

  // ── Polygon ───────────────────────────────────────────────

  /** How many corners the polygon under way has; 0 without one. */
  get corners(): number { return this._polygon?.points.length ?? 0; }

  /** Where a corner set at a point of the view goes in the document: with Shift, the side to it is level, upright or at 45°. */
  private _corner(at: Point, shift: boolean): Point {
    const last = this._polygon?.points.at(-1), to = this._toDocument(at);
    return last && shift ? alongDiagonals(last, to) : to;
  }

  private _nearFirst(at: Point): boolean {
    return distance(at, this._toView(this._polygon!.points[0])) <= (this.touchHandles ? CLOSING_REACH_TOUCH : CLOSING_REACH);
  }

  /** A press of the polygon has ended: another corner, or the one that closes it. */
  private _setCorner(p: Press) {
    this._lastClick = { at: p.at, time: p.time };
    if (!p.touch) this._hover = { at: p.at, shift: p.modifiers.shift };
    const doubled = p.repeats && !p.dragging;
    if (!this._polygon) {
      // The second click of a double click that closed the last one.
      if (doubled) return;
      this._polygon = { points: [this._corner(p.at, false)], how: p.how };
      this._host.workChanged();
    } else if (doubled || this._nearFirst(p.at)) {
      if (this.corners >= 3) return this.finishPolygon();
    } else {
      this._polygon.points.push(this._corner(p.at, p.modifiers.shift));
    }
    this._cornersChanged();
  }

  private _cornersChanged() {
    this.status = this.corners === 1 ? '1 point' : `${this.corners} points`;
    this._host.changed();
  }

  /** Takes the last corner back; with the first, the polygon is gone. */
  undoCorner() {
    if (!this._polygon) return;
    this.cancel();
    this._lastClick = null;
    if (this.corners === 1) {
      this.dropPolygon();
      return;
    }
    this._polygon.points.pop();
    this._cornersChanged();
  }

  /** Selects what the polygon encloses, or drops it if it has fewer than three corners. */
  finishPolygon() {
    const polygon = this._polygon;
    if (!polygon) return;
    this.dropPolygon();
    if (polygon.points.length < 3) return;
    const { docWidth, docHeight } = this._host.view();
    this._apply(rasterise(docWidth, docHeight, polygon.points, this._host.options().smooth), this._mode(polygon.how));
  }

  /** Forgets the polygon; false if there is none. */
  dropPolygon(): boolean {
    if (!this._polygon) return false;
    this.cancel();
    this._polygon = this._hover = null;
    this.status = '';
    this._host.workChanged();
    this._host.changed();
    return true;
  }

  /** A mouse or pen is over a point of the view, or with null, over none. */
  hover(at: Point | null, shift = false) {
    if (!this._polygon) return;
    this._hover = at && { at, shift };
    this._host.changed();
  }

  // ── What can take long ────────────────────────────────────

  /** Has the outline of a mask ready with it: it is drawn as soon as that is selected. */
  private *_withOutline(making: Generator<void, Mask>): Generator<void, Mask> {
    const view = this._host.view(), mask = yield* making;
    yield* prepareOutline(mask, view);
    return mask;
  }

  /** Moves the edge of what is selected out or in by the options' amount, or blurs it. */
  changeEdge(how: EdgeCommand) {
    const mask = this._host.selection(), { amount, atPageEdge } = this._host.options();
    // Everything has nowhere to grow to.
    if (!mask || (how === 'grow' && mask.everything)) return;
    // With everything selected, the document's edge is the only one there is.
    const outside = atPageEdge || mask.everything ? 'empty' : 'edge';
    this.jobs.start({
      begin: () => ({ steps: this._withOutline(how === 'grow' ? grow(mask, amount) : (how === 'shrink' ? shrink : soften)(mask, amount, outside)) }),
      done: changed => {
        this._softens = how === 'soften';
        this._replace(changed);
        this._softens = false;
      },
    });
  }

  /** What the wand does at a point of the document. */
  private _pick(at: Point, how: SelectMode) {
    const { docWidth, docHeight } = this._host.view(), x = Math.floor(at.x), y = Math.floor(at.y);
    if (x < 0 || y < 0 || x >= docWidth || y >= docHeight) return this._apply(null, how);
    // Where the active layer has no pixels, a group's say, it looks at the picture.
    const options = this._host.options(), layer = options.allLayers ? null : this._host.layer();
    if (layer?.hidden) return this.say(layer.hidden);
    this._find(layer?.id ?? null, source => selectAlike(source, x, y, options), mask => this._apply(mask, how));
  }

  /** Selects a layer's pixels by their alpha, or a group's as they look together, whether it is shown or not. */
  selectLayer(layerId: string, how: SelectMode) {
    this._find(layerId, fromAlpha, mask => {
      if (mask.bounds) this._apply(mask, this._mode(how));
      else this.say(EMPTY_LAYER);
    });
  }

  /** Selects what a mask of the document's size covers. */
  selectMask(mask: Mask, how: SelectMode) {
    if (!mask.bounds) return this.say(EMPTY_MASK);
    const steps = function* () { return mask; };
    this.jobs.start({ begin: () => ({ steps: this._withOutline(steps()) }), done: () => this._apply(mask, this._mode(how)) });
  }

  private _find(layerId: string | null, find: (source: PixelSource) => Generator<void, Mask>, done: (mask: Mask) => void) {
    this.jobs.start({
      begin: () => {
        const pixels = this._host.pixels(layerId);
        return pixels && { steps: this._withOutline(find(pixels.source)), key: pixels.key };
      },
      done,
    });
  }
}
