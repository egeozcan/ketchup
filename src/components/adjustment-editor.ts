import { ContextConsumer } from '@lit/context';
import { LitElement, css, html, nothing, svg, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { keyed } from 'lit/directives/keyed.js';
import { live } from 'lit/directives/live.js';
import { drawingContext, type DrawingContextValue } from '../contexts/drawing-context.js';
import {
  ADJUSTMENTS, CHANNELS, sameAdjustment, TONES, type Adjustment, type BrightnessContrast, type Channel, type ColorBalance, type Curves, type HueSaturation,
  type Levels, type LevelsRange, type Tone,
} from '../engine/adjustments.js';
import { histogramPath, type Histogram } from '../engine/histogram.js';
import type { AdjustmentLayer } from '../types.js';
import { markDismissingPress } from '../utils/dismissing-press.js';
import { leaveByEnter, selectWhenPressed } from '../utils/focus-editor.js';
import { inOneStep } from '../utils/held-key.js';
import { adjustmentFieldStyles, CHANNEL_COLOURS } from './adjustment-styles.js';
import type { CurveChange } from './curve-editor.js';
import './curve-editor.js';

type Settings = Adjustment['settings'];

const icon = (body: ReturnType<typeof svg>) => html`<svg viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
const compare = icon(svg`<rect x="3" y="5" width="18" height="14" rx="2" /><path d="M12 5h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-7z" fill="currentColor" /><path d="M12 2v20" />`);
const reset = icon(svg`<path d="M4 10a8 8 0 1 1 0 5M4 4v6h6" />`);
const close = icon(svg`<path d="M6 6l12 12M18 6L6 18" />`);
const back = icon(svg`<path d="M14 6l-6 6 6 6" />`);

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

    .row > .what {
      width: 42px;
      flex: none;
    }

    .row > .number {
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
  }

  override disconnectedCallback() {
    super.disconnectedCallback();
    this._compare(false);
    clearTimeout(this._histogramTimer);
    this._histogramTimer = 0;
    this.removeEventListener('keydown', this._onKeyDown);
    this._root?.removeEventListener('composited', this._onComposited);
    document.removeEventListener('pointerdown', this._onDocPointerDown, true);
    document.removeEventListener('click', this._onDocClick, true);
  }

  private _onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    // Not also what the app, or a host's dialog, would do with it.
    e.preventDefault();
    e.stopPropagation();
    this.ctx.editAdjustment(null);
  };

  /** Where a press on the drawing began, which closes the sheet if it is a tap. */
  private _pressedAt: { x: number; y: number } | null = null;

  private _onDocPointerDown = (e: PointerEvent) => {
    this._pressedAt = null;
    const on = e.composedPath()[0];
    if (!this.sheet || !(on instanceof HTMLCanvasElement) || !e.isPrimary) return;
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
    if (this._histogramTimer || (type !== 'levels' && type !== 'curves')) return;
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
    const change = inOneStep(({ valueAsNumber: typed }, done) => {
      if (Number.isFinite(typed)) this._set(set(between(typed, min, max)), done);
      else this.requestUpdate();
    });
    return html`
      <input class="number" type="number" min=${min} max=${max} step=${step} aria-label=${name} .value=${live(step < 1 ? value.toFixed(2) : String(value))}
        @pointerdown=${selectWhenPressed} @keydown=${(e: KeyboardEvent) => { change(e); leaveByEnter(e); }}
        @change=${change} @keyup=${change} @blur=${change} />`;
  }

  private _sliders(sliders: readonly Slider[]) {
    return html`
      <div class="sliders">
        ${sliders.map(({ label, end, name = label, value, min = -100, max = 100, track, set }) => {
          const change = inOneStep(({ valueAsNumber }, done) => this._set(set(valueAsNumber), done));
          return html`
          <span>${label}</span>
          <input type="range" class=${end ? '' : 'wide'} min=${min} max=${max} aria-label=${name} style=${track ? `--track: ${track}` : nothing}
            .value=${live(String(value))} @input=${change} @change=${change} @keydown=${change} @keyup=${change} @blur=${change} />
          ${end ? html`<span>${end}</span>` : nothing}
          ${this._number(name, value, min, max, set)}`;
        })}
      </div>`;
  }

  /** Buttons for the parts of the settings that are shown one at a time, with a dot where one isn't as it was. */
  private _tabs<Part extends string>(
    what: string, names: Readonly<Record<Part, readonly [string, string]>>, parts: readonly Part[], shown: Part, show: (part: Part) => void,
  ) {
    const { settings, type } = this._layer!.adjustment, { normalize, neutral } = ADJUSTMENTS.get(type)!, now = normalize(settings);
    const isChanged = (part: Part) => JSON.stringify(now[part]) !== JSON.stringify(neutral[part]);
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
    const mark = (at: number, shade: string) => html`<span class="mark" style=${`left: ${at / 2.55}%; --shade: ${shade}`}></span>`;
    const colour = CHANNEL_COLOURS[channel];
    return html`
      ${this._channels()}
      <div class="graph levels" @pointerdown=${(e: PointerEvent) => this._grab(e, [black, middle, white], moveInput)}
        @pointermove=${this._onStripMove} @pointerup=${this._onStripMove} @pointercancel=${this._onStripMove}>
        <svg viewBox="0 0 256 100" preserveAspectRatio="none" aria-hidden="true">
          ${this._histogram ? svg`<path class="histogram" d=${histogramPath(this._histogram[channel])} fill=${colour} style="opacity: 0.6" />` : nothing}
        </svg>
        ${mark(black, '#000')}${mark(white, '#fff')}${mark(middle, '#888')}
      </div>
      <div class="row">
        <span class="what">Input</span>
        ${this._number('Input black', black, 0, white - 1, value => set({ black: Math.round(value) }))}
        ${this._number('Midtones', gamma, 0.1, 9.99, value => set({ gamma: value }), 0.01)}
        ${this._number('Input white', white, black + 1, 255, value => set({ white: Math.round(value) }))}
      </div>
      <div class="row">
        <span class="what">Output</span>
        ${this._number('Output black', outBlack, 0, 255, value => set({ outBlack: Math.round(value) }))}
        <div class="output" @pointerdown=${(e: PointerEvent) => this._grab(e, [outBlack, outWhite], moveOutput)}
          @pointermove=${this._onStripMove} @pointerup=${this._onStripMove} @pointercancel=${this._onStripMove}
        >${mark(outBlack, '#000')}${mark(outWhite, '#fff')}</div>
        ${this._number('Output white', outWhite, 0, 255, value => set({ outWhite: Math.round(value) }))}
      </div>`;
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
      case 'invert': return html`<p class="note">Turns every colour into its opposite.</p>`;
      default: return html`<p class="note">There is nothing to set here.</p>`;
    }
  }

  override render() {
    const layer = this._layer, kind = layer && ADJUSTMENTS.get(layer.adjustment.type);
    if (!kind) return nothing;
    const { type } = layer.adjustment, neutral = { type, settings: kind.neutral }, isNeutral = sameAdjustment(layer.adjustment, neutral);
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
        ${kind.neutral === layer.adjustment.settings && !Object.keys(kind.neutral).length ? nothing : html`
          <button class="button icon" title="Reset" aria-label="Reset" aria-disabled=${String(isNeutral)}
            @click=${() => { if (!isNeutral) this._set(kind.neutral, true); }}>${reset}</button>`}
        ${this.sheet ? nothing : html`
          <button class="button icon" title="Close (Escape)" aria-label="Close" @click=${() => this.ctx.editAdjustment(null)}>${close}</button>`}
      </div>
      <!-- Anew for another layer, or a slider that is held would go on in that. -->
      ${keyed(layer.id, html`<div class="fields">${this._renderFields(type, kind.normalize(layer.adjustment.settings))}</div>`)}`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'adjustment-editor': AdjustmentEditor;
  }
}
