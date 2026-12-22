import type { Point, ToolType } from '../types.js';
import { isShapeTool } from '../tools/shapes.js';
import { applyTransform, symmetryCentre, symmetryRays, symmetryTransforms, NO_SYMMETRY, type SymmetrySettings } from '../engine/symmetry.js';

/** Turns symmetry on (as it last was) and off. */
export const SYMMETRY_SHORTCUT = 'y';

/** The tools whose strokes symmetry repeats; under any other nothing of it shows. */
export function usesSymmetry(tool: ToolType): boolean {
  return tool === 'pencil' || tool === 'eraser' || isShapeTool(tool);
}

/** How close (view px) to the document's middle a dragged centre jumps to it. */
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
export interface SymmetryView {
  zoom: number;
  panX: number;
  panY: number;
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

/** A knob at the end of a mirror line that slides it along the document's edge: 'x' on the top (or bottom) edge, 'y' on the left (or right). */
export interface CentreHandle { axis: 'x' | 'y'; x: number; y: number }

/**
 * The symmetry guides on the preview canvas, and moving their centre. The
 * handles sit beside the document, never on it, so no press meant for the
 * drawing lands on one, above all not one at the centre, where a kaleidoscope
 * stroke usually starts. `placing` is the panel's "Move centre": the next
 * press puts the centre where it is let go, anywhere, at any zoom.
 */
export class SymmetryOverlay {
  placing = false;
  /** The centre as a drag has it, until it is let go; drags never go through the app's state, which every component renders from. */
  private _drag: { axis: 'x' | 'y' | 'both'; down: Point; from: Point; centre: Point | null } | null = null;

  constructor(private _host: SymmetryHost) {}

  /** The settings in effect, with the centre where a drag has it. */
  get settings(): SymmetrySettings {
    const s = this._host.settings() ?? NO_SYMMETRY;
    return this._drag ? { ...s, centre: this._drag.centre } : s;
  }

  get visible(): boolean {
    return this.settings.mode !== 'off' && this._host.available();
  }

  get dragging(): boolean {
    return this._drag !== null;
  }

  /** What the drawn guides depend on besides the settings, whose changes redraw the overlay anyway; '' when none show. */
  get key(): string {
    if (!this.visible) return '';
    const v = this._host.view();
    return [v.zoom, v.panX, v.panY, v.width, v.height, v.docWidth, v.docHeight].join();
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
    if (placing) this.placing = false;
    this._host.changed();
  }

  /** A press at a view point; true when it is the overlay's. */
  pointerDown(at: Point, touch: boolean): boolean {
    if (!this.visible) return false;
    const v = this._host.view();
    const from = symmetryCentre(this.settings, v.docWidth, v.docHeight);
    if (this.placing) {
      const { mode } = this.settings;
      const axis = mode === 'horizontal' ? 'x' : mode === 'vertical' ? 'y' : 'both';
      // The centre jumps to the press and follows it.
      const down = { x: v.panX + from.x * v.zoom, y: v.panY + from.y * v.zoom };
      this._drag = { axis, down, from, centre: this.settings.centre };
      this.pointerMove(at);
      return true;
    }
    const handle = this._handleAt(at, touch);
    if (!handle) return false;
    this._drag = { axis: handle.axis, down: at, from, centre: this.settings.centre };
    return true;
  }

  pointerMove(at: Point) {
    const d = this._drag;
    if (!d) return;
    const v = this._host.view();
    const along = (axis: 'x' | 'y', size: number) => {
      if (d.axis !== axis && d.axis !== 'both') return d.from[axis];
      const p = d.from[axis] + (at[axis] - d.down[axis]) / v.zoom;
      if (Math.abs(p - size / 2) * v.zoom <= SNAP_PX) return size / 2;
      // On a pixel's edge or middle, so the copies' pixels fall on whole ones.
      return Math.max(0, Math.min(size, Math.round(p * 2) / 2));
    };
    const x = along('x', v.docWidth), y = along('y', v.docHeight);
    d.centre = x === v.docWidth / 2 && y === v.docHeight / 2 ? null : { x, y };
    this._host.changed();
  }

  pointerUp() {
    const d = this._drag;
    if (!d) return;
    this._drag = null;
    this.placing = false;
    this._host.setCentre(d.centre);
    this._host.changed();
  }

  /** The cursor the overlay wants at a view point, or null. */
  cursorAt(at: Point): string | null {
    if (!this.visible) return null;
    if (this.placing) return 'move';
    const handle = this._drag ?? this._handleAt(at, false);
    return handle ? (handle.axis === 'x' ? 'ew-resize' : 'ns-resize') : null;
  }

  /** The handles there is room for beside the document, for the lines the mode has. */
  handles(): CentreHandle[] {
    const s = this.settings;
    if (s.mode === 'off' || !this._host.movable()) return [];
    const v = this._host.view();
    const c = symmetryCentre(s, v.docWidth, v.docHeight);
    const x = v.panX + c.x * v.zoom, y = v.panY + c.y * v.zoom;
    /** Beside the document along one direction: before it, else past it, else nowhere. */
    const beside = (start: number, end: number, size: number): number | null => {
      if (start >= HANDLE_ROOM && start <= size) return start - Math.min(HANDLE_GAP, start / 2);
      const room = size - end;
      return room >= HANDLE_ROOM && end >= 0 ? end + Math.min(HANDLE_GAP, room / 2) : null;
    };
    const out: CentreHandle[] = [];
    if (s.mode !== 'vertical' && x >= 0 && x <= v.width) {
      const at = beside(v.panY, v.panY + v.docHeight * v.zoom, v.height);
      if (at !== null) out.push({ axis: 'x', x, y: at });
    }
    if (s.mode !== 'horizontal' && y >= 0 && y <= v.height) {
      const at = beside(v.panX, v.panX + v.docWidth * v.zoom, v.width);
      if (at !== null) out.push({ axis: 'y', x: at, y });
    }
    return out;
  }

  private _handleAt(p: Point, touch: boolean): CentreHandle | null {
    const v = this._host.view();
    const inDoc = p.x >= v.panX && p.y >= v.panY && p.x <= v.panX + v.docWidth * v.zoom && p.y <= v.panY + v.docHeight * v.zoom;
    if (inDoc) return null;
    const r = touch ? HIT_TOUCH : HIT_MOUSE;
    return this.handles().find(h => Math.abs(p.x - h.x) <= r && Math.abs(p.y - h.y) <= r) ?? null;
  }

  /** Where a point's copies are, itself left out; for showing the brush at each. */
  copiesOf(at: Point): Point[] {
    if (!this.visible || this.placing) return [];
    const v = this._host.view();
    const x = (at.x - v.panX) / v.zoom, y = (at.y - v.panY) / v.zoom;
    return symmetryTransforms(this.settings, v.docWidth, v.docHeight).slice(1).map(t => {
      const p = applyTransform(t, x, y);
      return { x: v.panX + p.x * v.zoom, y: v.panY + p.y * v.zoom };
    });
  }

  /** Draws the guides, clipped to the document, and the handles beside it. `ctx` is in view pixels. */
  draw(ctx: CanvasRenderingContext2D) {
    const s = this.settings;
    const v = this._host.view();
    const c = symmetryCentre(s, v.docWidth, v.docHeight);
    const cx = v.panX + c.x * v.zoom, cy = v.panY + c.y * v.zoom;
    const far = Math.hypot(v.docWidth, v.docHeight) * v.zoom;
    ctx.save();
    ctx.save();
    ctx.beginPath();
    ctx.rect(v.panX, v.panY, v.docWidth * v.zoom, v.docHeight * v.zoom);
    ctx.clip();
    const trace = (strong: boolean) => {
      ctx.beginPath();
      for (const ray of symmetryRays(s)) {
        if (ray.strong !== strong) continue;
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + Math.cos(ray.angle) * far, cy + Math.sin(ray.angle) * far);
      }
    };
    for (const strong of [false, true]) {
      trace(strong);
      ctx.globalAlpha = strong ? 1 : 0.55;
      // A light line under a dashed dark one shows on any art.
      ctx.setLineDash([]);
      ctx.lineWidth = 1.25;
      ctx.strokeStyle = 'rgba(255,255,255,0.7)';
      ctx.stroke();
      ctx.setLineDash([5, 5]);
      ctx.strokeStyle = 'rgba(52,104,224,0.9)';
      ctx.stroke();
    }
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
    for (const h of this.handles()) knob(h.x, h.y, HANDLE_RADIUS, h.axis === 'x' ? 0 : Math.PI / 2);
    if (this.placing) {
      const turn = s.mode === 'vertical' ? Math.PI / 2 : 0;
      knob(cx, cy, s.mode === 'horizontal' || s.mode === 'vertical' ? HANDLE_RADIUS : HANDLE_RADIUS + 5, turn);
    }
    ctx.restore();
  }
}
