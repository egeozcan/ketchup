import type { Point, ToolType } from '../types.js';
import type { PixelRect } from '../utils/image-diff.js';
import { Mask } from '../engine/mask.js';
import { translate } from '../engine/mask-ops.js';
import type { OutlineView } from '../engine/mask-outline.js';
import { drawPointerLabel, drawSelectionBox } from '../tools/select.js';
import {
  drawHandles, drawRotationHandle, getHandleCursor, hitTestHandle, hitTestRotationHandle,
} from '../transform/transform-handles.js';
import {
  HANDLE_CONFIG_DESKTOP, HANDLE_CONFIG_TOUCH, clickSlop, type GrabKind, type TransformModifiers,
} from '../transform/transform-types.js';

/** How long a message stays on the chip. */
const MESSAGE_MS = 5000;

/** Where the document is in the view, in the view's CSS pixels. */
export interface SelectionView extends OutlineView {
  docWidth: number;
  docHeight: number;
}

export interface SelectionHost {
  tool(): ToolType;
  /** What is selected, as far as this editor shows it: null in Child Mode. */
  selection(): Mask | null;
  view(): SelectionView;
  /** Whether the selection's handles may show: nothing else is being worked on, and there is someone to press them. */
  editable(): boolean;
  /** Makes `mask` what is selected, as one step. */
  select(mask: Mask | null): void;
  /** Lifts the selected pixels and has `kind` of them dragged from a document point; false if there is nothing to lift. */
  lift(kind: GrabKind, from: Point, modifiers: TransformModifiers): boolean;
  /** What shows of the selection is different now: draw it again. */
  changed(): void;
}

/** What a press will do once it is dragged. */
type Meaning = GrabKind | 'draw' | 'outline';

interface Press {
  meaning: Meaning;
  /** Where it began, and where it is now, in the view. */
  from: Point;
  at: Point;
  /** Where it began in the document: a wheel turned meanwhile moves the view, not that. */
  origin: Point;
  touch: boolean;
  slop: number;
  /** Held at the press; while it is dragged, those held now. */
  modifiers: TransformModifiers;
  /** Shift or Alt was held at the press, which then isn't one to deselect with. */
  combines: boolean;
  /** Whether Shift keeps the box square: not one held since before the press, if something is selected. */
  constrain: boolean;
  /** It has moved too far to be a click, and is a drag from then on, even if it comes back. */
  dragging: boolean;
}

/** Where a drag along an axis goes: the longer way of the two. */
const alongAxis = ({ x, y }: Point): Point => (Math.abs(x) >= Math.abs(y) ? { x, y: 0 } : { x: 0, y });

/**
 * What presses with the select tool do, and with the move tool while
 * something is selected: draw a selection, end it, move its outline, or lift
 * its pixels, which from then on are the canvas's float and none of this
 * one's business. It draws the selection's handles and the box being dragged
 * out on the preview canvas, and has the message the chip shows. The
 * selection itself is the canvas's, whose history it is part of.
 */
export class SelectionController {
  /** Handles are sized for a finger; the last pointer on the canvas decides, at first the device's main one. */
  touchHandles = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  private _press: Press | null = null;
  private _message: string | null = null;
  private _messageTimer: ReturnType<typeof setTimeout> | undefined;
  /** What a screen reader is told: the last message, or change of what is selected. */
  status = '';

  constructor(private _host: SelectionHost) {}

  // ── What shows ────────────────────────────────────────────

  get message(): string | null { return this._message; }

  /** Has the chip say `message` for a while. */
  say(message: string) {
    clearTimeout(this._messageTimer);
    this._message = this.status = message;
    this._messageTimer = setTimeout(() => this.hush(), MESSAGE_MS);
    this._host.changed();
  }

  /** Takes a message off before its time: what it was about is over. */
  hush() {
    if (this._message === null) return;
    clearTimeout(this._messageTimer);
    // Said again later, it is news again.
    if (this.status === this._message) this.status = '';
    this._message = null;
    this._host.changed();
  }

  /** Something else is selected now. */
  selectionChanged(mask: Mask | null) {
    clearTimeout(this._messageTimer);
    this._message = null;
    this.status = mask?.bounds ? `Selected ${mask.bounds.w} by ${mask.bounds.h} pixels` : 'Nothing selected';
    this._host.changed();
  }

  /** Forgets everything, for another document. */
  reset() {
    clearTimeout(this._messageTimer);
    this._message = this._press = null;
    this.status = '';
    this._host.changed();
  }

  /** The selection whose outline shows: none while another is drawn to take its place. */
  get outlined(): Mask | null {
    return this._press?.dragging && this._press.meaning === 'draw' ? null : this._host.selection();
  }

  /** How far a drag of the outline has got, in document pixels. */
  get outlineOffset(): Point {
    const p = this._press;
    if (!p?.dragging || p.meaning !== 'outline') return { x: 0, y: 0 };
    const to = this._toDocument(p.at);
    const by = { x: Math.round(to.x - p.origin.x), y: Math.round(to.y - p.origin.y) };
    return p.modifiers.shift ? alongAxis(by) : by;
  }

  /** The corners of the selection's box, if its handles show. */
  private _corners(): [Point, Point, Point, Point] | null {
    const bounds = this._host.selection()?.bounds;
    if (!bounds || this._press?.dragging || this._host.tool() !== 'select' || !this._host.editable()) return null;
    const { x, y, w, h } = bounds;
    return [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
  }

  private _config() {
    return this.touchHandles ? HANDLE_CONFIG_TOUCH : HANDLE_CONFIG_DESKTOP;
  }

  /** What is drawn depends on this besides the drag under way, whose moves draw it anyway; '' when nothing is. */
  get key(): string {
    const corners = this._corners(), box = this._press?.dragging && this._press.meaning === 'draw';
    if (!corners && !box) return '';
    const v = this._host.view();
    return [v.zoom, v.panX, v.panY, v.width, v.height, this.touchHandles, corners?.map(c => `${c.x} ${c.y}`)].join();
  }

  /** Draws the handles, or the box being dragged out, on `ctx`, which is in view pixels. */
  draw(ctx: CanvasRenderingContext2D) {
    const corners = this._corners(), v = this._host.view();
    if (corners) {
      ctx.save();
      ctx.translate(v.panX, v.panY);
      ctx.scale(v.zoom, v.zoom);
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
    if (!p?.dragging || p.meaning !== 'draw') return;
    const box = this._box(p);
    if (!box) return;
    drawSelectionBox(ctx, { x: box.x * v.zoom + v.panX, y: box.y * v.zoom + v.panY, w: box.w * v.zoom, h: box.h * v.zoom });
    drawPointerLabel(ctx, `${box.w} \u00d7 ${box.h}`, p.at, p.touch, v.width, v.height);
  }

  /** The cursor at a point of the view. */
  cursorAt(at: Point, modifiers: TransformModifiers = { shift: false, ctrl: false, alt: false }): string {
    if (this._host.tool() === 'move') return 'move';
    const p = this._press;
    const meaning = p ? p.meaning : this._meaningOf(at, modifiers);
    switch (meaning) {
      case 'draw': return 'crosshair';
      case 'outline':
      case 'inside': return 'move';
      case 'rotate': return p ? 'grabbing' : 'grab';
      default: {
        const corners = this._corners();
        return corners ? getHandleCursor(meaning, corners) : 'crosshair';
      }
    }
  }

  // ── Presses ───────────────────────────────────────────────

  private _toDocument(at: Point): Point {
    const v = this._host.view();
    return { x: (at.x - v.panX) / v.zoom, y: (at.y - v.panY) / v.zoom };
  }

  /** What a press here will do when dragged. */
  private _meaningOf(at: Point, modifiers: TransformModifiers): Meaning {
    const mask = this._host.selection();
    if (!mask) return 'draw';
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
    if (modifiers.shift || modifiers.alt || mask.at(p.x, p.y) < mask.level) return 'draw';
    return modifiers.ctrl ? 'outline' : 'inside';
  }

  get pressed(): boolean { return this._press !== null; }

  pointerDown(at: Point, pointerType: string, modifiers: TransformModifiers) {
    const touch = pointerType === 'touch';
    const meaning = this._meaningOf(at, modifiers);
    if (touch !== this.touchHandles) {
      this.touchHandles = touch;
      this._host.changed();
      // The finger's larger handles put something else under it than what was
      // on screen: this press has only brought them up.
      if (touch && this._meaningOf(at, modifiers) !== meaning) return;
    }
    this._press = {
      meaning, at, from: at, origin: this._toDocument(at), touch, slop: clickSlop(pointerType), modifiers,
      combines: modifiers.shift || modifiers.alt, constrain: !this._host.selection(), dragging: false,
    };
  }

  /** Follows the pointer. False once the press isn't this one's any more: it lifted pixels, and this move is theirs. */
  pointerMove(at: Point, modifiers: TransformModifiers): boolean {
    const p = this._press;
    if (!p) return false;
    p.at = at;
    if (!modifiers.shift) p.constrain = true;
    if (!p.dragging) {
      if (Math.hypot(at.x - p.from.x, at.y - p.from.y) <= p.slop) return true;
      if (p.meaning !== 'draw' && p.meaning !== 'outline') {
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
    const mask = this._host.selection();
    // Its box, or the outline's way to here, is drawn no more.
    if (p.dragging) this._host.changed();
    if (p.meaning === 'outline') {
      if (!mask || !(offset.x || offset.y)) return;
      const moved = translate(mask, offset.x, offset.y);
      this._host.select(moved);
      if (!moved.bounds) this.say('Nothing is selected any more');
    } else if (p.meaning === 'draw') {
      const { docWidth, docHeight } = this._host.view();
      const box = p.dragging ? this._box(p) : null;
      if (box) this._host.select(Mask.rect(docWidth, docHeight, box));
      // A click, or a drag that came to nothing.
      else if (mask && !p.combines) this._host.select(null);
    }
  }

  /** Drops the press or drag under way; returns whether it was a drag. */
  cancel(): boolean {
    const p = this._press;
    if (!p) return false;
    this._press = null;
    if (p.dragging) this._host.changed();
    return p.dragging;
  }

  /**
   * The box dragged out, on whole pixels and as far as it is on the document;
   * null if that is nothing.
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
    const left = Math.max(0, Math.min(...x)), right = Math.min(docWidth, Math.max(...x));
    const top = Math.max(0, Math.min(...y)), bottom = Math.min(docHeight, Math.max(...y));
    return right > left && bottom > top ? { x: left, y: top, w: right - left, h: bottom - top } : null;
  }
}
