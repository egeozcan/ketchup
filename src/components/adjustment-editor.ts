import { ContextConsumer } from '@lit/context';
import { LitElement, css, html, nothing, svg, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { keyed } from 'lit/directives/keyed.js';
import { live } from 'lit/directives/live.js';
import { drawingContext, type DrawingContextValue } from '../contexts/drawing-context.js';
import {
  ADJUSTMENTS, CHANNELS, sameAdjustment, TONES, type Adjustment, type Blur, type BrightnessContrast, type Channel, type ColorBalance, type Curves, type GradientMap,
  type HueSaturation, type Levels, type LevelsRange, type Noise, type Pixelate, type Posterize, type Sharpen, type Threshold, type Tone,
} from '../engine/adjustments.js';
import { histogramPath, type Histogram } from '../engine/histogram.js';
import type { AdjustmentLayer } from '../types.js';
import { markDismissingPress } from '../utils/dismissing-press.js';
import { leaveByEnter, selectWhenPressed } from '../utils/focus-editor.js';
import { changedStop, MAX_STOPS, MIN_STOPS, movedStop, stopsAlong, turnedRound, type StopsChange } from '../utils/gradients.js';
import { inOneStep } from '../utils/held-key.js';
import { adjustmentFieldStyles, CHANNEL_COLOURS } from './adjustment-styles.js';
import type { ColourChangeEvent } from './color-picker.js';
import type { CurveChange } from './curve-editor.js';
import type { GradientStops, StopsChangeEvent } from './gradient-stops.js';
import { layerCommandRefusal, worksOn } from './layer-commands.js';
import { trashIcon } from './tool-icons.js';
import './color-picker.js';
import './curve-editor.js';
import './gradient-stops.js';

type Settings = Adjustment['settings'];

const icon = (body: ReturnType<typeof svg>) => html`<svg viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
const compare = icon(svg`<rect x="3" y="5" width="18" height="14" rx="2" /><path d="M12 5h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-7z" fill="currentColor" /><path d="M12 2v20" />`);
const reset = icon(svg`<path d="M4 10a8 8 0 1 1 0 5M4 4v6h6" />`);
const close = icon(svg`<path d="M6 6l12 12M18 6L6 18" />`);
const back = icon(svg`<path d="M14 6l-6 6 6 6" />`);
const plus = icon(svg`<path d="M12 5v14M5 12h14" />`);

const CHANNEL_NAMES: Record<Channel, [short: string, name: string]> = {
  rgb: ['RGB', 'All colours'], red: ['R', 'Red'], green: ['G', 'Green'], blue: ['B', 'Blue'],
};
const TONE_NAMES: Record<Tone, [short: string, name: string]> = {
  shadows: ['Shadows', 'Shadows'], midtones: ['Midtones', 'Midtones'], highlights: ['Highlights', 'Highlights'],
};
const BALANCES = [['Cyan', 'Red', '#2bb', '#d44'], ['Magenta', 'Green', '#c3c', '#3a3'], ['Yellow', 'Blue', '#cb2', '#46e']] as const;

const HUES = `linear-gradient(to right, ${[180, 240, 300, 0, 60, 120, 180].map(hue => `hsl(${hue} 70% 50%)`).join(', ')})`;
const LIGHTS = 'linear-gradient(to right, #111, #888, #eee)';
const TINTS = 'linear-gradient(to right, #888, #d33)';

/** What the slider of the levels of Posterise stops at: most of its way is for the few that look different. */
const POSTERIZE_STEPS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 14, 16, 20, 24, 32, 48, 64, 96, 128, 192, 255];

const inTenths = (value: number) => Math.round(value * 10) / 10;

/** What a slider stops at from `least` on: so far apart up to each of these. Most of its way is for the small ones, whose steps look different. */
const stepsTo = (least: number, ...spans: readonly (readonly [upTo: number, apart: number])[]): number[] => {
  const steps = [least];
  for (const [upTo, apart] of spans) while (steps.at(-1)! < upTo) steps.push(Math.min(upTo, inTenths(steps.at(-1)! + apart)));
  return steps;
};
const BLUR_STEPS = stepsTo(0.3, [3, 0.1], [10, 0.5], [30, 1], [100, 2]), SHARPEN_STEPS = stepsTo(0.3, [5, 0.1]);
const PIXELATE_STEPS = stepsTo(2, [16, 1], [32, 2], [64, 4], [128, 8], [256, 16]);

/** How near a mark of the levels a press takes hold of it, in CSS pixels, by mouse or pen and by a finger. */
const REACH = 14;
const TOUCH_REACH = 24;
/** How far a press on the drawing goes before it is no tap. */
const TAP_SLOP = 6;
/** How long after a change of what is below the histogram follows. */
const HISTOGRAM_MS = 250;

const between = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

interface Slider {
  /** What is at its left end, or what it is for, and what is at its right end. */
  label: string;
  end?: string;
  name?: string;
  value: number;
  min?: number;
  max?: number;
  /** The values it stops at, from its least to its most, if they aren't as far from each other as the whole numbers in between. */
  steps?: readonly number[];
  /** How far apart the numbers are that can be typed; 1 without it. */
  apart?: number;
  /** What it runs from and to, as a gradient. */
  track?: string;
  set: (value: number) => Settings;
}

/**
 * The settings of an adjustment layer. Every change is seen at once, and what
 * comes of holding a slider is one undo step (`ctx.setAdjustment`). It stands
 * over the top right corner of the canvas, or as a `sheet` at the bottom of an
 * upright phone. A kind that comes to `ADJUSTMENTS` gets its fields in
 * `_renderFields`.
 */
@customElement('adjustment-editor')
export class AdjustmentEditor extends LitElement {
  /** How far it reaches over the canvas from the right edge of that, in CSS pixels. */
  static readonly COVERS = 280;

  static override styles = [adjustmentFieldStyles, css`
    :host {
      position: absolute;
      top: 8px;
      right: 8px;
      z-index: 40;
      display: flex;
      flex-direction: column;
      gap: 8px;
      box-sizing: border-box;
      width: 264px;
      max-height: calc(100% - 16px);
      padding: 8px;
      overflow: hidden auto;
      border: 1px solid #555;
      border-radius: 8px;
      background: #2c2c2c;
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.45);
      color: #ddd;
      font-size: 13px;
      -webkit-user-select: none;
      user-select: none;
    }

    :host([sheet]) {
      position: fixed;
      inset: auto 0 0;
      z-index: 201;
      width: auto;
      max-height: 45%;
      padding-bottom: calc(8px + env(safe-area-inset-bottom));
      border-width: 1px 0 0;
      border-radius: 16px 16px 0 0;
    }

    .fields {
      display: contents;
    }

    .name {
      flex: 1;
      min-width: 0;
      overflow: hidden;
      font-weight: 600;
      line-height: 13px;
      max-height: 26px;
    }

    .back {
      flex: none;
      padding: 0 10px 0 4px;
    }

    /* This one has settings that do something. */
    .changed::after {
      content: '';
      width: 5px;
      height: 5px;
      margin-left: 5px;
      border-radius: 50%;
      background: #8fb0ff;
    }

    .changed.on::after {
      background: #fff;
    }

    /* In columns, so that the sliders are all of a length. */
    .sliders {
      display: grid;
      flex: none;
      grid-template-columns: max-content 1fr max-content max-content;
      align-items: center;
      gap: 8px;
    }

    .sliders > .wide {
      grid-column: span 2;
    }

    .sliders input[type='range'] {
      width: 100%;
      min-width: 0;
      height: var(--row);
      margin: 0;
      background: none;
      appearance: none;
      cursor: pointer;
      touch-action: none;
    }

    .sliders input[type='range']::-webkit-slider-runnable-track {
      height: 4px;
      border-radius: 2px;
      background: var(--track, #666);
    }

    .sliders input[type='range']::-moz-range-track {
      height: 4px;
      border-radius: 2px;
      background: var(--track, #666);
    }

    .sliders input[type='range']::-webkit-slider-thumb {
      box-sizing: border-box;
      width: 16px;
      height: 16px;
      margin-top: -6px;
      border: 2px solid #2c2c2c;
      border-radius: 50%;
      background: #7ba3fa;
      appearance: none;
    }

    .sliders input[type='range']::-moz-range-thumb {
      box-sizing: border-box;
      width: 16px;
      height: 16px;
      border: 2px solid #2c2c2c;
      border-radius: 50%;
      background: #7ba3fa;
    }

    .grow {
      flex: 1;
    }

    .check {
      cursor: pointer;
    }

    .check input {
      width: 16px;
      height: 16px;
      margin: 0;
      accent-color: #5b8cf7;
    }

    .levels {
      flex: 0 1 160px;
      min-height: 80px;
      cursor: ew-resize;
    }

    /* A mark that is dragged: a line up through the histogram on a foot of its own shade. */
    .mark {
      position: absolute;
      top: 0;
      bottom: 0;
      width: 0;
      border-left: 1px dashed #999;
      pointer-events: none;
    }

    .mark::after {
      content: '';
      position: absolute;
      bottom: -1px;
      left: -7px;
      box-sizing: border-box;
      width: 13px;
      height: 13px;
      border: 1px solid #ddd;
      border-radius: 50% 50% 3px 3px;
      background: var(--shade);
    }

    .range > .what {
      width: 42px;
      flex: none;
    }

    .range > .number {
      flex: 1;
      min-width: 0;
    }

    .output {
      position: relative;
      flex: 1.4;
      height: 14px;
      margin: 0 7px;
      border: 1px solid #555;
      background: linear-gradient(to right, #000, #fff);
      cursor: ew-resize;
      touch-action: none;
    }

    .output .mark {
      border-left-style: none;
    }

    .output .mark::after {
      bottom: -6px;
    }

    .note {
      margin: 0;
      padding: 4px 0;
      color: #aaa;
    }

    .refusal {
      flex: none;
      margin: 0;
      color: #ffd37a;
      font-size: 12px;
      line-height: 15px;
    }

    /* What a filter is for, with what can be done about it. */
    .row.scope {
      height: auto;
      min-height: var(--row);
    }

    .scope span {
      display: -webkit-box;
      flex: 1;
      min-width: 0;
      overflow: hidden;
      color: #aaa;
      font-size: 12px;
      line-height: 14px;
      overflow-wrap: anywhere;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 3;
    }

    .scope .button {
      flex: none;
      padding: 0 8px;
    }

    .chip {
      width: 14px;
      height: 14px;
      margin-right: 6px;
      border-radius: 3px;
      box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.3);
      forced-color-adjust: none;
    }

    gradient-stops {
      flex: none;
    }

    color-picker {
      flex: none;
    }

    /* The whole drawing is there to pick from. */
    :host([picking]) {
      visibility: hidden;
    }
  `];

  private _ctx = new ContextConsumer(this, { context: drawingContext, subscribe: true });

  private get ctx(): DrawingContextValue {
    return this._ctx.value!;
  }

  /** The adjustment layer it is for. */
  @property({ attribute: false }) layerId = '';
  /** At the bottom of the screen, in place of the layers list, to which it leads back. */
  @property({ type: Boolean, reflect: true }) sheet = false;

  @state() private _channel: Channel = 'rgb';
  @state() private _tone: Tone = 'midtones';
  @state() private _histogram: Histogram | null = null;
  @state() private _comparing = false;
  /** The number of the stop of a gradient map that is being set, and whether its colour is being chosen, in the place of the fields. */
  @state() private _stop = 0;
  @state() private _choosesColour = false;
  /** Why what was pressed can't be used. */
  @state() private _refusal: string | null = null;
  /** The colour is being picked from the drawing. */
  @property({ type: Boolean, reflect: true }) picking = false;

  private get _layer(): AdjustmentLayer | undefined {
    const layer = this._ctx.value?.state.layers.find(({ id }) => id === this.layerId);
    return layer?.kind === 'adjustment' ? layer : undefined;
  }

  /** Gives the first of its fields the keyboard's focus. */
  focusFirst() {
    void this.updateComplete.then(() => {
      const fields = this.shadowRoot!.querySelectorAll<HTMLElement>('.fields button, .fields input');
      (fields[0] ?? this.shadowRoot!.querySelector<HTMLElement>('button'))?.focus();
    });
  }

  // ── Around it ──────────────────────────────

  override connectedCallback() {
    super.connectedCallback();
    this.setAttribute('role', 'group');
    this.addEventListener('keydown', this._onKeyDown);
    // (It comes from the canvas beside it, through the root they share.)
    this._root = this.getRootNode() as ShadowRoot | Document;
    this._root.addEventListener('composited', this._onComposited);
    document.addEventListener('pointerdown', this._onDocPointerDown, true);
    document.addEventListener('click', this._onDocClick, true);
    if (typeof ResizeObserver === 'undefined') return;
    // Heard by drawing-app: what stands at the lower edge of the canvas keeps clear of a sheet.
    this._sizeObserver = new ResizeObserver(() => this.dispatchEvent(new Event('resized')));
    this._sizeObserver.observe(this);
  }

  private _sizeObserver: ResizeObserver | null = null;

  override disconnectedCallback() {
    super.disconnectedCallback();
    this._compare(false);
    clearTimeout(this._histogramTimer);
    this._histogramTimer = 0;
    this.removeEventListener('keydown', this._onKeyDown);
    this._root?.removeEventListener('composited', this._onComposited);
    document.removeEventListener('pointerdown', this._onDocPointerDown, true);
    document.removeEventListener('click', this._onDocClick, true);
    this._sizeObserver?.disconnect();
    this._sizeObserver = null;
  }

  private _onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    // Not also what the app, or a host's dialog, would do with it.
    e.preventDefault();
    e.stopPropagation();
    if (this._choosesColour) this._leaveColour();
    else this.ctx.editAdjustment(null);
  };

  /** Where a press on the drawing began, which closes the sheet if it is a tap. */
  private _pressedAt: { x: number; y: number } | null = null;

  private _onDocPointerDown = (e: PointerEvent) => {
    this._pressedAt = null;
    const on = e.composedPath()[0];
    if (!this.sheet || this.picking || !(on instanceof HTMLCanvasElement) || !e.isPrimary) return;
    // It paints nothing, unless it turns into a drag; that goes on the mask, and two fingers move the view.
    markDismissingPress(e);
    this._pressedAt = { x: e.clientX, y: e.clientY };
  };

  private _onDocClick = (e: MouseEvent) => {
    const at = this._pressedAt;
    this._pressedAt = null;
    if (at && Math.hypot(e.clientX - at.x, e.clientY - at.y) <= TAP_SLOP) this.ctx.editAdjustment(null);
  };

  // ── The histogram ──────────────────────────

  private _root: ShadowRoot | Document | null = null;
  private _histogramTimer = 0;

  private _onComposited = (e: Event) => {
    if ((e as CustomEvent<{ contentChanged?: boolean } | null>).detail?.contentChanged !== false) this._readHistogram(HISTOGRAM_MS);
  };

  /** Reads it off after a while. (What it is counted from may be the same as before: then that is no work.) */
  private _readHistogram(after: number) {
    const { type } = this._layer?.adjustment ?? {};
    if (this._histogramTimer || !['levels', 'curves', 'threshold'].includes(type ?? '')) return;
    this._histogramTimer = window.setTimeout(() => {
      this._histogramTimer = 0;
      this._histogram = this.ctx.histogramBelow(this.layerId);
    }, after);
  }

  override willUpdate(changed: Map<string, unknown>) {
    this.setAttribute('aria-label', `Settings of ${this._layer?.name ?? ''}`);
    if (!changed.has('layerId')) return;
    this._channel = 'rgb';
    this._tone = 'midtones';
    this._histogram = null;
    this._stop = 0;
    this._choosesColour = false;
    this._refusal = null;
    this._grabbed = null;
    this._compare(false);
  }

  override updated(changed: Map<string, unknown>) {
    if (!changed.has('layerId')) return;
    clearTimeout(this._histogramTimer);
    this._histogramTimer = 0;
    this._readHistogram(0);
  }

  // ── Compare and Reset ──────────────────────

  private _compare(on: boolean) {
    if (on === this._comparing) return;
    this._comparing = on;
    this._ctx.value?.showWithout(on ? this.layerId : null);
  }

  private _onCompareKey = (e: KeyboardEvent) => {
    // A Mac doesn't tell of a key that comes up while Cmd is down, only of Cmd then.
    if (e.key === 'Meta' && e.type === 'keyup') this._compare(false);
    if (e.key !== ' ' && e.key !== 'Enter') return;
    e.preventDefault();
    e.stopPropagation();
    this._compare(e.type === 'keydown');
  };

  private _set(settings: Settings, done: boolean) {
    this._refusal = null;
    this.ctx.setAdjustment(this.layerId, settings, done);
    // What was typed may be more than there is room for, and change nothing.
    if (done) this.requestUpdate();
  }

  // ── Marks that are dragged along a strip ───

  private _grabbed: { pointerId: number; which: number; by: number; move: (which: number, to: number, done: boolean) => void; back: () => void } | null = null;

  /** Takes hold of the nearest of some marks at 0 to 255 along the strip that is pressed, if one is near. */
  private _grab(e: PointerEvent, marks: readonly number[], move: (which: number, to: number, done: boolean) => void) {
    if (e.button !== 0 || this._grabbed) return;
    const strip = e.currentTarget as HTMLElement, { left, width } = strip.getBoundingClientRect(), at = (e.clientX - left) / width * 255;
    const near = Math.min(...marks.map(mark => Math.abs(mark - at)));
    if (near / 255 * width > (e.pointerType === 'touch' ? TOUCH_REACH : REACH)) return;
    // Of two on one spot, the one that can go to where the press is.
    const nearest = marks.map((mark, i) => (Math.abs(mark - at) === near ? i : -1)).filter(i => i >= 0);
    const which = nearest[marks[nearest[0]] < at || marks[nearest[0]] === 0 ? nearest.length - 1 : 0];
    const { settings } = this._layer!.adjustment;
    e.preventDefault();
    strip.setPointerCapture(e.pointerId);
    this._grabbed = { pointerId: e.pointerId, which, by: marks[which] - at, move, back: () => this._set(settings, true) };
  }

  private _onStripMove = (e: PointerEvent) => {
    const held = this._grabbed;
    if (held?.pointerId !== e.pointerId) return;
    if (e.type === 'pointercancel') {
      this._grabbed = null;
      held.back();
      return;
    }
    const { left, width } = (e.currentTarget as HTMLElement).getBoundingClientRect(), done = e.type === 'pointerup';
    if (done) this._grabbed = null;
    held.move(held.which, between((e.clientX - left) / width * 255 + held.by, 0, 255), done);
  };

  // ── Fields ─────────────────────────────────

  private _number(name: string, value: number, min: number, max: number, set: (value: number) => Settings, step = 1) {
    return this._field(name, value, min, max, (typed, done) => this._set(set(typed), done), step);
  }

  private _field(name: string, value: number, min: number, max: number, give: (value: number, done: boolean) => void, step = 1) {
    const change = inOneStep(({ valueAsNumber: typed }, done) => {
      if (Number.isFinite(typed)) give(between(typed, min, max), done);
      else this.requestUpdate();
    });
    return html`
      <input class="number" type="number" min=${min} max=${max} step=${step} aria-label=${name} .value=${live(step < 1 ? value.toFixed(step < 0.1 ? 2 : 1) : String(value))}
        @pointerdown=${selectWhenPressed} @keydown=${(e: KeyboardEvent) => { change(e); leaveByEnter(e); }}
        @change=${change} @keyup=${change} @blur=${change} />`;
  }

  private _sliders(sliders: readonly Slider[]) {
    return html`
      <div class="sliders">
        ${sliders.map(({ label, end, name = label, value, steps, min = steps?.[0] ?? -100, max = steps?.at(-1) ?? 100, apart, track, set }) => {
          const change = inOneStep(({ valueAsNumber: at }, done) => this._set(set(steps ? steps[at] : at), done));
          // (With steps of its own it stands at the last that isn't more.)
          const [least, most, at] = steps ? [0, steps.length - 1, steps.filter(step => step <= value).length - 1] : [min, max, value];
          return html`
          <span>${label}</span>
          <input type="range" class=${end ? '' : 'wide'} min=${least} max=${most} aria-label=${name} aria-valuetext=${steps ? String(value) : nothing}
            style=${track ? `--track: ${track}` : nothing}
            .value=${live(String(at))} @input=${change} @change=${change} @keydown=${change} @keyup=${change} @blur=${change} />
          ${end ? html`<span>${end}</span>` : nothing}
          ${this._number(name, value, min, max, set, apart)}`;
        })}
      </div>`;
  }

  /** Buttons for the parts of the settings that are shown one at a time, with a dot where one isn't as it was. */
  private _tabs<Part extends string>(
    what: string, names: Readonly<Record<Part, readonly [string, string]>>, parts: readonly Part[], shown: Part, show: (part: Part) => void,
  ) {
    const { settings, type } = this._layer!.adjustment, { normalize, start } = ADJUSTMENTS.get(type)!, now = normalize(settings);
    const isChanged = (part: Part) => JSON.stringify(now[part]) !== JSON.stringify(start[part]);
    return html`
      <div class="row" role="group" aria-label=${what}>
        ${parts.map(part => html`
          <button class="button ${part === shown ? 'on' : ''} ${isChanged(part) ? 'changed' : ''}" aria-pressed=${String(part === shown)}
            aria-label=${`${names[part][1]}${isChanged(part) ? ', changed' : ''}`} title=${names[part][1]} @click=${() => show(part)}
          >${names[part][0]}</button>`)}
      </div>`;
  }

  private _channels() {
    return this._tabs('Colours', CHANNEL_NAMES, CHANNELS, this._channel, channel => { this._channel = channel; });
  }

  private _check(label: string, checked: boolean, set: (checked: boolean) => Settings) {
    return html`
      <label class="row check"><input type="checkbox" .checked=${live(checked)}
        @change=${(e: Event) => this._set(set((e.target as HTMLInputElement).checked), true)} />${label}</label>`;
  }

  private _keepOutline = (keepOutline: boolean, settings: Settings) => this._check('Keep the outline', keepOutline, checked => ({ ...settings, keepOutline: checked }));

  private _renderLevels(settings: Levels) {
    const { _channel: channel } = this, range = settings[channel], { black, gamma, white, outBlack, outWhite } = range;
    const set = (change: Partial<LevelsRange>): Settings => ({ ...settings, [channel]: { ...range, ...change } });
    /** Where the grey is that becomes the middle one. */
    const middle = black + (white - black) * 0.5 ** gamma;
    // (What moves is what was there when it began, so each reads the settings anew.)
    const changed = (change: (range: LevelsRange) => Partial<LevelsRange>) => {
      const now = ADJUSTMENTS.get('levels')!.normalize(this._layer!.adjustment.settings) as Levels;
      return { ...now, [channel]: { ...now[channel], ...change(now[channel]) } };
    };
    const moveInput = (which: number, to: number, done: boolean) => this._set(changed(now => {
      if (which === 0) return { black: Math.round(Math.min(to, now.white - 1)) };
      if (which === 2) return { white: Math.round(Math.max(to, now.black + 1)) };
      const share = between((to - now.black) / (now.white - now.black), 0.001, 0.999);
      return { gamma: Math.round(between(Math.log(share) / Math.log(0.5), 0.1, 9.99) * 100) / 100 };
    }), done);
    const moveOutput = (which: number, to: number, done: boolean) => this._set(changed(() => ({ [which ? 'outWhite' : 'outBlack']: Math.round(to) })), done);
    const { _mark: mark } = this;
    return html`
      ${this._channels()}
      ${this._renderGraph(channel, CHANNEL_COLOURS[channel], [[black, '#000'], [middle, '#888'], [white, '#fff']], moveInput)}
      <div class="row range">
        <span class="what">Input</span>
        ${this._number('Input black', black, 0, white - 1, value => set({ black: Math.round(value) }))}
        ${this._number('Midtones', gamma, 0.1, 9.99, value => set({ gamma: value }), 0.01)}
        ${this._number('Input white', white, black + 1, 255, value => set({ white: Math.round(value) }))}
      </div>
      <div class="row range">
        <span class="what">Output</span>
        ${this._number('Output black', outBlack, 0, 255, value => set({ outBlack: Math.round(value) }))}
        <div class="output" @pointerdown=${(e: PointerEvent) => this._grab(e, [outBlack, outWhite], moveOutput)}
          @pointermove=${this._onStripMove} @pointerup=${this._onStripMove} @pointercancel=${this._onStripMove}
        >${mark(outBlack, '#000')}${mark(outWhite, '#fff')}</div>
        ${this._number('Output white', outWhite, 0, 255, value => set({ outWhite: Math.round(value) }))}
      </div>`;
  }

  private _mark = (at: number, shade: string) => html`<span class="mark" style=${`left: ${at / 2.55}%; --shade: ${shade}`}></span>`;

  /** The histogram with marks that are dragged, each at 0 to 255 and in its own shade. */
  private _renderGraph(
    of: keyof Histogram, colour: string, marks: readonly (readonly [at: number, shade: string])[], move: (which: number, to: number, done: boolean) => void,
  ) {
    return html`
      <div class="graph levels" @pointerdown=${(e: PointerEvent) => this._grab(e, marks.map(([at]) => at), move)}
        @pointermove=${this._onStripMove} @pointerup=${this._onStripMove} @pointercancel=${this._onStripMove}>
        <svg viewBox="0 0 256 100" preserveAspectRatio="none" aria-hidden="true">
          ${this._histogram ? svg`<path class="histogram" d=${histogramPath(this._histogram[of])} fill=${colour} style="opacity: 0.6" />` : nothing}
        </svg>
        ${marks.map(([at, shade]) => this._mark(at, shade))}
      </div>`;
  }

  // ── A gradient map ─────────────────────────

  private get _map(): GradientMap {
    return ADJUSTMENTS.get('gradient-map')!.normalize(this._layer!.adjustment.settings) as GradientMap;
  }

  /** Its stops from the darkest to the brightest, as the strip shows them, with the number that the chosen one has there. */
  private _along(map = this._map): StopsChange {
    const stops = stopsAlong(map), stop = Math.min(this._stop, stops.length - 1);
    return { stops, stop: map.reverse ? stops.length - 1 - stop : stop };
  }

  private _setStops({ stops, stop }: StopsChange, done: boolean) {
    const map = this._map;
    // (This first, so that both are drawn anew at once.)
    this._set({ ...map, stops: map.reverse ? turnedRound(stops) : stops }, done);
    this._stop = map.reverse ? stops.length - 1 - stop : stop;
  }

  private _setColour(colour: string, done: boolean) {
    const { stops, stop } = this._along();
    this._setStops({ stops: changedStop(stops, stop, { colour }), stop }, done);
  }

  private _leaveColour() {
    this._choosesColour = false;
    void this.updateComplete.then(() => this.shadowRoot!.querySelector<HTMLElement>('.colour')?.focus());
  }

  private _onPickFromDrawing = () => {
    const { layerId } = this;
    this.picking = true;
    this.ctx.pickFromDrawing('map', colour => {
      this.picking = false;
      if (colour && this.layerId === layerId && this._layer) this._setColour(colour, true);
    });
  };

  private _renderGradientMap(map: GradientMap) {
    const { stops, stop } = this._along(map), { at, colour } = stops[stop], strip = () => this.shadowRoot!.querySelector<GradientStops>('gradient-stops')!;
    const button = (label: string, shows: unknown, refusal: string | null, press: () => void) => html`
      <button class="button icon" title=${refusal ?? label} aria-label=${label} aria-disabled=${String(refusal !== null)}
        @click=${() => { if (refusal) this._refusal = refusal; else press(); }}>${shows}</button>`;
    return html`
      <gradient-stops .stops=${stops} .chosen=${stop} @stops-change=${({ detail: { done, ...change } }: StopsChangeEvent) => this._setStops(change, done)}></gradient-stops>
      <div class="row">
        ${this._field('Position of the stop, in percent', Math.round(at * 100), 0, 100, (to, done) => {
          const now = this._along();
          this._setStops(movedStop(now.stops, now.stop, Math.round(to) / 100), done);
        })}
        <span>%</span>
        <button class="button colour" aria-haspopup="true" aria-label=${`Colour of the stop, ${colour}`} @click=${() => {
          this._refusal = null;
          this._choosesColour = true;
          void this.updateComplete.then(() => this.shadowRoot!.querySelector<HTMLElement>('.back')?.focus({ preventScroll: true }));
        }}><span class="chip" style="background: ${colour}"></span>Colour</button>
        ${button('Add a stop', plus, stops.length >= MAX_STOPS ? `There can be ${MAX_STOPS} stops.` : null, () => strip().add())}
        ${button('Remove this stop', trashIcon, stops.length <= MIN_STOPS ? 'It takes two stops.' : null, () => strip().remove())}
      </div>
      ${this._check('Reverse', map.reverse, checked => ({ ...this._map, reverse: checked }))}`;
  }

  /** The picker for the chosen stop's colour, in the place of all else. */
  private _renderColour() {
    const { stops, stop } = this._along();
    return html`
      <div class="row">
        <button class="button back" @click=${() => this._leaveColour()}>${back}Back</button>
        <span class="name">Colour of the stop</span>
      </div>
      <color-picker of="map" ?small=${!this.sheet} .given=${stops[stop].colour} @pick-from-drawing=${this._onPickFromDrawing}
        @colour-change=${({ detail: { colour, done } }: ColourChangeEvent) => this._setColour(colour, done)}></color-picker>`;
  }

  // ── What a filter is for ───────────────────

  /** For one layer or for all below, which is its clipping, and worked into the layer for good. */
  private _renderScope({ id, clipped = false }: AdjustmentLayer) {
    const { layers } = this.ctx.state, says = `Works ${worksOn(layers, id)}`;
    const button = (label: string, command: 'clip' | 'apply-filter', isOn?: boolean) => {
      const refusal = isOn ? null : layerCommandRefusal(command, layers, [id]);
      return html`
        <button class="button ${isOn ? 'on' : ''}" aria-pressed=${isOn === undefined ? nothing : String(isOn)} aria-disabled=${String(refusal !== null)} title=${refusal ?? nothing}
          @click=${() => {
            this._refusal = refusal;
            if (!refusal && !isOn) this.ctx.layerCommand(command, [id]);
          }}>${label}</button>`;
    };
    return html`
      <div class="row" role="group" aria-label="Works on">${button('This layer', 'clip', clipped)}${button('All below', 'clip', !clipped)}</div>
      <div class="row scope"><span title=${says}>${says}</span>${button('Apply to layer', 'apply-filter')}</div>`;
  }

  private _renderFields(type: string, settings: Settings): TemplateResult {
    switch (type) {
      case 'brightness-contrast': {
        const { brightness, contrast } = settings as BrightnessContrast;
        return this._sliders([
          { label: 'Brightness', value: brightness, track: LIGHTS, set: value => ({ ...settings, brightness: value }) },
          { label: 'Contrast', value: contrast, set: value => ({ ...settings, contrast: value }) },
        ]);
      }
      case 'levels': return this._renderLevels(settings as Levels);
      case 'curves': {
        const curves = settings as Curves, { _channel: channel } = this;
        return html`
          ${this._channels()}
          <curve-editor .curve=${curves[channel]} .channel=${channel} .counts=${this._histogram?.[channel] ?? null}
            @curve-change=${({ detail: { curve, done } }: CustomEvent<CurveChange>) => this._set({ ...curves, [channel]: curve }, done)}
          ></curve-editor>`;
      }
      case 'hue-saturation': {
        const { colorize, tint, ...all } = settings as HueSaturation, { hue, saturation, lightness } = colorize ? tint : all;
        const set = (change: object): Settings => (colorize ? { ...settings, tint: { ...tint, ...change } } : { ...settings, ...change });
        return html`
          ${this._sliders([
            { label: 'Hue', value: hue, min: -180, max: 180, track: HUES, set: value => set({ hue: value }) },
            { label: 'Saturation', value: saturation, min: colorize ? 0 : -100, track: TINTS, set: value => set({ saturation: value }) },
            { label: 'Lightness', value: lightness, track: LIGHTS, set: value => set({ lightness: value }) },
          ])}
          ${this._check('Colorize', colorize, checked => ({ ...settings, colorize: checked }))}`;
      }
      case 'color-balance': {
        const balance = settings as ColorBalance, { _tone: tone } = this;
        return html`
          ${this._tabs('Tones', TONE_NAMES, TONES, tone, chosen => { this._tone = chosen; })}
          ${this._sliders(BALANCES.map(([label, end, from, to], i) => ({
            label, end, name: `${label} to ${end.toLowerCase()}`, value: balance[tone][i], track: `linear-gradient(to right, ${from}, #777, ${to})`,
            set: (value: number) => ({ ...balance, [tone]: balance[tone].map((was, j) => (j === i ? value : was)) }),
          })))}
          ${this._check('Keep brightness', balance.keepBrightness, checked => ({ ...balance, keepBrightness: checked }))}`;
      }
      case 'posterize': return this._sliders([
        { label: 'Levels', value: (settings as Posterize).levels, steps: POSTERIZE_STEPS, set: value => ({ levels: Math.round(value) }) },
      ]);
      case 'threshold': {
        const { level } = settings as Threshold, set = (value: number): Settings => ({ level: between(Math.round(value), 1, 255) });
        return html`
          ${this._renderGraph('brightness', CHANNEL_COLOURS.rgb, [[level, '#fff']], (_, to, done) => this._set(set(to), done))}
          <div class="row">
            <span class="grow">White from</span>
            ${this._number('White from', level, 1, 255, set)}
          </div>`;
      }
      case 'gradient-map': return this._renderGradientMap(settings as GradientMap);
      case 'noise': {
        const { amount, colour } = settings as Noise;
        return html`
          ${this._sliders([{ label: 'Amount', value: amount, min: 0, set: value => ({ ...settings, amount: Math.round(value) }) }])}
          ${this._check('In colour', colour, checked => ({ ...settings, colour: checked }))}`;
      }
      case 'blur': {
        const { radius, keepOutline } = settings as Blur;
        return html`
          ${this._sliders([{ label: 'Radius', value: radius, steps: BLUR_STEPS, apart: 0.1, set: value => ({ ...settings, radius: inTenths(value) }) }])}
          ${this._keepOutline(keepOutline, settings)}`;
      }
      case 'sharpen': {
        const { amount, radius } = settings as Sharpen;
        return this._sliders([
          { label: 'Amount', value: amount, min: 0, max: 300, set: value => ({ ...settings, amount: Math.round(value) }) },
          { label: 'Radius', value: radius, steps: SHARPEN_STEPS, apart: 0.1, set: value => ({ ...settings, radius: inTenths(value) }) },
        ]);
      }
      case 'pixelate': {
        const { size, keepOutline } = settings as Pixelate;
        return html`
          ${this._sliders([{ label: 'Size', value: size, steps: PIXELATE_STEPS, set: value => ({ ...settings, size: Math.round(value) }) }])}
          ${this._keepOutline(keepOutline, settings)}`;
      }
      case 'invert': return html`<p class="note">Turns every colour into its opposite.</p>`;
      default: return html`<p class="note">There is nothing to set here.</p>`;
    }
  }

  override render() {
    const layer = this._layer, kind = layer && ADJUSTMENTS.get(layer.adjustment.type);
    if (!kind) return nothing;
    if (this._choosesColour) return this._renderColour();
    const { type } = layer.adjustment, isAsNew = sameAdjustment(layer.adjustment, { type, settings: kind.start });
    return html`
      <div class="row">
        ${this.sheet ? html`
          <button class="button back" title="Back to the layers" @click=${() => {
            this.ctx.editAdjustment(null);
            this.ctx.toggleLayersPanel();
          }}>${back}Layers</button>` : nothing}
        <span class="name" title=${layer.name}>${kind.label}</span>
        <button class="button icon ${this._comparing ? 'on' : ''}" title="Compare: hold to see the drawing without this layer" aria-label="Compare: hold to see the drawing without this layer"
          aria-pressed=${String(this._comparing)}
          @pointerdown=${(e: PointerEvent) => {
            if (e.button !== 0) return;
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            this._compare(true);
          }}
          @lostpointercapture=${() => this._compare(false)}
          @keydown=${this._onCompareKey} @keyup=${this._onCompareKey} @blur=${() => this._compare(false)}
          @contextmenu=${(e: Event) => e.preventDefault()}
        >${compare}</button>
        ${!Object.keys(kind.start).length ? nothing : html`
          <button class="button icon" title="Reset" aria-label="Reset" aria-disabled=${String(isAsNew)}
            @click=${() => { if (!isAsNew) this._set(kind.start, true); }}>${reset}</button>`}
        ${this.sheet ? nothing : html`
          <button class="button icon" title="Close (Escape)" aria-label="Close" @click=${() => this.ctx.editAdjustment(null)}>${close}</button>`}
      </div>
      <!-- Anew for another layer, or a slider that is held would go on in that. -->
      ${keyed(layer.id, html`<div class="fields">
        ${this._renderFields(type, kind.normalize(layer.adjustment.settings))}
        ${kind.isFilter ? this._renderScope(layer) : nothing}
        ${this._refusal ? html`<p class="refusal" role="alert">${this._refusal}</p>` : nothing}
      </div>`)}`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'adjustment-editor': AdjustmentEditor;
  }
}
