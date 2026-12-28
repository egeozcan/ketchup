import { html, css } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { formatFileSize } from '../utils/export-image.js';
import type { KeepingReport } from '../utils/storage-keeping.js';
import { EditorDialog } from './editor-dialog.js';

/** How things stand with what is stored here. */
export interface StorageReport {
  /** Whether the browser keeps it; null where somebody else's page stores it. */
  keeping: KeepingReport | null;
  /** In bytes, as far as the browser says so. */
  used: number | null;
  room: number | null;
  /** What time-lapses take of that. */
  timeLapses: number;
  /** When all projects were last put into a file: "3 weeks ago", "never". */
  lastBackup: string;
}

export interface StorageSource {
  /** Finds that out, as it is now. */
  report: () => Promise<StorageReport>;
  /** Asks the browser to keep what is stored; to be called within a press, as it may ask the person. */
  ask: () => Promise<unknown>;
  backUp: () => void;
}

/** "240 MB used of about 10 GB", and what of it are time-lapses; empty where nothing is known. */
export function describeUse({ used, room, timeLapses }: Pick<StorageReport, 'used' | 'room' | 'timeLapses'>): string {
  const films = timeLapses > 0 ? formatFileSize(timeLapses) : null;
  if (used === null) return films ? `Time-lapses take ${films}.` : '';
  return `${formatFileSize(used)} used${room ? ` of about ${formatFileSize(room)}` : ''}${films ? `, ${films} of it by time-lapses` : ''}.`;
}

/** Says whether the browser keeps the drawings, what they take, and when they were last backed up. */
@customElement('storage-dialog')
export class StorageDialog extends EditorDialog {
  static override styles = [EditorDialog.dialogStyles, css`
    p {
      margin: 0;
    }
    section {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 0.5rem;
    }
    section + section {
      padding-top: 1rem;
      border-top: 1px solid #3d3d3d;
    }
    p + p {
      margin-top: 0.375rem;
    }
    section > p + p {
      margin-top: 0;
    }
    strong {
      color: #f0f0f0;
      font-weight: 600;
    }
    .note {
      color: #aaa;
      font-size: 0.8125rem;
    }
    .chip[aria-disabled='true'] {
      opacity: 0.5;
      cursor: default;
    }
  `];

  protected override readonly _firstField = '.primary';

  @state() private _report: StorageReport | null = null;
  /** The browser has been asked, and may be asking in turn. */
  @state() private _asking = false;
  private _source: StorageSource | null = null;

  /** Opens once it knows how things stand, which takes no time to speak of. */
  async show(source: StorageSource) {
    this._close();
    this._source = source;
    const report = await source.report();
    if (this._source !== source) return;
    this._report = report;
    this._show();
  }

  protected override _close() {
    this._source = this._report = null;
    this._asking = false;
    super._close();
  }

  protected override _apply() {
    this._close();
  }

  private async _ask() {
    const source = this._source;
    if (!source || this._asking) return;
    this._asking = true;
    await source.ask();
    const report = await source.report();
    if (this._source !== source) return;
    this._asking = false;
    this._report = report;
    // Agreed to, there is nothing left to ask.
    await this.updateComplete;
    if (!this.shadowRoot!.activeElement) this.renderRoot.querySelector<HTMLElement>('.primary')?.focus();
  }

  private _backUp() {
    const source = this._source;
    this._close();
    source?.backUp();
  }

  override render() {
    const report = this._report;
    if (!report) return this._renderDialog('Storage', null, html``, '');
    const { keeping, lastBackup } = report, use = describeUse(report);
    return this._renderDialog('Storage', null, html`
      ${keeping ? html`
        <section>
          <div role="status">
            <p><strong>${keeping.is}</strong>${keeping.rest}</p>
            ${keeping.help.map(sentence => html`<p class="note">${sentence}</p>`)}
          </div>
          ${keeping.canAsk ? html`
            <button type="button" class="chip ask" aria-disabled=${this._asking} @click=${() => this._ask()}>Ask it to keep them</button>` : ''}
        </section>
      ` : ''}
      ${use ? html`<section><p>${use}</p></section>` : ''}
      <section>
        <p>Last backup: ${lastBackup}</p>
        <p class="note">A backup is the sure way: one file with all your projects, brushes, palettes and gradients, to keep wherever you like.</p>
        <button type="button" class="chip" @click=${() => this._backUp()}>Back up all projects\u2026</button>
      </section>
    `, html`<button type="button" class="primary" @click=${() => this._close()}>Close</button>`);
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'storage-dialog': StorageDialog;
  }
}
