// What the dialog for opening files shows of a PSD: the picture that is saved
// in it beside what it looks like here, what differs in words, and the ways to
// open it (`PsdReport`).

import { css, html, nothing, type TemplateResult } from 'lit';
import { live } from 'lit/directives/live.js';
import { atSize, sizeText, type PsdReport, type PsdWay } from '../files/open-psd.js';
import type { PsdNotes } from '../engine/psd/index.js';

export type PsdPicture = 'saved' | 'ours';

/** How the report is shown at the moment. */
export interface PsdLook {
  /** Fills the width instead of both. */
  enlarged: PsdPicture | null;
  /** The lists that show more of themselves than at first. */
  unfolded: ReadonlySet<keyof PsdNotes>;
  way: PsdWay | null;
}

/** What a press in it does. */
export interface PsdReportHost {
  enlarge(picture: PsdPicture | null): void;
  unfold(list: keyof PsdNotes, isOn: boolean): void;
  choose(way: PsdWay): void;
}

/** Lines of a list before it is unfolded, and ever. */
const FIRST_LINES = 6, MOST_LINES = 200;
/** Pictures of fewer pixels a side show these. */
const PIXEL_ART_SIDE = 128;

export const psdReportStyles = css`
  dialog:has(.report) {
    --dialog-width: 36rem;
  }
  .report {
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }
  .report p {
    margin: 0;
  }
  .pictures {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr));
    gap: 0.75rem;
  }
  .pictures.one {
    grid-template-columns: minmax(0, 1fr);
  }
  figure {
    min-width: 0;
    margin: 0;
  }
  .shown {
    display: flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    width: 100%;
    max-height: var(--picture-height, 14rem);
    padding: 0;
    overflow: hidden;
    border: 1px solid #444;
    border-radius: 6px;
    background: #1e1e1e;
    color: #aaa;
    font-size: 0.8125rem;
    font-variant-numeric: tabular-nums;
    text-align: center;
  }
  button.shown {
    cursor: zoom-in;
  }
  button.shown[aria-pressed='true'] {
    cursor: zoom-out;
    max-height: max(12rem, 50vh);
  }
  button.shown:hover {
    border-color: #888;
  }
  .shown canvas {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: contain;
  }
  .shown canvas.pixels {
    image-rendering: pixelated;
  }
  /* Two lines from the start, so that nothing moves as the second one comes. */
  figcaption {
    min-height: 2.8em;
    margin-top: 0.25rem;
    color: #aaa;
    font-size: 0.75rem;
  }
  h3 {
    margin: 0 0 0.25rem;
    color: #eee;
    font-size: 0.8125rem;
    font-weight: 600;
  }
  .notes ul {
    padding-left: 1.125rem;
    color: #ccc;
    font-size: 0.8125rem;
    list-style: disc;
  }
  .notes li {
    content-visibility: visible;
    margin-bottom: 0.1875rem;
    overflow-wrap: anywhere;
  }
  .fold {
    margin: 0 0 0 -0.375rem;
    padding: 0.1875rem 0.375rem;
    border: none;
    border-radius: 4px;
    background: none;
    color: #9dbcff;
    font-size: 0.8125rem;
    text-align: left;
    cursor: pointer;
  }
  .fold:hover {
    background: #343434;
  }
  h3 .fold {
    margin-bottom: -0.1875rem;
    color: #eee;
    font-weight: 600;
  }
  .fold svg {
    width: 0.625rem;
    height: 0.625rem;
    margin-right: 0.25rem;
    transition: transform 0.12s ease;
  }
  .fold[aria-expanded='true'] svg {
    transform: rotate(90deg);
  }
  footer:has(.ways) {
    flex-wrap: wrap;
  }
  .ways {
    flex: 1 0 100%;
    min-width: 0;
    margin-bottom: 0.25rem;
  }
  .ways p {
    margin: 0;
    color: #ccc;
    font-size: 0.8125rem;
  }
  .ways .choices {
    grid-template-columns: repeat(auto-fit, minmax(9.5rem, 1fr));
  }
  .ways p + .choices {
    margin-top: 0.5rem;
  }
  @media (max-width: 800px), (max-height: 500px), (pointer: coarse) {
    .fold {
      min-height: 2.75rem;
    }
  }
  /* The lists have to be in view too: what goes below them is one row. */
  @media (max-height: 500px) {
    dialog:has(.report) {
      --dialog-width: 48rem;
      --picture-height: 8rem;
    }
    .report {
      gap: 0.625rem;
    }
    footer:has(.ways) {
      flex-wrap: nowrap;
      align-items: center;
    }
    .ways {
      flex: 1 1 0;
      margin: 0 0.5rem 0 0;
    }
  }
  @media (max-height: 500px) and (min-width: 700px) {
    figcaption {
      min-height: 1.4em;
    }
  }
`;

const CAPTIONS: Record<PsdPicture, string> = { saved: 'As saved in the file', ours: 'As it opens here' };
const HEADINGS: Record<keyof PsdNotes, string> = { looks: 'Looks different', becomes: 'Becomes pixels', also: 'Also not kept' };
/** Of the second picture and the lists where they are on its layers, but it is to be opened as one picture, which looks as the first one does. */
const LAYERS_CAPTION = 'With its layers', WITH_LAYERS = ' with its layers';
const DIFFERS = 'It differs from the saved picture';

/** "3508 × 4961 · 24 layers" */
export function psdFacts({ width, height, layerCount }: PsdReport): string {
  return `${sizeText({ width, height })}${layerCount ? ` \u00b7 ${layerCount} layer${layerCount > 1 ? 's' : ''}` : ''}`;
}

/** What `report` says and `before` didn't, for those who can't see it change; not all of it, if that is much. */
export function psdNews(report: PsdReport, before: PsdReport | null): string {
  const said = ({ lead, differs, notes: { looks, becomes } }: PsdReport) => [
    ...(lead ? [lead.replace(/\.$/, '')] : []), ...(differs ? [DIFFERS] : []), ...looks, ...becomes];
  const known = before ? said(before) : [], news = said(report).filter(sentence => !known.includes(sentence)), more = news.length - 3;
  return [...news.slice(0, more > 1 ? 3 : 4), ...(more > 1 ? [`And ${more} more`] : [])].map(sentence => `${sentence}.`).join(' ');
}

const isOnTheOther = ({ ways }: PsdReport, { way }: PsdLook): boolean => way?.as === 'flat' && ways.some(({ as }) => as === 'layers');

/** The pictures and the lists. */
export function renderPsdReport(report: PsdReport, look: PsdLook, host: PsdReportHost): TemplateResult {
  const { saved, ours, reading, lead, notes } = report, enlarged = look.enlarged && report[look.enlarged] && look.enlarged;
  const shown = ([['saved', saved], ['ours', ours ?? reading]] as const).filter(([picture, what]) => what !== null && (!enlarged || enlarged === picture));
  return html`<div class="report">
    ${lead ? html`<p>${lead}</p>` : ''}
    ${shown.length ? html`<div class="pictures ${shown.length < 2 ? 'one' : ''}">
      ${shown.map(([picture, what]) => renderPicture(report, picture, what!, look, host))}
    </div>` : ''}
    ${(['looks', 'becomes', 'also'] as const).map(list => renderList(
      list, `${HEADINGS[list]}${list !== 'also' && isOnTheOther(report, look) ? WITH_LAYERS : ''}`, notes, look, host))}
  </div>`;
}

function renderPicture(report: PsdReport, picture: PsdPicture, what: ImageData | string, look: PsdLook, host: PsdReportHost) {
  const { width, height, differs } = report, { enlarged } = look;
  const caption = picture === 'ours' && isOnTheOther(report, look) ? LAYERS_CAPTION : CAPTIONS[picture], ratio = `aspect-ratio: ${width} / ${height}`;
  return html`<figure>
    ${typeof what === 'string' ? html`<div class="shown" style=${ratio}>${what}</div>` : html`
      <button type="button" class="shown" style=${ratio} aria-pressed=${enlarged === picture} aria-label=${`${caption}, larger`}
        @click=${() => host.enlarge(enlarged === picture ? null : picture)}
      ><canvas class=${Math.max(what.width, what.height) < PIXEL_ART_SIDE ? 'pixels' : nothing} data-picture=${picture}></canvas></button>`}
    <figcaption>${picture === 'ours' && differs ? `${caption}. ${DIFFERS}` : caption}</figcaption>
  </figure>`;
}

const chevron = html`<svg viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 1l4 4-4 4"/></svg>`;

function renderList(list: keyof PsdNotes, heading: string, notes: PsdNotes, { unfolded }: PsdLook, { unfold }: PsdReportHost) {
  const lines = notes[list], isUnfolded = unfolded.has(list);
  if (!lines.length) return '';
  // What doesn't show is only named, unless there is nothing else to say.
  const isFolded = list === 'also' && notes.looks.length + notes.becomes.length > 0;
  const toggle = (label: TemplateResult | string) => html`
    <button type="button" class="fold" aria-expanded=${isUnfolded} @click=${() => unfold(list, !isUnfolded)}>${label}</button>`;
  const shown = lines.slice(0, isUnfolded ? MOST_LINES : FIRST_LINES), rest = lines.length - shown.length;
  return html`<section class="notes">
    <h3 id=${`list-${list}`}>${isFolded ? toggle(html`${chevron}${heading} (${lines.length})`) : heading}</h3>
    ${isFolded && !isUnfolded ? '' : html`
      <ul aria-labelledby=${`list-${list}`}>${shown.map(line => html`<li>${line}</li>`)}</ul>
      ${!rest ? !isFolded && isUnfolded ? toggle('Show fewer') : '' : isUnfolded ? html`<p>\u2026 and ${rest} more</p>` : toggle(`\u2026 and ${rest} more`)}`}
  </section>`;
}

/** The ways to open it: a choice, or why there is none. */
export function renderPsdWays({ ways, whyOne }: PsdReport, { way: chosen }: PsdLook, { choose }: PsdReportHost): TemplateResult {
  const [first] = ways;
  if (ways.length < 2) {
    const how = first.scale > 1 ? `It will be opened ${atSize(first.scale)}, ${sizeText(first)}.` : '';
    return html`<div class="ways"><p>${[whyOne, how].filter(Boolean).join(' ')}</p></div>`;
  }
  return html`<div class="ways">
    ${whyOne ? html`<p>${whyOne}</p>` : ''}
    <div class="choices" role="radiogroup" aria-label="Open it">
      ${ways.map((way, i) => html`
        <label class="choice ${way === chosen ? 'active' : ''}">
          <input type="radio" name="way" aria-describedby=${`way-${i}`} .checked=${live(way === chosen)} @change=${() => choose(way)} />
          <span>${way.as === 'layers' ? 'With its layers' : 'As one picture'}<small id=${`way-${i}`}>${hintOf(way, ways)}</small></span>
        </label>`)}
    </div>
  </div>`;
}

function hintOf(way: PsdWay, ways: readonly PsdWay[]): string {
  // The size only where that isn't as a matter of course the file's.
  if (ways.some(({ scale }) => scale > 1)) return `${atSize(way.scale)}, ${sizeText(way).replaceAll(' ', '\u00a0')}${way.isRisky ? '; may not open on this device' : ''}`;
  return way.as === 'layers' ? 'so that each can be edited' : 'exactly as saved in the file';
}

/** Which picture a canvas shows. */
const drawn = new WeakMap<HTMLCanvasElement, ImageData>();

/** Puts the pictures on their canvases once these are there, each only once. */
export function drawPsdPictures(root: ParentNode, report: PsdReport) {
  for (const canvas of root.querySelectorAll<HTMLCanvasElement>('canvas[data-picture]')) {
    const image = report[canvas.dataset.picture as PsdPicture];
    if (!image || drawn.get(canvas) === image) continue;
    canvas.width = image.width;
    canvas.height = image.height;
    // Beside a large drawing there may be no room for one: its place stays empty, and what differs is in words anyway.
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;
    ctx.putImageData(image, 0, 0);
    drawn.set(canvas, image);
  }
}
