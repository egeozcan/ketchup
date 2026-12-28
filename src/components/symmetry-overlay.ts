import type { Point, ToolType } from '../types.js';
import { isShapeTool } from '../tools/shapes.js';
import { resizeCursor, type Grip } from '../transform/transform-handles.js';
import { asSeen, isUpright, onPage, toDocument, toView, type View } from '../utils/view.js';
import { applyTransform, symmetryCentre, symmetryRays, symmetryTransforms, turn, NO_SYMMETRY, type SymmetrySettings } from '../engine/symmetry.js';

/** Turns symmetry on (as it last was) and off. */
export const SYMMETRY_SHORTCUT = 'y';

/** The tools whose work symmetry repeats; under any other nothing of it shows. */
export function usesSymmetry(tool: ToolType): boolean {
  return tool === 'pencil' || tool === 'eraser' || tool === 'smudge' || tool === 'liquify' || tool === 'fill' || isShapeTool(tool);
}

/** How close (view px) to the document's middle a dragged line or centre jumps to it. */
const SNAP_PX = 8;
const HANDLE_RADIUS = 8;
/** How far a handle's middle sits from the document's edge. */
const HANDLE_GAP = 14;
/** The least room beside the document for a handle; with less there is none (the panel's "Move centre" still works). */
const HANDLE_ROOM = HANDLE_RADIUS * 2;
/** Half the length, along the document's edge, a press may miss a handle by. */
const HIT_MOUSE = 11;
const HIT_TOUCH = 22;

/** Where the document is in the view, in the view's CSS pixels. */
export interface SymmetryView extends View {
  width: number;
  height: number;
  docWidth: number;
  docHeight: number;
}

export interface SymmetryHost {
  settings(): SymmetrySettings | undefined;
  view(): SymmetryView;
  /** Whether the guides may show now: a tool that uses symmetry, and nothing else on the overlay. */
  available(): boolean;
  /** Whether the guides' ends may carry handles. */
  movable(): boolean;
  setCentre(centre: Point | null): void;
  /** The overlay looks different: draw it again. */
  changed(): void;
}

/** A knob beside the document at the end of a line, which it slides sideways: 'x' the upright line (or as `angle` leans it), 'y' the level one. */
export interface CentreHandle { axis: 'x' | 'y'; x: number; y: number }

interface CentreDrag {
  axis: 'x' | 'y' | 'both';
  /** From the pointer to the centre, in document pixels, so that a pan or zoom meanwhile doesn't shift it. */
  grab: Point;
  from: Point;
  centre: Point | null;
}

/** The lines of `s` out of a centre at (cx, cy), `far` pixels long, as the page lies: light under dashed dark, which shows on any art. */
export function drawGuides(
  ctx: CanvasRenderingContext2D, s: SymmetrySettings, cx: number, cy: number, far: number, dash: number,
  page: Pick<View, 'angle' | 'mirrored'> = { angle: 0, mirrored: false },
) {
  ctx.save();
  for (const strong of [false, true]) {
    ctx.beginPath();
    for (const ray of symmetryRays(s)) {
      if (ray.strong !== strong) continue;
      const way = asSeen(page, { x: Math.cos(ray.angle), y: Math.sin(ray.angle) });
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + way.x * far, cy + way.y * far);
    }
    ctx.globalAlpha = strong ? 1 : 0.55;
    ctx.setLineDash([]);
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = 'rgba(255,255,255,0.7)';
    ctx.stroke();
    ctx.setLineDash([dash, dash]);
    ctx.strokeStyle = 'rgba(52,104,224,0.9)';
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * The symmetry guides on the preview canvas, and moving their centre. The
 * handles sit beside the document, never on it, so no press meant for the
 * drawing lands on one, above all not one at the centre, where a kaleidoscope
 * stroke usually starts. `placing` is the panel's "Move centre": the next
 * press puts the centre where it is let go, anywhere, at any zoom, or arrow
 * keys move it (`nudge`) until `confirm`.
 */
export class SymmetryOverlay {
  placing = false;
  /** The centre as a drag has it, until it is let go; drags never go through the app's state, which every component renders from. */
  private _drag: CentreDrag | null = null;
  /** Where the arrow keys have it, until it is confirmed. */
  nudged: Point | null = null;

  constructor(private _host: SymmetryHost) {}

  /** The settings in effect, with the centre where a drag has it. */
  get settings(): SymmetrySettings {
    const s = this._host.settings() ?? NO_SYMMETRY;
    return this._drag ? { ...s, centre: this._drag.centre } : this.nudged ? { ...s, centre: this.nudged } : s;
  }

  /** Whether symmetry is at work here, its guides shown or not. */
  get visible(): boolean {
    return this.settings.mode !== 'off' && this._host.available();
  }

  /** Whether the guides show: those turned off come back while the centre moves. */
  private get _showing(): boolean {
    return this.visible && (this.settings.guides !== false || this.placing || this._drag !== null);
  }

  get dragging(): boolean {
    return this._drag !== null;
  }

  /** What the drawn guides depend on besides the settings, whose changes redraw the overlay anyway; '' when none show. */
  get key(): string {
    if (!this._showing) return '';
    const v = this._host.view();
    return [v.zoom, v.panX, v.panY, v.angle, v.mirrored, v.width, v.height, v.docWidth, v.docHeight].join();
  }

  startPlacing() {
    if (!this.visible) return;
    this.placing = true;
    this._host.changed();
  }

  /** Ends a drag, putting the centre back, and with `placing` also "Move centre". */
  cancel(placing = false) {
    if (!this._drag && !(placing && this.placing)) return;
    this._drag = null;
    if (placing) {
      this.placing = false;
      this.nudged = null;
    }
    this._host.changed();
  }

  /** Moves the centre being placed by document pixels. */
  nudge(dx: number, dy: number) {
    if (!this.placing || this._drag) return;
    const v = this._host.view();
    const c = symmetryCentre(this.settings, v.docWidth, v.docHeight);
    this.nudged = { x: Math.max(0, Math.min(v.docWidth, c.x + dx)), y: Math.max(0, Math.min(v.docHeight, c.y + dy)) };
    this._host.changed();
  }

  /** Ends placing with the centre where the keys have it. */
  confirm() {
    if (!this.placing || this._drag) return;
    const at = this.nudged, v = this._host.view();
    this.placing = false;
    this.nudged = null;
    if (at) this._host.setCentre(at.x === v.docWidth / 2 && at.y === v.docHeight / 2 ? null : at);
    this._host.changed();
  }

  /** A press at a view point; true when it is the overlay's. */
  pointerDown(at: Point, touch: boolean): boolean {
    if (!this.visible) return false;
    const v = this._host.view();
    const from = symmetryCentre(this.settings, v.docWidth, v.docHeight);
    if (this.placing) {
      // The centre jumps to the press and follows it.
      this._drag = { axis: 'both', grab: { x: 0, y: 0 }, from, centre: this.settings.centre };
      this.pointerMove(at);
      return true;
    }
    const handle = this._handleAt(at, touch);
    if (!handle) return false;
    const p = toDocument(v, at);
    this._drag = { axis: handle.axis, grab: { x: from.x - p.x, y: from.y - p.y }, from, centre: this.settings.centre };
    return true;
  }

  pointerMove(at: Point) {
    const d = this._drag;
    if (!d) return;
    const v = this._host.view();
    const { mode, angle } = this.settings;
    const mid = { x: v.docWidth / 2, y: v.docHeight / 2 };
    const p = toDocument(v, at);
    const t = turn(angle || 0);
    // Along the level line, which is how the upright one moves, and across it.
    let level = (p.x + d.grab.x - mid.x) * t.a + (p.y + d.grab.y - mid.y) * t.b;
    let upright = (p.x + d.grab.x - mid.x) * t.c + (p.y + d.grab.y - mid.y) * t.d;
    // A handle moves its own line and leaves the other where it was.
    if (d.axis === 'y') level = (d.from.x - mid.x) * t.a + (d.from.y - mid.y) * t.b;
    if (d.axis === 'x') upright = (d.from.x - mid.x) * t.c + (d.from.y - mid.y) * t.d;
    // Half pixels are a pixel's edge or middle, so the copies' pixels fall on whole ones.
    // (On a diagonal, half a pixel both across and down.)
    const step = Math.abs(angle) === 45 ? Math.SQRT1_2 : 0.5;
    const settle = (n: number) => (Math.abs(n) * v.zoom <= SNAP_PX ? 0 : Math.round(n / step) * step);
    level = settle(level);
    upright = settle(upright);
    // Where the centre is along a single line makes no difference to what is drawn.
    if ((mode === 'vertical' || level === 0) && (mode === 'horizontal' || upright === 0)) {
      d.centre = null;
    } else {
      // Kept on the document by going back towards its middle: the line keeps to its way.
      const dx = level * t.a + upright * t.c, dy = level * t.b + upright * t.d;
      if (d.axis === 'both') {
        d.centre = { x: Math.max(0, Math.min(v.docWidth, mid.x + dx)), y: Math.max(0, Math.min(v.docHeight, mid.y + dy)) };
      } else {
        d.centre = this._within(d.from, { x: mid.x + dx, y: mid.y + dy }, v);
      }
    }
    this._host.changed();
  }

  /** `to`, or as far towards it from `from` as the document goes. */
  private _within(from: Point, to: Point, v: SymmetryView): Point {
    let k = 1;
    for (const [a, b, size] of [[from.x, to.x, v.docWidth], [from.y, to.y, v.docHeight]]) {
      if (b < 0) k = Math.min(k, a / (a - b));
      else if (b > size) k = Math.min(k, (size - a) / (b - a));
    }
    return k === 1 ? to : { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k };
  }

  pointerUp() {
    const d = this._drag;
    if (!d) return;
    this._drag = null;
    this.placing = false;
    this.nudged = null;
    this._host.setCentre(d.centre);
    this._host.changed();
  }

  /** The cursor the overlay wants at a view point, or null. */
  cursorAt(at: Point): string | null {
    if (!this.visible) return null;
    if (this.placing) return 'move';
    const handle = this._drag ?? this._handleAt(at, false);
    if (!handle) return null;
    if (handle.axis === 'both') return 'move';
    // The way the line moves.
    const t = turn(this.settings.angle || 0);
    return resizeCursor(this._host.view(), handle.axis === 'y' ? { x: t.c, y: t.d } : { x: t.a, y: t.b });
  }

  /** The handles there is room for beside the document, for the lines the mode has. */
  handles(): CentreHandle[] {
    const s = this.settings;
    if (!this._showing || !this._host.movable()) return [];
    const v = this._host.view();
    const c = symmetryCentre(s, v.docWidth, v.docHeight);
    // Along the page's own sides, in the view's pixels: where the page is upright, however it is seen.
    const { x: left, y: top } = onPage(v, { x: v.panX, y: v.panY }), right = left + v.docWidth * v.zoom, bottom = top + v.docHeight * v.zoom;
    const cx = left + c.x * v.zoom, cy = top + c.y * v.zoom;
    /** Beside the document's edge where the line from the centre along (dx, dy) leaves it, if there is room in view. */
    const beside = (dx: number, dy: number): Point | null => {
      const tx = dx > 0 ? (right - cx) / dx : dx < 0 ? (left - cx) / dx : Infinity;
      const ty = dy > 0 ? (bottom - cy) / dy : dy < 0 ? (top - cy) / dy : Infinity;
      const byEnd = ty <= tx, t = byEnd ? ty : tx;
      const at = asSeen(v, byEnd ? { x: cx + dx * t, y: dy < 0 ? top : bottom } : { x: dx < 0 ? left : right, y: cy + dy * t });
      if (at.x < 0 || at.y < 0 || at.x > v.width || at.y > v.height) return null;
      // Straight away from the edge, to where the view ends.
      const away = asSeen(v, byEnd ? { x: 0, y: Math.sign(dy) } : { x: Math.sign(dx), y: 0 });
      const until = (from: number, by: number, size: number) => (by > 0 ? (size - from) / by : by < 0 ? from / -by : Infinity);
      const room = Math.min(until(at.x, away.x, v.width), until(at.y, away.y, v.height)), out = Math.min(HANDLE_GAP, room / 2);
      return room >= HANDLE_ROOM ? { x: at.x + away.x * out, y: at.y + away.y * out } : null;
    };
    const t = turn(s.angle || 0);
    const handles: CentreHandle[] = [];
    if (s.mode !== 'vertical') {
      const at = beside(0 - t.c, 0 - t.d) ?? beside(t.c, t.d);
      if (at) handles.push({ axis: 'x', ...at });
    }
    if (s.mode !== 'horizontal') {
      const at = beside(0 - t.a, 0 - t.b) ?? beside(t.a, t.b);
      if (at) handles.push({ axis: 'y', ...at });
    }
    return handles;
  }

  /** Those that show, for what must keep off them. */
  grips(): Grip[] {
    return this.key ? this.handles().map(({ x, y }) => ({ x, y, r: HANDLE_RADIUS })) : [];
  }

  private _handleAt(p: Point, touch: boolean): CentreHandle | null {
    const v = this._host.view(), at = toDocument(v, p);
    if (at.x >= 0 && at.y >= 0 && at.x <= v.docWidth && at.y <= v.docHeight) return null;
    const r = touch ? HIT_TOUCH : HIT_MOUSE;
    return this.handles().find(h => Math.abs(p.x - h.x) <= r && Math.abs(p.y - h.y) <= r) ?? null;
  }

  /** Where a point's copies are, itself left out; for showing the brush at each. */
  copiesOf(at: Point): Point[] {
    if (!this.visible || this.placing) return [];
    const v = this._host.view(), { x, y } = toDocument(v, at);
    return symmetryTransforms(this.settings, v.docWidth, v.docHeight).slice(1).map(t => toView(v, applyTransform(t, x, y)));
  }

  /** Draws the guides, clipped to the document, and the handles beside it. `ctx` is in view pixels. */
  draw(ctx: CanvasRenderingContext2D) {
    const s = this.settings;
    const v = this._host.view();
    const { x: cx, y: cy } = toView(v, symmetryCentre(s, v.docWidth, v.docHeight));
    const far = Math.hypot(v.docWidth, v.docHeight) * v.zoom;
    ctx.save();
    ctx.save();
    ctx.beginPath();
    if (isUpright(v)) ctx.rect(v.panX, v.panY, v.docWidth * v.zoom, v.docHeight * v.zoom);
    else {
      for (const [x, y] of [[0, 0], [v.docWidth, 0], [v.docWidth, v.docHeight], [0, v.docHeight]]) {
        const p = toView(v, { x, y });
        ctx.lineTo(p.x, p.y);
      }
      ctx.closePath();
    }
    ctx.clip();
    drawGuides(ctx, s, cx, cy, far, 5, v);
    ctx.restore();

    const moving = this.placing || this._drag !== null;
    const knob = (x: number, y: number, r: number, turn: number) => {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = '#5b8cf7';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#fff';
      ctx.stroke();
      // Arrowheads the way it moves.
      ctx.beginPath();
      for (const a of moving && r > HANDLE_RADIUS ? [0, 1, 2, 3].map(i => i * Math.PI / 2) : [turn, turn + Math.PI]) {
        const at = (along: number, across: number) => [
          x + Math.cos(a) * along - Math.sin(a) * across,
          y + Math.sin(a) * along + Math.cos(a) * across,
        ] as const;
        ctx.moveTo(...at(r * 0.7, 0));
        ctx.lineTo(...at(r * 0.3, r * 0.35));
        ctx.lineTo(...at(r * 0.3, -r * 0.35));
      }
      ctx.fillStyle = '#fff';
      ctx.fill();
    };
    for (const h of this.handles()) {
      const lean = ((s.angle || 0) * Math.PI) / 180 + (h.axis === 'x' ? 0 : Math.PI / 2);
      knob(h.x, h.y, HANDLE_RADIUS, (v.mirrored ? -lean : lean) + (v.angle * Math.PI) / 180);
    }
    if (this.placing) knob(cx, cy, HANDLE_RADIUS + 5, 0);
    ctx.restore();
  }
}
