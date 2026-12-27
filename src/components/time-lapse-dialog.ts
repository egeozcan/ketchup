import { css, html, nothing, type PropertyValues } from 'lit';
import { customElement, property, query, state } from 'lit/decorators.js';
import { live } from 'lit/directives/live.js';
import type { DrawingContextValue } from '../contexts/drawing-context.js';
import { FileProblem, NO_VIDEO_ENCODER, TIME_LAPSE_NOT_DELETED, VIDEO_NOT_FINISHED, quoted } from '../files/file-problem.js';
import { Film, onBackground, type FilmOptions, type FilmSource } from '../time-lapse/film.js';
import { enlargement, recordingSize, type Picture } from '../time-lapse/picture-codec.js';
import { hasSteps } from '../time-lapse/recorder.js';
import { LENGTHS, LONGEST_VIDEO, type TimeLapseSettings } from '../time-lapse/settings.js';
import { timeline } from '../time-lapse/timeline.js';
import type * as Videos from '../time-lapse/video/make-video.js';
import { canCompress, freeCanvas } from '../utils/canvas-helpers.js';
import { canShareFile, downloadFile, shareFile } from '../utils/download.js';
import { exportFileBaseName, formatFileSize } from '../utils/export-image.js';
import { NotLoaded } from '../utils/load-part.js';
import { EditorDialog } from './editor-dialog.js';

/** What a film is made of. */
export interface FilmParts {
  source: FilmSource;
  /** Whether storage has any of it by now, or it only waits in memory for that. */
  isStored: () => boolean;
  /** The drawing as it is on screen, see-through where it is that: the film ends with it. Null where this tab hasn't got it. */
  last: Picture | null;
}

/** The drawing whose recording is watched, and what can be done about that. */
export interface TimeLapseViewing {
  /** The drawing's name. */
  name: string;
  /** The size of its page. */
  page: { width: number; height: number };
  /** Reads what there is of the recording. */
  open: () => Promise<FilmParts>;
  /** Null where it isn't recorded here, but in another tab, say. */
  changes: {
    /** Asks, and deletes what was recorded. */
    delete: () => Promise<'deleted' | 'kept' | 'failed'>;
  } | null;
  /** What people have a say in where drawings are theirs to keep; null where a host has it. */
  ours: {
    /** Has this drawing be recorded, or no longer. */
    record: (on: boolean) => void;
    /** Has drawings be recorded, or not, that nobody has switched it on or off for. */
    recordNew: (on: boolean) => void;
    /** What the recordings of other drawings take, and of how many there are any. */
    others: () => Promise<{ bytes: number; drawings: number }>;
    /** Asks, and deletes what was recorded of all `drawings`. */
    deleteAll: (drawings: number) => Promise<'deleted' | 'kept' | 'failed'>;
  } | null;
  /** Has the next film be as this one. */
  remember: (look: Partial<Look>) => void;
  /** Loads what makes videos. Fails with a `NotLoaded` where that can't be had. */
  videos: () => Promise<typeof Videos>;
  /** Reloads the app, once its work is stored. */
  reload: () => void;
}

type Look = Pick<TimeLapseSettings, 'seconds' | 'background'>;

/** What the arrow keys and Page Up and Down go, in seconds. */
const STEP = 1, PAGE = 5;
/** What the film goes on by between two frames at the most: not by all the time that the page was hidden for. */
const MOST_STEP = 0.1;
/** How many times as large as a page a video has to be for the stage to show the page's own pixels: that is about three times as large itself then. At less some are twice as wide as others, and every line is ragged. */
const SMALL = 6;
const VIDEO_TOO_LONG = 'Choose a shorter length to make a video.';

/** The video of the film as it is now: how far it is, what came of it, or why there is none. */
type Video =
  | { is: 'made'; file: File; facts: string; note: string; /** The note says what has become of the file. */ isNews?: boolean }
  | { is: 'making'; percent: number }
  | { is: 'missing'; problem: FileProblem };

const NO_SETTINGS: TimeLapseSettings = { record: false, told: false, seconds: null, background: 'white' };

/** A time in the film as a clock has it: 0:12, 14:20, 1:02:03. */
export function clockTime(seconds: number): string {
  const twoDigits = (n: number) => String(n).padStart(2, '0'), hours = Math.floor(seconds / 3600), minutes = Math.floor(seconds / 60) % 60;
  return `${hours ? `${hours}:${twoDigits(minutes)}` : minutes}:${twoDigits(seconds % 60)}`;
}

const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;

/** The same as one says it: "1 minute 12 seconds". */
export function spokenTime(seconds: number): string {
  const minutes = Math.floor(seconds / 60), rest = seconds % 60;
  return [...(minutes ? [count(minutes, 'minute')] : []), ...(rest || !minutes ? [count(rest, 'second')] : [])].join(' ');
}

const spokenPlace = (time: number, length: number) => `${spokenTime(time)} of ${length < 60 ? length : spokenTime(length)}`;

const icon = (path: string) => html`<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d=${path}/></svg>`;
const ICONS = {
  play: html`<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><path d="M7 4.5v15L20 12z"/></svg>`,
  pause: html`<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>`,
  larger: icon('M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7'),
  smaller: icon('M19 11h-6V5M13 11l7-7M5 13h6v6M11 13l-7 7'),
};

/** Plays how a drawing came about, and says whether that goes on being recorded. */
@customElement('time-lapse-dialog')
export class TimeLapseDialog extends EditorDialog {
  static override styles = [EditorDialog.dialogStyles, css`
    :host {
      --dialog-width: 720px;
    }
    header {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 1rem;
    }
    h2 {
      flex: none;
    }
    .subtitle {
      min-width: 0;
      overflow-wrap: anywhere;
      text-align: right;
    }
    .watch,
    .player,
    .options {
      display: flex;
      flex-direction: column;
      gap: 1rem;
      min-width: 0;
    }
    .player {
      gap: 0.5rem;
    }
    .stage {
      position: relative;
      flex: none;
      aspect-ratio: var(--page);
      min-height: 6rem;
      max-height: 50vh;
      max-height: 50dvh;
      overflow: hidden;
      border-radius: 6px;
      background: #1e1e1e;
      cursor: pointer;
    }
    .stage canvas {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      object-fit: contain;
    }
    /* A small page is shown much larger than it is: with its pixels, as while drawing. */
    .stage canvas.small {
      image-rendering: pixelated;
    }
    .reading {
      position: absolute;
      inset: 0;
      display: grid;
      place-items: center;
      margin: 0;
      color: #bbb;
      animation: appear 0.15s 0.3s both;
    }
    @keyframes appear {
      from { opacity: 0; }
    }
    .transport {
      display: flex;
      align-items: center;
      gap: 0.5rem;
    }
    .transport button {
      flex: none;
      display: flex;
      align-items: center;
      justify-content: center;
      width: 2.75rem;
      height: 2.75rem;
      padding: 0;
      border: none;
      border-radius: 50%;
      background: none;
      color: #ddd;
      cursor: pointer;
    }
    .transport button:hover {
      background: #3a3a3a;
      color: #fff;
    }
    .transport .play {
      background: #5b8cf7;
      color: #fff;
    }
    .transport .play:hover {
      background: #4a7be6;
    }
    input[type='range'] {
      flex: 1 1 0;
      min-width: 0;
      height: 2.75rem;
      margin: 0;
      accent-color: #5b8cf7;
      cursor: pointer;
      /* A finger on it moves it, and never the sheet it is in. */
      touch-action: none;
    }
    .clock {
      flex: none;
      color: #bbb;
      font-size: 0.8125rem;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .nothing {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 1rem;
      margin: 0;
      padding: 1.5rem 0;
      color: #ccc;
      text-align: center;
      text-wrap: balance;
    }
    .note,
    .damaged {
      margin: 0;
      color: #aaa;
      font-size: 0.8125rem;
    }
    .damaged {
      color: #ffc46b;
    }
    .choice-row {
      display: flex;
      align-items: center;
      gap: 0.5rem;
    }
    .choice-row .group-label {
      flex: none;
      width: 5rem;
      margin: 0;
      font-size: 0.8125rem;
    }
    label.chip {
      position: relative;
      box-sizing: border-box;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 0.375rem;
    }
    label.chip small {
      color: #aaa;
      font-variant-numeric: tabular-nums;
    }
    label.chip.active small {
      color: #c3cce0;
    }
    label.chip input {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      opacity: 0;
      cursor: pointer;
    }
    label.chip:has(:focus-visible),
    summary:focus-visible {
      outline: 2px solid #8bb0ff;
      outline-offset: 1px;
    }
    details {
      border-top: 1px solid #3d3d3d;
      padding-top: 0.25rem;
      /* Opened at the end of what scrolls, it stays as far from the buttons as anything there. */
      scroll-margin-bottom: 1rem;
    }
    summary {
      padding: 0.5rem 0;
      border-radius: 4px;
      cursor: pointer;
    }
    summary span {
      margin-left: 0.75rem;
      color: #aaa;
    }
    .recording {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
      padding: 0.25rem 0;
    }
    .switch {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 1rem;
      cursor: pointer;
    }
    .switch small {
      display: block;
      color: #aaa;
      font-size: 0.75rem;
    }
    .switch input {
      appearance: none;
      position: relative;
      width: 2.5rem;
      height: 1.375rem;
      border-radius: 1rem;
      background: #666;
      cursor: pointer;
      transition: background 0.15s;
    }
    .switch input::after {
      content: '';
      position: absolute;
      top: 0.1875rem;
      left: 0.1875rem;
      width: 1rem;
      height: 1rem;
      border-radius: 50%;
      background: #fff;
      transition: transform 0.15s;
    }
    .switch input:checked {
      background: #5b8cf7;
    }
    .switch input:checked::after {
      transform: translateX(1.125rem);
    }
    .stored {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem 1rem;
      color: #aaa;
      font-size: 0.8125rem;
    }
    .stored > span {
      flex: 1 1 10rem;
    }
    .paused {
      display: block;
      color: #ffc46b;
    }
    .chip.delete {
      color: #ff9d9d;
    }
    footer {
      flex-wrap: wrap;
      align-items: center;
    }
    /* What there is to say of the video, beside its buttons. (Two lines take no more room than these.) */
    .video {
      flex: 1 1 14rem;
      min-width: 0;
      margin-right: 0.5rem;
      color: #aaa;
      font-size: 0.8125rem;
      line-height: 1.125rem;
      font-variant-numeric: tabular-nums;
      overflow-wrap: anywhere;
    }
    .video p {
      margin: 0;
    }
    .video .bar + p {
      margin-top: 0.375rem;
    }
    .video .facts {
      color: #eee;
    }
    .video .problem {
      color: #ff9d9d;
    }
    .sr-only {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }

    @media (max-width: 600px) {
      .video {
        flex-basis: 100%;
        /* Two lines from the start, whatever there is to say by then: the picture above goes up and down with it. */
        min-height: 2.25rem;
        margin-right: 0;
        align-content: center;
      }
      /* What has become of the file can be two lines by itself. */
      .video.news .facts {
        display: none;
      }
      .choice-row {
        display: block;
      }
      .choice-row .group-label {
        margin-bottom: 0.3125rem;
      }
    }
    @media (max-width: 800px), (max-height: 500px), (pointer: coarse) {
      summary {
        padding: 0.75rem 0;
      }
      .switch {
        min-height: 2.75rem;
        align-items: center;
      }
    }
    /* A phone on its side: what is watched stays in view beside the rest. */
    @media (max-height: 500px) {
      :host {
        --dialog-width: 60rem;
      }
      .watch.film {
        display: grid;
        grid-template-columns: minmax(0, 1fr) minmax(0, 17.5rem);
        align-items: start;
      }
      .player {
        position: sticky;
        top: 0;
      }
      .stage {
        min-height: 4rem;
        max-height: min(50vh, 100vh - 12rem);
        max-height: min(50dvh, 100dvh - 12rem);
      }
      .options {
        gap: 0.75rem;
      }
      .choice-row {
        display: block;
      }
      .choice-row .group-label {
        margin-bottom: 0.25rem;
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .switch input,
      .switch input::after {
        transition: none;
      }
    }

    :host([larger]) dialog {
      width: 100%;
      max-width: none;
      height: 100vh;
      height: 100dvh;
      max-height: none;
      margin: 0;
      border: none;
      border-radius: 0;
      background: #1e1e1e;
    }
    :host([larger]) :is(header, footer, .options) {
      display: none;
    }
    :host([larger]) .body {
      padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
      overflow: hidden;
    }
    :host([larger]) :is(.watch, .player) {
      display: flex;
      align-items: stretch;
      flex: 1;
      min-height: 0;
      gap: 0;
    }
    :host([larger]) .stage {
      flex: 1;
      min-height: 0;
      max-height: none;
      aspect-ratio: auto;
      border-radius: 0;
    }
    :host([larger]) .transport {
      padding: 0.5rem 0.75rem;
    }
    :host([larger]) .damaged {
      padding: 0 0.75rem 0.5rem;
    }
  `];

  protected override readonly _firstField = '.play';

  @property({ attribute: false }) settings: TimeLapseSettings = NO_SETTINGS;
  /** What is known of the drawing's recording. */
  @property({ attribute: false }) recording: DrawingContextValue['timeLapse'] = null;
  /** As large as the window, with the stage and what plays it alone. */
  @property({ type: Boolean, reflect: true }) larger = false;

  @state() private _viewing: TimeLapseViewing | null = null;
  /** How long the film is and what it lies on, whatever another tab has remembered since. */
  @state() private _look: Look = NO_SETTINGS;
  @state() private _view: 'reading' | 'film' | 'empty' | 'unable' | 'failed' = 'reading';
  /** It plays, or will as soon as it can. */
  @state() private _plays = false;
  /** The second that is shown, and the last that a screen reader was given for the scrubber. */
  @state() private _second = 0;
  @state() private _spokenSecond = 0;
  @state() private _length = 0;
  /** As long as it took to draw, in seconds. */
  @state() private _asDrawn = 0;
  @state() private _bytes = 0;
  /** Whether some of it was made smaller. */
  @state() private _isReduced = false;
  /** What the recordings of other drawings take, once that is known. */
  @state() private _others = { bytes: 0, drawings: 0 };
  @state() private _isDamaged = false;
  /** Whether what is see-through has to lie on something. */
  @state() private _isSeeThrough = false;
  @state() private _video: Video | null = null;
  /** For screen readers. */
  @state() private _said = '';

  @query('.stage canvas') private _canvas!: HTMLCanvasElement | null;
  @query('input[type=range]') private _scrubber!: HTMLInputElement | null;

  private _parts: FilmParts | null = null;
  private _film: Film | null = null;
  /** What it lies on and ends with, once it has begun. */
  private _shown: Pick<FilmOptions, 'background' | 'last'> | null = null;
  private _begun: Promise<void> = Promise.resolve();
  private _making: AbortController | null = null;
  private _isSharing = false;
  /** Another one for each opening, and each film that is made. */
  private _turn = 0;
  private _frame = 0;
  private _playedAt = 0;
  /** The scrubber is held, and it played before. */
  private _held: { played: boolean } | null = null;

  /** Opens for a drawing, and plays how it came about as soon as that is read. */
  show(viewing: TimeLapseViewing) {
    this._close();
    this._viewing = viewing;
    this._look = this.settings;
    // Who wants no motion begins with the finished picture.
    this._plays = !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    this._show();
    void this._read(viewing);
    void this._addUp(viewing);
  }

  /** Finds out what those of other drawings take. (Where that can't be told nothing is said of it: this one's can be watched all the same.) */
  private async _addUp(viewing: TimeLapseViewing) {
    const others = await viewing.ours?.others().catch(() => null);
    if (viewing === this._viewing && others) this._others = others;
  }

  protected override _close() {
    this._stop();
    this._closeFilm();
    this._endVideo();
    this._video = null;
    this._viewing = this._parts = this._shown = null;
    this._view = 'reading';
    this._second = this._spokenSecond = this._length = this._bytes = 0;
    this._isSeeThrough = this._isReduced = this.larger = false;
    this._others = { bytes: 0, drawings: 0 };
    if (this._canvas) freeCanvas(this._canvas);
    super._close();
  }

  /** Escape goes back from the large view first, and calls a video off that is being made. */
  protected override _cancel() {
    if (this.larger) this._setLarger(false);
    else if (this._making) this._endVideo();
    else super._cancel();
  }

  /** (There is nothing to apply.) */
  protected override _apply() {}

  protected override updated(changed: PropertyValues) {
    super.updated(changed);
    // *Record from now on* goes once it is on, and the video's buttons follow each other.
    if (changed.has('recording') || changed.has('_video')) this._keepFocus();
  }

  // ── The film ──────────────────────────────────────────────

  private async _read(viewing: TimeLapseViewing) {
    const turn = ++this._turn;
    try {
      const isAble = await canCompress(), parts = isAble ? await viewing.open() : null;
      if (turn !== this._turn) return;
      this._parts = parts;
      if (!parts) return this._showNothing('unable');
      const { source: { records }, isStored } = parts;
      // (A first picture alone, which is taken anew after all was deleted, is nothing to anybody before it is stored.)
      this._bytes = isStored() || hasSteps(records) ? records.reduce((sum, { bytes }) => sum + bytes, 0) : 0;
      this._isReduced = records.some(({ detail }) => detail !== 'full');
      if (!hasSteps(records)) return this._showNothing('empty');
      this._asDrawn = timeline(records, null).length;
      await (this._begun = this._begin(this._look.background, film => (this._plays ? 0 : film.length)));
    } catch (error) {
      if (turn !== this._turn) return;
      console.error('A time-lapse can\'t be shown:', error);
      this._showNothing('failed');
    }
  }

  /** Makes the film on a background, which shows once it is at the place that `at` gives. If that fails the viewer says so. */
  private async _begin(background: 'white' | 'black', at: (film: Film) => number): Promise<void> {
    this._closeFilm();
    const turn = this._turn;
    try {
      await this._makeFilm(turn, background, at);
    } catch (error) {
      if (turn !== this._turn) return;
      console.error('A time-lapse can\'t be shown:', error);
      void this._showNothing('failed');
    }
  }

  private async _makeFilm(turn: number, background: 'white' | 'black', at: (film: Film) => number): Promise<void> {
    const { source, last } = this._parts!, level = background === 'white' ? 255 : 0;
    await this.updateComplete;
    const end = last && onBackground(last, level), shown = this._shown = { background: level, last: end && end.picture };
    if (turn !== this._turn) return;
    let paint: ((rect: { x: number; y: number; w: number; h: number }) => void) | null = null;
    const film = this._film = new Film(source, { ...shown, seconds: this._seconds, show: rect => paint?.(rect) });
    await film.seek(0);
    if (turn !== this._turn) return;
    if (film.failure) throw film.failure;
    this._isSeeThrough = film.isSeeThrough || end?.isSeeThrough === true;
    // Only what is see-through can be on black. (Pages of other sizes would lie on it as well.)
    if (!this._isSeeThrough && background === 'black') return this._begin('white', at);
    await film.seek(at(film));
    if (turn !== this._turn) return;
    const canvas = this._canvas!, { picture } = film, { width, height } = picture;
    canvas.width = width;
    canvas.height = height;
    canvas.classList.toggle('small', enlargement(picture) >= SMALL);
    const ctx = canvas.getContext('2d', { alpha: false })!, image = new ImageData(picture.data as Uint8ClampedArray<ArrayBuffer>, width, height);
    paint = ({ x, y, w, h }) => ctx.putImageData(image, 0, 0, x, y, w, h);
    paint({ x: 0, y: 0, w: width, h: height });
    this._view = 'film';
    this._length = film.length;
    this._showTime(true);
    await this.updateComplete;
    if (turn === this._turn && this._plays) void this._run();
  }

  private async _showNothing(why: 'empty' | 'unable' | 'failed') {
    this._stop();
    this._closeFilm();
    this._endVideo();
    if (this._canvas) freeCanvas(this._canvas);
    this.larger = false;
    this._view = why;
    await this.updateComplete;
    this._keepFocus();
  }

  /** What had the keyboard may have gone, and it must not go to the page behind. */
  private _keepFocus() {
    if (this.open && !this.shadowRoot!.activeElement) (this.renderRoot.querySelector<HTMLElement>('footer .primary') ?? this.renderRoot.querySelector<HTMLElement>('footer button'))?.focus();
  }

  private _closeFilm() {
    this._turn++;
    cancelAnimationFrame(this._frame);
    this._film?.close();
    this._film = null;
    this._isDamaged = false;
  }

  private _stop() {
    this._plays = false;
    this._held = null;
    this._said = '';
    cancelAnimationFrame(this._frame);
    window.removeEventListener('pointerup', this._letGo, true);
    window.removeEventListener('pointercancel', this._letGo, true);
  }

  /** Plays on from where it is, once the picture is that, or from the beginning again. */
  private async _run() {
    const film = this._film;
    this._said = '';
    cancelAnimationFrame(this._frame);
    // (One that is made on another background plays once it is there.)
    if (!film) return;
    await film.seek(film.time >= film.length ? 0 : film.time);
    if (film !== this._film || !this._plays || this._held) return;
    this._showTime(true);
    cancelAnimationFrame(this._frame);
    this._playedAt = performance.now();
    this._frame = requestAnimationFrame(this._goOn);
  }

  private _goOn = (now: number) => {
    const film = this._film!;
    film.advance(Math.max(0, Math.min(MOST_STEP, (now - this._playedAt) / 1000)));
    this._playedAt = now;
    this._showTime(false);
    if (film.time < film.length) {
      this._frame = requestAnimationFrame(this._goOn);
      return;
    }
    this._plays = false;
    this._said = 'The end';
    this._spokenSecond = this._second;
    void film.seek(film.length).then(() => { if (film === this._film) this._isDamaged = film.isDamaged; });
  };

  private _toggle() {
    if (this._view !== 'film' && this._view !== 'reading') return;
    this._plays = !this._plays;
    if (this._view === 'reading') return;
    if (this._plays) {
      void this._run();
      return;
    }
    cancelAnimationFrame(this._frame);
    this._spokenSecond = this._second;
    this._said = `Paused at ${spokenTime(this._second)}`;
  }

  /** Goes to a time and, if it plays, on from there. */
  private _seek(time: number) {
    const film = this._film;
    if (!film) return;
    void film.seek(time).then(() => { if (film === this._film) this._isDamaged = film.isDamaged; });
    this._said = '';
    this._showTime(true);
  }

  /** `isAsked`: somebody went there. While it only plays on, a screen reader that is on the scrubber isn't told each second. */
  private _showTime(isAsked: boolean) {
    const { time, length, isDamaged } = this._film!, scrubber = this._scrubber;
    if (scrubber && !this._held) {
      scrubber.max = String(length);
      scrubber.value = String(time);
    }
    this._second = time >= length ? Math.round(length) : Math.min(Math.round(length), Math.floor(time));
    if (isAsked || this.shadowRoot!.activeElement !== scrubber) this._spokenSecond = this._second;
    this._isDamaged = isDamaged;
  }

  private _hold = (e: PointerEvent) => {
    if (e.button !== 0 || !this._film) return;
    this._held ??= { played: this._plays };
    cancelAnimationFrame(this._frame);
    // (Released anywhere.)
    window.addEventListener('pointerup', this._letGo, true);
    window.addEventListener('pointercancel', this._letGo, true);
  };

  private _letGo = () => {
    window.removeEventListener('pointerup', this._letGo, true);
    window.removeEventListener('pointercancel', this._letGo, true);
    const held = this._held;
    this._held = null;
    if (!held || !this._film) return;
    // One that was dragged to its end is there, and doesn't begin again.
    if (held.played && this._film.time >= this._film.length) this._plays = false;
    else if (held.played) void this._run();
  };

  private get _offered(): readonly number[] {
    return LENGTHS.filter(seconds => seconds < this._asDrawn);
  }

  /** How long it is made; null: as drawn, which one that is no longer than what was chosen is anyway. */
  private get _seconds(): number | null {
    const { seconds } = this._look;
    return seconds !== null && this._offered.includes(seconds) ? seconds : null;
  }

  private _choose(look: Partial<Look>) {
    this._look = { ...this._look, ...look };
    this._viewing!.remember(look);
  }

  private async _setLength(seconds: number | null) {
    const film = this._film;
    this._choose({ seconds });
    this._endVideo();
    if (!film) return;
    const there = film.setLength(seconds);
    this._length = film.length;
    this._showTime(true);
    await there;
  }

  private _setBackground(background: 'white' | 'black') {
    this._choose({ background });
    this._endVideo();
    const { time } = this._film!;
    this._begun = this._begin(background, () => time);
  }

  private _setLarger(larger: boolean) {
    this.larger = larger;
    // What had the focus may not show any more.
    const focused = this.shadowRoot!.activeElement;
    if (larger && !focused?.closest('.transport')) this.renderRoot.querySelector<HTMLElement>('.transport .size')?.focus();
  }

  /** Space is its own for whatever is pressed with it. */
  protected override _takesKey(e: KeyboardEvent): boolean {
    if (e.ctrlKey || e.metaKey || e.altKey || (this._view !== 'film' && this._view !== 'reading')) return false;
    const target = e.composedPath()[0] as HTMLElement, key = e.key.toLowerCase();
    if (key === 'f') {
      if (!e.repeat) this._setLarger(!this.larger);
      return true;
    }
    if (key === 'k' || (key === ' ' && !target.matches('button, summary, input:not([type=range])'))) {
      if (!e.repeat) this._toggle();
      return true;
    }
    if (target !== this._scrubber || !this._film) return false;
    const { time, length } = this._film, to: Partial<Record<string, number>> = {
      ArrowLeft: time - STEP, ArrowDown: time - STEP, ArrowRight: time + STEP, ArrowUp: time + STEP, PageDown: time - PAGE, PageUp: time + PAGE, Home: 0, End: length,
    };
    if (to[e.key] === undefined) return false;
    this._seek(to[e.key]!);
    return true;
  }

  private async _delete(all: boolean) {
    const viewing = this._viewing!;
    if (this._plays) this._toggle();
    this._failure = null;
    const came = await (all ? viewing.ours!.deleteAll(this._others.drawings + (this._bytes ? 1 : 0)) : viewing.changes!.delete());
    if (viewing !== this._viewing || came === 'kept') return;
    void this._addUp(viewing);
    if (came === 'failed') {
      this._failure = all ? 'Not all time-lapses could be deleted. Try again.' : TIME_LAPSE_NOT_DELETED;
      return;
    }
    this._bytes = 0;
    if (this._view !== 'unable') void this._showNothing('empty');
  }

  // ── The video ─────────────────────────────────────────────

  /** Calls it off, or drops it, as there is another film now. That there can be none stays so. */
  private _endVideo() {
    this._making?.abort();
    this._making = null;
    if (this._video?.is === 'making') this._said = '';
    this._video = this._lacksEncoder ? this._video : null;
  }

  private get _lacksEncoder(): boolean {
    return typeof VideoEncoder === 'undefined' || (this._video?.is === 'missing' && this._video.problem.message === NO_VIDEO_ENCODER);
  }

  private get _isTooLong(): boolean {
    return Math.round(this._length) > LONGEST_VIDEO;
  }

  /** Makes a video of just what plays here. */
  private async _makeVideo() {
    if (this._view !== 'film' || this._making) return;
    if (this._isTooLong) {
      this._said = VIDEO_TOO_LONG;
      return;
    }
    const viewing = this._viewing!, making = this._making = new AbortController(), { signal } = making;
    // Both at a time would each take twice as long.
    if (this._plays) this._toggle();
    this._video = { is: 'making', percent: 0 };
    this._said = 'Making the video';
    try {
      const { makeVideo } = await viewing.videos();
      // (Its background may only just have been chosen.)
      await this._begun;
      signal.throwIfAborted();
      const { file, width, height, seconds, playsAnywhere } = await makeVideo({ ...this._shown!, source: this._parts!.source, seconds: this._seconds }, {
        signal,
        onProgress: (done, total) => {
          const percent = Math.floor(done / total * 100);
          if (!signal.aborted && this._video?.is === 'making' && this._video.percent !== percent) this._video = { is: 'making', percent };
        },
      });
      this._video = {
        is: 'made', file: new File([file], `${exportFileBaseName(viewing.name)} time-lapse.mp4`, { type: file.type }),
        facts: `MP4 · ${width} × ${height} · ${clockTime(Math.round(seconds))} · ${formatFileSize(file.size)}`, note: playsAnywhere ? '' : 'Some apps can\'t play this video.',
      };
      this._said = `Video ready, ${formatFileSize(file.size)}`;
    } catch (error) {
      if (signal.aborted) return;
      if (!(error instanceof FileProblem)) console.error('A video can\'t be made:', error);
      this._said = '';
      this._video = { is: 'missing', problem: error instanceof FileProblem ? error : new FileProblem(VIDEO_NOT_FINISHED) };
    }
    if (this._making === making) this._making = null;
  }

  private _note(video: Video & { is: 'made' }, note: string) {
    // (Another one may be here by now, or none.)
    if (this._video !== video) return;
    this._video = { ...video, note, isNews: true };
    this._said = note;
  }

  private _download(video: Video & { is: 'made' }) {
    downloadFile(video.file);
    this._note(video, `Saved ${quoted(video.file.name)}. Look in your downloads.`);
  }

  private async _share(video: Video & { is: 'made' }) {
    if (this._isSharing) return;
    this._isSharing = true;
    const came = await shareFile(video.file);
    this._isSharing = false;
    if (came === 'late') this._note(video, 'The video is ready now. Press Share again.');
    else if (came === 'failed') this._note(video, 'Couldn\'t share the video. Download it instead.');
  }

  // ── What it looks like ────────────────────────────────────

  private _renderChoices<T>(name: string, label: string, choices: readonly { value: T; label: string; small?: string }[], chosen: T, choose: (value: T) => void) {
    return html`
      <div class="choice-row" role="radiogroup" aria-labelledby=${name}>
        <span id=${name} class="group-label">${label}</span>
        <div class="chips">
          ${choices.map(choice => html`
            <label class="chip ${choice.value === chosen ? 'active' : ''}">
              <input type="radio" name=${name} .checked=${live(choice.value === chosen)} @change=${() => choose(choice.value)} />
              ${choice.label}${choice.small ? html` <small>${choice.small}</small>` : ''}
            </label>
          `)}
        </div>
      </div>
    `;
  }

  private _renderPlayer({ name, page }: TimeLapseViewing) {
    const { width, height } = this._film?.picture ?? recordingSize(page.width, page.height), length = Math.round(this._length);
    return html`
      <div class="player">
        <div class="stage" style="--page: ${width} / ${height}" @click=${() => this._toggle()}>
          <canvas role="img" aria-label="Time-lapse of ${name}" width="0" height="0"></canvas>
          ${this._view === 'reading' ? html`<p class="reading">Reading…</p>` : ''}
        </div>
        <div class="transport">
          <button type="button" class="play" aria-label=${this._plays ? 'Pause' : 'Play'} title=${this._plays ? 'Pause' : 'Play'} @click=${() => this._toggle()}>
            ${this._plays ? ICONS.pause : ICONS.play}
          </button>
          <input type="range" min="0" step="0.01" value="0" aria-label="Position" aria-valuetext=${spokenPlace(this._spokenSecond, length)}
            @pointerdown=${this._hold} @change=${this._letGo} @input=${(e: Event) => this._seek(Number((e.target as HTMLInputElement).value))} />
          <span class="clock" aria-hidden="true">${clockTime(this._second)} / ${clockTime(length)}</span>
          <button type="button" class="size" aria-label=${this.larger ? 'Smaller' : 'Larger'} title=${this.larger ? 'Smaller (F)' : 'Larger (F)'} @click=${() => this._setLarger(!this.larger)}>
            ${this.larger ? ICONS.smaller : ICONS.larger}
          </button>
        </div>
        ${this._isDamaged ? html`<p class="damaged" role="status">Part of the recording couldn't be read.</p>` : ''}
      </div>
    `;
  }

  private _renderNothing({ changes, ours }: TimeLapseViewing) {
    if (this._view === 'unable') return html`<p class="nothing">This browser can't record drawings.</p>`;
    if (this._view === 'failed') return html`<p class="nothing" role="alert">The recording couldn't be read.</p>`;
    if (!changes) return html`<p class="nothing">Nothing of this drawing is recorded yet.</p>`;
    if (ours && this.recording?.on === false) {
      return html`
        <div class="nothing">
          This drawing isn't being recorded.
          <button type="button" class="chip" @click=${() => ours.record(true)}>Record from now on</button>
        </div>
      `;
    }
    return html`<p class="nothing">Nothing recorded yet. Draw something, then come back.</p>`;
  }

  private _renderSwitch(label: string, isOn: boolean, turn: (on: boolean) => void, hint = '') {
    return html`
      <label class="switch">
        <span>${label}${hint ? html`<small>${hint}</small>` : ''}</span>
        <input type="checkbox" role="switch" .checked=${live(isOn)} @change=${(e: Event) => turn((e.target as HTMLInputElement).checked)} />
      </label>
    `;
  }

  private _renderRecording({ changes, ours }: TimeLapseViewing) {
    const size = this._bytes ? formatFileSize(this._bytes) : null, on = this.recording?.on ?? null, isPaused = on === true && this.recording?.lacksRoom;
    return html`
      <details @toggle=${(e: Event) => { if ((e.target as HTMLDetailsElement).open) (e.target as HTMLElement).scrollIntoView({ block: 'nearest' }); }}>
        <summary>Recording<span>${[...(on === null ? [] : [isPaused ? 'Paused' : on ? 'On' : 'Off']), ...(size ? [size] : [])].join(' · ')}</span></summary>
        <div class="recording">
          ${!ours ? '' : html`
            ${changes ? this._renderSwitch('Record this drawing', on === true, ours.record)
              : html`<p class="note">Another tab has this drawing open. That is where its recording is switched on and off, or deleted.</p>`}
            ${this._renderSwitch('Record new drawings', this.settings.record, ours.recordNew, 'Also older ones that have no time-lapse yet.')}`}
          ${changes || size ? html`
            <div class="stored">
              <span>
                ${size ? `${size}${!ours ? '' : this._parts?.isStored() ? ', on this device' : ', not stored yet'}${this._isReduced ? '. The oldest part is kept in less detail.' : ''}` : 'Nothing is stored'}
                ${isPaused ? html`<span class="paused">Paused: storage is full.</span>` : ''}
              </span>
              ${changes && size ? html`<button type="button" class="chip delete" @click=${() => this._delete(false)}>Delete time-lapse…</button>` : ''}
            </div>
          ` : ''}
          ${this._others.drawings > 0 ? html`
            <div class="stored">
              <span>All drawings: ${formatFileSize(this._others.bytes + this._bytes)}</span>
              <button type="button" class="chip delete" @click=${() => this._delete(true)}>Delete all…</button>
            </div>
          ` : ''}
        </div>
      </details>
    `;
  }

  private _renderFooter() {
    const close = html`<button type="button" class="cancel" @click=${() => this._close()}>Close</button>`, video = this._video;
    if (this._view !== 'film' && this._view !== 'reading') return close;
    const make = (label: string) => html`
      <button type="button" class="primary" aria-disabled=${this._view === 'reading' || this._isTooLong} @click=${() => this._makeVideo()}>${label}</button>`;
    if (video?.is === 'making') {
      return html`
        <div class="video">
          ${this._renderBar('Making the video', video.percent / 100)}
          <p aria-hidden="true">Making the video… ${video.percent}%</p>
        </div>
        <button type="button" class="cancel" @click=${() => this._endVideo()}>Cancel</button>
      `;
    }
    if (video?.is === 'made') {
      return html`
        <div class="video ${video.isNews ? 'news' : ''}"><p class="facts">${video.facts}</p>${video.note ? html`<p>${video.note}</p>` : ''}</div>
        ${close}
        ${canShareFile(video.file) ? html`<button type="button" class="share" @click=${() => this._share(video)}>Share…</button>` : ''}
        <button type="button" class="primary" @click=${() => this._download(video)}>Download</button>
      `;
    }
    if (this._lacksEncoder) return html`<div class="video"><p role=${video ? 'alert' : nothing}>${NO_VIDEO_ENCODER}</p></div>${close}`;
    if (video) {
      return html`
        <div class="video"><p class="problem" role="alert">${video.problem.message}</p></div>
        ${close}
        ${video.problem instanceof NotLoaded && video.problem.isUpdated
          ? html`<button type="button" class="primary" @click=${() => this._viewing!.reload()}>Reload</button>` : make('Try again')}
      `;
    }
    return html`<div class="video">${this._isTooLong ? html`<p>${VIDEO_TOO_LONG}</p>` : ''}</div>${close}${make('Make video')}`;
  }

  override render() {
    const viewing = this._viewing, isFilm = this._view === 'film' || this._view === 'reading';
    return this._renderDialog('Time-lapse', viewing && quoted(viewing.name), html`${viewing ? html`
      <div class="watch ${isFilm ? 'film' : ''}">
        ${isFilm ? this._renderPlayer(viewing) : this._renderNothing(viewing)}
        <div class="options">
          ${this._view === 'film' ? this._renderChoices<number | null>('length', 'Length', [
            ...this._offered.map(seconds => ({ value: seconds, label: seconds < 60 ? `${seconds} s` : `${seconds / 60} min` })),
            { value: null, label: 'As drawn', small: clockTime(Math.round(this._asDrawn)) },
          ], this._seconds, seconds => { void this._setLength(seconds); }) : ''}
          ${this._view === 'film' && this._isSeeThrough ? this._renderChoices('background', 'Background', [
            { value: 'white', label: 'White' }, { value: 'black', label: 'Black' },
          ] as const, this._look.background, background => this._setBackground(background)) : ''}
          ${this._view === 'film' && !this._lacksEncoder ? html`
            <p class="note">The video shows everything that was on the page as you drew, also what was painted over, hidden or deleted since.</p>` : ''}
          ${this._view === 'unable' ? '' : this._renderRecording(viewing)}
        </div>
      </div>
      <span class="sr-only" role="status">${this._said}</span>
    ` : ''}`, this._renderFooter());
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'time-lapse-dialog': TimeLapseDialog;
  }
}
