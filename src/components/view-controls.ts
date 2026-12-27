import { ContextConsumer } from '@lit/context';
import { LitElement, css, html, nothing, type TemplateResult } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import { drawingContext, viewportContext, type DrawingContextValue } from '../contexts/drawing-context.js';
import { focusEditor, leaveByEnter, selectWhenPressed } from '../utils/focus-editor.js';
import { degreesText, typedAngle } from '../utils/view-turning.js';
import { isUpright, uprightView, type View } from '../utils/view.js';
import { VIEW_COMMANDS, type ViewCommand } from './view-commands.js';

/**
 * How the page lies in the view: buttons, and a field or slider with the
 * angle. In the navigator a row of buttons that a narrow sidebar has room for,
 * in the hand tool's bar and on the phone's sheets with *Fit* and what two
 * fingers do.
 */
@customElement('view-controls')
export class ViewControls extends LitElement {
  static override styles = css`
    :host {
      --size: 28px;
      display: flex;
      align-items: center;
      gap: 0.5rem;
      color: #ddd;
      font-family: system-ui, -apple-system, sans-serif;
      font-size: 0.8125rem;
      user-select: none;
      -webkit-user-select: none;
    }

    :host([place='navigator']) {
      --size: 24px;
      justify-content: space-between;
      gap: 4px;
      padding: 0 6px 6px;
    }

    :host([place='sheet']) {
      flex-direction: column;
      align-items: stretch;
    }

    .row {
      display: flex;
      align-items: center;
      gap: inherit;
    }

    button {
      display: inline-flex;
      flex: none;
      align-items: center;
      justify-content: center;
      gap: 0.375rem;
      box-sizing: border-box;
      min-width: var(--size);
      height: var(--size);
      margin: 0;
      padding: 0;
      border: 1px solid #555;
      border-radius: 4px;
      background: #444;
      color: #ddd;
      font: inherit;
      cursor: pointer;
      touch-action: manipulation;
    }

    button.named {
      padding: 0 0.5rem;
    }

    button svg {
      width: 16px;
      height: 16px;
    }

    @media (hover: hover) {
      button:hover:not([aria-disabled='true'], [aria-pressed='true']) {
        background: #555;
        color: #fff;
      }
    }

    button[aria-pressed='true'] {
      border-color: #5b8cf7;
      background: #5b8cf7;
      color: #fff;
    }

    button[aria-disabled='true'] {
      opacity: 0.45;
      cursor: default;
    }

    .angle {
      box-sizing: border-box;
      width: 3.25rem;
      height: var(--size);
      margin: 0;
      padding: 0 0.125rem;
      border: 1px solid #555;
      border-radius: 4px;
      background: #333;
      color: #ddd;
      font: inherit;
      text-align: center;
    }

    :host([place='navigator']) .angle {
      width: 46px;
      font-size: 0.6875rem;
    }

    .angle:focus {
      outline: 1px solid #007bff;
      border-color: #007bff;
    }

    input[type='range'] {
      flex: 1;
      min-width: 0;
      height: var(--size);
      margin: 0;
      accent-color: #5b8cf7;
    }

    output {
      min-width: 2.75rem;
      text-align: right;
    }

    label {
      display: flex;
      align-items: center;
      gap: 0.25rem;
      min-height: var(--size);
      color: #aaa;
      white-space: nowrap;
      cursor: pointer;
    }

    label input {
      accent-color: #5b8cf7;
    }

    .separator {
      width: 0.0625rem;
      height: 1.5rem;
      background: #555;
    }

    :host([place='sheet']) {
      --size: 44px;
    }

    :host([place='sheet']) button.named {
      flex: 1;
    }

    @media (max-width: 1000px) {
      :host([place='bar']) button.named span {
        display: none;
      }
    }

    @media (pointer: coarse) {
      :host,
      :host([place='navigator']) {
        --size: 44px;
      }

      :host([place='navigator']) .angle {
        display: none;
      }

      button svg {
        width: 20px;
        height: 20px;
      }
    }
  `;

  @property({ reflect: true }) place: 'navigator' | 'bar' | 'sheet' = 'bar';

  private _ctx = new ContextConsumer(this, { context: drawingContext, subscribe: true });
  private _viewport = new ContextConsumer(this, { context: viewportContext, subscribe: true });

  private get ctx(): DrawingContextValue {
    return this._ctx.value!;
  }

  private get _view(): View {
    return this._viewport.value ?? uprightView(1, 0, 0);
  }

  private _button(command: ViewCommand, isNamed = false): TemplateResult {
    const { label, short, title, icon } = VIEW_COMMANDS[command], view = this._view;
    return html`
      <button
        type="button"
        class=${isNamed ? 'named' : ''}
        title=${title}
        aria-label=${label}
        aria-pressed=${command === 'mirror' ? String(view.mirrored) : nothing}
        aria-disabled=${command === 'upright' ? String(isUpright(view)) : nothing}
        @click=${() => this.ctx.viewCommand(command)}
      >${icon}${isNamed ? html`<span>${short}</span>` : nothing}</button>
    `;
  }

  /** The field says what holds, whatever was typed. */
  private _onAngle = (e: Event) => {
    const field = e.currentTarget as HTMLInputElement, angle = typedAngle(field.value);
    if (angle !== null) this.ctx.turnView(angle);
    field.value = degreesText(this._view.angle, true);
  };

  private _onAngleKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return leaveByEnter(e);
    // Nor a host dialog's close request.
    e.preventDefault();
    (e.currentTarget as HTMLInputElement).value = degreesText(this._view.angle, true);
    focusEditor(this);
  };

  private _renderField() {
    return html`
      <input
        class="angle"
        type="text"
        inputmode="text"
        aria-label="Angle of the view in degrees"
        title="Angle of the view, from \u2212180\u00b0 to 180\u00b0"
        .value=${degreesText(this._view.angle, true)}
        @pointerdown=${selectWhenPressed}
        @change=${this._onAngle}
        @keydown=${this._onAngleKey}
      />
    `;
  }

  /** (Both its ends would be the same view, and the thumb would jump from one to the other.) */
  private _renderSlider() {
    const { angle } = this._view, text = degreesText(angle);
    return html`
      <input
        type="range"
        min="-179"
        max="180"
        step="1"
        aria-label="Angle of the view"
        aria-valuetext=${text}
        .value=${String(Math.round(angle))}
        @input=${(e: Event) => this.ctx.turnView(Number((e.currentTarget as HTMLInputElement).value), { quiet: true })}
      />
      <output aria-hidden="true">${text}</output>
    `;
  }

  private _renderFingers() {
    return html`
      <label title="Turn the view with two fingers on the canvas">
        <input
          type="checkbox"
          .checked=${this.ctx.gestures.turn}
          @change=${(e: Event) => this.ctx.setGestures({ turn: (e.currentTarget as HTMLInputElement).checked })}
        />
        Two fingers turn the view
      </label>
    `;
  }

  override render() {
    if (!this._ctx.value) return nothing;
    if (this.place === 'navigator') return html`
      ${this._button('turn-left')}
      ${this._renderField()}
      ${this._button('turn-right')}
      ${this._button('mirror')}
      ${this._button('upright')}
    `;
    if (this.place === 'sheet') return html`
      <div class="row">${this._button('turn-left')}${this._renderSlider()}${this._button('turn-right')}</div>
      <div class="row">${this._button('mirror', true)}${this._button('upright', true)}${this._button('fit', true)}</div>
      ${this._renderFingers()}
    `;
    return html`
      ${this._button('turn-left')}
      ${this._renderField()}
      ${this._button('turn-right')}
      <div class="separator"></div>
      ${this._button('mirror', true)}
      ${this._button('upright', true)}
      ${this._button('fit', true)}
      <div class="separator"></div>
      ${this._renderFingers()}
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'view-controls': ViewControls;
  }
}
