// From a PSD to a project: what the person is shown and told of it before that
// is made, and in which way it is then opened. The app, its dialog and what
// reads the file (`PsdPlan`, which is loaded only for this) are given.

import type { PsdNotes, PsdPlan, PsdResult } from '../engine/psd/index.js';
import { MAX_DOCUMENT_SIDE } from '../utils/document-transform.js';
import type { ProjectContents } from '../utils/project-contents.js';
import { FileProblem, TOO_LARGE_HERE, isReadError, quoted } from './file-problem.js';
import type { ReadProject, ReadingOptions } from './open-file.js';

/** With its layers, or as one picture. */
export type PsdKind = 'layers' | 'flat';

/** A way to open a PSD: as what, and at which size, 1/scale of its own. */
export interface PsdWay {
  as: PsdKind;
  scale: number;
  width: number;
  height: number;
  /** This device may not have the memory for it. */
  isRisky: boolean;
}

/** All that is shown and said of a PSD before it is opened, and for whoever wonders afterwards. */
export interface PsdReport {
  fileName: string;
  /** Of the page in the file. */
  width: number;
  height: number;
  layerCount: number;
  /** The picture in the file, and what it looks like here; on white, and null where there is none to show. */
  saved: ImageData | null;
  ours: ImageData | null;
  /** How far its layers are read, while `ours` is still to come. */
  reading: string | null;
  /** The two aren't the same, and nothing in the notes says why. */
  differs: boolean;
  notes: PsdNotes;
  /** Why it is smaller, or what was tried before; once it is open, how that was done, if not with all of its layers at its own size. */
  lead: string | null;
  /** Those there are to choose from, the usual one first; none once it is open. */
  ways: readonly PsdWay[];
  /** Why there aren't both kinds of them. */
  whyOne: string | null;
}

/** A project from a PSD, and what there is to say about it. */
export interface ReadPsd extends ReadProject {
  report: PsdReport;
  /** The person has seen the report. */
  wasAsked: boolean;
  /** How it was read. */
  way: PsdWay;
  /** It has layers, and was read as one picture. */
  leavesLayers: boolean;
}

export interface PsdOptions extends Required<Pick<ReadingOptions, 'signal' | 'onStep'>> {
  /** Shows the report and asks how to open it; null if not at all. */
  ask: (report: PsdReport) => Promise<PsdWay | null>;
  /** While that is asked: there is more to show or to say. */
  tell: (report: PsdReport) => void;
}

/**
 * How much smaller it is made at the most for want of memory than there should
 * have been room for: with a sixteenth of the pixels, something else is wrong.
 */
const LEAST_SHARE = 4;

const NO_PICTURE = 'This file was saved without its picture';
/** For the console. */
const NO_LAYERS = "Could not read a PSD's layers:";
const LAYERS_UNREAD = "Its layers couldn't be read";
const ONLY_FLAT = 'so it can only be opened as one picture.', ONLY_LAYERS = 'so it can only be opened with its layers.';

const PARTS = ['a third', 'a quarter', 'a fifth', 'a sixth', 'a seventh', 'an eighth', 'a ninth', 'a tenth'];
/** "at half size" */
export const atSize = (scale: number): string => (
  scale < 3 ? `at ${scale < 2 ? 'full' : 'half'} size` : `at ${PARTS[scale - 3] ?? `1/${scale}`} of its size`);
export const sizeText = ({ width, height }: { width: number; height: number }): string => `${width} \u00d7 ${height}`;

/** Why a file isn't opened at its own size. */
function whySmaller(plan: PsdPlan, as: PsdKind): string {
  if (Math.max(plan.width, plan.height) > MAX_DOCUMENT_SIDE) return `At full size it is larger than a page can be: a side can have ${MAX_DOCUMENT_SIDE} pixels.`;
  const isLayers = as === 'layers', what = isLayers ? 'its layers' : 'it';
  return (isLayers ? plan.leastScale : plan.leastFlatScale) > 1 ? `At full size ${what} would take more memory than Ketchup gives a project.`
    : `At full size there may not be enough memory for ${what} on this device.`;
}

const noMemoryFor = (scale: number): string => `There wasn't enough memory to open it ${atSize(scale)}.`;

/** How it was opened, where that isn't with all it has and at its own size. `tooLargeAt`: a size there wasn't the memory for. */
function howOpened(plan: PsdPlan, as: PsdKind, scale: number, leavesLayers: boolean, tooLargeAt: number | null, whyFlat = plan.whyFlat): string[] {
  return [
    ...(leavesLayers ? [whyFlat ? `${whyFlat}, so it was opened as one picture.` : 'It was opened as one picture.'] : []),
    ...(scale > 1 ? [`It was opened ${atSize(scale)}, ${sizeText(plan.sizeAt(scale))}. ${tooLargeAt === null ? whySmaller(plan, as) : noMemoryFor(tooLargeAt)}`] : []),
  ];
}

/** Its layers, being read or done with. */
interface Reading {
  scale: number;
  stop: AbortController;
  /** Null where nothing comes of it: it was stopped for something else, or there is another size or kind to go on with. */
  done: Promise<PsdResult | null>;
}

/**
 * Finds out with the person how a PSD is to be opened. Where nothing of it is
 * lost that shows, nobody is asked. Where something is by the look of the
 * file's structure, they are at once, and its layers are read behind that; what
 * only shows as they are read (damage, or that it looks different after all)
 * is asked about then, also once *Open* was pressed.
 */
class PsdOpening {
  private _can: Record<PsdKind, boolean>;
  private _whyOne: string | null;
  /** The size it is opened at unasked, and the largest that there may be memory for, as 1/n. */
  private _usual: Record<PsdKind, number>;
  private _least: Record<PsdKind, number>;
  private _tooLargeAt: number | null = null;
  private _wasAsked = false;
  /** The report is up. */
  private _isAsking = false;
  private _saved: ImageData | null = null;
  private _reading: Reading | null = null;
  private _step = '';
  /** What the layers were found to be, at whatever size that was. */
  private _found: Pick<PsdResult, 'picture' | 'isUnexplained' | 'notes'> | null = null;
  private _flat: PsdResult | null = null;
  /** Fails with what ends it all while the report is up. */
  private _broken: Promise<never>;
  private _break!: (error: unknown) => void;

  constructor(private _plan: PsdPlan, private _fileName: string, private _options: PsdOptions) {
    const { layerCount, hasPicture, isCut, whyFlat, scale, leastScale, flatScale, leastFlatScale } = _plan;
    this._can = { layers: layerCount > 0, flat: hasPicture };
    this._whyOne = whyFlat ? `${whyFlat}, ${ONLY_FLAT}` : hasPicture ? null
      : `${isCut ? 'The picture in it is missing' : 'It was saved without a picture of its own'}, ${ONLY_LAYERS}`;
    this._usual = { layers: scale, flat: flatScale };
    this._least = { layers: leastScale, flat: leastFlatScale };
    this._broken = new Promise((_, reject) => { this._break = reject; });
    this._broken.catch(() => {});
  }

  /** The project as the person wants it; null if they would rather leave it. */
  async read(): Promise<ReadPsd | null> {
    const { _plan: plan, _options: { ask } } = this;
    // What its layers look like is compared with that anyway.
    if (plan.layerCount) await this._readSaved();
    if (!plan.certain && this._tooLargeAt === null) {
      const [way] = this._ways, result = await this._resultOf(way);
      // Without layers it is all it can be, whatever its picture loses.
      if (result && (!plan.layerCount || !isLoss(result, way))) return this._done(way, result);
    }
    this._wasAsked = true;
    await this._readSaved();
    for (;;) {
      this._readAhead();
      if (!this._ways.length) throw new FileProblem(TOO_LARGE_HERE);
      this._isAsking = true;
      const way = await Promise.race([ask(this._report), this._broken]).finally(() => { this._isAsking = false; });
      if (!way) return null;
      const shown = this._report, result = await this._resultOf(way);
      if (result && !this._saysMoreThan(shown, way, result)) return this._done(way, result);
    }
  }

  private async _readSaved() {
    this._saved ??= await this._plan.saved({ signal: this._options.signal });
    if (!this._saved && this._can.layers && this._can.flat) this._giveUp('flat', 'The picture in it is damaged');
  }

  /** There wasn't the memory for it at that size, once it was to be opened or before. The next smaller one is offered, as far as that makes sense. */
  noMemoryFor(as: PsdKind, scale: number) {
    this._tooLargeAt = scale;
    this._least[as] = Math.max(this._least[as], scale + 1);
    this._reading = this._flat = null;
    if (this._least[as] > LEAST_SHARE * this._usual[as]) this._giveUp(as, `There isn't enough memory for ${as === 'layers' ? 'its layers' : 'its picture'}`);
  }

  private _giveUp(as: PsdKind, why: string) {
    this._can[as] = false;
    this._whyOne = `${why}, ${as === 'layers' ? ONLY_FLAT : ONLY_LAYERS}`;
  }

  private get _ways(): PsdWay[] {
    return (['layers', 'flat'] as const).filter(as => this._can[as]).flatMap(as => {
      const least = this._least[as], usual = Math.max(this._usual[as], least);
      const way = (scale: number, isRisky = false): PsdWay => ({ as, scale, ...this._plan.sizeAt(scale), isRisky });
      return least < usual ? [way(usual), way(least, true)] : [way(usual)];
    });
  }

  private get _report(): PsdReport {
    const { _plan: plan, _found: found, _tooLargeAt: tooLargeAt, _ways: ways } = this, isLayers = this._can.layers;
    return {
      fileName: this._fileName, width: plan.width, height: plan.height, layerCount: plan.layerCount, saved: this._saved,
      ...(isLayers ? { ours: found?.picture ?? null, reading: found ? null : this._step, differs: found?.isUnexplained ?? false, notes: found?.notes ?? plan.notes }
        : { ours: null, reading: null, differs: false, notes: this._flat?.notes ?? plan.flatNotes }),
      lead: tooLargeAt !== null ? noMemoryFor(tooLargeAt) : ways[0]?.scale > 1 ? whySmaller(plan, ways[0].as) : null,
      ways, whyOne: this._whyOne,
    };
  }

  /** Whether something came to light that the person didn't see as they pressed *Open*. */
  private _saysMoreThan(shown: PsdReport, { as, scale }: PsdWay, result: PsdResult): boolean {
    if (result.scale !== scale) return true;
    // The report is on the layers, if there are any.
    if (as === 'flat' && this._can.layers) return false;
    const { differs, notes: { looks, becomes } } = this._report, said = [...shown.notes.looks, ...shown.notes.becomes];
    return (differs && !shown.differs) || [...looks, ...becomes].some(note => !said.includes(note));
  }

  private _done(way: PsdWay, { contents, notes, picture, isUnexplained: differs, scale }: PsdResult): ReadPsd {
    const { _plan: plan } = this, isFlat = way.as === 'flat', leavesLayers = isFlat && (plan.layerCount > 0 || plan.whyFlat !== null);
    const lead = howOpened(plan, way.as, scale, leavesLayers, this._tooLargeAt);
    const report = {
      ...this._report, saved: isFlat ? null : this._saved, ours: picture, reading: null, differs, notes,
      lead: lead.length ? lead.join(' ') : null, ways: [], whyOne: null,
    };
    return { contents, leftOut: [], report, wasAsked: this._wasAsked, way: { ...way, scale }, leavesLayers };
  }

  /** Reads its layers at the size that is offered while the person looks. */
  private _readAhead() {
    const [way] = this._ways;
    if (way?.as === 'layers') void this._layersAt(way.scale).catch(() => {});
  }

  /** Null where nothing came of it, and there is something else to offer. */
  private async _resultOf({ as, scale }: PsdWay): Promise<PsdResult | null> {
    if (as === 'layers') return this._layersAt(scale);
    // Nobody wants them now.
    this._reading?.stop.abort();
    this._reading = null;
    if (this._flat?.scale === scale) return this._flat;
    const { signal, onStep } = this._options;
    try {
      return this._flat = await this._plan.flat({ signal, scale, onProgress: (done, total) => onStep('Reading the picture', done / total) });
    } catch (err) {
      if (!(err instanceof RangeError)) throw err;
      this.noMemoryFor(as, scale);
      return null;
    }
  }

  /** What is read already, or being read, isn't read again. */
  private _layersAt(scale: number): Promise<PsdResult | null> {
    if (this._reading?.scale === scale) return this._reading.done;
    this._reading?.stop.abort();
    const { _plan: plan, _options: { signal, onStep } } = this, stop = new AbortController(), end = () => stop.abort(signal.reason);
    signal.addEventListener('abort', end);
    if (signal.aborted) end();
    // At the usual size it is to keep to this device's share.
    const isUsual = scale === this._usual.layers;
    const reading: Reading = this._reading = { scale, stop, done: Promise.resolve(null) };
    reading.done = plan.layers({
      signal: stop.signal, ...(isUsual ? {} : { scale }),
      onProgress: (done, total) => {
        this._step = `Reading layer ${Math.min(done + 1, total)} of ${total}`;
        onStep(this._step, done / total);
        this._tell();
      },
    }).then(result => {
      if (this._reading !== reading) return null;
      // Its masks took more than was thought.
      (isUsual ? this._usual : this._least).layers = reading.scale = result.scale;
      this._found = { picture: result.picture, isUnexplained: result.isUnexplained, notes: result.notes };
      this._tell();
      return result;
    }, err => this._layersFailed(reading, err)).finally(() => signal.removeEventListener('abort', end));
    return reading.done;
  }

  private _layersFailed(reading: Reading, err: unknown): null {
    const { signal } = this._options;
    if (this._reading !== reading && !signal.aborted) return null;
    if (err instanceof RangeError) this.noMemoryFor('layers', reading.scale);
    else if (signal.aborted || isReadError(err) || !this._can.flat) {
      this._break(err);
      throw err;
    } else {
      console.error(NO_LAYERS, err);
      this._reading = null;
      this._giveUp('layers', LAYERS_UNREAD);
    }
    if (this._isAsking) {
      if (!this._ways.length) this._break(new FileProblem(TOO_LARGE_HERE));
      this._readAhead();
      this._tell();
    }
    return null;
  }

  private _tell() {
    if (this._isAsking) this._options.tell(this._report);
  }
}

/** Whether something shows that a person would have to be asked about. */
const isLoss = ({ scale, isUnexplained, notes: { looks, becomes } }: PsdResult, way: PsdWay): boolean => (
  scale !== way.scale || isUnexplained || looks.length + becomes.length > 0);

/**
 * Reads a PSD as the person wants it and has `open` open that, once more and
 * smaller where that fails for want of memory (a `RangeError`). Null if the
 * person left it.
 */
export async function openPsd<T>(
  plan: PsdPlan, fileName: string, options: PsdOptions, open: (read: ReadPsd) => Promise<T>,
): Promise<{ read: ReadPsd; opened: T } | null> {
  const opening = new PsdOpening(plan, fileName, options);
  for (;;) {
    const read = await opening.read();
    if (!read) return null;
    try {
      return { read, opened: await open(read) };
    } catch (err) {
      if (!(err instanceof RangeError) || options.signal.aborted) throw err;
      opening.noMemoryFor(read.way.as, read.way.scale);
    }
  }
}

/**
 * The same without asking, for a host: with its layers, if it has any and they
 * can be read, at the largest size that `open` has the memory for. Gives all
 * there is to say of it, in sentences.
 */
export async function openPsdUnasked(
  plan: PsdPlan, kind: PsdKind, signal: AbortSignal | undefined, open: (contents: ProjectContents) => Promise<string[]>,
): Promise<string[]> {
  let as = plan.layerCount ? kind : 'flat', { whyFlat } = plan;
  if (as === 'flat' && !plan.hasPicture) throw new FileProblem(`${NO_PICTURE}.`);
  let usual = as === 'layers' ? plan.scale : plan.flatScale, tooLargeAt: number | null = null;
  for (let scale: number | undefined; ;) {
    let at = scale ?? usual, isRead = false;
    try {
      const { contents, notes: { looks, becomes, also }, isUnexplained, scale: found } = await plan[as]({ signal, scale });
      isRead = true;
      at = found;
      if (scale === undefined) usual = found;
      const notes = await open(contents);
      return [
        // One picture may be what was asked for.
        ...howOpened(plan, as, at, kind === 'layers' && whyFlat !== null, tooLargeAt, whyFlat),
        ...[...looks, ...becomes, ...also, ...(isUnexplained ? ['It looks different from the picture saved in the file'] : [])].map(note => `${note}.`),
        ...notes,
      ];
    } catch (err) {
      if (signal?.aborted) throw err;
      if (err instanceof RangeError && at < LEAST_SHARE * usual) {
        tooLargeAt = at;
        scale = at + 1;
      } else if (as === 'layers' && !isRead && plan.hasPicture && !(err instanceof RangeError) && !isReadError(err)) {
        console.error(NO_LAYERS, err);
        [as, whyFlat, usual, tooLargeAt, scale] = ['flat', LAYERS_UNREAD, plan.flatScale, null, undefined];
      } else throw err;
    }
  }
}

/** What is said once it is open: `stays` until the person has seen it, `hasMore` for them to look at. */
export function noticeOf({ way, leavesLayers, report: { fileName, differs, notes: { looks, becomes, also } }, wasAsked }: ReadPsd): { text: string; stays: boolean; hasMore: boolean } {
  const opened = `Opened ${quoted(fileName)}${leavesLayers ? ' as one picture' : ''}.`;
  const lost = [...looks, ...becomes], said = lost.length ? lost : also;
  const first = said.slice(0, 2).map(note => `${note}.`).join(' ');
  const isLoss = lost.length > 0 || differs || way.scale > 1;
  return {
    // Whoever saw the report needs no more than to know where it is.
    text: [opened, isLoss && wasAsked ? "Some of it isn't as it was in the file." : first].filter(Boolean).join(' '),
    stays: isLoss, hasMore: isLoss || also.length > 0,
  };
}
