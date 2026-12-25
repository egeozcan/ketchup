import { html, css } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import type { FileQuestion } from '../files/open-file.js';
import { EditorDialog } from './editor-dialog.js';

/** Nobody needs to be shown the work on a small file. */
const SHOWN_AFTER_MS = 400;
/** How often at the most a screen reader is told how far it is. */
const SPOKEN_EVERY_MS = 5000;

/** Shows how far a file is read, asks what has to be asked about it, and says why it can't be opened. */
@customElement('open-file-dialog')
export class OpenFileDialog extends EditorDialog {
  static override styles = [EditorDialog.dialogStyles, css`
    dialog {
      --dialog-width: 24rem;
    }
    h2 {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    p {
      margin: 0;
      overflow-wrap: anywhere;
    }
    p + p {
      margin-top: 0.75rem;
    }
    .bar {
      height: 0.375rem;
      overflow: hidden;
      border-radius: 0.1875rem;
      background: #1e1e1e;
    }
    .bar div {
      height: 100%;
      border-radius: inherit;
      background: #5b8cf7;
      transition: width 0.15s linear;
    }
    .step {
      min-height: 1.4em;
      color: #aaa;
      font-size: 0.8125rem;
      font-variant-numeric: tabular-nums;
    }
    .spoken {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
  `];

  /** Whatever it shows, that calls it off. */
  protected override readonly _firstField = '.cancel';

  @state() private _name = '';
  @state() private _step = '';
  @state() private _share = 0;
  @state() private _spoken = '';
  @state() private _question: FileQuestion | null = null;
  private _spokenAt = 0;
  private _answer: ((goOn: boolean) => void) | null = null;
  private _reading: AbortController | null = null;
  private _showTimer: ReturnType<typeof setTimeout> | undefined;

  /** Whether a file is being read or opened, shown or not. */
  get busy(): boolean {
    return this._reading !== null;
  }

  /** Begins with a file, and shows it unless it is done with before long. The signal says that it is called off: by the person, or as the dialog is dismissed. */
  start(name: string): AbortSignal {
    this._close();
    this._reading = new AbortController();
    this._name = name;
    this._step = this._spoken = '';
    this._share = this._spokenAt = 0;
    this._showTimer = setTimeout(() => this._show(), SHOWN_AFTER_MS);
    return this._reading.signal;
  }

  /** Tells what is being done, and how much of all is done, 0 to 1. */
  progress(step: string, share: number) {
    if (!this._reading) return;
    this._step = step;
    this._share = Math.max(this._share, Math.min(1, share));
    const now = Date.now();
    if (!this.open || now - this._spokenAt < SPOKEN_EVERY_MS) return;
    this._spokenAt = now;
    this._spoken = step;
  }

  /** Asks; false for whatever isn't the button that goes on, the end of the reading included. */
  ask(question: FileQuestion): Promise<boolean> {
    if (!this._reading) return Promise.resolve(false);
    this._question = question;
    this._showNow();
    return new Promise(resolve => {
      this._answer = goOn => {
        this._answer = null;
        this._question = null;
        resolve(goOn);
      };
    });
  }

  /** For whatever else is about to be shown over it. */
  showIfBusy() {
    if (this.busy) this._showNow();
  }

  /** The file is open, or there is nothing to say about it. */
  finish() {
    this._reading = null;
    this._close();
  }

  /** Says why it can't be opened. */
  fail(why: string) {
    this._reading = null;
    this._showNow();
    this._failure = why;
    // The button that had the focus is gone with the rest.
    void this.updateComplete.then(() => { if (this.open) this._takeFocus(); });
  }

  private _showNow() {
    clearTimeout(this._showTimer);
    if (!this.open) this._show();
  }

  /** Whatever closes it calls off what is under way. */
  protected override _close() {
    clearTimeout(this._showTimer);
    const reading = this._reading;
    this._reading = null;
    this._answer?.(false);
    super._close();
    reading?.abort();
  }

  protected override _apply() {
    if (this._answer) this._answer(true);
    else if (this._failure) this._close();
  }

  override render() {
    const question = this._question;
    if (this._failure) {
      return this._renderDialog(`Couldn't open ${this._name}`, null, html``, html`
        <button type="button" class="primary cancel" @click=${() => this._close()}>Close</button>`);
    }
    return this._renderDialog(`Opening ${this._name}`, null, question ? html`
      <div role="alert">${question.sentences.map(sentence => html`<p>${sentence}</p>`)}</div>
    ` : html`
      <div class="bar" role="progressbar" aria-label=${`Opening ${this._name}`} aria-valuemin="0" aria-valuemax="100" aria-valuenow=${Math.round(this._share * 100)}>
        <div style="width: ${this._share * 100}%"></div>
      </div>
      <p class="step" aria-hidden="true">${this._step}</p>
      <span class="spoken" role="status">${this._spoken}</span>
    `, html`
      <button type="button" class="cancel" @click=${() => this._close()}>Cancel</button>
      ${question ? html`<button type="button" class="primary" @click=${() => this._apply()}>${question.goOn}</button>` : ''}
    `);
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'open-file-dialog': OpenFileDialog;
  }
}
