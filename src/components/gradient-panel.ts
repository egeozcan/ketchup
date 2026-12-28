import { LitElement, html, css, svg, nothing, type PropertyValues } from 'lit';
import { customElement, query, state } from 'lit/decorators.js';
import { live } from 'lit/directives/live.js';
import { ContextConsumer } from '@lit/context';
import { drawingContext, type DrawingContextValue } from '../contexts/drawing-context.js';
import { quoted } from '../files/file-problem.js';
import { fitMenu } from '../utils/fit-menu.js';
import { keyIsForEditorOf, leaveByEnter, selectWhenPressed } from '../utils/focus-editor.js';
import {
  GRADIENTS, MAX_STOPS, MIN_STOPS, changedStop, cssOf, gradientPaint, hexOfStop, movedStop, sameStops, stopsAlong, turnedRound,
  type GradientPreset, type GradientStop, type StopsChange,
} from '../utils/gradients.js';
import { inOneStep } from '../utils/held-key.js';
import { moveInMenu } from '../utils/menu-keys.js';
import { trashIcon } from './tool-icons.js';
import './gradient-stops.js';
import type { GradientStops, StopsChangeEvent } from './gradient-stops.js';

const plus = svg`<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg>`;

/** So long a finger rests on a gradient for its menu, in ms, and so far it may go meanwhile. */
const HOLD_MS = 500;
const SLOP = 8;

const ALL_STOPS = `There can be ${MAX_STOPS} stops.`;
const TWO_STOPS = 'It takes two stops.';
const SAVED_ALREADY = 'It is there already.';

/**
 * The stops of the gradient that is set, each with its place, opacity and
 * colour, and the gradients to choose from, with the person's own. A stop's own
 * colour is chosen in the picker, which whoever shows this puts in its place
 * (`open-colour`).
 */
@customElement('gradient-panel')
export class GradientPanel extends LitElement {
  static override styles = css`
    :host {
      --height: 28px;
      display: flex;
      flex-direction: column;
      gap: 10px;
      box-sizing: border-box;
      width: 300px;
      color: #ddd;
      font-family: system-ui, sans-serif;
      font-size: 0.8125rem;
    }

    :host([sheet]) {
      width: 100%;
    }

    button,
    input {
      box-sizing: border-box;
      margin: 0;
      font: inherit;
    }

    button {
      cursor: pointer;
      touch-action: manipulation;
    }

    button:focus-visible {
      outline: 2px solid #8bb0ff;
      outline-offset: 1px;
    }

    .row {
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .row > .label {
      flex: none;
      width: 3.75rem;
    }

    .row > input[type='range'] {
      flex: 1;
      min-width: 0;
      height: var(--height);
      accent-color: #5b8cf7;
    }

    .value {
      flex: none;
      width: 2.5rem;
      text-align: right;
      font-variant-numeric: tabular-nums;
    }

    input[type='number'] {
      width: 3.75rem;
      height: var(--height);
      padding: 0 0.375rem;
      border: 1px solid #555;
      border-radius: 4px;
      background: #333;
      color: #eee;
    }

    .space {
      flex: 1;
    }

    .button {
      display: flex;
      flex: none;
      align-items: center;
      justify-content: center;
      gap: 6px;
      min-width: var(--height);
      min-height: var(--height);
      padding: 0 8px;
      border: 1px solid #555;
      border-radius: 4px;
      background: #444;
      color: #ddd;
    }

    .button.icon {
      padding: 0;
    }

    .button svg {
      width: 16px;
      height: 16px;
    }

    .button[aria-disabled='true'] {
      background: none;
      color: #999;
    }

    .colours {
      display: flex;
      flex: 1;
      min-width: 0;
    }

    .colours .button {
      flex: 1;
      border-radius: 0;
    }

    .colours .button:first-child {
      border-radius: 4px 0 0 4px;
    }

    .colours .button:last-child {
      border-radius: 0 4px 4px 0;
    }

    .colours .button + .button {
      margin-left: -1px;
    }

    .colours .button:focus-visible {
      z-index: 1;
    }

    .button[aria-pressed='true'] {
      background: #5b8cf7;
      border-color: #5b8cf7;
      color: #fff;
    }

    @media (hover: hover) {
      .button:not([aria-disabled='true'], [aria-pressed='true']):hover {
        background: #555;
        color: #fff;
      }
    }

    .chip {
      flex: none;
      width: 14px;
      height: 14px;
      border-radius: 3px;
      box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.3), 0 0 0 1px rgba(0, 0, 0, 0.35);
      forced-color-adjust: none;
    }

    h3 {
      margin: 0;
      font-size: inherit;
      font-weight: 600;
    }

    hr {
      width: 100%;
      margin: 0;
      border: none;
      border-top: 1px solid #555;
    }

    .presets {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 8px;
    }

    .preset {
      display: flex;
      flex-direction: column;
      gap: 3px;
      min-width: 0;
      padding: 0;
      border: none;
      border-radius: 4px;
      background: none;
      color: #ccc;
      font-size: 0.75rem;
      text-align: left;
      user-select: none;
      -webkit-user-select: none;
      -webkit-touch-callout: none;
    }

    .preset span {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .swatch {
      display: block;
      height: 24px;
      border-radius: 4px;
      box-shadow: 0 0 0 1px #666;
      background: repeating-conic-gradient(#b5b5b5 0 25%, #fff 0 50%) 0 0 / 12px 12px;
      overflow: hidden;
      forced-color-adjust: none;
    }

    .swatch > div {
      height: 100%;
    }

    .preset[aria-pressed='true'] {
      color: #fff;
    }

    .preset[aria-pressed='true'] .swatch {
      box-shadow: 0 0 0 2px #3a3a3a, 0 0 0 4px #5b8cf7;
    }

    .note {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0 8px;
      margin: 0;
      color: #ccc;
      font-size: 0.75rem;
      line-height: 1.35;
      overflow-wrap: anywhere;
    }

    .note:empty {
      display: none;
    }

    .note button {
      min-height: 24px;
      margin: 0 -4px;
      padding: 0 4px;
      border: none;
      border-radius: 4px;
      background: none;
      color: #9dbbff;
    }

    .spoken {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }

    /* Put in place by fitMenu. */
    .menu {
      position: fixed;
      z-index: 300;
      box-sizing: border-box;
      min-width: 120px;
      padding: 4px 0;
      border: 1px solid #555;
      border-radius: 6px;
      background: #2a2a2a;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.4);
    }

    .menu button {
      display: block;
      width: 100%;
      min-height: 28px;
      padding: 4px 14px;
      border: none;
      background: none;
      color: #ddd;
      text-align: left;
    }

    .menu button:hover,
    .menu button:focus-visible {
      outline: none;
      background: #5b8cf7;
      color: #fff;
    }

    @media (pointer: coarse) {
      :host {
        --height: 44px;
      }

      input[type='number'] {
        /* Smaller, and a phone's browser zooms in on it. */
        font-size: 1rem;
      }

      .swatch {
        height: 32px;
      }

      .menu button,
      .note button {
        min-height: 44px;
      }
    }
  `;

  private _ctx = new ContextConsumer(this, { context: drawingContext, subscribe: true });
  /** What came of the last thing done with the gradients to choose from, and what can be put back. */
  @state() private _note: { text: string; removed?: GradientPreset } | null = null;
  /** The gradient whose menu is open. */
  @state() private _menu: string | null = null;
  private _held: { id: number; x: number; y: number; timer: ReturnType<typeof setTimeout> } | null = null;
  @query('gradient-stops') private _strip!: GradientStops;
  @query('.menu') private _menuElement!: HTMLElement | null;

  private get ctx(): DrawingContextValue { return this._ctx.value!; }

  /** Brings the keyboard back to what opened the picker. */
  focusColour() {
    void this.updateComplete.then(() => this.renderRoot.querySelector<HTMLElement>('.own')?.focus({ preventScroll: true }));
  }

  override connectedCallback() {
    super.connectedCallback();
    window.addEventListener('keydown', this._onKeyFirst, true);
    window.addEventListener('pointerdown', this._onPressAnywhere, true);
    window.addEventListener('scroll', this._closeMenu, true);
    window.addEventListener('resize', this._closeMenu);
  }

  override disconnectedCallback() {
    super.disconnectedCallback();
    window.removeEventListener('keydown', this._onKeyFirst, true);
    window.removeEventListener('pointerdown', this._onPressAnywhere, true);
    window.removeEventListener('scroll', this._closeMenu, true);
    window.removeEventListener('resize', this._closeMenu);
    this._endHold();
    // What was held here is no longer.
    this._ctx.value?.holdGradient(false);
  }

  override willUpdate() {
    this.toggleAttribute('sheet', this._ctx.value?.isMobile ?? false);
  }

  override updated(changed: PropertyValues) {
    if (!changed.has('_menu') || !this._menu) return;
    const opener = this._presetButton(this._menu)?.getBoundingClientRect();
    if (opener) fitMenu(this._menuElement!, () => ({ x: opener.left, y: opener.bottom + 4 }));
    this._menuElement!.querySelector('button')!.focus({ preventScroll: true });
  }

  // ── The stops, from left to right as they lie along the line ──

  private get _along(): StopsChange {
    const { gradient, gradientStop } = this.ctx.state, stops = stopsAlong(gradient);
    return { stops, stop: gradient.reverse ? stops.length - 1 - gradientStop : gradientStop };
  }

  private _set({ stops, stop }: StopsChange, done: boolean) {
    const { reverse } = this.ctx.state.gradient;
    this.ctx.holdGradient(!done);
    this.ctx.setGradient({ stops: reverse ? turnedRound(stops) : stops }, reverse ? stops.length - 1 - stop : stop);
  }

  private _change(change: Partial<Pick<GradientStop, 'colour' | 'alpha'>>, done = true) {
    const { stops, stop } = this._along;
    this._set({ stops: changedStop(stops, stop, change), stop }, done);
  }

  private _renderStop() {
    const { stops, stop } = this._along, { at, alpha, colour } = stops[stop], paint = gradientPaint(this.ctx.state);
    const isOwn = colour !== 'stroke' && colour !== 'fill', percent = Math.round(alpha * 100);
    const place = inOneStep((field, done) => {
      const typed = field.valueAsNumber;
      if (Number.isFinite(typed)) this._set(movedStop(stops, stop, Math.max(0, Math.min(100, typed)) / 100), done);
      if (done) field.value = String(Math.round(this._along.stops[this._along.stop].at * 100));
    });
    const opacity = inOneStep(({ valueAsNumber }, done) => this._change({ alpha: valueAsNumber / 100 }, done));
    const which = (label: string, name: 'stroke' | 'fill') => html`
      <button type="button" class="button" aria-pressed=${String(colour === name)} title=${`The ${name} colour, whatever that is by then`}
        @click=${() => this._change({ colour: name })}><span class="chip" style="background:${paint[name]}"></span>${label}</button>`;
    const [full, least] = [stops.length >= MAX_STOPS, stops.length <= MIN_STOPS];
    return html`
      <div class="row">
        <span class="label">Position</span>
        <input type="number" min="0" max="100" step="1" aria-label="Position of the stop, in percent" .value=${live(String(Math.round(at * 100)))}
          @pointerdown=${selectWhenPressed} @keydown=${(e: KeyboardEvent) => {
            place(e);
            if (this.ctx.isMobile) leaveByEnter(e);
          }} @change=${place} @keyup=${place} @blur=${place} />
        <span>%</span>
        <span class="space"></span>
        <button type="button" class="button icon" title=${full ? ALL_STOPS : 'Add a stop'} aria-label="Add a stop" aria-disabled=${String(full)}
          @click=${() => { if (!this._strip.add()) this._say(ALL_STOPS); }}>${plus}</button>
        <button type="button" class="button icon" title=${least ? TWO_STOPS : 'Remove this stop'} aria-label="Remove this stop" aria-disabled=${String(least)}
          @click=${() => { if (!this._strip.remove()) this._say(TWO_STOPS); }}>${trashIcon}</button>
      </div>
      <div class="row">
        <span class="label">Opacity</span>
        <input type="range" min="0" max="100" step="1" aria-label="Opacity of the stop" aria-valuetext="${percent}%" .value=${live(String(percent))}
          @input=${opacity} @change=${opacity} @keydown=${opacity} @keyup=${opacity} @blur=${opacity} />
        <span class="value">${percent}%</span>
      </div>
      <div class="row">
        <span class="label" id="colour">Colour</span>
        <div class="colours" role="group" aria-labelledby="colour">
          ${which('Stroke', 'stroke')}
          ${which('Fill', 'fill')}
          <button type="button" class="button own" aria-pressed=${String(isOwn)} aria-haspopup="true" title="A colour of its own"
            @click=${() => this.dispatchEvent(new CustomEvent('open-colour'))}>
            ${isOwn ? html`<span class="chip" style="background:${hexOfStop(stops[stop], paint)}"></span>` : nothing}Own\u2026</button>
        </div>
      </div>
    `;
  }

  // ── The gradients to choose from ──────────────────────────

  private _say(text: string, removed?: GradientPreset) {
    this._note = { text, removed };
  }

  private _presetButton(id: string): HTMLElement | null {
    return [...this.renderRoot.querySelectorAll<HTMLElement>('.preset')].find(({ dataset }) => dataset.id === id) ?? null;
  }

  private _use({ stops }: GradientPreset) {
    // The finger that opened a menu has let go. (Any other press closes that first.)
    if (this._menu) return;
    this._note = null;
    this.ctx.setGradient({ stops }, 0);
  }

  private _save = () => {
    const { stops } = this.ctx.state.gradient;
    this._say([...GRADIENTS, ...this.ctx.gradients].some(preset => sameStops(preset.stops, stops)) ? SAVED_ALREADY : this.ctx.saveGradient(stops) ?? 'Saved.');
  };

  private _remove(id: string) {
    const preset = this.ctx.gradients.find(one => one.id === id), at = this.ctx.gradients.indexOf(preset!);
    this._menu = null;
    if (!preset) return;
    const problem = this.ctx.removeGradient(id);
    if (problem) this._say(problem);
    else this._say(`Removed ${quoted(preset.name)}.`, preset);
    // On to the one that has its place.
    void this.updateComplete.then(() => {
      const own = this.renderRoot.querySelectorAll<HTMLElement>('.preset.of-person');
      (own[Math.min(at, own.length - 1)] ?? this.renderRoot.querySelector<HTMLElement>('.note button'))?.focus({ preventScroll: true });
    });
  }

  private _putBack(preset: GradientPreset) {
    const problem = this.ctx.saveGradient(preset.stops, preset);
    if (problem) this._say(problem, preset);
    else this._note = null;
    void this.updateComplete.then(() => this._presetButton(preset.id)?.focus({ preventScroll: true }));
  }

  private _onHoldBegins(e: PointerEvent, id: string) {
    this._endHold();
    if (e.pointerType === 'mouse') return;
    this._held = { id: e.pointerId, x: e.clientX, y: e.clientY, timer: setTimeout(() => {
      this._held = null;
      this._menu = id;
    }, HOLD_MS) };
  }

  private _onHoldMoves = (e: PointerEvent) => {
    if (this._held && Math.hypot(e.clientX - this._held.x, e.clientY - this._held.y) > SLOP) this._endHold();
  };

  private _endHold = () => {
    clearTimeout(this._held?.timer);
    this._held = null;
  };

  private _renderPreset(preset: GradientPreset, isOwn: boolean) {
    const { id, name, stops } = preset, { gradient } = this.ctx.state;
    const shown = cssOf(stopsAlong({ stops, reverse: gradient.reverse }), gradientPaint(this.ctx.state));
    const openMenu = (e: Event) => {
      e.preventDefault();
      this._endHold();
      if (isOwn) this._menu = id;
    };
    return html`
      <button type="button" class="preset ${isOwn ? 'of-person' : ''}" data-id=${id} title=${name} aria-pressed=${String(sameStops(stops, gradient.stops))}
        aria-haspopup=${isOwn ? 'menu' : nothing} @click=${() => this._use(preset)} @contextmenu=${openMenu}
        @pointerdown=${isOwn ? (e: PointerEvent) => this._onHoldBegins(e, id) : nothing} @pointermove=${this._onHoldMoves}
        @pointerup=${this._endHold} @pointercancel=${this._endHold}>
        <div class="swatch"><div style="background:${shown}"></div></div><span>${name}</span></button>`;
  }

  // ── The menu of one of the person's own ───────────────────

  private _closeMenu = () => { this._menu = null; };

  private _leaveMenu() {
    this._presetButton(this._menu!)?.focus({ preventScroll: true });
    this._closeMenu();
  }

  private _onMenuKey = (e: KeyboardEvent) => {
    if (e.key === 'Tab') this._leaveMenu();
    else if (!e.ctrlKey && !e.metaKey) {
      moveInMenu(e, [...this._menuElement!.querySelectorAll('button')]);
      e.stopPropagation();
    }
  };

  /** Escape ends one thing, before the panel hears of it. */
  private _onKeyFirst = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !this._menu || !keyIsForEditorOf(this, e)) return;
    e.stopPropagation();
    e.preventDefault();
    this._leaveMenu();
  };

  private _onPressAnywhere = (e: PointerEvent) => {
    if (this._menu && !e.composedPath().includes(this._menuElement!)) this._closeMenu();
  };

  // ──────────────────────────────────────────────────────────

  override render() {
    if (!this._ctx.value) return nothing;
    const { state, gradients } = this.ctx, { stops, stop } = this._along, { _note: note, _menu: menu } = this;
    return html`
      <gradient-stops .stops=${stops} .paint=${gradientPaint(state)} chosen=${stop}
        @stops-change=${({ detail: { done, ...change } }: StopsChangeEvent) => this._set(change, done)}></gradient-stops>
      ${this._renderStop()}
      <hr />
      <div class="row">
        <h3 id="gradients">Gradients</h3>
        <span class="space"></span>
        <button type="button" class="button" title="Keep this one with your own" @click=${this._save}>Save</button>
      </div>
      <p class="note" role="status">${note ? html`<span>${note.text}</span>${note.removed
        ? html`<button type="button" @click=${() => this._putBack(note.removed!)}>Put back</button>` : nothing}` : nothing}</p>
      <div class="presets" role="group" aria-labelledby="gradients">
        ${GRADIENTS.map(preset => this._renderPreset(preset, false))}
        ${gradients.map(preset => this._renderPreset(preset, true))}
      </div>
      ${menu ? html`
        <div class="menu" role="menu" aria-label=${gradients.find(({ id }) => id === menu)?.name ?? nothing} @keydown=${this._onMenuKey} @contextmenu=${(e: Event) => e.preventDefault()}>
          <button type="button" role="menuitem" tabindex="-1" @click=${() => this._remove(menu)}>Remove</button>
        </div>` : nothing}
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'gradient-panel': GradientPanel;
  }
}
