import { LitElement, css, html, nothing, svg } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { live } from 'lit/directives/live.js';
import { curveThrough, MAX_CURVE_POINTS, type Channel, type Curve, type CurvePoint } from '../engine/adjustments.js';
import { histogramPath } from '../engine/histogram.js';
import { leaveByEnter, selectWhenPressed } from '../utils/focus-editor.js';
import { inOneStep } from '../utils/held-key.js';
import { adjustmentFieldStyles, CHANNEL_COLOURS } from './adjustment-styles.js';

/** How near a point a press takes hold of it, in CSS pixels, by mouse or pen and by a finger. */
const REACH = 12;
const TOUCH_REACH = 22;
/** How far outside the field a point is let go of to be removed. */
const OUT = 24;

const between = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

/** What a `curve-change` event says: the curve as it is now, and whether that is all of the change. */
export interface CurveChange {
  curve: Curve;
  done: boolean;
}

/** Where a point at `index` among `others` may be: not past those beside it. */
const roomAt = (others: Curve, index: number): [number, number] => [(others[index - 1]?.[0] ?? -1) + 1, (others[index]?.[0] ?? 256) - 1];

const withPoint = (others: Curve, index: number, point: CurvePoint): Curve => [...others.slice(0, index), point, ...others.slice(index)];

/**
 * A curve to be bent: a press adds a point or takes hold of one, a drag moves
 * it, and one let go of outside is gone. Each point has the keyboard's focus
 * in turn and moves with the arrow keys. It holds nothing but which point is
 * chosen; every change is asked for with `curve-change`.
 */
@customElement('curve-editor')
export class CurveEditor extends LitElement {
  static override styles = [adjustmentFieldStyles, css`
    :host {
      display: flex;
      flex: 0 1 auto;
      flex-direction: column;
      gap: 8px;
      min-height: calc(120px + var(--row));
    }

    .graph {
      flex: 0 1 240px;
      min-height: 112px;
      cursor: crosshair;
    }

    /* The field has the presses, with more room around a point than that shows. */
    .point {
      position: absolute;
      box-sizing: border-box;
      width: 11px;
      height: 11px;
      margin: -5.5px;
      padding: 0;
      border: 2px solid #1e1e1e;
      border-radius: 50%;
      background: #ddd;
      pointer-events: none;
    }

    .point.chosen {
      background: #5b8cf7;
      box-shadow: 0 0 0 1px #fff;
    }

    .point:focus-visible {
      outline-offset: 2px;
    }

    .row label {
      display: flex;
      flex: 1;
      align-items: center;
      gap: 6px;
    }

    .row .number {
      flex: 1;
      min-width: 0;
    }
  `];

  @property({ attribute: false }) curve: Curve = [[0, 0], [255, 255]];
  @property() channel: Channel = 'rgb';
  /** The histogram behind it. */
  @property({ attribute: false }) counts: Float64Array | null = null;

  @state() private _chosen: number | null = null;
  @state() private _status = '';

  /** The point being dragged: where it stands among the others, how far from the pointer, and the curve before and by now. */
  private _drag: { pointerId: number; index: number; others: Curve; by: CurvePoint; was: Curve; now: Curve } | null = null;
  /** The point that gets the keyboard's focus once it is there. */
  private _toFocus: number | null = null;
  /** Whether an arrow key that is held has moved a point. */
  private _byKey = false;

  override willUpdate(changed: Map<string, unknown>) {
    if (changed.has('channel') && changed.get('channel') !== undefined) this._chosen = this._drag = null;
  }

  override updated() {
    const point = this._toFocus === null ? undefined : this.shadowRoot!.querySelectorAll<HTMLButtonElement>('.point')[this._toFocus];
    if (!point) return;
    this._toFocus = null;
    point.focus();
  }

  private _ask(curve: Curve, done: boolean) {
    this.dispatchEvent(new CustomEvent<CurveChange>('curve-change', { detail: { curve, done } }));
  }

  private _askInDrag(curve: Curve) {
    this._drag!.now = curve;
    this._ask(curve, false);
  }

  private _focusPoint(index: number) {
    this._toFocus = index;
    this.requestUpdate();
  }

  // ── By pointer ─────────────────────────────

  /** Where the curve runs, which is what is within the field's border. */
  private get _box(): DOMRect {
    return this.shadowRoot!.querySelector('svg')!.getBoundingClientRect();
  }

  private _onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 || this._drag) return;
    const field = e.currentTarget as HTMLElement, { left, top, width, height } = this._box;
    const [x, y] = [(e.clientX - left) / width * 255, 255 - (e.clientY - top) / height * 255];
    const distance = ([input, output]: CurvePoint) => Math.hypot((input - x) / 255 * width, (output - y) / 255 * height);
    const { curve } = this, near = curve.reduce((a, b) => (distance(b) < distance(a) ? b : a));
    let index = curve.indexOf(near), others: Curve = curve.filter(point => point !== near), point: CurvePoint = near;
    if (distance(near) > (e.pointerType === 'touch' ? TOUCH_REACH : REACH)) {
      if (curve.length === MAX_CURVE_POINTS) {
        this._status = `A curve has ${MAX_CURVE_POINTS} points at the most`;
        return;
      }
      const input = Math.round(between(x, 0, 255)), at = curve.findIndex(([of]) => of >= input);
      point = [input, Math.round(between(y, 0, 255))];
      // Straight above or below a point there is no other: that comes here.
      if (at < 0 || curve[at][0] !== input) others = curve;
      else others = curve.filter((_, i) => i !== at);
      index = at < 0 ? curve.length : at;
    }
    field.setPointerCapture(e.pointerId);
    this._drag = { pointerId: e.pointerId, index, others, by: [point[0] - x, point[1] - y], was: curve, now: curve };
    this._chosen = index;
    if (point !== near) this._askInDrag(withPoint(others, index, point));
    this._focusPoint(index);
  };

  private _onPointerMove = (e: PointerEvent) => {
    const drag = this._drag;
    if (drag?.pointerId !== e.pointerId) return;
    const { left, top, right, bottom, width, height } = this._box;
    const isOut = e.clientX < left - OUT || e.clientX > right + OUT || e.clientY < top - OUT || e.clientY > bottom + OUT;
    if (isOut && drag.others.length > 1) {
      this._chosen = null;
      this._askInDrag(drag.others);
      return;
    }
    const [min, max] = roomAt(drag.others, drag.index);
    const input = Math.round(between((e.clientX - left) / width * 255 + drag.by[0], min, max));
    const output = Math.round(between(255 - (e.clientY - top) / height * 255 + drag.by[1], 0, 255));
    this._chosen = drag.index;
    this._askInDrag(withPoint(drag.others, drag.index, [input, output]));
  };

  private _onPointerEnd = (e: PointerEvent) => {
    if (this._drag?.pointerId !== e.pointerId) return;
    this._endDrag(e.type === 'pointercancel');
  };

  private _endDrag(back: boolean) {
    const { was, now, index } = this._drag!;
    this._drag = null;
    this._ask(back ? was : now, true);
    if (back) this._chosen = null;
    else if (this._chosen === null) this._chooseBeside(index);
  }

  /** The focus of a point that has gone goes to its neighbour, or the keyboard would be nowhere. */
  private _chooseBeside(index: number) {
    this._chosen = Math.max(0, index - 1);
    this._focusPoint(this._chosen);
  }

  // ── By key and with the fields ─────────────

  private _moveTo(index: number, input: number, output: number, done = true) {
    const others = this.curve.filter((_, i) => i !== index), [min, max] = roomAt(others, index);
    this._chosen = index;
    this._ask(withPoint(others, index, [Math.round(between(input, min, max)), Math.round(between(output, 0, 255))]), done);
  }

  private _remove(index: number) {
    if (this.curve.length < 3) {
      this._status = 'A curve has two points at least';
      return;
    }
    this._ask(this.curve.filter((_, i) => i !== index), true);
    this._chooseBeside(index);
  }

  /** Adds a point on the curve, where there is most room for one. */
  private _add() {
    const { curve } = this;
    if (curve.length === MAX_CURVE_POINTS) {
      this._status = `A curve has ${MAX_CURVE_POINTS} points at the most`;
      return;
    }
    const gaps = curve.slice(1).map(([input], i) => input - curve[i][0]), index = gaps.indexOf(Math.max(...gaps)) + 1;
    const input = Math.round((curve[index - 1][0] + curve[index][0]) / 2);
    // Two points next to each other are all the points there are.
    if (input === curve[index - 1][0] || input === curve[index][0]) return;
    this._ask(withPoint(curve, index, [input, Math.round(curveThrough(curve)(input))]), true);
    this._chosen = index;
    this._focusPoint(index);
  }

  private _onKeyDown(index: number, e: KeyboardEvent) {
    if (e.key === 'Escape' && this._drag) this._endDrag(true);
    else if (e.ctrlKey || e.metaKey || e.altKey) return;
    else if (e.key === 'Delete' || e.key === 'Backspace') this._remove(index);
    else {
      const [x, y] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key] ?? [0, 0];
      if (!x && !y) return;
      const by = e.shiftKey ? 10 : 1, [input, output] = this.curve[index];
      this._byKey = true;
      this._moveTo(index, input + x * by, output + y * by, false);
    }
    // These would act on the drawing, too.
    e.preventDefault();
    e.stopPropagation();
  }

  /** However long an arrow key is held, what it does is one step. */
  private _onKeyEnd = () => {
    if (!this._byKey) return;
    this._byKey = false;
    this._ask(this.curve, true);
  };

  private _onNumber(which: 0 | 1, value: number, done: boolean) {
    const index = this._chosen, point = index === null ? undefined : this.curve[index];
    if (index !== null && point && Number.isFinite(value)) {
      const [input, output] = point;
      this._moveTo(index, which === 0 ? value : input, which === 1 ? value : output, done);
    }
    // What was typed may be more than there was room for.
    this.requestUpdate();
  }

  // ── Render ─────────────────────────────────

  override render() {
    const { curve, counts, _chosen: chosen } = this, line = curveThrough(curve), colour = CHANNEL_COLOURS[this.channel];
    const path = Array.from({ length: 129 }, (_, i) => Math.min(255, i * 2)).map(x => `${x} ${(255 - line(x)).toFixed(1)}`).join('L');
    const point = chosen === null ? undefined : curve[chosen];
    const field = (label: string, name: string, which: 0 | 1) => {
      const change = inOneStep(({ valueAsNumber }, done) => this._onNumber(which, valueAsNumber, done));
      return html`
      <label>${label}
        <input class="number" type="number" min="0" max="255" step="1" aria-label=${name} ?disabled=${!point}
          .value=${live(point ? String(point[which]) : '')} @pointerdown=${selectWhenPressed} @keydown=${(e: KeyboardEvent) => { change(e); leaveByEnter(e); }}
          @change=${change} @keyup=${change} @blur=${change} /></label>`;
    };
    return html`
      <div class="graph" role="group" aria-label="Curve" aria-describedby="how"
        @mousedown=${(e: Event) => e.preventDefault()}
        @pointerdown=${this._onPointerDown}
        @pointermove=${this._onPointerMove}
        @pointerup=${this._onPointerEnd}
        @pointercancel=${this._onPointerEnd}
      >
        <svg viewBox="0 0 256 100" preserveAspectRatio="none" aria-hidden="true">
          ${counts ? svg`<path class="histogram" d=${histogramPath(counts)} fill=${colour} />` : nothing}
        </svg>
        <svg viewBox="0 0 255 255" preserveAspectRatio="none" aria-hidden="true">
          <path class="grid" d="M64 0V255M127.5 0V255M191 0V255M0 64H255M0 127.5H255M0 191H255M0 255L255 0" />
          <path class="line" d=${`M${path}`} stroke=${colour} />
        </svg>
        ${curve.map(([input, output], i) => html`
          <button class="point ${i === chosen ? 'chosen' : ''}" style=${`left: ${input / 2.55}%; bottom: ${output / 2.55}%`}
            aria-label=${`Point ${i + 1} of ${curve.length}: from ${input} to ${output}`} aria-pressed=${String(i === chosen)}
            @focus=${() => { this._chosen = i; }} @keydown=${(e: KeyboardEvent) => this._onKeyDown(i, e)}
            @keyup=${this._onKeyEnd} @blur=${this._onKeyEnd}
          ></button>`)}
      </div>
      <div class="row">
        ${field('In', 'Input of the point', 0)}
        ${field('Out', 'Output of the point', 1)}
        <button class="button icon" title="Add a point" aria-label="Add a point" @click=${() => this._add()}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg></button>
        <button class="button icon" title="Remove the point (Delete)" aria-label="Remove the point"
          aria-disabled=${String(!point || curve.length < 3)} @click=${() => { if (chosen !== null && point) this._remove(chosen); }}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M18 6l-1 14H7L6 6M9 6V3h6v3" /></svg></button>
      </div>
      <span id="how" class="sr-only">The arrow keys move a point, with Shift by 10, and Delete removes it.</span>
      <span class="sr-only" role="status">${this._status}</span>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'curve-editor': CurveEditor;
  }
}
