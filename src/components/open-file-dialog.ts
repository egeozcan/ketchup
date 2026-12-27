import { html, css, type SVGTemplateResult, type TemplateResult } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { live } from 'lit/directives/live.js';
import { countOf, listed, ownAdded, sizeOfChoice, summaryOf, type RestoreChoice, type Restored } from '../files/backup.js';
import { NO_ROOM_FOR_TIME_LAPSE, brushesNotRestored, cannotBeRestored, mayNotFit, withoutFeatures } from '../files/file-problem.js';
import type { BackupProject, KetchupBackup } from '../files/ketchup-file.js';
import type { FileQuestion } from '../files/open-file.js';
import type { PsdReport, PsdWay } from '../files/open-psd.js';
import { dayAndMonth, timeOfDay } from '../utils/dates.js';
import { formatFileSize } from '../utils/export-image.js';
import { moveInMenu } from '../utils/menu-keys.js';
import { EditorDialog } from './editor-dialog.js';
import {
  drawPsdPictures, psdFacts, psdNews, psdReportStyles, renderPsdReport, renderPsdWays, type PsdLook, type PsdReportHost,
} from './psd-report.js';
import { copyIcon, paletteIcon, toolIcons } from './tool-icons.js';

/** Nobody needs to be shown the work on a small file. */
const SHOWN_AFTER_MS = 400;
/** How often at the most a screen reader is told how far it is. */
const SPOKEN_EVERY_MS = 5000;

/** A backup, and what is here already. */
export interface BackupOffer {
  backup: KetchupBackup;
  /** When the projects here were changed last, by their ids. */
  here: ReadonlyMap<string, number>;
  /** Whether some of its brushes aren't here. */
  lacksBrushes: boolean;
  /** Whether some of its palettes aren't, or of its gradients. */
  lacksPalettes?: boolean;
  lacksGradients?: boolean;
  /** How many bytes there is room for, where the browser says. */
  free: number | null;
}

/** What there is to do about a file that couldn't be opened. */
export interface FailureAction {
  label: string;
  press: () => void;
}

const FIRST_LOOK: PsdLook = { enlarged: null, unfolded: new Set(), way: null };

/** Says that a project of a backup is here too, and how it is to the one there: of the same day, by the clock. */
function changedHere(here: number, there: number): string {
  if (here === there) return 'Here too, unchanged';
  const day = dayAndMonth(here);
  return `Here too, changed ${day}${day === dayAndMonth(there) ? `, ${timeOfDay(here)}` : ''}`;
}

/**
 * Shows how far a file is read, asks what has to be asked about it, and says
 * why it can't be opened. Of a PSD it shows what will differ, with the ways to
 * open it to choose from, and once more when that is done. Of a backup it has
 * the list to choose from, shows how far that is restored, and what came of it.
 */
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
    .subtitle {
      margin-top: 0.125rem;
    }
    p + p {
      margin-top: 0.75rem;
    }
    .step {
      min-height: 1.4em;
      color: #aaa;
      font-size: 0.8125rem;
      font-variant-numeric: tabular-nums;
    }
    .damaged {
      color: #ffc46b;
      font-size: 0.8125rem;
    }
    ul {
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .row {
      display: grid;
      grid-template-columns: 1rem 3rem minmax(0, 1fr);
      gap: 0.75rem;
      align-items: center;
      min-height: 3.5rem;
      padding: 0.25rem 0.5rem;
      border-radius: 6px;
    }
    /* A thousand of them are as quick to scroll as ten. */
    li {
      content-visibility: auto;
      contain-intrinsic-size: auto 3.5rem;
    }
    label.row {
      cursor: pointer;
    }
    label.row:hover {
      background: #343434;
    }
    .row:has(input:focus-visible) {
      outline: 2px solid #8bb0ff;
      outline-offset: -2px;
    }
    .row input:focus-visible {
      outline: none;
    }
    .done {
      grid-template-columns: 3rem minmax(0, 1fr) auto;
    }
    /* Stays in view above the list. */
    .all {
      position: sticky;
      top: -1rem;
      z-index: 1;
      grid-template-columns: 1rem minmax(0, 1fr) auto;
      min-height: 2.5rem;
      border-radius: 0;
      border-bottom: 1px solid #3d3d3d;
      background: #2a2a2a;
    }
    .picture {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 3rem;
      height: 3rem;
      overflow: hidden;
      border-radius: 4px;
      background: #1e1e1e;
      color: #777;
    }
    .picture img {
      max-width: 100%;
      max-height: 100%;
    }
    .name {
      display: block;
      overflow: hidden;
      color: #eee;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .facts {
      display: block;
      color: #aaa;
      font-size: 0.75rem;
      overflow-wrap: anywhere;
    }
    .facts.damaged {
      color: #ffc46b;
    }
    .open {
      min-height: 2rem;
      padding: 0 0.75rem;
      border: 1px solid #555;
      border-radius: 6px;
      background: #3a3a3a;
      color: #e0e0e0;
      font-size: 0.8125rem;
      cursor: pointer;
    }
    .open:hover {
      background: #4a4a4a;
    }
    footer:has(.room) {
      flex-wrap: wrap;
    }
    .room {
      flex: 1 0 100%;
      margin-bottom: 0.25rem;
    }
    @media (max-width: 800px), (max-height: 500px), (pointer: coarse) {
      .open, .all {
        min-height: 2.75rem;
      }
    }
    @media (max-height: 500px) {
      .all {
        top: -0.625rem;
      }
    }
    .spoken {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
  `, psdReportStyles];

  /** Mostly what calls it off. In a list one begins at its top; Enter restores from there too. */
  protected override get _firstField() {
    return this._chosen ? '.stop' : this._failure || this._report ? '.primary' : '.cancel';
  }

  @state() private _title = '';
  @state() private _subtitle: string | null = null;
  private _fileName = '';
  @state() private _step = '';
  @state() private _share = 0;
  @state() private _spoken = '';
  @state() private _question: FileQuestion | null = null;
  @state() private _offer: BackupOffer | null = null;
  @state() private _ticked: ReadonlySet<BackupProject> = new Set();
  @state() private _withBrushes = false;
  @state() private _withPalettes = false;
  @state() private _withGradients = false;
  /** The row of the list that Tab goes to; the arrow keys go to the others. */
  @state() private _row = 0;
  @state() private _isStopping = false;
  @state() private _restored: Restored | null = null;
  /** Of a PSD: while it is asked about, or once it is open. */
  @state() private _report: PsdReport | null = null;
  @state() private _look = FIRST_LOOK;
  /** The last one that was shown of this file. */
  private _asked: PsdReport | null = null;
  private _wayChosen: ((way: PsdWay | null) => void) | null = null;
  @state() private _failureAction: FailureAction | null = null;
  /** Resolves what is asked with the list, while that is shown. */
  @state() private _chosen: ((choice: RestoreChoice | null) => void) | null = null;
  private _openRestored: (id: string) => void = () => {};
  private _pictures = new Map<Blob, string>();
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
    this._fileName = name;
    this._title = `Opening ${name}`;
    this._subtitle = null;
    this._step = this._spoken = '';
    this._share = this._spokenAt = 0;
    this._showTimer = setTimeout(() => this._show(), SHOWN_AFTER_MS);
    return this._reading.signal;
  }

  /** Tells what is being done, and how much of all is done, 0 to 1. */
  progress(step: string, share: number) {
    if (!this._reading) return;
    this._step = step;
    // Below a report it may begin anew.
    this._share = Math.max(this._report ? 0 : this._share, Math.min(1, share));
    const now = Date.now();
    if (!this.open || this._report || now - this._spokenAt < SPOKEN_EVERY_MS) return;
    this._spokenAt = now;
    this._spoken = step;
  }

  /** Asks; false for whatever isn't the button that goes on, the end of the reading included. */
  ask(question: FileQuestion): Promise<boolean> {
    if (!this._reading) return Promise.resolve(false);
    this._question = question;
    this._showNow();
    // What had the focus gives way to the question, and that to what was there.
    const takeFocus = () => { void this.updateComplete.then(() => { if (this.open) this._takeFocus(); }); };
    takeFocus();
    return new Promise(resolve => {
      this._answer = goOn => {
        this._answer = null;
        this._question = null;
        resolve(goOn);
        takeFocus();
      };
    });
  }

  /** Shows what a PSD has and what becomes of it, and asks how to open it; null if not at all. */
  askPsd(report: PsdReport): Promise<PsdWay | null> {
    if (!this._reading) return Promise.resolve(null);
    this._title = report.fileName;
    this._subtitle = psdFacts(report);
    // The second time it is there for what is new.
    this._spoken = psdNews(report, this._asked);
    this._setReport(report);
    this._showNow();
    void this.updateComplete.then(() => { if (this._wayChosen) this._takeFocus(); });
    return new Promise(resolve => {
      this._wayChosen = way => {
        this._wayChosen = null;
        this._report = null;
        this._title = `Opening ${this._fileName}`;
        this._subtitle = null;
        this._spoken = '';
        // Its layers may be done in part; the picture isn't begun.
        if (way?.as === 'flat') this._share = 0;
        resolve(way);
        void this.updateComplete.then(() => { if (this.open) this._takeFocus(); });
      };
    });
  }

  /** There is more to show or say while that is asked. */
  updatePsd(report: PsdReport) {
    if (!this._wayChosen) return;
    this._spoken = psdNews(report, this._report) || this._spoken;
    this._setReport(report);
  }

  /** The report on a file that is open. */
  showPsd(report: PsdReport) {
    this._close();
    this._fileName = this._title = report.fileName;
    this._subtitle = psdFacts(report);
    this._spoken = '';
    this._setReport(report);
    this._show();
  }

  private _setReport(report: PsdReport) {
    const chosen = this._look.way, same = report.ways.filter(({ as }) => as === chosen?.as);
    this._report = this._asked = report;
    this._look = { ...this._look, way: same.find(({ scale }) => scale === chosen?.scale) ?? same[0] ?? report.ways[0] ?? null };
  }

  private _reportHost: PsdReportHost = {
    enlarge: enlarged => { this._look = { ...this._look, enlarged }; },
    unfold: (list, isOn) => {
      const unfolded = new Set(this._look.unfolded);
      if (isOn) unfolded.add(list);
      else unfolded.delete(list);
      this._look = { ...this._look, unfolded };
    },
    choose: way => { this._look = { ...this._look, way }; },
  };

  protected override updated() {
    if (this._report) drawPsdPictures(this.renderRoot, this._report);
  }

  /** Whether it is about a backup, which what becomes of the open project doesn't touch. */
  get hasBackup(): boolean {
    return this._offer !== null;
  }

  /** Shows what a backup has, with a box for each project that isn't here ticked, and for brushes, palettes and gradients if some aren't. What it gives is to be restored, and `restored` told; null if nothing is. */
  choose(offer: BackupOffer): Promise<RestoreChoice | null> {
    if (!this._reading) return Promise.resolve(null);
    const { backup, here, lacksBrushes, lacksPalettes = false, lacksGradients = false } = offer;
    this._offer = offer;
    this._ticked = new Set(this._projects.filter(({ meta: { id } }) => id === undefined || !here.has(id)));
    this._withBrushes = lacksBrushes && backup.brushes.presets.length > 0;
    this._withPalettes = lacksPalettes;
    this._withGradients = lacksGradients;
    this._row = 0;
    this._spoken = this._title = 'Restore from a backup';
    this._subtitle = `${this._fileName}, saved ${dayAndMonth(backup.saved)}`;
    return new Promise(resolve => {
      this._chosen = choice => {
        this._chosen = null;
        resolve(choice);
      };
      this._showNow();
      void this.updateComplete.then(() => { if (this._chosen) this._takeFocus(); });
    });
  }

  /** Those that can be restored. */
  private get _projects(): BackupProject[] {
    return this._offer?.backup.projects.filter(({ isDamaged }) => !isDamaged) ?? [];
  }

  private get _choice(): RestoreChoice {
    return {
      projects: this._projects.filter(project => this._ticked.has(project)), brushes: this._withBrushes, palettes: this._withPalettes, gradients: this._withGradients,
    };
  }

  /** Shows what was restored, each project with a button to `open` it. False if it was closed meanwhile, so nobody has been told. */
  restored(result: Restored, open: (id: string) => void): boolean {
    if (!this._reading) return false;
    this._reading = null;
    this._restored = result;
    this._openRestored = open;
    this._title = summaryOf(result);
    this._spoken = [this._title, result.ended ?? ''].join(' ');
    void this.updateComplete.then(() => { if (this.open) this._takeFocus(); });
    return true;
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

  /** Says why it can't be opened, and offers what may help. */
  fail(why: string, action: FailureAction | null = null) {
    this._reading = null;
    this._wayChosen?.(null);
    this._showNow();
    this._failure = why;
    this._failureAction = action;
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
    this._chosen?.(null);
    this._wayChosen?.(null);
    super._close();
    this._offer = this._restored = this._report = this._asked = this._failureAction = null;
    this._look = FIRST_LOOK;
    this._isStopping = false;
    this._pictures.forEach(url => URL.revokeObjectURL(url));
    this._pictures.clear();
    reading?.abort();
  }

  /** While projects are restored it says how many are by then; what is asked meanwhile is only answered. */
  protected override _cancel() {
    if (this._offer && this._answer) {
      this._answer(false);
      return;
    }
    if (!this._reading || !this._offer || this._chosen) {
      this._close();
      return;
    }
    this._isStopping = true;
    this._spoken = 'Stopping';
    this._reading.abort();
  }

  protected override _apply() {
    if (this._failure) this._leaveFailure();
    else if (this._answer) this._answer(true);
    else if (this._wayChosen) this._wayChosen(this._look.way);
    else if (this._restored || this._report) this._close();
    else if (this._chosen) this._restore();
  }

  private _leaveFailure() {
    const action = this._failureAction;
    this._close();
    action?.press();
  }

  private _restore() {
    const { projects } = this._choice, own = this._ownChosen;
    if (!projects.length && !own) return;
    this._subtitle = null;
    this._title = `Restoring ${projects.length ? countOf(projects.length) : own}`;
    this._step = '';
    this._share = this._spokenAt = 0;
    this._chosen!(this._choice);
    void this.updateComplete.then(() => this._takeFocus());
  }

  /** What is chosen beside the projects: "your brushes and palettes". */
  private get _ownChosen(): string {
    const chosen = [...(this._withBrushes ? ['brushes'] : []), ...(this._withPalettes ? ['palettes'] : []), ...(this._withGradients ? ['gradients'] : [])];
    return chosen.length ? `your ${listed(chosen)}` : '';
  }

  private _tick(projects: readonly BackupProject[], isOn: boolean) {
    const ticked = new Set(this._ticked);
    for (const project of projects) {
      if (isOn) ticked.add(project);
      else ticked.delete(project);
    }
    this._ticked = ticked;
  }

  /** The arrow keys go from box to box, or button to button. */
  private _onListKeydown(e: KeyboardEvent) {
    if (['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) moveInMenu(e, [...this.renderRoot.querySelectorAll<HTMLElement>('.stop')]);
  }

  private _renderPicture(picture: Blob | null) {
    if (picture && !this._pictures.has(picture)) this._pictures.set(picture, URL.createObjectURL(picture));
    return html`<span class="picture">${picture
      ? html`<img src=${this._pictures.get(picture)!} alt="" loading="lazy" decoding="async" @error=${(e: Event) => (e.target as HTMLElement).remove()} />`
      : copyIcon(20)}</span>`;
  }

  override render() {
    const close = (label: string) => html`<button type="button" class="cancel" @click=${() => this._cancel()}>${label}</button>`;
    const face = (body: TemplateResult, buttons: TemplateResult, title = this._title) => (
      this._renderDialog(title, this._subtitle, html`<span class="spoken" role="status">${this._spoken}</span>${body}`, buttons));
    const closeAlone = html`<button type="button" class="primary cancel" @click=${() => this._close()}>Close</button>`;
    if (this._failure) {
      return face(html``, this._failureAction ? html`
        ${close('Close')}
        <button type="button" class="primary" @click=${() => this._leaveFailure()}>${this._failureAction.label}</button>` : closeAlone, this._title.replace(/^Opening/, "Couldn't open"));
    }
    if (this._question) {
      const { sentences, goOn } = this._question;
      return face(html`<div role="alert">${sentences.map(sentence => html`<p>${sentence}</p>`)}</div>`, html`
        ${close('Cancel')}
        <button type="button" class="primary" @click=${() => this._apply()}>${goOn}</button>`);
    }
    if (this._chosen) return face(this._renderList(this._offer!), html`${this._renderRoom(this._offer!)} ${close('Cancel')} ${this._renderRestore()}`);
    if (this._restored) return face(this._renderRestored(this._restored), closeAlone);
    if (this._report) {
      const report = renderPsdReport(this._report, this._look, this._reportHost);
      return face(report, this._wayChosen ? html`
        ${renderPsdWays(this._report, this._look, this._reportHost)}
        ${close('Cancel')}
        <button type="button" class="primary" @click=${() => this._apply()}>Open</button>` : closeAlone);
    }
    return face(html`
      ${this._renderBar(this._title, this._share)}
      <p class="step" aria-hidden="true">${this._step}</p>
    `, html`<button type="button" class="cancel" aria-disabled=${this._isStopping} @click=${() => this._cancel()}>${this._isStopping ? 'Stopping\u2026' : 'Cancel'}</button>`);
  }

  private _renderList({ backup, here, lacksBrushes, lacksPalettes, lacksGradients }: BackupOffer) {
    const projects = this._projects, damaged = backup.projects.filter(({ isDamaged }) => isDamaged);
    const brushes = backup.brushes.presets.length, ticked = projects.filter(project => this._ticked.has(project)).length;
    const own = (what: 'brushes' | 'palettes' | 'gradients', count: number, isLacking: boolean, icon: SVGTemplateResult, isOn: boolean, tick: (isOn: boolean) => void) => html`
      <label class="row">
        <input type="checkbox" class="stop" aria-labelledby=${what} aria-describedby="${what}-facts"
          .checked=${live(isOn)} @change=${(e: Event) => tick((e.target as HTMLInputElement).checked)} />
        <span class="picture">${icon}</span>
        <span>
          <span class="name" id=${what}>Your ${what} (${count})</span>
          <span class="facts" id="${what}-facts">${isLacking ? 'Adds those that aren\u2019t here' : 'All of them are here'}</span>
        </span>
      </label>`;
    return html`
      ${backup.unknown.length ? html`<p>${withoutFeatures(backup.unknown)}</p>` : ''}
      ${damaged.length ? html`<p class="damaged">${cannotBeRestored(damaged.map(({ meta: { name } }) => name))}</p>` : ''}
      <div @keydown=${this._onListKeydown}>
        ${brushes ? own('brushes', brushes, lacksBrushes, toolIcons.pencil, this._withBrushes, isOn => { this._withBrushes = isOn; }) : ''}
        ${backup.palettes.length ? own('palettes', backup.palettes.length, !!lacksPalettes, paletteIcon, this._withPalettes, isOn => { this._withPalettes = isOn; }) : ''}
        ${backup.gradients.length ? own('gradients', backup.gradients.length, !!lacksGradients, toolIcons.gradient, this._withGradients, isOn => { this._withGradients = isOn; }) : ''}
        ${projects.length > 1 ? html`
          <label class="row all">
            <input type="checkbox" class="stop" aria-labelledby="all" aria-describedby="ticked"
              .checked=${live(ticked === projects.length)} .indeterminate=${live(ticked > 0 && ticked < projects.length)}
              @change=${() => this._tick(projects, ticked < projects.length)} />
            <span id="all">All projects</span>
            <span class="facts" id="ticked">${ticked} of ${projects.length}</span>
          </label>` : ''}
        <ul>${projects.map((project, i) => this._renderProject(project, i, here))}</ul>
      </div>`;
  }

  private _renderProject(project: BackupProject, i: number, here: ReadonlyMap<string, number>) {
    const { meta: { id, name, updatedAt }, size, thumbnail } = project, changed = id === undefined ? undefined : here.get(id);
    return html`<li>
      <label class="row">
        <input type="checkbox" class="stop" tabindex=${i === this._row ? 0 : -1} aria-labelledby=${`name-${i}`} aria-describedby=${`facts-${i}`}
          .checked=${live(this._ticked.has(project))} @focus=${() => { this._row = i; }}
          @change=${(e: Event) => this._tick([project], (e.target as HTMLInputElement).checked)} />
        ${this._renderPicture(thumbnail)}
        <span>
          <span class="name" id=${`name-${i}`} title=${name}>${name}</span>
          <span class="facts" id=${`facts-${i}`}>
            ${formatFileSize(size)} \u00b7 ${dayAndMonth(updatedAt)}${changed === undefined ? '' : html`<br>${changedHere(changed, updatedAt)}`}
          </span>
        </span>
      </label>
    </li>`;
  }

  /** Says if there may not be room for what is ticked, right above the button. */
  private _renderRoom({ backup, free }: BackupOffer) {
    const needed = sizeOfChoice(backup, this._choice);
    return free !== null && needed > free ? html`<p class="room damaged" role="status">${mayNotFit(needed, free)}</p>` : '';
  }

  private _renderRestore() {
    const { projects: { length } } = this._choice, own = this._ownChosen;
    return html`<button type="button" class="primary" aria-disabled=${!length && !own} @click=${() => this._apply()}>
      ${length ? `Restore ${countOf(length)}` : `Restore ${own}`.trim()}
    </button>`;
  }

  private _renderRestored(restored: Restored) {
    const { projects, failed, wanted, brushesLeftOut, palettes, gradients, ended } = restored, added = wanted ? ownAdded(restored) : '';
    const row = (picture: Blob | null, name: string, note: string, button: TemplateResult | '') => html`
      <li class="row done">
        ${this._renderPicture(picture)}
        <span>
          <span class="name" title=${name}>${name}</span>
          ${note ? html`<span class="facts damaged">${note}</span>` : ''}
        </span>
        ${button}
      </li>`;
    return html`
      ${ended ? html`<p class="damaged">${ended}</p>` : ''}
      ${added ? html`<p>${added}.</p>` : ''}
      ${brushesLeftOut.length ? html`<p class="damaged">${brushesNotRestored(brushesLeftOut)}</p>` : ''}
      ${typeof palettes === 'string' ? html`<p class="damaged">Your palettes were not restored. ${palettes}</p>` : ''}
      ${typeof gradients === 'string' ? html`<p class="damaged">Your gradients were not restored. ${gradients}</p>` : ''}
      ${failed.length || projects.length ? html`<ul @keydown=${this._onListKeydown}>
        ${failed.map(({ thumbnail, name, why }) => row(thumbnail, name, `Not restored. ${why}`, ''))}
        ${projects.map(({ id, thumbnail, name, damage, lacksTimeLapse }) => row(thumbnail, name, [
          ...(damage ? [`Part of it was damaged. ${damage}`] : []), ...(lacksTimeLapse ? [NO_ROOM_FOR_TIME_LAPSE] : []),
        ].join(' '), html`
          <button type="button" class="open stop" aria-label=${`Open ${name}`} @click=${() => {
            const open = this._openRestored;
            this._close();
            open(id);
          }}>Open</button>`))}
      </ul>` : ''}`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'open-file-dialog': OpenFileDialog;
  }
}
