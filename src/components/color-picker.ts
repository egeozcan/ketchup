import { LitElement, html, css, svg, nothing, type PropertyValues } from 'lit';
import { customElement, property, query, state } from 'lit/decorators.js';
import { live } from 'lit/directives/live.js';
import { ContextConsumer } from '@lit/context';
import { drawingContext, type DrawingContextValue } from '../contexts/drawing-context.js';
import { editedMask } from '../engine/layer-mask.js';
import type { DrawingState } from '../types.js';
import {
  colourName, fillRing, fillSquare, greyName, hexOf, hsvOfRgb, hueName, parseHex, rgbOf, rgbOfHsv, ringAt, squareAt, type Hsv, type Rgb,
} from '../utils/colour.js';
import { NO_COLOUR_SETTINGS } from '../utils/colour-settings.js';
import { focusEditor, leaveByEnter, selectWhenPressed } from '../utils/focus-editor.js';
import { isForFocused } from '../utils/focus-origin.js';
import { changedStop, gradientPaint, hexOfStop } from '../utils/gradients.js';
import { inOneStep } from '../utils/held-key.js';
import type { ColourUse } from './colour-pick.js';
import './colour-swatches.js';
import './palette-view.js';
import { toolIcons } from './tool-icons.js';

/** The wheel, in CSS pixels: the ring's outer edge and the side of the square in it, as a rule and where there is less room; and how wide the ring is. */
const WHEEL = { size: 264, square: 144 };
const SMALL_WHEEL = { size: 232, square: 120 };
const RING = 26;
/** How far a finger may be beside the ring: outside, and on the square's side. */
const REACH_OUT = 14;
const REACH_IN = 4;

/** Whether something is painted, or picked, with this tool: a colour, or on a mask its grey. */
export function takesPaint({ activeTool, smudge }: DrawingState): boolean {
  return !['select', 'move', 'crop', 'hand', 'eraser', 'stamp', 'liquify'].includes(activeTool)
    // Smudging has none of its own, but for the paint a finger begins with.
    && (activeTool !== 'smudge' || smudge.finger);
}

/** Whether the bar, or the phone's sheet, has a colour to choose with this tool. */
export function hasColour(state: DrawingState): boolean {
  return takesPaint(state) && editedMask(state) === null;
}

/** Another colour for a use that the app keeps none for; `done` once nothing is held any more that brought it. */
export type ColourChangeEvent = CustomEvent<{ colour: string; done: boolean }>;

interface Chosen {
  /** What the numbers were worked out from, or give. */
  hex: string;
  hsv: Hsv;
}

/** How far a key goes on a slider from `least` to `most`: by 1, with Shift by 10, or to an end; null for another key. */
function goTo(e: KeyboardEvent, from: number, least: number, most: number): number | null {
  const by = e.shiftKey ? 10 : 1;
  switch (e.key) {
    case 'ArrowRight':
    case 'ArrowUp': return from + by;
    case 'ArrowLeft':
    case 'ArrowDown': return from - by;
    case 'PageUp': return from + 10;
    case 'PageDown': return from - 10;
    case 'Home': return least;
    case 'End': return most;
  }
  return null;
}

const percent = (share: number): number => Math.round(share * 100);
const within = (n: number, most: number): number => Math.max(0, Math.min(most, n));
const chevron = svg`<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3.5L10.5 8 6 12.5"/></svg>`;

/**
 * Chooses the stroke's or the fill's colour, or that of a gradient's stop: by a ring for the hue round a
 * square for saturation and brightness, by numbers, from the drawing, or one
 * of those there were. The colour itself is the app's, six hex digits; here
 * are only the real numbers that it is given by, so that black keeps the hue
 * it was dragged from, say. (For a gradient map's stop it is whoever shows
 * this who gives the colour, `given`, and gets another by `colour-change`.)
 * Leaves its panel, or the phone's sheet, by `pick-from-drawing`.
 */
@customElement('color-picker')
export class ColorPicker extends LitElement {
  static override styles = css`
    :host {
      display: flex;
      flex-direction: column;
      box-sizing: border-box;
      gap: 8px;
      width: 264px;
      min-height: 0;
      color: #ddd;
      font-family: system-ui, sans-serif;
      font-size: 0.8125rem;
    }

    :host(:is([sheet], [small])) {
      width: 100%;
    }

    button {
      margin: 0;
      font: inherit;
      cursor: pointer;
      touch-action: manipulation;
    }

    [role='tablist'] {
      display: flex;
      flex: none;
      gap: 2px;
      padding: 2px;
      border-radius: 6px;
      background: #2a2a2a;
    }

    [role='tab'] {
      display: flex;
      flex: 1;
      align-items: center;
      justify-content: center;
      gap: 6px;
      min-height: 28px;
      border: none;
      border-radius: 4px;
      background: none;
      color: #bbb;
    }

    [role='tab'][aria-selected='true'] {
      background: #555;
      color: #fff;
    }

    .chip {
      width: 14px;
      height: 14px;
      border-radius: 3px;
      box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.3);
      forced-color-adjust: none;
    }

    .body {
      display: flex;
      flex-direction: column;
      gap: 8px;
      min-height: 0;
    }

    /* What takes a press for the wheel: a finger may be a bit beside the ring. (A press goes by the round outline.) */
    .wheel {
      position: relative;
      flex: none;
      align-self: center;
      width: 264px;
      height: 264px;
      margin: -8px -14px;
      padding: 14px;
      border-radius: 50%;
      cursor: crosshair;
      touch-action: none;
      user-select: none;
      -webkit-user-select: none;
      forced-color-adjust: none;
    }

    :host([small]) .wheel {
      width: 232px;
      height: 232px;
    }

    canvas {
      position: absolute;
      display: block;
      image-rendering: pixelated;
      pointer-events: none;
    }

    .marker {
      position: absolute;
      box-sizing: border-box;
      width: 20px;
      height: 20px;
      margin: -10px;
      border: 2px solid #fff;
      border-radius: 50%;
      box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.65), inset 0 0 0 1px rgba(0, 0, 0, 0.35);
      pointer-events: none;
    }

    .square-marker {
      width: 14px;
      height: 14px;
      margin: -7px;
      transition: scale 0.12s;
    }

    /* The ring is turned, and the colour stays as it is: so that it doesn't look broken. */
    .square-marker.swollen {
      scale: 2;
    }

    @media (prefers-reduced-motion: reduce) {
      .square-marker {
        transition: none;
      }
    }

    /* The controls are where their markers are, for whoever goes by touch with a screen reader. */
    .wheel input {
      position: absolute;
      width: 24px;
      height: 24px;
      margin: -12px;
      opacity: 0;
      pointer-events: none;
    }

    .wheel input:focus-visible ~ .marker {
      box-shadow: 0 0 0 1px #000, 0 0 0 3px #fff, 0 0 0 4px #000, inset 0 0 0 1px rgba(0, 0, 0, 0.35);
    }

    .note {
      flex: none;
      min-height: 1.125rem;
      margin: 0;
      color: #bbb;
      font-size: 0.75rem;
      line-height: 1.125rem;
      text-align: center;
    }

    .row {
      display: flex;
      flex: none;
      align-items: stretch;
      gap: 8px;
      --height: 32px;
    }

    .halves {
      display: flex;
      flex: 1;
      min-width: 0;
      height: var(--height);
      border-radius: 6px;
      box-shadow: 0 0 0 1px #555;
      overflow: hidden;
      forced-color-adjust: none;
    }

    .halves > * {
      flex: 1;
      min-width: 0;
      padding: 0;
      border: none;
      border-radius: 0;
    }

    .now {
      box-shadow: -1px 0 rgba(255, 255, 255, 0.25);
    }

    .before:focus-visible {
      outline: 2px solid #fff;
      outline-offset: -3px;
      box-shadow: inset 0 0 0 1px #000;
    }

    input[type='text'],
    input[type='number'] {
      box-sizing: border-box;
      width: 100%;
      min-width: 0;
      height: 26px;
      margin: 0;
      padding: 0 0.375rem;
      border: 1px solid #555;
      border-radius: 4px;
      background: #333;
      color: #eee;
      font: inherit;
      font-variant-numeric: tabular-nums;
    }

    input[type='number'] {
      appearance: textfield;
      -moz-appearance: textfield;
    }

    input::-webkit-inner-spin-button {
      display: none;
    }

    .row input[type='text'] {
      width: 5.25rem;
      height: var(--height);
      font-family: ui-monospace, monospace;
      font-size: 0.8125rem;
    }

    input[type='text']:focus-visible,
    input[type='number']:focus-visible {
      outline: 2px solid #9dbbff;
      outline-offset: 0;
    }

    input[aria-invalid='true'] {
      border-color: #f88;
      outline-color: #f88;
    }

    .pick {
      display: flex;
      align-items: center;
      gap: 6px;
      height: var(--height);
      padding: 0 0.5rem;
      border: 1px solid #555;
      border-radius: 6px;
      background: #444;
      color: #ddd;
    }

    .pick svg {
      width: 16px;
      height: 16px;
    }

    @media (hover: hover) {
      .pick:hover {
        background: #555;
        color: #fff;
      }
    }

    button:focus-visible {
      outline: 2px solid #5b8cf7;
      outline-offset: 1px;
    }

    /* Scrolls below the wheel, unless there is hardly any room for that. */
    .below {
      display: flex;
      flex: 0 1 auto;
      flex-direction: column;
      gap: 6px;
      min-height: 0;
      margin: 0 -8px;
      padding: 1px 8px 2px;
      overflow-x: hidden;
      overflow-y: auto;
      overscroll-behavior: contain;
      scrollbar-width: thin;
      scrollbar-color: #666 transparent;
    }

    .below > * {
      flex: none;
    }

    @media (max-height: 560px) {
      :host(:not([wide])) .below {
        flex: none;
        overflow: visible;
      }

      :host(:not([wide])) palette-view {
        --above: 8px;
        --below: 12px;
        margin-top: 2px;
      }
    }

    :host([sheet]) .below {
      flex: none;
      overflow: visible;
    }

    :host([sheet]) palette-view {
      --ground: #2c2c2c;
      --above: 8px;
      --below: 8px;
      margin-top: 2px;
    }

    h3 {
      margin: 0;
      color: #999;
      font-size: 0.6875rem;
      font-weight: 600;
      letter-spacing: 0.04em;
      text-transform: uppercase;
    }

    .numbers-button {
      display: flex;
      align-items: center;
      align-self: flex-start;
      gap: 4px;
      min-height: 24px;
      padding: 0 4px 0 0;
      border: none;
      border-radius: 4px;
      background: none;
      color: #bbb;
    }

    .numbers-button svg {
      transition: rotate 0.12s;
    }

    .numbers-button[aria-expanded='true'] svg {
      rotate: 90deg;
    }

    .numbers {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr) 3.25rem;
      align-items: center;
      gap: 4px 8px;
    }

    .numbers label,
    .numbers .label {
      color: #aaa;
    }

    .numbers input[type='range'] {
      width: 100%;
      min-width: 0;
      margin: 0;
      accent-color: #5b8cf7;
    }

    .bytes {
      display: grid;
      grid-template-columns: repeat(3, auto minmax(0, 1fr));
      grid-column: 1 / -1;
      align-items: center;
      gap: 6px;
    }

    .bytes label {
      display: contents;
    }

    @media (pointer: coarse) {
      [role='tab'],
      .numbers-button {
        min-height: 40px;
      }

      .row {
        --height: 40px;
      }

      .numbers input {
        height: 36px;
      }
    }

    :host([sheet]) [role='tab'],
    :host([sheet]) .numbers-button {
      min-height: 44px;
    }

    :host([sheet]) .numbers {
      gap: 8px;
    }

    :host([sheet]) .row {
      --height: 44px;
    }

    :host([sheet]) .numbers input {
      height: 44px;
    }

    :host([sheet]) .row input[type='text'],
    :host([sheet]) .numbers input[type='number'] {
      /* Smaller, and a phone's browser zooms in on it. */
      font-size: 1rem;
    }

    :host([sheet]) .row input[type='text'] {
      width: 6.25rem;
    }

    :host([sheet]) .numbers {
      grid-template-columns: auto minmax(0, 1fr) 3.75rem;
    }

    /* Beside the wheel stands all else, tabs too, for nine swatches in a row as below it. */
    :host([wide]) {
      position: relative;
      width: calc(264px + 16px + var(--beside, 264px));
      max-width: 100%;
      /* As high as the wheel is with its note. */
      min-height: 302px;
    }

    :host([wide]) .body {
      display: grid;
      grid-template: auto minmax(0, 1fr) 18px / 264px minmax(0, 1fr);
      flex: 1 1 auto;
      gap: 8px 16px;
    }

    :host([wide]) .wheel {
      grid-area: 1 / 1 / 3 / 2;
      align-self: start;
      justify-self: center;
    }

    :host([wide]) .note {
      grid-area: 3 / 1;
    }

    :host([wide]) .row {
      grid-area: 1 / 2;
    }

    :host([wide]) .below {
      grid-area: 2 / 2 / 4 / 3;
      /* The panel scrolls too, where it is lower than the wheel. */
      overscroll-behavior: auto;
    }

    :host([wide]) [role='tablist'] {
      position: absolute;
      top: 0;
      left: 280px;
      right: 0;
    }

    :host([wide][both]) .row {
      margin-top: 40px;
    }

    @media (pointer: coarse) {
      :host([wide]) {
        --beside: 396px;
      }

      :host([wide][both]) .row {
        margin-top: 52px;
      }
    }

    :host([sheet][wide]) {
      width: 100%;
    }

    /* On a page of its own the heading of that stands above the wheel. */
    :host([wide]:is([sheet], [of='stop'])) .wheel {
      margin-top: 40px;
    }

    :host([sheet][wide][both]) .row {
      margin-top: 56px;
    }
  `;

  /** Which colour is chosen. */
  @property() of: ColourUse = 'stroke';
  /** Whether it can be switched to the other. */
  @property({ type: Boolean }) both = false;
  /** The swatches go beside the wheel, as there isn't the room for them below it. The numbers are the last thing then, so that they are in nobody's way. */
  @property({ type: Boolean }) wide = false;
  /** The wheel is a bit smaller, and the whole as wide as what it is in. */
  @property({ type: Boolean, reflect: true }) small = false;
  /** The colour there is, for a use that the app keeps none for. */
  @property({ attribute: false }) given = '';

  @query('.wheel') private _wheel!: HTMLElement | null;
  @query('.ring') private _ring!: HTMLCanvasElement | null;
  @query('.square') private _square!: HTMLCanvasElement | null;
  @query('.hue-input') private _hueInput!: HTMLInputElement | null;

  private _ctx = new ContextConsumer(this, { context: drawingContext, subscribe: true });
  private _chosen: Record<ColourUse, Chosen | null> = { stroke: null, fill: null, stop: null, map: null };
  /** What the app had said they are as this was last drawn. */
  private _told: Record<ColourUse, string | null> = { stroke: null, fill: null, stop: null, map: null };
  /** The colours there were as this was opened. */
  private _before: Record<ColourUse, string> | null = null;
  /** The press on the ring or the square that is under way. */
  private _drag: { id: number; on: 'ring' | 'square' } | null = null;
  /** The ring is being turned. */
  @state() private _turning = false;
  /** It was turned while the colour had no hue. */
  @state() private _turnedGrey = false;
  /** Of the two that the square is for the keyboard, the one that has it. */
  @state() private _side: 's' | 'v' = 's';
  /** What is being typed as hex. */
  @state() private _typed: string | null = null;
  /** What ring and square were painted for. */
  private _ringSize = 0;
  private _squareKey = '';
  /** Something is held, and a colour that came of it was given back as one that goes on changing. */
  private _isHeld = false;
  private _unfinished = false;

  private get _wheelSize(): typeof WHEEL { return this.small ? SMALL_WHEEL : WHEEL; }

  private get ctx(): DrawingContextValue { return this._ctx.value!; }

  private get _now(): Chosen { return this._chosen[this.of]!; }

  /** Brings the keyboard to the ring. */
  focusRing() {
    void this.updateComplete.then(() => this._hueInput?.focus({ preventScroll: true }));
  }

  constructor() {
    super();
    this.addEventListener('keydown', e => this.takeUndo(e));
  }

  /** Ctrl/Cmd+Z in it, or on what is around it in its panel, where a press beside its controls leaves the focus. */
  takeUndo(e: KeyboardEvent) {
    this.renderRoot.querySelector('palette-view')?.takeUndo(e);
  }

  override connectedCallback() {
    super.connectedCallback();
    // Other device pixels, or another place on them.
    window.addEventListener('resize', this._paint);
  }

  override disconnectedCallback() {
    super.disconnectedCallback();
    window.removeEventListener('resize', this._paint);
    // (Whoever has the colour otherwise knows best what becomes of what is held as this goes.)
    if (this.of !== 'map') this._hold(false);
  }

  override willUpdate(changed: PropertyValues<this>) {
    if (!this._ctx.value) return;
    this.toggleAttribute('sheet', this.ctx.isMobile);
    const { strokeColor, fillColor } = this.ctx.state, stroke = parseHex(strokeColor) ?? '#000000', fill = parseHex(fillColor) ?? '#000000';
    const now = { stroke, fill, stop: this.of === 'stop' ? this._stopColour : stroke, map: parseHex(this.given) ?? '#000000' };
    this._before ??= now;
    for (const of of ['stroke', 'fill', 'stop', 'map'] as const) {
      const hex = now[of], known = this._chosen[of];
      // The app says what was chosen here only after this may have been drawn anew: the colour before that is no choice of anybody's.
      if (hex === this._told[of]) continue;
      this._told[of] = hex;
      // Set by something else than this.
      if (known?.hex !== hex) this._chosen[of] = { hex, hsv: hsvOfRgb(rgbOf(hex), known?.hsv) };
    }
    if (changed.has('of')) {
      this._typed = null;
      this._turnedGrey = false;
    }
  }

  override updated() {
    this._paint();
  }

  // ── Choosing ──────────────────────────────────────────────

  private _choose(hsv: Hsv) {
    this._set(hexOf(...rgbOfHsv(hsv)), hsv);
  }

  /** A colour that is given as such. */
  private _chooseHex(hex: string) {
    this._set(hex, hsvOfRgb(rgbOf(hex), this._now.hsv));
  }

  private _set(hex: string, hsv: Hsv) {
    const { hex: before } = this._now;
    this._chosen[this.of] = { hex, hsv };
    if (greyName(hex) === null) this._turnedGrey = false;
    if (hex === before) this.requestUpdate();
    else if (this.of === 'fill') this.ctx.setFillColor(hex);
    else if (this.of === 'stroke') this.ctx.setStrokeColor(hex);
    else if (this.of === 'map') this._giveBack(hex, !this._isHeld);
    else {
      const { gradient: { stops }, gradientStop } = this.ctx.state;
      this.ctx.setGradient({ stops: changedStop(stops, gradientStop, { colour: hex }) });
    }
  }

  private _giveBack(colour: string, done: boolean) {
    this._unfinished = !done;
    this.dispatchEvent(new CustomEvent('colour-change', { detail: { colour, done } }) satisfies ColourChangeEvent);
  }

  /** What the chosen stop of the gradient has, be it one of the drawing's colours or a mask's grey. */
  private get _stopColour(): string {
    const { state } = this.ctx, { gradient: { stops }, gradientStop } = state;
    return hexOfStop(stops[gradientStop] ?? stops[0], gradientPaint(state));
  }

  /** While something is held here, a gradient that is open only shows what comes of it. */
  private _hold(isHeld: boolean) {
    this._isHeld = isHeld;
    if (this.of !== 'map') this._ctx.value?.holdGradient?.(isHeld);
    else if (!isHeld && this._unfinished) this._giveBack(this._now.hex, true);
  }

  /** (A grey stays what it is by it.) */
  private _turn(h: number) {
    this._turnedGrey = greyName(this._now.hex) !== null;
    this._choose({ ...this._now.hsv, h });
  }

  // ── The wheel ─────────────────────────────────────────────

  private _onWheelDown = (e: PointerEvent) => {
    if (e.button !== 0 || this._drag) return;
    const ring = this._ring!.getBoundingClientRect(), { size } = this._wheelSize, scale = size / ring.width;
    const off = Math.hypot(e.clientX - ring.left - ring.width / 2, e.clientY - ring.top - ring.height / 2) * scale;
    if (off > size / 2 + REACH_OUT) return;
    const on = off >= size / 2 - RING - REACH_IN ? 'ring' : 'square';
    this._drag = { id: e.pointerId, on };
    this._turning = on === 'ring';
    this._hold(true);
    // Wherever it goes from here it is the ring's or the square's.
    try { this._wheel!.setPointerCapture(e.pointerId); } catch { /* already gone */ }
    // Its arrow keys go on from there.
    (on === 'ring' ? this._hueInput : this._sideInput(this._side))?.focus({ preventScroll: true });
    this._follow(e);
  };

  private _onWheelMove = (e: PointerEvent) => {
    if (this._drag?.id === e.pointerId) this._follow(e);
  };

  private _onWheelUp = (e: PointerEvent) => {
    if (this._drag?.id !== e.pointerId) return;
    this._drag = null;
    this._turning = false;
    this._hold(false);
  };

  /** Takes what the pixel under the pointer stands for, which is the colour it shows. */
  private _follow(e: PointerEvent) {
    const isRing = this._drag!.on === 'ring', canvas = isRing ? this._ring! : this._square!;
    const { left, top, width, height } = canvas.getBoundingClientRect(), n = canvas.width;
    const x = Math.floor((e.clientX - left) / width * n), y = Math.floor((e.clientY - top) / height * n);
    if (isRing) this._turn(ringAt(x, y, n));
    else this._choose({ ...this._now.hsv, ...squareAt(x, y, n) });
  }

  /** What was pressed has the focus already, and what holds it isn't to get it. */
  private _onWheelMouseDown = (e: Event) => e.preventDefault();

  private _sideInput(side: 's' | 'v'): HTMLInputElement | null {
    return this.renderRoot.querySelector<HTMLInputElement>(`.${side}-input`);
  }

  private _onHueKey = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const to = goTo(e, Math.round(this._now.hsv.h), 0, 359);
    if (to === null) return;
    e.preventDefault();
    e.stopPropagation();
    this._turning = true;
    this._hold(true);
    this._turn((to + 360) % 360);
  };

  private _onHueKeyUp = () => {
    this._turning = false;
    this._letGo();
  };

  /** (A key that ends with a press on the wheel under way ends nothing.) */
  private _letGo = () => { if (!this._drag) this._hold(false); };

  /** ← and → are for the saturation, ↑ and ↓ for the brightness, whichever has the focus. */
  private _onSquareKey = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const side = e.key === 'ArrowLeft' || e.key === 'ArrowRight' ? 's' : e.key === 'ArrowUp' || e.key === 'ArrowDown' ? 'v' : this._side;
    const to = goTo(e, percent(this._now.hsv[side]), 0, 100);
    if (to === null) return;
    e.preventDefault();
    e.stopPropagation();
    this._side = side;
    this._sideInput(side)?.focus({ preventScroll: true });
    this._hold(true);
    this._choose({ ...this._now.hsv, [side]: within(to, 100) / 100 });
  };

  /**
   * Fills ring and square pixel by pixel, one for each of the screen's: the
   * ring for each size, the square for each hue. They are put on the screen's
   * pixels, or what shows would be mixed from two.
   */
  private _paint = () => {
    const wheel = this._wheel, ring = this._ring, square = this._square;
    if (!wheel || !ring || !square) return;
    const density = window.devicePixelRatio || 1, side = (size: number) => Math.round(size * density);
    const { size: whole, square: inner } = this._wheelSize, size = side(whole), n = side(inner);
    // Where the wheel's own corner is off the grid, by less than half a pixel.
    const { left, top } = wheel.getBoundingClientRect(), off = (at: number) => (Math.round(at * density) - at * density) / density;
    const lay = (canvas: HTMLCanvasElement, pixels: number) => {
      const inset = Math.round((REACH_OUT + (whole - pixels / density) / 2) * density) / density;
      Object.assign(canvas.style, {
        left: `${inset + off(left)}px`, top: `${inset + off(top)}px`, width: `${pixels / density}px`, height: `${pixels / density}px`,
      });
      if (canvas.width !== pixels) canvas.width = canvas.height = pixels;
    };
    const paint = (canvas: HTMLCanvasElement, fill: (data: Uint8ClampedArray, n: number) => void) => {
      const image = new ImageData(canvas.width, canvas.height);
      fill(image.data, canvas.width);
      canvas.getContext('2d')!.putImageData(image, 0, 0);
    };
    lay(ring, size);
    lay(square, n);
    if (size !== this._ringSize) {
      this._ringSize = size;
      paint(ring, (data, n) => fillRing(data, n, n / 2 - RING * density, n / 2 - 0.5));
    }
    const { h } = this._now.hsv, key = `${n} ${h}`;
    if (key !== this._squareKey) {
      this._squareKey = key;
      paint(square, (data, n) => fillSquare(data, n, h));
    }
  };

  private _renderWheel() {
    const { hex, hsv: { h, s, v } } = this._now, note = this._note, degrees = Math.round(h) % 360;
    // On the pixels' middles, whose first and last are the ends.
    const turn = h * Math.PI / 180, { size, square } = this._wheelSize, middle = REACH_OUT + size / 2, r = (size - RING) / 2;
    const at = `left:${middle + r * Math.sin(turn)}px;top:${middle - r * Math.cos(turn)}px`;
    const corner = REACH_OUT + (size - square) / 2, on = `left:${corner + 0.5 + s * (square - 1)}px;top:${corner + 0.5 + (1 - v) * (square - 1)}px`;
    const side = (key: 's' | 'v', label: string) => html`
      <input type="range" class="${key}-input" min="0" max="100" step="1" aria-label=${label} aria-valuetext="${percent(this._now.hsv[key])}%"
        style=${on} tabindex=${this._side === key ? '0' : '-1'} .value=${live(String(percent(this._now.hsv[key])))}
        @focus=${() => { this._side = key; }} @keydown=${this._onSquareKey} @keyup=${this._letGo} @blur=${this._letGo}
        @input=${(e: Event) => this._choose({ ...this._now.hsv, [key]: Number((e.target as HTMLInputElement).value) / 100 })} />`;
    return html`
      <div class="wheel" @pointerdown=${this._onWheelDown} @pointermove=${this._onWheelMove} @pointerup=${this._onWheelUp}
        @pointercancel=${this._onWheelUp} @lostpointercapture=${this._onWheelUp} @mousedown=${this._onWheelMouseDown}>
        <canvas class="ring"></canvas>
        <canvas class="square"></canvas>
        <div>
          <input type="range" class="hue-input" min="0" max="359" step="1" aria-label="Hue"
            aria-valuetext=${`${degrees}\u00b0, ${hueName(degrees)}${note ? `. ${note}` : ''}`}
            style=${at} .value=${live(String(degrees))}
            @keydown=${this._onHueKey} @keyup=${this._onHueKeyUp} @blur=${this._onHueKeyUp}
            @input=${(e: Event) => this._turn(Number((e.target as HTMLInputElement).value))} />
          <span class="marker" style="${at};background:${hexOf(...rgbOfHsv({ h, s: 1, v: 1 }))}"></span>
        </div>
        <div role="group" aria-label="Saturation and brightness">
          ${side('s', 'Saturation')}
          ${side('v', 'Brightness')}
          <span class="marker square-marker ${this._turning && this._turnedGrey ? 'swollen' : ''}" style="${on};background:${hex}"></span>
        </div>
      </div>
      <p class="note">${note}</p>
    `;
  }

  /** Why the ring did nothing to the colour, if it was turned. */
  private get _note(): string {
    const grey = this._turnedGrey ? greyName(this._now.hex) : null;
    return grey ? `${grey} has no hue. Now choose in the square.` : '';
  }

  // ── Numbers ───────────────────────────────────────────────

  /** A field for a whole number, which takes effect as it is left. What is none, or what it says already, changes nothing. */
  private _field(label: string, shown: number, most: number, change: (n: number) => void, unit = '') {
    return html`
      <input type="number" min="0" max=${most} step="1" aria-label=${unit ? `${label}, in ${unit}` : label} .value=${live(String(shown))}
        @pointerdown=${selectWhenPressed} @keydown=${this.ctx.isMobile ? leaveByEnter : nothing}
        @change=${(e: Event) => {
          const input = e.target as HTMLInputElement, typed = input.valueAsNumber;
          if (!Number.isFinite(typed) || typed === shown) input.value = String(shown);
          else {
            change(within(Math.round(typed), most));
            // (Where it is out of range the number there is now may be the one before.)
            this.requestUpdate();
          }
        }} />`;
  }

  private _renderNumbers(open: boolean) {
    return html`
      <button type="button" class="numbers-button" aria-expanded=${String(open)} aria-controls="numbers" @click=${this._onNumbersButton}>${chevron}Numbers</button>
      ${open ? this._renderNumberFields() : nothing}`;
  }

  private _onNumbersButton = () => {
    const open = !this.ctx.colours?.numbers;
    this.ctx.setColours({ numbers: open });
    // Beside the wheel they open below a palette that may be long.
    if (open && this.wide) requestAnimationFrame(() => this.renderRoot.querySelector('#numbers')?.scrollIntoView({ block: 'nearest' }));
  };

  private _renderNumberFields() {
    const { hex, hsv } = this._now, rgb = rgbOf(hex);
    const row = (label: string, shown: number, most: number, unit: string, change: (n: number) => void, typed = most) => {
      const slide = inOneStep(({ valueAsNumber }, done) => {
        this._hold(!done);
        change(valueAsNumber);
      });
      return html`
        <span class="label" aria-hidden="true">${label}</span>
        <input type="range" min="0" max=${most} step="1" aria-label=${label} aria-valuetext=${`${shown}${unit === 'percent' ? '%' : '\u00b0'}`}
          .value=${live(String(shown))} @input=${slide} @change=${slide} @keydown=${slide} @keyup=${slide} @blur=${slide} />
        ${this._field(label, shown, typed, change, unit)}`;
    };
    const byte = (label: string, i: number) => html`
      <label><span aria-hidden="true">${label}</span>${this._field(label, rgb[i], 255, n => this._chooseHex(hexOf(...rgb.map((old, k) => (k === i ? n : old)) as unknown as Rgb)))}</label>`;
    return html`
      <div class="numbers" id="numbers" role="group" aria-label="Numbers">
        ${row('Hue', Math.round(hsv.h) % 360, 359, 'degrees', h => this._turn(h % 360), 360)}
        ${row('Saturation', percent(hsv.s), 100, 'percent', s => this._choose({ ...hsv, s: s / 100 }))}
        ${row('Brightness', percent(hsv.v), 100, 'percent', v => this._choose({ ...hsv, v: v / 100 }))}
        <div class="bytes">${byte('Red', 0)}${byte('Green', 1)}${byte('Blue', 2)}</div>
      </div>
    `;
  }

  /** Six digits count as they are typed, three once that is over, and what is no colour goes back then. */
  private _onHexInput = (e: Event) => {
    const { value } = e.target as HTMLInputElement, hex = parseHex(value);
    this._typed = value;
    if (hex && value.trim().replace('#', '').length === 6) this._chooseHex(hex);
  };

  private _onHexDone = () => {
    const hex = parseHex(this._typed ?? '');
    this._typed = null;
    if (hex) this._chooseHex(hex);
  };

  // ──────────────────────────────────────────────────────────

  private _switchTo(of: ColourUse) {
    if (of !== this.of) this.dispatchEvent(new CustomEvent<ColourUse>('of-change', { detail: of }));
  }

  private _onTabKey = (e: KeyboardEvent) => {
    // After a press they go on in the text, or wherever they went before.
    if (!isForFocused(e) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    this._switchTo(e.key === 'Home' ? 'stroke' : e.key === 'End' || this.of === 'stroke' ? 'fill' : 'stroke');
    void this.updateComplete.then(() => this.renderRoot.querySelector<HTMLElement>('[role=tab][aria-selected=true]')?.focus());
  };

  private _renderTabs() {
    const { stroke, fill } = this._chosen;
    const tab = (of: ColourUse, label: string, hex: string) => html`
      <button type="button" role="tab" id="tab-${of}" aria-selected=${String(this.of === of)} aria-controls="picker" tabindex=${this.of === of ? '0' : '-1'}
        @click=${() => this._switchTo(of)} @keydown=${this._onTabKey}><span class="chip" style="background:${hex}"></span>${label}</button>`;
    return html`<div role="tablist" aria-label="Whose colour">${tab('stroke', 'Stroke', stroke!.hex)}${tab('fill', 'Fill', fill!.hex)}</div>`;
  }

  private _onPick = () => {
    const { of, ctx } = this;
    this.dispatchEvent(new CustomEvent('pick-from-drawing'));
    if (of !== 'map') ctx.pickFromDrawing(of);
  };

  private _onTake = (e: CustomEvent<string>) => this._chooseHex(e.detail);

  override render() {
    if (!this._ctx.value) return nothing;
    const { hex } = this._now, before = this._before![this.of], { recent, numbers } = this.ctx.colours ?? NO_COLOUR_SETTINGS;
    const typed = this._typed, isWrong = typed !== null && parseHex(typed) === null;
    return html`
      ${this.both ? this._renderTabs() : nothing}
      <div class="body" role=${this.both ? 'tabpanel' : nothing} id="picker" aria-labelledby=${this.both ? `tab-${this.of}` : nothing}>
        ${this._renderWheel()}
        <div class="row">
          <div class="halves">
            <button type="button" class="before" style="background:${before}" title="Before: ${before}. Go back to it" aria-label=${`Before: ${colourName(before)}, ${before}. Go back to it`}
              @click=${() => this._chooseHex(before)}></button>
            <span class="now" style="background:${hex}" role="img" title="Now: ${hex}" aria-label=${`Now: ${colourName(hex)}, ${hex}`}></span>
          </div>
          <input type="text" aria-label="Hex" title="Three or six hex digits" spellcheck="false" autocomplete="off" autocapitalize="off" maxlength="9"
            aria-invalid=${isWrong ? 'true' : nothing} .value=${live(typed ?? hex)}
            @pointerdown=${selectWhenPressed} @keydown=${this.ctx.isMobile ? leaveByEnter : nothing}
            @input=${this._onHexInput} @change=${this._onHexDone} @blur=${this._onHexDone} />
          <button type="button" class="pick" title="Pick from the drawing" aria-label="Pick from the drawing" @click=${this._onPick}>${toolIcons.eyedropper}Pick</button>
        </div>
        <div class="below">
          ${this.wide ? nothing : this._renderNumbers(numbers)}
          ${recent.length ? html`
            <h3 id="recent">Recent</h3>
            <colour-swatches role="group" aria-labelledby="recent" .colours=${recent} present=${hex} @take=${this._onTake}></colour-swatches>
          ` : nothing}
          <palette-view present=${hex} @take=${this._onTake}></palette-view>
          ${this.wide ? this._renderNumbers(numbers) : nothing}
        </div>
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'color-picker': ColorPicker;
  }
}
