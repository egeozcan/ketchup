// What is said of all that a PSD has and Ketchup shows differently, turns into
// something else or doesn't keep.

import { listed, quoted } from '../../files/file-problem.js';
import { MAX_GROUP_DEPTH } from '../stack-draft.js';
import { PSD_LIMITS } from './limits.js';

/** The report on a file, in sentences. */
export interface PsdNotes {
  /** What is missing or only near, damaged layers first. */
  looks: string[];
  /** What looks the same but can't be edited as such. */
  becomes: string[];
  /** What doesn't show. */
  also: string[];
}

/** What is `perhaps` why a drawing looks different is said only if it does and nothing else is why. */
type List = keyof PsdNotes | 'perhaps';

/** What a sentence is about: one layer or several that share it. */
interface Named {
  names: string;
  /** The word for one, or for several. */
  or: (one: string, many: string) => string;
}

const sentence = (list: List, say: (who: Named, detail: string) => string) => ({ list, say });
const looks = (say: (who: Named, detail: string) => string) => sentence('looks', say);

/** Those of whose settings one speaks as of one thing. */
const SINGULAR = new Set(['Invert', 'Exposure', 'Colour balance', 'Posterise', 'Threshold', 'Gradient map']);
const cut = (name: string) => quoted(name).slice(1, -1);

/** All there is to say, in the order it is said. */
const SENTENCES = {
  cut: looks(() => 'The file is incomplete, and its end is missing: copy or download it again'),
  damaged: looks(({ names, or }) => `The ${or('layer', 'layers')} ${names} ${or('is damaged, and part of it is', 'are damaged, and parts of them are')} missing`),
  pictureDamaged: looks(() => 'The picture in the file is damaged, and part of it is missing'),
  print: looks(() => 'Colours are approximate: this is a file for print'),
  linear: looks(() => 'This file has 32 bits per colour: what is brighter than white is cut off, and soft edges mix a little differently'),
  profile: looks((_, name) => `The file's colour profile ${name && `${quoted(name)} `}can't be read here, so colours may be a shade off`),
  spots: looks(({ names, or }) => `Spot ${or('colour', 'colours')} ${names} ${or('is', 'are')} missing`),
  noPixels: looks(({ names, or }, what) => `${names} ${or('is missing: the file has no pixels of its', 'are missing: the file has no pixels of their')} ${what}`),
  outline: looks(({ names, or }) => `The ${or('outline', 'outlines')} of ${names} can't be drawn, and ${or('is', 'are')} missing`),
  stroke: looks(({ names, or }) => `The ${or('stroke', 'strokes')} of ${names} ${or('is', 'are')} missing`),
  effects: looks(({ names }, what) => `${what[0].toUpperCase()}${what.slice(1)} on ${names} ${what.includes(' and ') ? 'are' : 'is'} missing`),
  effectsUnread: looks(({ names }) => `Effects on ${names} can't be read, and are missing if there are any`),
  mode: looks(({ names, or }, modes) => `${names} ${or('uses', 'use')} ${modes}`),
  fillApart: looks(({ names }, mode) => `${names} may look different: in ${mode}, Photoshop treats fill apart from opacity`),
  knockout: looks(({ names }) => `Knockout of ${names} is missing`),
  blendIf: looks(({ names }) => `\u201cBlend If\u201d of ${names} is missing`),
  channels: looks(({ names, or }) => `${names} ${or('shows', 'show')} in all colours, not only in the channels chosen for ${or('it', 'them')}`),
  clippedApart: looks(({ names }) => `What is clipped to ${names} mixes with what is below in another way`),
  uncut: looks(({ names, or }) => `${names} ${or('was cut to what is below it, and shows', 'were cut to what is below them, and show')} beyond that now`),
  groupMode: looks(({ names, or }, group) => `${names} no longer ${or('mixes', 'mix')} with what is below the group ${group}`),
  tooDeep: looks(({ names, or }) => `The ${or('group', 'groups')} ${names} ${or('is', 'are')} taken apart, as groups go at most ${MAX_GROUP_DEPTH} deep here`),
  unadjusted: looks(({ names, or }, mode) => `${mode} of ${names} no longer reaches what was clipped to ${or('it', 'them')}`),
  softEdge: looks(({ names, or }) => `The soft ${or('edge', 'edges')} of ${names} ${or('is', 'are')} missing`),
  maskLook: looks(({ names, or }) => `Density and feather of the ${or('mask', 'masks')} of ${names} are missing`),
  feather: looks(({ names, or }, feather) => `The ${or('mask', 'masks')} of ${names} ${or('is', 'are')} feathered by ${PSD_LIMITS.maxFeather} pixels, not by ${feather}`),
  noSuch: looks(({ names, or }, kind) => `${names} ${or('changes', 'change')} nothing: Ketchup has no ${quoted(kind)}`),
  noSuchKept: looks(({ names, or }, kind) => `${names} ${or('is', 'are')} missing: Ketchup has no ${quoted(kind)}`),
  near: looks(({ names }, kind) => `${kind} in ${names} ${SINGULAR.has(kind) ? 'is' : 'are'} only near`),
  nearFor: looks(({ names }, detail) => {
    const [kind, other] = detail.split('\n');
    return `${kind} in ${names} ${SINGULAR.has(kind) ? 'was' : 'were'} made for ${other} and ${SINGULAR.has(kind) ? 'is' : 'are'} only near`;
  }),
  balance: looks(({ names }) => `Colour balance in ${names} may look different`),
  hueRanges: looks(({ names, or }, ranges) => `What ${names} ${or('changes', 'change')} in the ${ranges} alone is missing`),
  saveFor: looks(() => 'Saved from Photoshop in 8 bit, with \u201cMaximise compatibility\u201d on, the file has what is missing for want of pixels'),

  text: sentence('becomes', ({ names, or }) => (
    `The ${or('text', 'texts')} ${names} ${or('becomes', 'become')} pixels: you can paint on ${or('it', 'them')} but not edit the words`)),
  shape: sentence('becomes', ({ names, or }) => `The ${or('shape', 'shapes')} ${names} ${or('becomes', 'become')} pixels`),
  fill: sentence('becomes', ({ names, or }) => `The ${or('fill layer', 'fill layers')} ${names} ${or('becomes', 'become')} pixels`),
  smartObject: sentence('becomes', ({ names, or }) => `The smart ${or('object', 'objects')} ${names} ${or('becomes', 'become')} pixels`),
  moving: sentence('becomes', ({ names, or }) => `${names}, which ${or('is', 'are')} video or 3D, ${or('becomes', 'become')} pixels`),
  vectorMask: sentence('becomes', ({ names, or }) => `The vector ${or('mask', 'masks')} of ${names} ${or('becomes', 'become')} pixels`),

  beyond: sentence('also', ({ names, or }) => `${names} ${or('reaches', 'reach')} beyond the page; that part isn't kept`),
  depth: sentence('also', () => '16 bits per colour become 8'),
  asCurves: sentence('also', ({ names, or }) => `${names} ${or('becomes', 'become')} Curves`),
  asMap: sentence('also', ({ names, or }) => `${names} ${or('becomes a Gradient map', 'become Gradient maps')}`),
  asGroup: sentence('also', ({ names, or }) => `${names} ${or('becomes a group that holds', 'become groups that hold')} what was clipped to ${or('it', 'them')}`),
  worked: sentence('also', ({ names, or }) => `Density and feather are worked into the ${or('mask', 'masks')} of ${names}`),
  maskOff: sentence('also', ({ names, or }) => `The ${or('mask', 'masks')} of ${names} that ${or('is', 'are')} turned off ${or("isn't", "aren't")} kept`),
  locks: sentence('also', ({ names }) => `Of the locks of ${names}, only that of transparent pixels is kept`),
  /** Guides, paths and the like, all in the plural. */
  document: sentence('also', ({ names }) => `${names} aren't kept`),
  resolution: sentence('also', (_, ppi) => `The print resolution of ${ppi} ppi isn't kept`),

  textEdges: sentence('perhaps', ({ names, or }) => `Soft edges of the ${or('text', 'texts')} ${names} can be a shade off`),
  smooth: sentence('perhaps', ({ names, or }) => `The colours of the gradient ${or('map', 'maps')} ${names} can be a shade off between those that are set, as Photoshop smooths the way from one to the next`),
  steps: sentence('perhaps', ({ names }) => `The steps of ${names} can begin a pixel or so elsewhere, as 16 bits per colour become 8`),
  converted: sentence('perhaps', (_, name) => `Colours were converted from ${name ? cut(name) : 'another colour profile'}, so soft edges are a shade off`),
};

export type NoteKind = keyof typeof SENTENCES;
const KINDS = Object.keys(SENTENCES) as NoteKind[];

/** A layer that a note is about. */
export interface NotedLayer {
  name: string;
  isHidden: boolean;
}

interface Note {
  kind: NoteKind;
  detail: string;
  isHidden: boolean;
  layers: Set<NotedLayer>;
}

export class Notes {
  private _notes = new Map<string, Note>();

  add(kind: NoteKind, layer?: NotedLayer | null, detail = '') {
    // Whatever looks different on a hidden layer does so only once that is shown.
    const isHidden = SENTENCES[kind].list === 'looks' && !!layer?.isHidden, key = `${kind}\n${isHidden}\n${detail}`;
    let note = this._notes.get(key);
    if (!note) this._notes.set(key, note = { kind, detail, isHidden, layers: new Set() });
    if (layer) note.layers.add(layer);
  }

  /** The same notes so far, to be added to without changing these. */
  copy(): Notes {
    const copy = new Notes();
    copy._notes = new Map([...this._notes].map(([key, note]) => [key, { ...note, layers: new Set(note.layers) }]));
    return copy;
  }

  /** Whether something in them is why the drawing looks different: nothing on a hidden layer is, nor is `saveFor`, which only goes with others. */
  get explain(): boolean {
    return [...this._notes.values()].some(({ kind, isHidden }) => SENTENCES[kind].list === 'looks' && !isHidden && kind !== 'saveFor');
  }

  /** What may be why pictures differ is named only `withPerhaps`. */
  sentences(withPerhaps = false): PsdNotes {
    const of = (list: List) => [...this._notes.values()].filter(({ kind }) => SENTENCES[kind].list === list)
      .sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind)).map(said);
    return { looks: [...of('looks'), ...(withPerhaps ? of('perhaps') : [])], becomes: of('becomes'), also: of('also') };
  }
}

function said({ kind, detail, isHidden, layers }: Note): string {
  const isDocument = kind === 'document', isMany = layers.size > 1, or = (one: string, many: string) => (isMany ? many : one);
  const counts = new Map<string, number>();
  // Layers come from the bottom up, and people look at them from the top. What belongs to the document is in its order.
  for (const { name } of isDocument || kind === 'spots' ? layers : [...layers].reverse()) counts.set(name, (counts.get(name) ?? 0) + 1);
  const all = listed([...counts].map(([name, count]) => (isDocument ? name : quoted(name) + (count > 1 ? ` (${count} layers)` : ''))));
  const text = SENTENCES[kind].say({ names: isHidden ? `${all}, which ${or('is', 'are')} hidden,` : all, or }, detail);
  return text[0].toUpperCase() + text.slice(1);
}
