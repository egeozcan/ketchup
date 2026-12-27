import { html, css } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { live } from 'lit/directives/live.js';
import type { Backup } from '../files/backup.js';
import { checkContents, describeParts, withoutParts } from '../files/check-contents.js';
import { BRUSHES_UNREAD, DAMAGED, GRADIENTS_UNREAD, PALETTES_UNREAD, FileProblem, incompleteInFile, noRoomInFile, notInFile, quoted, whyNotSaved } from '../files/file-problem.js';
import { KETCHUP_TYPE, writeKetchupFile } from '../files/ketchup-file.js';
import { canShareFile, downloadFile, shareFile } from '../utils/download.js';
import { exportFileBaseName, formatFileSize, loadExportChoices, saveExportChoices, type ExportProject } from '../utils/export-image.js';
import type { ProjectContents } from '../utils/project-contents.js';
import type { SliceOptions } from '../utils/slices.js';
import { EditorDialog } from './editor-dialog.js';
import { copyIcon } from './tool-icons.js';

/** What a file is made of. */
export interface CopyContents {
  contents: ProjectContents;
  /** Its recent stamps can't be read now, so whether it has any isn't known. */
  lacksStamps?: boolean;
  /** Of the open project: which state of its content that is. */
  version?: number;
}

interface Source {
  /** What is waited for before the file can be made. */
  waitingFor: string;
  /** The bytes that the time-lapses take which could go along; 0 where there are none. */
  timeLapse: () => Promise<number>;
  /** Told the file's name once it has been handed to the browser, as the dialog closes. */
  downloaded: (fileName: string) => void;
}

/** The project a file is made of. It is only read. */
export interface CopySource extends Source {
  project: ExportProject;
  contents: (timeLapse: boolean, signal: AbortSignal) => Promise<CopyContents>;
  /** A file with all of that has left the browser, downloaded or shared. */
  isOut: (copy: CopyContents) => void;
}

/** Those of the open project, where that is taken as it is on screen, may be what can't be read. */
type OfferedBackup = Backup & { lacksStamps?: boolean };

/** All projects, in one file. */
export interface BackupRequest extends Source {
  /** What it is called unless another name is typed. */
  fileName: string;
  backup: (timeLapses: boolean, options: SliceOptions) => Promise<OfferedBackup>;
  /** The file has left the browser, downloaded or shared. */
  isOut: () => void;
}

interface Copy extends CopyContents {
  file: Blob;
  /** The parts that are left out because they can't be read, as a sentence lists them. */
  without: string | null;
}

const EXTENSION = '.ketchup';

/** The file name for what was typed. */
export const copyFileName = (typed: string): string => `${exportFileBaseName(withoutExtension(typed))}${EXTENSION}`;
const withoutExtension = (typed: string) => typed.replace(/\.ketchup\s*$/i, '');

const count = (n: number, what: string, several = `${what}s`) => `${n} ${n === 1 ? what : several}`;

/** Says how much goes along, and which of it people may not expect in it: "8 layers, 3 recent stamps, brush "Dry ink"". */
export function describeContents({ state: { layers }, stamps, brushes }: ProjectContents): string {
  const [brush] = brushes.presets;
  return [
    count(layers.filter(layer => layer.kind !== 'group').length, 'layer'),
    ...(stamps.length ? [count(stamps.length, 'recent stamp')] : []),
    ...(brush ? [`brush ${quoted(brush.name)}`] : []),
  ].join(', ');
}

const describeBackup = ({ projects, brushes, palettes, gradients }: Backup) => [
  ...(projects ? [count(projects, 'project')] : []), ...(brushes ? [count(brushes, 'brush', 'brushes')] : []),
  ...(palettes ? [count(palettes, 'palette')] : []), ...(gradients ? [count(gradients, 'gradient')] : []),
].join(', ');

/** What people would look for in a backup and not find, in sentences. */
const missingFrom = ({ incomplete, unread, noRoomFor, brushesLeftOut, lacksBrushes, lacksPalettes, lacksGradients }: Backup) => [
  ...(incomplete.length ? [incompleteInFile(incomplete)] : []),
  ...(unread.length ? [notInFile('project', unread)] : []), ...(noRoomFor.length ? [noRoomInFile(noRoomFor)] : []),
  ...(lacksBrushes ? [BRUSHES_UNREAD] : brushesLeftOut.length ? [notInFile('brush', brushesLeftOut)] : []),
  ...(lacksPalettes ? [PALETTES_UNREAD] : []), ...(lacksGradients ? [GRADIENTS_UNREAD] : []),
];

/** Makes a file of a project, or of all of them, and says what is in it before it is downloaded or shared. */
@customElement('save-file-dialog')
export class SaveFileDialog extends EditorDialog {
  static override styles = [EditorDialog.dialogStyles, css`
    .copy {
      display: grid;
      grid-template-columns: 6rem minmax(0, 1fr);
      gap: 1rem;
      align-items: center;
    }
    /* No picture: the name has the date at its end, which needs the room. */
    .copy.backup {
      grid-template-columns: minmax(0, 1fr);
    }
    .picture {
      display: flex;
      align-items: center;
      justify-content: center;
      height: 6rem;
      border-radius: 6px;
      background: #1e1e1e;
      color: #777;
    }
    .picture img {
      max-width: 100%;
      max-height: 100%;
      border-radius: 4px;
    }
    .name {
      display: flex;
      align-items: center;
      background: #1e1e1e;
      border: 1px solid #555;
      border-radius: 6px;
      cursor: text;
    }
    .name:focus-within {
      outline: 2px solid #8bb0ff;
      outline-offset: 1px;
    }
    .name input[type='text'] {
      flex: 1;
      min-width: 0;
      border: none;
      outline: none;
      background: transparent;
    }
    .name span {
      padding-right: 0.5rem;
      color: #999;
    }
    /* Two lines, so that nothing moves as it is known. */
    .facts {
      min-height: 2.8em;
      margin: 0.5rem 0 0;
      color: #aaa;
      font-size: 0.8125rem;
      overflow-wrap: anywhere;
    }
    .facts strong {
      color: #eee;
      font-weight: 600;
    }
    .waiting {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      animation: appear 0.15s 0.4s both;
    }
    .waiting::before {
      content: '';
      flex: none;
      width: 0.875rem;
      height: 0.875rem;
      box-sizing: border-box;
      border: 2px solid #666;
      border-top-color: #ddd;
      border-radius: 50%;
      animation: turn 0.8s linear infinite;
    }
    @keyframes appear {
      from { opacity: 0; }
    }
    @keyframes turn {
      to { transform: rotate(1turn); }
    }
    @media (prefers-reduced-motion: reduce) {
      .waiting::before {
        animation-duration: 4s;
      }
    }
    .note {
      margin: 0;
      color: #aaa;
      font-size: 0.8125rem;
    }
    .recorded {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr);
      gap: 0.125rem 0.5rem;
      align-items: center;
      cursor: pointer;
    }
    .recorded .note {
      grid-column: 2;
    }
    .damaged {
      margin: 0;
      color: #ffc46b;
      font-size: 0.8125rem;
      overflow-wrap: anywhere;
    }
    .damaged p {
      margin: 0;
    }
    .damaged p + p {
      margin-top: 0.5rem;
    }
  `];

  protected override readonly _firstField = '.primary';

  @state() private _name = '';
  @state() private _copy: Copy | null = null;
  @state() private _backup: OfferedBackup | null = null;
  /** How far a backup is, once there is something to say. */
  @state() private _progress = '';
  @state() private _failed = false;
  @state() private _sharing = false;
  @state() private _picture: string | null = null;
  /** What the time-lapses take that could go along, once that is known, and whether they do. */
  @state() private _recorded = 0;
  @state() private _withTimeLapse = false;
  private _source: CopySource | BackupRequest | null = null;
  private _making: AbortController | null = null;

  /** Opens for a project, or for all of them, and makes the file, which nothing is lost of by closing it. */
  show(source: CopySource | BackupRequest) {
    this._close();
    this._source = source;
    this._name = 'backup' in source ? source.fileName : loadExportChoices(source.project).copyName ?? exportFileBaseName(source.project.name);
    // A copy is for others, who would see all that was on the page. A backup is the person's own.
    this._withTimeLapse = 'backup' in source;
    this._show();
    void this._make(source);
    void this._measure(source);
  }

  /** Finds out whether there is anything to ask. */
  private async _measure(source: CopySource | BackupRequest) {
    const bytes = await source.timeLapse().catch(err => {
      console.warn('Could not tell what a time-lapse takes:', err);
      return 0;
    });
    if (source === this._source) this._recorded = bytes;
  }

  private _takeAlong(timeLapse: boolean) {
    this._making?.abort();
    this._withTimeLapse = timeLapse;
    void this._make(this._source!);
  }

  protected override _close() {
    this._making?.abort();
    this._making = this._source = this._copy = this._backup = null;
    this._sharing = false;
    this._recorded = 0;
    this._setPicture(null);
    super._close();
  }

  private _setPicture(picture: Blob | null | undefined) {
    if (this._picture) URL.revokeObjectURL(this._picture);
    this._picture = picture ? URL.createObjectURL(picture) : null;
  }

  private get _file(): Blob | undefined {
    return (this._copy ?? this._backup)?.file;
  }

  private async _make(source: CopySource | BackupRequest) {
    const { signal } = this._making = new AbortController();
    this._copy = this._backup = this._failure = null;
    this._failed = false;
    this._progress = '';
    try {
      if ('backup' in source) {
        const backup = await source.backup(this._withTimeLapse, { signal, onProgress: (done, total) => { if (!signal.aborted) this._progress = `${done} of ${total}`; } });
        if (!signal.aborted) this._backup = backup;
        return;
      }
      const { contents, lacksStamps, version } = await source.contents(this._withTimeLapse, signal);
      const file = await writeKetchupFile(contents, { signal });
      if (signal.aborted) return;
      this._copy = { contents, lacksStamps, version, file, without: null };
      this._setPicture(contents.thumbnailRef && contents.blobs.get(contents.thumbnailRef));
      await this._check(this._copy, signal);
    } catch (err) {
      if (signal.aborted) return;
      this._copy = null;
      this._failed = true;
      this._failure = whyNotSaved(err, 'backup' in source);
    }
  }

  /**
   * Looks for what can't be read while the dialog is up. The file as it is
   * would do too: whoever opens it is told the same, and asked. So nobody has
   * to wait for this.
   */
  private async _check(copy: Copy, signal: AbortSignal) {
    try {
      const damaged = await checkContents(copy.contents, { signal });
      if (damaged.length === 0) return;
      const contents = await withoutParts(copy.contents, damaged);
      const file = await writeKetchupFile(contents, { signal });
      if (!signal.aborted) this._copy = { ...copy, contents, file, without: describeParts(damaged) };
    } catch (err) {
      if (signal.aborted) return;
      if (err instanceof FileProblem && err.message === DAMAGED) throw err;
      // It couldn't be looked at here, which says nothing about the file.
      console.warn('Could not check a project:', err);
    }
  }

  protected override _apply() {
    const source = this._source;
    if (this._failed) void this._make(source!);
    if (!source || !this._file || this._sharing) return;
    const file = this._named(source, this._file);
    downloadFile(file);
    this._isOut(source, this._copy);
    this._close();
    source.downloaded(file.name);
  }

  private _named(source: CopySource | BackupRequest, file: Blob): File {
    const name = 'backup' in source && !withoutExtension(this._name).trim() ? source.fileName : this._name;
    return new File([file], copyFileName(name), { type: KETCHUP_TYPE });
  }

  private _isOut(source: CopySource | BackupRequest, copy: Copy | null) {
    if ('backup' in source) {
      // (Its name isn't kept: the next one has another date.)
      source.isOut();
      return;
    }
    if (copy && !copy.without) source.isOut(copy);
    const { project } = source;
    saveExportChoices(project, { ...loadExportChoices(project), copyName: withoutExtension(this._name).trim() });
  }

  private async _share() {
    const source = this._source, file = this._file, copy = this._copy;
    if (!source || !file || this._sharing) return;
    this._failure = null;
    this._sharing = true;
    const came = await shareFile(this._named(source, file));
    if (came === 'shared') this._isOut(source, copy);
    if (this._source !== source) return;
    this._sharing = false;
    if (came === 'shared') this._close();
    else if (came !== 'called off') this._failure = came === 'late' ? 'The file is ready now. Press Share again.' : "Couldn't share the file. Download it instead.";
  }

  override render() {
    const source = this._source, copy = this._copy, backup = this._backup, file = this._file, waiting = !file || this._sharing;
    const isBackup = source !== null && 'backup' in source;
    return this._renderDialog(isBackup ? 'Back up all projects' : 'Save a copy to a file', null, html`
      <div class="copy ${isBackup ? 'backup' : ''}">
        ${isBackup ? '' : html`<div class="picture">${this._picture ? html`<img src=${this._picture} alt="" />` : copyIcon(28)}</div>`}
        <div>
          <label for="name" class="field-label">File name</label>
          <label class="name">
            <input id="name" type="text" maxlength="200" autocomplete="off" spellcheck="false" enterkeyhint="done"
              .value=${live(this._name)} @input=${(e: Event) => { this._name = (e.target as HTMLInputElement).value; }} />
            <span>${EXTENSION}</span>
          </label>
          <div class="facts" role="status">
            ${file ? html`<strong>${formatFileSize(file.size)}</strong><br>${copy ? describeContents(copy.contents) : describeBackup(backup!)}`
              : this._failed ? '' : html`<span class="waiting">${source?.waitingFor} <span aria-hidden="true">${this._progress}</span></span>`}
          </div>
        </div>
      </div>
      ${copy?.without ? html`<p class="damaged" role="alert">Part of this project can't be read: ${copy.without}.</p>` : ''}
      ${(copy ?? backup)?.lacksStamps ? html`
        <p class="note">${copy ? 'Its' : "The open project's"} recent stamps can't be read now, so they aren't in the file.</p>` : ''}
      ${backup && missingFrom(backup).length ? html`<div class="damaged" role="alert">${missingFrom(backup).map(sentence => html`<p>${sentence}</p>`)}</div>` : ''}
      ${this._recorded ? html`
        <label class="recorded">
          <input type="checkbox" class="with-time-lapse" .checked=${live(this._withTimeLapse)} ?disabled=${this._sharing}
            @change=${(e: Event) => this._takeAlong((e.target as HTMLInputElement).checked)} />
          <span>With ${isBackup ? 'their time-lapses' : 'its time-lapse'} (${formatFileSize(this._recorded)})</span>
          ${isBackup ? '' : html`<span class="note">Shows everything that was on the page as you drew, also what was painted over or deleted.</span>`}
        </label>` : ''}
      <p class="note">Undo steps stay on this device.</p>
    `, html`
      <button type="button" class="cancel" @click=${() => this._close()}>Cancel</button>
      ${file && canShareFile(this._named(source!, file)) ? html`
        <button type="button" class="share" aria-disabled=${waiting} @click=${() => this._share()}>Share…</button>` : ''}
      <button type="button" class="primary" aria-disabled=${waiting && !this._failed} @click=${() => this._apply()}>
        ${this._failed ? 'Try again' : copy?.without ? 'Save what can be read' : 'Download'}
      </button>
    `);
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'save-file-dialog': SaveFileDialog;
  }
}
