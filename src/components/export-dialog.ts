import { LitElement, html, css } from 'lit';
import { customElement, property, query, state } from 'lit/decorators.js';
import { live } from 'lit/directives/live.js';
import { deepActiveElement, returnFocus } from '../utils/focus-editor.js';
import { FileProblem } from '../files/file-problem.js';
import { MAX_DOCUMENT_SIDE, parseSide, sideError } from '../utils/document-transform.js';
import { canShareFile, downloadFile, shareFile } from '../utils/download.js';
import {
  EXPORT_FORMATS, EXPORT_SCALES, MIN_EXPORT_QUALITY, SUMMARY_SIDE, WORTHWHILE_WHITE,
  clearWhite, createCanvas, drawScaled, encodeImage, exportFileBaseName, exportFileName, exportSizeProblem, formatFileSize,
  loadExportChoices, loadExportSettings, saveExportChoices, saveExportSettings, scaledSize, summarizePixels, supportedExportFormats,
  unblendWhite,
  type EncodeJob, type ExportChoices, type ExportFormat, type ExportProject, type ExportScale, type ExportSettings, type ImageFormat, type PixelSummary,
} from '../utils/export-image.js';
import { NotLoaded } from '../utils/load-part.js';
import type { SliceOptions } from '../utils/slices.js';

/** The document an export is of. It is read when a setting needs it, and never changed. */
export interface ExportSource {
  /** The project, whose name the file name starts from until another is typed. */
  project: ExportProject | null;
  width: number;
  height: number;
  /** What is visible of the stack's top level, bottom first. `compound`: more than a layer of its own pixels (a group, say), so never paper to be left out. */
  layers: readonly { id: string; name: string; compound?: boolean }[];
  /** Flattens them onto a new canvas at document size (or reduced to `maxSide`), but for the ones in `leaveOut`. */
  render: (background: string | null, leaveOut: ReadonlySet<string>, maxSide?: number) => HTMLCanvasElement;
  /** Loads what makes a PSD of it, with all its layers. Fails with a `NotLoaded` where that can't be had. */
  psd: () => Promise<PsdExport>;
  /** Offers the project as a file of its own, which keeps everything. */
  saveCopy: () => void;
  /** Shows how it was drawn, which can be made a video of. */
  timeLapse: () => void;
  /** Reloads the app, once its work is stored. */
  reload: () => void;
  /** Told the file's name once it has been handed to the browser, as the dialog closes. */
  downloaded?: (fileName: string) => void;
}

export interface PsdExport {
  /** What of the drawing isn't kept, or looks different in other programs. */
  notes: readonly string[];
  write: (options: SliceOptions) => Promise<Blob>;
}

const FORMAT_LABELS: Record<ExportFormat, { name: string; hint: string }> = {
  png: { name: 'PNG', hint: 'Best for drawings' },
  jpeg: { name: 'JPG', hint: 'Smaller, for photos' },
  webp: { name: 'WebP', hint: 'Small, for the web' },
  psd: { name: 'PSD', hint: 'With layers, for Photoshop, Krita and others' },
};

const SCALE_LABELS: Record<ExportScale, string> = { 0.5: '0.5×', 1: '1×', 2: '2×', 3: '3×' };

/** Pause after a change before the image is encoded for its size (a slider sends many). */
const ENCODE_DELAY_MS = 200;
/** How long the button says "Copied". */
const COPIED_MS = 2500;
/** Largest encoded image decoded again to show in the preview what its compression does. */
const MAX_PREVIEW_DECODE_PIXELS = 4096 * 4096;

/** Of a drawing that couldn't be looked at. */
const NOTHING_KNOWN: PixelSummary = { opaque: true, blank: false, plain: false, white: 1, whiteEdge: false };

/** A typed size: the text of one side, which the other follows. */
interface CustomSize {
  side: 'width' | 'height';
  text: string;
}

/** What could be made see-through in a drawing, besides what is. */
interface Ways {
  /** The bottom layer, if it alone fills the whole picture. */
  cover: { id: string; name: string } | null;
  /** Without it, something is left, and some of it see-through. */
  canLeaveOut: boolean;
  /** There is white enough to make see-through. */
  canClearWhite: boolean;
}

/**
 * The standalone editor's Export: a modal `<dialog>` with a preview, where
 * the last export's settings are already chosen and Enter downloads. The
 * file size shown is of the very image a download would write, encoded in the
 * background after each change.
 */
@customElement('export-dialog')
export class ExportDialog extends LitElement {
  static override styles = css`
    dialog {
      box-sizing: border-box;
      color-scheme: dark;
      background: #2a2a2a;
      color: #e0e0e0;
      border: 1px solid #555;
      border-radius: 8px;
      padding: 0;
      width: min(680px, calc(100vw - 32px));
      max-width: none;
      /* Hung from the top, so that a hint appearing moves nothing above it. */
      --top: clamp(16px, 14dvh, 160px);
      margin: var(--top) auto auto;
      max-height: calc(100dvh - var(--top) - 16px);
      font-family: system-ui, -apple-system, sans-serif;
      font-size: 14px;
      overflow: hidden;
      outline: none;
      /* Where something can be pressed, by finger or by mouse. */
      --control-height: 36px;
    }
    dialog[open] {
      display: flex;
      flex-direction: column;
    }
    dialog::backdrop {
      background: rgba(0, 0, 0, 0.5);
    }
    h2 {
      margin: 0;
      padding: 16px 20px 12px;
      font-size: 16px;
      font-weight: 600;
    }
    .body {
      display: grid;
      grid-template-columns: 260px minmax(0, 1fr);
      gap: 20px;
      padding: 0 20px 4px;
      flex: 1 1 auto;
      min-height: 0;
      overflow-y: auto;
      overscroll-behavior: contain;
      scrollbar-width: thin;
      scrollbar-color: #555 transparent;
    }

    /* ── Preview ─────────────────────────────── */
    .preview-side {
      display: flex;
      flex-direction: column;
      gap: 8px;
      position: sticky;
      top: 0;
      align-self: start;
    }
    .preview {
      display: flex;
      align-items: center;
      justify-content: center;
      height: 240px;
      box-sizing: border-box;
      padding: 10px;
      background: #1e1e1e;
      border: 1px solid #444;
      border-radius: 6px;
      overflow: hidden;
    }
    .preview canvas {
      display: block;
      background: repeating-conic-gradient(#e0e0e0 0 25%, #fff 0 50%) 0 0 / 16px 16px;
    }
    .facts {
      display: flex;
      justify-content: space-between;
      gap: 8px;
      margin: 0;
      color: #bbb;
      font-size: 13px;
      font-variant-numeric: tabular-nums;
    }

    /* ── Settings ────────────────────────────── */
    .settings {
      display: flex;
      flex-direction: column;
      gap: 14px;
      min-width: 0;
      margin: 0;
      padding: 0 0 12px;
      border: none;
    }
    fieldset {
      min-width: 0;
      margin: 0;
      padding: 0;
      border: none;
    }
    legend, .label {
      display: block;
      padding: 0;
      margin-bottom: 6px;
      font-size: 13px;
      color: #bbb;
    }
    .name {
      display: flex;
      align-items: center;
      height: var(--control-height);
      box-sizing: border-box;
      background: #1e1e1e;
      border: 1px solid #555;
      border-radius: 4px;
      cursor: text;
    }
    .name:focus-within {
      outline: 2px solid #8bbcf0;
      outline-offset: 1px;
    }
    .name input {
      flex: 1;
      min-width: 0;
      height: 100%;
      box-sizing: border-box;
      padding: 0 0 0 10px;
      border: none;
      outline: none;
      background: transparent;
      color: #e0e0e0;
      font: inherit;
    }
    .name span {
      padding: 0 10px 0 2px;
      color: #999;
    }
    .size-head {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
    }
    .size-head button, .time-lapse {
      min-height: 0;
      margin: -6px -8px 0;
      padding: 6px 8px;
      border: none;
      background: none;
      color: #8bbcf0;
      text-decoration: underline;
      text-decoration-color: transparent;
      text-underline-offset: 3px;
    }
    .size-head button:hover, .time-lapse:hover {
      background: none;
      text-decoration-color: currentColor;
    }
    .time-lapse {
      margin: 4px -8px -6px;
    }
    .custom {
      display: flex;
      align-items: center;
      gap: 8px;
      margin-top: 8px;
      color: #bbb;
    }
    .custom label {
      display: flex;
      flex: 1;
      align-items: center;
      gap: 8px;
      min-width: 0;
      font-size: 13px;
    }
    .custom input {
      flex: 1;
      width: 0;
      min-width: 0;
      height: var(--control-height);
      box-sizing: border-box;
      padding: 0 8px;
      border: 1px solid #555;
      border-radius: 4px;
      background: #1e1e1e;
      color: #e0e0e0;
      font: inherit;
      font-size: 14px;
      font-variant-numeric: tabular-nums;
    }
    .custom input:focus-visible {
      outline: 2px solid #8bbcf0;
      outline-offset: 1px;
    }
    .custom input[aria-invalid="true"] {
      border-color: #ff8a8a;
    }
    .hint.bad {
      color: #ff9d9d;
    }
    .choices {
      display: grid;
      grid-auto-columns: minmax(0, 1fr);
      grid-auto-flow: column;
      gap: 6px;
    }
    .choice {
      position: relative;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 2px;
      min-height: 48px;
      box-sizing: border-box;
      padding: 6px 4px;
      background: #333;
      border: 1px solid #555;
      border-radius: 6px;
      text-align: center;
      cursor: pointer;
    }
    .choice.wide {
      flex-direction: row;
      gap: 10px;
      min-height: var(--control-height);
      margin-top: 6px;
    }
    .choice:hover {
      background: #3e3e3e;
    }
    .choice input {
      position: absolute;
      inset: 0;
      margin: 0;
      opacity: 0;
      /* The label around it takes the press. */
      pointer-events: none;
    }
    .choice strong {
      font-weight: 600;
    }
    .choice small {
      font-size: 11.5px;
      line-height: 1.25;
      color: #aaa;
      font-variant-numeric: tabular-nums;
    }
    .choice:has(input:checked) {
      background: #2d4566;
      border-color: #4a90d9;
    }
    .choice:has(input:checked) small {
      color: #cfe0f5;
    }
    .choice:has(input:focus-visible) {
      outline: 2px solid #8bbcf0;
      outline-offset: 1px;
    }
    .choice:has(input:disabled) {
      opacity: 0.45;
      background: transparent;
      cursor: default;
    }
    .quality {
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .quality .label {
      margin: 0;
    }
    .quality input {
      flex: 1;
      min-width: 0;
      height: var(--control-height);
      margin: 0;
      accent-color: #4a90d9;
      cursor: pointer;
    }
    .quality output {
      width: 2.2em;
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
    .check {
      display: flex;
      align-items: center;
      gap: 10px;
      min-height: var(--control-height);
      cursor: pointer;
    }
    .check input {
      flex: none;
      width: 18px;
      height: 18px;
      margin: 0;
      accent-color: #4a90d9;
      cursor: inherit;
    }
    .check span {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .check:has(input:disabled) {
      color: #888;
      cursor: default;
    }
    .nested {
      padding-left: 28px;
    }
    .hint {
      margin: 6px 0 0;
      font-size: 12.5px;
      line-height: 1.4;
      color: #aaa;
      overflow-wrap: anywhere;
    }
    .notes {
      margin: 8px 0 0;
      padding: 0 0 0 16px;
      font-size: 12.5px;
      line-height: 1.4;
      color: #ccc;
      overflow-wrap: anywhere;
    }
    .notes li + li {
      margin-top: 4px;
    }
    .problem {
      margin-top: 8px;
      font-size: 13px;
      line-height: 1.4;
      color: #ffb0a8;
    }
    .problem p {
      margin: 0 0 8px;
    }
    .check + .hint {
      margin-top: 0;
      padding-left: 28px;
    }

    /* ── Actions ─────────────────────────────── */
    .error {
      margin: 0;
      padding: 10px 20px;
      background: #4a2626;
      color: #ffd0cb;
      font-size: 13px;
      line-height: 1.4;
    }
    .buttons {
      display: flex;
      gap: 8px;
      padding: 12px 20px 16px;
      border-top: 1px solid #444;
    }
    .buttons .copy {
      margin-right: auto;
    }
    button {
      min-height: var(--control-height);
      padding: 0 16px;
      border-radius: 4px;
      border: 1px solid #555;
      background: #3a3a3a;
      color: #e0e0e0;
      cursor: pointer;
      font: inherit;
      font-size: 13px;
      white-space: nowrap;
    }
    button:hover {
      background: #4a4a4a;
    }
    .link {
      min-height: 0;
      padding: 0;
      border: none;
      background: none;
      color: #8bbcf0;
      font-size: inherit;
      text-decoration: underline;
      text-underline-offset: 3px;
    }
    .link:hover {
      background: none;
    }
    button:focus-visible, .check input:focus-visible, .quality input:focus-visible {
      outline: 2px solid #8bbcf0;
      outline-offset: 2px;
    }
    button.primary {
      min-width: 112px;
      background: #4a90d9;
      border-color: #4a90d9;
      color: #fff;
      font-weight: 600;
    }
    button.primary:hover {
      background: #5aa0e9;
    }
    button[aria-disabled="true"] {
      opacity: 0.5;
      cursor: default;
    }
    .sr-only {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }

    @media (pointer: coarse) {
      dialog {
        --control-height: 44px;
      }
      .size-head button {
        margin: -14px -8px -4px;
        padding: 15px 8px 13px;
      }
      .time-lapse {
        margin: -2px -8px -10px;
        padding: 14px 8px;
      }
    }

    /* ── Phone: a sheet from the bottom ──────── */
    @media (max-width: 640px), (max-height: 480px) {
      dialog {
        --control-height: 44px;
        width: 100vw;
        max-height: calc(100dvh - var(--keyboard, 0px) - 12px);
        margin: auto 0 var(--keyboard, 0px);
        border-width: 1px 0 0;
        border-radius: 16px 16px 0 0;
      }
      h2 {
        padding: 14px max(16px, env(safe-area-inset-right)) 10px max(16px, env(safe-area-inset-left));
      }
      .body {
        gap: 12px;
        padding: 0 max(16px, env(safe-area-inset-right)) 0 max(16px, env(safe-area-inset-left));
      }
      .buttons {
        padding: 10px max(16px, env(safe-area-inset-right)) calc(10px + env(safe-area-inset-bottom)) max(16px, env(safe-area-inset-left));
      }
      /* Smaller text makes iOS zoom the page in on focus. */
      .name input, .custom input {
        font-size: 16px;
      }
      .size-head button {
        margin: -14px -8px -4px;
        padding: 15px 8px 13px;
      }
      .time-lapse {
        margin: -2px -8px -10px;
        padding: 14px 8px;
      }
      button {
        font-size: 14px;
      }
    }
    @media (max-width: 640px) {
      .body {
        grid-template-columns: minmax(0, 1fr);
      }
      .preview-side {
        position: static;
        align-self: stretch;
      }
      .preview {
        height: clamp(120px, 22dvh, 200px);
      }
      .choice {
        padding: 6px 1px;
      }
      .choice small {
        font-size: 11px;
      }
      .buttons {
        display: grid;
        grid-template-columns: 1fr 1fr;
      }
      .buttons .copy {
        margin: 0;
      }
      .buttons .primary {
        order: -1;
        grid-column: 1 / -1;
      }
      .buttons .share {
        order: -2;
      }
      .buttons .share ~ .primary {
        grid-column: auto;
      }
    }
    @media (max-height: 480px) and (min-width: 641px) {
      h2 {
        padding-top: 10px;
        padding-bottom: 8px;
      }
      .preview {
        height: clamp(110px, calc(100dvh - 170px), 240px);
      }
    }
  `;

  /** Whether anything of how it was drawn is recorded, which may be known only once the dialog is open. */
  @property({ attribute: false }) hasTimeLapse = false;
  @state() private _source: ExportSource | null = null;
  @state() private _settings: ExportSettings = loadExportSettings();
  @state() private _name = '';
  /** Whether the layer that would hide a transparent background is skipped. */
  @state() private _leaveOut = false;
  /** Whether white is made see-through. */
  @state() private _clearWhite = false;
  /**
   * Transparent is remembered but doesn't suit this drawing without asking,
   * so the box starts unticked, until it is pressed. What is remembered for
   * others stays as it is.
   */
  @state() private _startsOpaque = false;
  /** Looked into once per opening, when first needed. */
  @state() private _ways: Ways | null = null;
  /** The drawing as shown, without a background. */
  @state() private _whole: PixelSummary = NOTHING_KNOWN;
  /** A size typed instead of one of the scales. */
  @state() private _custom: CustomSize | null = null;
  /** Encoded size of the image as set, null until known. */
  @state() private _fileSize: number | null = null;
  @state() private _error = '';
  /** Of the PSD there would be; null until what makes it is loaded. */
  @state() private _psdNotes: readonly string[] | null = null;
  /** Why there can't be one. */
  @state() private _psdProblem: FileProblem | null = null;
  /** How far it is while it is being made, in percent. */
  @state() private _progress: number | null = null;
  @state() private _busy: 'download' | 'copy' | 'share' | null = null;
  @state() private _copied = false;
  @query('dialog') private _dialog!: HTMLDialogElement | null;

  private _formats: ImageFormat[] = ['png'];
  /** The document flattened as set, kept while the settings that change it don't. */
  private _flat: { key: string; canvas: HTMLCanvasElement } | null = null;
  /** What was set by hand for this project, now or in an export before. */
  private _choices: ExportChoices = {};
  /** The encoding of the image as set, under way or done; a change of settings ends it. */
  private _job: EncodeJob | null = null;
  private _encodeTimer: ReturnType<typeof setTimeout> | null = null;
  private _copyJob: EncodeJob | null = null;
  private _copiedTimer: ReturnType<typeof setTimeout> | null = null;
  /** Lossy image the preview shows, as encoded. */
  private _previewBlob: Blob | null = null;
  private _pressedBackdrop = false;
  /** What had focus before, given it back after. */
  private _returnFocus: HTMLElement | null = null;

  /** Opens for a document. */
  show(source: ExportSource) {
    this.dismiss();
    this._returnFocus = deepActiveElement();
    this._source = source;
    this._settings = loadExportSettings();
    this._formats = supportedExportFormats();
    const { format } = this._settings;
    if (format !== 'psd' && !this._formats.includes(format)) this._settings.format = 'png';
    this._choices = loadExportChoices(source.project);
    this._name = this._choices.fileName ?? exportFileBaseName(source.project?.name);
    this._restoreCustom();
    this._startsOpaque = false;
    try {
      this._whole = this._summarize([]);
      if (!this._seeThrough && (this._settings.transparent || this._whole.white < WORTHWHILE_WHITE)) {
        this._examineWays();
        // Transparent, as last time, would do nothing for this drawing by
        // itself, or only by taking its white, which a photo may need: that
        // is for the project it was done in.
        this._startsOpaque = !this._leaveOut && !(this._clearWhite && this._choices.clearWhite?.kind === this._kind);
      }
    } catch {
      // Rendering it for the preview fails too, and says so.
      this._whole = NOTHING_KNOWN;
    }
    void this.updateComplete.then(() => {
      const dialog = this._dialog;
      if (!dialog || this._source !== source) return;
      if (!this.isConnected) { this._close(); return; }
      if (!dialog.open) dialog.showModal();
      dialog.querySelector<HTMLButtonElement>('button.primary')?.focus();
      window.addEventListener('resize', this._onResize);
      window.visualViewport?.addEventListener('resize', this._onVisualViewport);
      this._onVisualViewport();
      this._changed(true);
    });
  }

  /** Whether it is open, or about to be. */
  get open(): boolean {
    return this._source !== null;
  }

  /** Closes it with nothing exported (its document went away). */
  dismiss() {
    this._close();
  }

  private _close() {
    if (!this._source) return;
    this._source = null;
    this._stopEncoding();
    this._copyJob?.cancel();
    this._copyJob = null;
    if (this._copiedTimer !== null) clearTimeout(this._copiedTimer);
    this._copiedTimer = null;
    this._setFlat(null);
    this._ways = null;
    this._leaveOut = this._clearWhite = false;
    this._previewBlob = null;
    this._error = '';
    this._psdNotes = this._psdProblem = null;
    this._busy = null;
    this._copied = false;
    window.removeEventListener('resize', this._onResize);
    window.visualViewport?.removeEventListener('resize', this._onVisualViewport);
    const dialog = this._dialog;
    if (dialog?.open) {
      dialog.close();
      returnFocus(this, this._returnFocus);
    }
    this._returnFocus = null;
  }

  override disconnectedCallback() {
    super.disconnectedCallback();
    this._close();
  }

  // ── What is exported ──────────────────────────────────────────────

  /** The drawing itself, with its layers: nothing of the picture is to be chosen. */
  private get _isPsd(): boolean {
    return this._settings.format === 'psd';
  }

  /**
   * Transparent as exported: JPG has none, whatever is remembered for the
   * others. What is remembered is so for each kind of drawing apart: one
   * whose see-through areas show keeps them until told not to, and saying so
   * (either way) doesn't touch the next one drawn on paper.
   */
  private get _transparent(): boolean {
    if (this._isPsd) return true;
    if (this._settings.format === 'jpeg' || this._cannot) return false;
    return this._seeThrough ? this._settings.keepSeeThrough : this._settings.transparent && !this._startsOpaque;
  }

  /** What a choice about its white was made for: see-through areas in it, its paper left out, or neither. */
  private get _kind(): string {
    return this._seeThrough ? 'see-through' : this._leaveOut ? 'left out' : 'paper';
  }

  /** The drawing as shown has see-through areas (the editor's checkerboard shows). */
  private get _seeThrough(): boolean {
    return !this._whole.opaque;
  }

  /** No way to a transparent background: painted all over, and not on white. */
  private get _cannot(): boolean {
    return !this._seeThrough && this._ways !== null && !this._ways.canLeaveOut && !this._ways.canClearWhite;
  }

  private _sizeAt(scale: number) {
    return scaledSize(this._source!.width, this._source!.height, scale);
  }

  private _problemAt(scale: number): string | null {
    const { width, height } = this._sizeAt(scale);
    return exportSizeProblem(width, height, this._settings.format);
  }

  /** The chosen scale, or the largest under it that this document and format allow. */
  private get _scale(): ExportScale {
    const allowed = EXPORT_SCALES.filter(s => s <= this._settings.scale && !this._problemAt(s));
    return allowed.at(-1) ?? 0.5;
  }

  /** The size typed, its other side following in proportion; null where it isn't one. */
  private get _customSize(): { width: number; height: number } | null {
    const { side, text } = this._custom!;
    const n = parseSide(text);
    if (!n) return null;
    const { width, height } = this._source!;
    const size = scaledSize(width, height, n / (side === 'width' ? width : height));
    return { ...size, [side]: n };
  }

  /** A size typed for this project before, unless it is too large by now or the document has another shape. */
  private _restoreCustom() {
    this._custom = null;
    const { size } = this._choices;
    if (!size) return;
    this._custom = { side: size.side, text: String(size[size.side]) };
    const now = this._customProblem ? null : this._customSize;
    if (now?.width === size.width && now.height === size.height) return;
    this._custom = null;
    this._settings.scale = 1;
  }

  /** What is wrong with the size typed, or null (also when none is). */
  private get _customProblem(): string | null {
    if (!this._custom) return null;
    const { side, text } = this._custom;
    const wrong = sideError(side === 'width' ? 'Width' : 'Height', text);
    if (wrong) return wrong;
    const { width, height } = this._customSize!;
    const problem = exportSizeProblem(width, height, this._settings.format);
    return problem && `${width} × ${height} can't be made: ${problem}.`;
  }

  /** Pixels of the exported image, null while the size typed can't be used. */
  private get _size(): { width: number; height: number } | null {
    if (this._isPsd) return this._sizeAt(1);
    if (!this._custom) return this._sizeAt(this._scale);
    return this._customProblem ? null : this._customSize;
  }

  private get _clearsWhite(): boolean {
    return this._transparent && this._clearWhite && !this._isPsd;
  }

  private get _background(): string | null {
    return this._transparent ? null : '#ffffff';
  }

  private _setFlat(flat: { key: string; canvas: HTMLCanvasElement } | null) {
    // Its pixels are freed at once rather than whenever it is collected.
    if (this._flat) this._flat.canvas.width = this._flat.canvas.height = 0;
    this._flat = flat;
  }

  private _render(background: string | null, leaveOut: string[] = []): HTMLCanvasElement {
    return this._source!.render(background, new Set(leaveOut));
  }

  /** Looks at the drawing without a background, on a copy small enough to be quick for any document. */
  private _summarize(leaveOut: string[]) {
    const canvas = this._source!.render(null, new Set(leaveOut), SUMMARY_SIDE);
    const summary = summarizePixels(canvas);
    canvas.width = canvas.height = 0;
    return summary;
  }

  private _flattened(): HTMLCanvasElement {
    const left = this._transparent && this._leaveOut && !this._isPsd ? [this._ways!.cover!.id] : [];
    const key = JSON.stringify([this._background, left]);
    if (this._flat?.key !== key) this._setFlat({ key, canvas: this._render(this._background, left) });
    return this._flat!.canvas;
  }

  /**
   * Finds out what would make this drawing's background see-through, and
   * which of it to start with. One without see-through areas has paper in the
   * way: a new project's first layer is itself opaque white. As a layer of
   * nothing but paper it is left out; with the drawing on it, its white is
   * made see-through. In one that has see-through areas, white that remains
   * may be meant, so that is only offered.
   */
  private _examineWays() {
    if (this._ways) return;
    const { leftOut, clearWhite } = this._choices;
    const ways: Ways = { cover: null, canLeaveOut: false, canClearWhite: this._whole.white >= WORTHWHILE_WHITE };
    let white = !this._seeThrough && this._whole.whiteEdge;
    this._leaveOut = false;
    if (!this._seeThrough) {
      const [bottom, ...others] = this._source!.layers;
      const base = this._summarize(others.map(l => l.id));
      if (base.opaque) {
        ways.cover = bottom;
        const rest = this._summarize([bottom.id]);
        ways.canLeaveOut = !bottom.compound && !rest.blank && !rest.opaque;
        if (ways.canLeaveOut && base.plain) {
          this._leaveOut = true;
          ways.canClearWhite = rest.white >= WORTHWHILE_WHITE;
          white = false;
        }
        if (ways.canLeaveOut && leftOut !== undefined && (leftOut === null || leftOut === bottom.id)) this._leaveOut = leftOut !== null;
      }
    }
    this._clearWhite = ways.canClearWhite && (clearWhite?.kind === this._kind ? clearWhite.on : white);
    this._ways = ways;
  }

  // ── Encoding and preview ──────────────────────────────────────────

  private _set(change: Partial<ExportSettings>) {
    this._settings = { ...this._settings, ...change };
    this._changed();
  }

  /** The image is another one now: what was encoded no longer counts. */
  private _changed(atOnce = false) {
    this._stopEncoding();
    this._error = '';
    this._psdProblem = null;
    this._copied = false;
    this._previewBlob = null;
    try {
      if (this._transparent && !this._isPsd) this._examineWays();
      this._flattened();
    } catch (err) {
      this._failed(err);
      return;
    }
    void this.updateComplete.then(() => {
      if (this._source) this._drawPreview();
    });
    if (this._size) this._encodeTimer = setTimeout(() => this._encode(), atOnce ? 0 : ENCODE_DELAY_MS);
  }

  private _stopEncoding() {
    if (this._encodeTimer !== null) clearTimeout(this._encodeTimer);
    this._encodeTimer = null;
    this._job?.cancel();
    this._job = null;
    this._fileSize = this._progress = null;
  }

  private _startJob(format: ImageFormat): EncodeJob {
    return encodeImage(this._flattened(), {
      ...this._size!, format, quality: this._settings.quality, clearWhite: this._clearsWhite,
      background: this._clearsWhite ? '#ffffff' : this._background,
    });
  }

  /** Writes the drawing as a PSD, once what does that is there and has said what will be different. */
  private _startPsd(): EncodeJob {
    const source = this._source!, stop = new AbortController(), { signal } = stop;
    const make = async () => {
      const { notes, write } = await source.psd();
      signal.throwIfAborted();
      this._psdNotes = notes;
      return write({ signal, onProgress: (done, total) => { this._progress = Math.floor(done / total * 100); } });
    };
    return { blob: make(), cancel: () => stop.abort() };
  }

  /** The image as set: the encoding under way or done, or a new one. */
  private _encode(): EncodeJob {
    if (this._encodeTimer !== null) clearTimeout(this._encodeTimer);
    this._encodeTimer = null;
    if (this._job) return this._job;
    const { format } = this._settings, job = this._job = format === 'psd' ? this._startPsd() : this._startJob(format);
    job.blob.then((blob) => {
      if (this._job !== job) return;
      this._fileSize = blob.size;
      if (format === 'png' || format === 'psd') return;
      this._previewBlob = blob;
      this._drawPreview();
    }, (err) => {
      if (this._job !== job) return;
      // Another try starts over.
      this._job = null;
      this._failed(err);
    });
    return job;
  }

  private _failed(err: unknown, format = this._settings.format) {
    if (err instanceof FileProblem) {
      this._psdProblem = err;
      return;
    }
    console.error('Could not export the image:', err);
    if (format === 'psd') {
      this._error = err instanceof RangeError ? "There isn't enough memory to make the PSD." : "Couldn't make the PSD. Try again, or choose another format.";
      return;
    }
    this._error = "Couldn't make this image. Try a smaller size or another format.";
  }

  /** Draws the image as set, fitted to the preview box; a lossy one as encoded, once it is. */
  private _drawPreview() {
    const canvas = this.renderRoot.querySelector<HTMLCanvasElement>('.preview canvas');
    const box = canvas?.parentElement;
    if (!canvas || !box || !this._flat) return;
    const flat = this._flat.canvas;
    const style = getComputedStyle(box);
    const room = {
      width: box.clientWidth - (parseFloat(style.paddingLeft) || 0) * 2,
      height: box.clientHeight - (parseFloat(style.paddingTop) || 0) * 2,
    };
    if (!(room.width > 0 && room.height > 0)) return;
    const fit = Math.min(room.width / flat.width, room.height / flat.height);
    const css = scaledSize(flat.width, flat.height, fit);
    const size = scaledSize(css.width, css.height, window.devicePixelRatio || 1);
    const paint = (image: HTMLCanvasElement | ImageBitmap, white = false) => {
      const scaled = drawScaled(image, size.width, size.height, white ? '#ffffff' : null, createCanvas);
      if (white) for (const _ of clearWhite(scaled, unblendWhite));
      canvas.width = size.width;
      canvas.height = size.height;
      canvas.style.width = `${css.width}px`;
      canvas.style.height = `${css.height}px`;
      canvas.getContext('2d')!.drawImage(scaled, 0, 0);
      scaled.width = scaled.height = 0;
    };
    const blob = this._previewBlob;
    const exported = this._size;
    if (!blob || !exported || exported.width * exported.height > MAX_PREVIEW_DECODE_PIXELS) {
      paint(flat, this._clearsWhite);
      return;
    }
    createImageBitmap(blob).then((bitmap) => {
      if (this._previewBlob === blob) paint(bitmap);
      bitmap.close();
    }).catch(() => { /* the uncompressed preview stays */ });
  }

  private _onResize = () => this._drawPreview();

  /** On a phone the keyboard covers the page's bottom: the sheet stands on it. */
  private _onVisualViewport = () => {
    const view = window.visualViewport;
    if (!view) return;
    // (Zoomed in, it is a part of the page for another reason.)
    const covered = view.scale > 1.01 ? 0 : Math.max(0, window.innerHeight - view.height - view.offsetTop);
    this._dialog?.style.setProperty('--keyboard', `${Math.round(covered)}px`);
  };

  // ── Actions ───────────────────────────────────────────────────────
  // (While one runs its button only reads as disabled: a disabled one would
  // lose the keyboard.)

  /** Whether there is a size to export at; otherwise the field that is wrong takes the keyboard. */
  private _sized(): boolean {
    if (this._size) return true;
    this._dialog?.querySelector<HTMLInputElement>(`#${this._custom!.side}`)?.focus();
    return false;
  }

  /** Runs an action on the image as set, unless the dialog closes or the settings change under it. */
  private async _withImage(action: 'download' | 'share', use: (file: File) => void | Promise<void>) {
    const source = this._source;
    if (!source || this._busy || !this._sized() || this._psdProblem) return;
    this._error = '';
    this._busy = action;
    try {
      const blob = await this._encode().blob;
      if (this._source !== source) return;
      await use(new File([blob], exportFileName(this._name, this._settings.format), { type: blob.type }));
    } catch (err) {
      // An encoding that failed has said so (see _encode).
      if (this._source === source && !this._error && !this._psdProblem) this._failed(err);
    } finally {
      if (this._source === source) this._busy = null;
    }
  }

  private _chosen(): ExportChoices {
    // (A PSD goes by none of it, so a size may still be there that can't be used.)
    const typed = this._custom && !this._customProblem ? this._customSize : null;
    const size = typed ? { side: this._custom!.side, ...typed } : undefined;
    const clearWhite = this._clearsWhite ? { on: true, kind: this._kind } : this._choices.clearWhite;
    return { ...this._choices, fileName: this._name, size, clearWhite };
  }

  /** What was exported is what the next export starts from. */
  private _remember(project: ExportProject | null, choices = this._chosen()) {
    saveExportSettings(this._settings);
    if (project) saveExportChoices(project, choices);
  }

  private _download() {
    return this._withImage('download', (file) => {
      downloadFile(file);
      const source = this._source!;
      this._remember(source.project);
      this._close();
      source.downloaded?.(file.name);
    });
  }

  private _share() {
    return this._withImage('share', async (file) => {
      const source = this._source!;
      const choices = this._chosen();
      const came = await shareFile(file);
      if (came !== 'shared') {
        if (this._source !== source || came === 'called off') return;
        this._error = came === 'late' ? 'The image is ready now. Press Share again.' : "Couldn't share the image. Download it instead.";
        return;
      }
      this._remember(source.project, choices);
      if (this._source === source) this._close();
    });
  }

  /** Whether this device shares files of the chosen format to other apps. */
  private get _canShare(): boolean {
    const { mime, extension } = EXPORT_FORMATS[this._settings.format];
    return canShareFile(new File([''], `image.${extension}`, { type: mime }));
  }

  private async _copy() {
    const source = this._source;
    if (!source || this._busy || !this._sized()) return;
    this._error = '';
    if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
      this._error = "This browser can't copy images. Download it instead.";
      return;
    }
    this._busy = 'copy';
    this._copied = false;
    let encodingFailed = false;
    try {
      // A PNG whatever the format: the one image type every clipboard takes.
      const job = this._settings.format === 'png' ? this._encode() : this._copyJob = this._startJob('png');
      const blob = job.blob.catch((err) => { encodingFailed = true; throw err; });
      blob.catch(() => {});
      let item: ClipboardItem;
      try {
        // With the promise, so that the write is asked for within the press
        // (Safari refuses it later).
        item = new ClipboardItem({ 'image/png': blob });
      } catch {
        // Older browsers take only the image itself.
        item = new ClipboardItem({ 'image/png': await blob });
      }
      await navigator.clipboard.write([item]);
      if (this._source !== source) return;
      this._remember(source.project);
      this._copied = true;
      if (this._copiedTimer !== null) clearTimeout(this._copiedTimer);
      this._copiedTimer = setTimeout(() => { this._copied = false; }, COPIED_MS);
    } catch (err) {
      if (this._source !== source) return;
      if (encodingFailed) this._failed(err, 'png');
      else {
        this._error = (err as { name?: string } | null)?.name === 'NotAllowedError'
          ? "The browser didn't allow copying. Allow this page to use the clipboard, or download the image instead."
          : "Couldn't copy the image. Download it instead.";
      }
    } finally {
      this._copyJob = null;
      if (this._source === source) this._busy = null;
    }
  }

  // ── Input ─────────────────────────────────────────────────────────

  /** Asks for a size to be typed, starting from the scale chosen. (Choosing a scale again ends that.) */
  private async _typeCustom() {
    this._custom = { side: 'width', text: String(this._sizeAt(this._scale).width) };
    this._changed();
    await this.updateComplete;
    const width = this._dialog?.querySelector<HTMLInputElement>('#width');
    width?.focus();
    width?.select();
  }

  private _typeSize(side: 'width' | 'height', text: string) {
    this._custom = { side, text };
    this._changed();
  }

  /** Keys typed here are the dialog's own, not the app's shortcuts; Enter exports from any field. */
  private _onKeyDown(e: KeyboardEvent) {
    e.stopPropagation();
    if (e.key !== 'Enter') return;
    // Still held from the button that opened it, say: it presses nothing here.
    if (e.repeat) { e.preventDefault(); return; }
    // Enter ends an IME's composition; Safari sends it after that, as key 229.
    if (e.isComposing || e.keyCode === 229 || e.target instanceof HTMLButtonElement) return;
    e.preventDefault();
    if (!this._sized()) return;
    // The fields are disabled while it works.
    this._dialog?.querySelector<HTMLButtonElement>('button.primary')?.focus();
    void this._download();
  }

  private _isBackdrop(e: MouseEvent): boolean {
    if (e.target !== this._dialog) return false;
    const r = this._dialog!.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  }

  override render() {
    const open = this._source !== null;
    // Escape fires 'cancel'; 'close' covers the browser closing it some other
    // way. It takes focus itself (tabindex), so that a press beside the
    // controls doesn't leave the keyboard with the page behind it.
    return html`
      <dialog
        tabindex="-1"
        aria-labelledby="title"
        @cancel=${(e: Event) => { e.preventDefault(); this._close(); }}
        @close=${(e: Event) => { if (!(e.target as HTMLDialogElement).open) this._close(); }}
        @keydown=${this._onKeyDown}
        @pointerdown=${(e: PointerEvent) => { this._pressedBackdrop = this._isBackdrop(e); }}
        @click=${(e: MouseEvent) => { if (this._pressedBackdrop && this._isBackdrop(e)) this._close(); }}
      >${open ? this._renderContent() : ''}</dialog>
    `;
  }

  private _renderContent() {
    const { format, quality } = this._settings;
    const size = this._size;
    const busy = this._busy !== null, percent = this._progress === null ? '' : ` ${this._progress}%`;
    return html`
      <h2 id="title">Export image</h2>
      <div class="body">
        <div class="preview-side">
          <div class="preview"><canvas role="img" aria-label="Preview of the exported image"></canvas></div>
          <p class="facts">
            <span>${size ? `${size.width} × ${size.height} px` : ''}</span>
            <span class="file-size" title="File size">${this._fileSize === null ? (this._error || this._psdProblem || !size ? '' : '…') : formatFileSize(this._fileSize)}</span>
          </p>
        </div>
        <fieldset class="settings" ?disabled=${busy} aria-label="Export settings">
          <div>
            <label class="label" for="name">File name</label>
            <label class="name">
              <input
                id="name"
                type="text"
                maxlength="200"
                autocomplete="off"
                spellcheck="false"
                enterkeyhint="done"
                .value=${this._name}
                @input=${(e: Event) => { this._name = (e.target as HTMLInputElement).value; }}
              />
              <span>.${EXPORT_FORMATS[format].extension}</span>
            </label>
          </div>
          <fieldset>
            <legend>Format</legend>
            <div class="choices">
              ${this._formats.map(f => html`
                <label class="choice">
                  <input type="radio" name="format" value=${f} .checked=${f === format} @change=${() => this._set({ format: f })} />
                  <strong>${FORMAT_LABELS[f].name}</strong>
                  <small>${FORMAT_LABELS[f].hint}</small>
                </label>
              `)}
            </div>
            <label class="choice wide">
              <input type="radio" name="format" value="psd" .checked=${format === 'psd'} @change=${() => this._set({ format: 'psd' })} />
              <strong>${FORMAT_LABELS.psd.name}</strong>
              <small>${FORMAT_LABELS.psd.hint}</small>
            </label>
            ${format === 'psd' ? this._renderPsd() : ''}
            ${this.hasTimeLapse ? html`<button type="button" class="time-lapse" @click=${() => this._leaveFor(this._source!.timeLapse)}>Make a time-lapse video…</button>` : ''}
          </fieldset>
          ${format === 'png' || format === 'psd' ? '' : html`
            <div class="quality">
              <label class="label" for="quality">Quality</label>
              <input
                id="quality"
                type="range"
                min=${MIN_EXPORT_QUALITY}
                max="100"
                .value=${String(quality)}
                @input=${(e: Event) => this._set({ quality: Number((e.target as HTMLInputElement).value) })}
              />
              <output for="quality">${quality}</output>
            </div>
          `}
          ${format === 'psd' ? '' : [this._renderSizes(), this._renderTransparency()]}
        </fieldset>
      </div>
      ${this._error ? html`<p class="error" role="alert">${this._error}</p>` : ''}
      <span class="sr-only" role="status">${this._copied ? 'Image copied' : ''}</span>
      <div class="buttons">
        <button class="copy" title="Copy as a PNG, to paste elsewhere" aria-disabled=${busy} @click=${() => this._copy()}>
          ${this._copied ? '✓ Copied' : this._busy === 'copy' ? 'Copying…' : 'Copy image'}
        </button>
        <button class="cancel" @click=${() => this._close()}>Cancel</button>
        ${this._canShare ? html`
          <button class="share" aria-disabled=${busy || this._psdProblem !== null} @click=${() => this._share()}>${this._busy === 'share' ? `Sharing…${percent}` : 'Share…'}</button>
        ` : ''}
        <button class="primary" aria-disabled=${busy || this._psdProblem !== null} @click=${() => this._download()}>${this._busy === 'download' ? `Exporting…${percent}` : 'Download'}</button>
      </div>
    `;
  }

  /** Closes it for what is a better way. */
  private _leaveFor(go: () => void) {
    this._close();
    go();
  }

  /** What there is to say of a drawing as a PSD, or why there is none. */
  private _renderPsd() {
    const problem = this._psdProblem;
    if (problem) {
      return html`
        <div class="problem" role="alert">
          <p>${problem.message}</p>
          ${!(problem instanceof NotLoaded) ? '' : problem.isUpdated
            ? html`<button type="button" @click=${() => this._source!.reload()}>Reload</button>`
            : html`<button type="button" @click=${() => this._changed(true)}>Try again</button>`}
        </div>
      `;
    }
    return html`
      <ul class="notes" aria-label="What other programs show differently" ?hidden=${!this._psdNotes?.length}>${this._psdNotes?.map(note => html`<li>${note}</li>`)}</ul>
      <p class="hint">To go on in Ketchup, <button type="button" class="link" @click=${() => this._leaveFor(this._source!.saveCopy)}>save a copy to a file</button>: that keeps everything.</p>
    `;
  }

  private _renderSizes() {
    const scale = this._custom ? null : this._scale;
    const size = this._size;
    const problem = this._customProblem;
    const problems = EXPORT_SCALES.map(s => this._problemAt(s));
    const refused = EXPORT_SCALES.filter((_, i) => problems[i]);
    return html`
      <div role="group" aria-labelledby="size-label">
        <div class="size-head">
          <span class="label" id="size-label">Size</span>
          ${this._custom ? '' : html`<button type="button" class="custom-size" @click=${() => this._typeCustom()}>Custom size…</button>`}
        </div>
        <div class="choices">
          ${EXPORT_SCALES.map((s, i) => {
            const { width, height } = this._sizeAt(s);
            return html`
              <label class="choice">
                <input
                  type="radio"
                  name="scale"
                  value=${s}
                  .checked=${live(s === scale)}
                  ?disabled=${problems[i] !== null}
                  @change=${() => { this._custom = null; this._set({ scale: s }); }}
                />
                <strong>${SCALE_LABELS[s]}</strong>
                <small>${width} × ${height}</small>
              </label>
            `;
          })}
        </div>
        ${this._custom ? html`
          <div class="custom">
            ${this._renderSide('width', 'Width')}
            <span aria-hidden="true">×</span>
            ${this._renderSide('height', 'Height')}
            <span>px</span>
          </div>
          <p class="hint bad" id="size-problem" role="alert" ?hidden=${!problem}>${problem}</p>
        ` : ''}
        ${size && size.width > this._source!.width ? html`<p class="hint">Enlarging gives more pixels, but doesn't add detail.</p>` : ''}
        ${refused.length && !this._custom ? html`
          <p class="hint">${refused.map(s => SCALE_LABELS[s]).join(', ').replace(/, (?=[^,]*$)/, ' and ')} ${refused.length > 1 ? "aren't" : "isn't"} available: ${problems.find(p => p)}.</p>
        ` : ''}
      </div>
    `;
  }

  private _renderSide(side: 'width' | 'height', label: string) {
    const { side: typed, text } = this._custom!;
    const size = this._customSize;
    return html`
      <label>
        ${label}
        <input
          id=${side}
          type="number"
          inputmode="numeric"
          min="1"
          max=${MAX_DOCUMENT_SIDE}
          step="1"
          aria-describedby="size-problem"
          aria-invalid=${this._customProblem !== null && (side === typed || size !== null)}
          .value=${live(side === typed ? text : size ? String(size[side]) : '')}
          @input=${(e: Event) => this._typeSize(side, (e.target as HTMLInputElement).value)}
        />
      </label>
    `;
  }

  private _renderTransparency() {
    const jpeg = this._settings.format === 'jpeg';
    const ways = this._transparent ? this._ways : null;
    return html`
      <div class="transparency">
        <label class="check">
          <input
            type="checkbox"
            name="transparent"
            .checked=${this._transparent}
            ?disabled=${jpeg || this._cannot}
            @change=${(e: Event) => {
              const box = e.target as HTMLInputElement;
              if (!this._seeThrough) this._startsOpaque = false;
              this._set({ [this._seeThrough ? 'keepSeeThrough' : 'transparent']: box.checked });
              // What it brings up below may be past the end of a phone's sheet.
              void this.updateComplete.then(() => box.closest('.transparency')?.scrollIntoView?.({ block: 'nearest' }));
            }}
          />
          <span>Transparent background</span>
        </label>
        ${jpeg ? html`<p class="hint">JPG can't be transparent${this._seeThrough ? ': see-through areas will be filled with white' : ''}. Choose PNG${this._formats.includes('webp') ? ' or WebP' : ''} ${this._seeThrough ? 'to keep them' : 'for that'}.</p>` : ''}
        ${!jpeg && this._cannot ? html`<p class="hint">Nothing can be made see-through: the whole picture is painted, and not on white. Draw on a layer above the background to leave it out.</p>` : ''}
        ${!jpeg && this._seeThrough && !this._transparent ? html`<p class="hint">See-through areas will be filled with white.</p>` : ''}
        ${ways?.canLeaveOut ? html`
          <label class="check nested">
            <input
              type="checkbox"
              name="leave-out"
              .checked=${this._leaveOut}
              @change=${(e: Event) => {
                this._leaveOut = (e.target as HTMLInputElement).checked;
                this._choices.leftOut = this._leaveOut ? ways.cover!.id : null;
                // The white stays as ticked, so what was chosen about it now holds for this.
                if (this._choices.clearWhite) this._choices.clearWhite = { on: this._clearWhite, kind: this._kind };
                this._changed();
              }}
            />
            <span>Leave out “${ways.cover!.name}”</span>
          </label>
          ${this._leaveOut ? html`<p class="hint nested">It fills the whole picture and would hide the transparency. It stays in your drawing.</p>` : ''}
        ` : ''}
        ${ways?.canClearWhite ? html`
          <label class="check nested">
            <input
              type="checkbox"
              name="clear-white"
              .checked=${this._clearWhite}
              @change=${(e: Event) => {
                this._clearWhite = (e.target as HTMLInputElement).checked;
                this._choices.clearWhite = { on: this._clearWhite, kind: this._kind };
                this._changed();
              }}
            />
            <span>Make white see-through</span>
          </label>
          ${this._clearWhite ? html`<p class="hint nested">White inside the drawing goes too, and pale colours turn partly see-through.</p>` : ''}
        ` : ''}
        ${ways && !this._seeThrough && !this._leaveOut && !this._clearWhite ? html`
          <p class="hint nested">Nothing is see-through yet: ${ways.cover ? html`“${ways.cover.name}” fills` : 'the layers fill'} the whole picture.</p>
        ` : ''}
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'export-dialog': ExportDialog;
  }
}
