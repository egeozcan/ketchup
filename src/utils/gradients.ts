// What the Gradient tool is set to, which is stored with the project, and the
// gradients to choose from: some that are always there, and the person's own.

import { GRADIENT_KINDS, type ColourStop, type GradientKind } from '../engine/gradient.js';
import { editedMask } from '../engine/layer-mask.js';
import type { DrawingState } from '../types.js';
import { colourName, hexOf, oppositeGrey, parseHex, rgbOf } from './colour.js';
import { freeName } from './free-name.js';
import { cleanName } from './palettes.js';
import { generateUUID } from './uuid.js';

export interface GradientStop {
  /** Which part of the way it is at, 0 to 1. */
  readonly at: number;
  /** One of the drawing's two colours, whatever that is by then, or one of its own, # and six digits. */
  readonly colour: 'stroke' | 'fill' | (string & {});
  /** 0 to 1. */
  readonly alpha: number;
}

export interface GradientSettings {
  readonly kind: GradientKind;
  /** From the first to the last. */
  readonly stops: readonly GradientStop[];
  /** It goes the other way round. */
  readonly reverse: boolean;
  /** From `MIN_OPACITY` to 1. */
  readonly opacity: number;
}

/** With less nothing would come of a drag. */
export const MIN_OPACITY = 0.01;

export const MIN_STOPS = 2;
export const MAX_STOPS = 16;

export interface GradientPreset {
  readonly id: string;
  readonly name: string;
  readonly stops: readonly GradientStop[];
}

/** Places are kept to so much of the way, or one that is seen from the other end and set there would come back as another. */
export const tidy = (at: number): number => Math.round(at * 1e5) / 1e5;

const evenly = (...colours: string[]): GradientStop[] => colours.map((colour, i) => ({ at: tidy(i / (colours.length - 1)), colour, alpha: 1 }));

/** Those that are always there. */
export const GRADIENTS: readonly GradientPreset[] = [
  { id: 'stroke-to-transparent', name: 'Stroke to transparent', stops: [{ at: 0, colour: 'stroke', alpha: 1 }, { at: 1, colour: 'stroke', alpha: 0 }] },
  { id: 'stroke-to-fill', name: 'Stroke to fill', stops: evenly('stroke', 'fill') },
  { id: 'black-to-white', name: 'Black to white', stops: evenly('#000000', '#ffffff') },
  { id: 'rainbow', name: 'Rainbow', stops: evenly('#ff0000', '#ffff00', '#00ff00', '#00ffff', '#0000ff', '#ff00ff', '#ff0000') },
  { id: 'sunset', name: 'Sunset', stops: evenly('#2b1055', '#a83279', '#f5734b', '#ffd37a') },
  { id: 'sky', name: 'Sky', stops: evenly('#2f80c9', '#8cc8ee', '#eaf6fd') },
];

export const DEFAULT_GRADIENT: GradientSettings = { kind: 'linear', stops: GRADIENTS[0].stops, reverse: false, opacity: 1 };

// ── Whatever is given as one ──────────────────────────────────

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/** A share, 0 to 1, or null for what is none. */
const share = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : null);

/** The stops of a list, `most` at the most, in their order; null where there aren't as many as it takes. */
export function normalizeStops(given: unknown, most = MAX_STOPS): readonly GradientStop[] | null {
  if (!Array.isArray(given)) return null;
  const stops: GradientStop[] = [];
  for (const value of given.slice(0, most)) {
    const { at: place, colour: called, alpha: much } = isObject(value) ? value : {}, at = share(place);
    const colour = called === 'stroke' || called === 'fill' ? called : typeof called === 'string' ? parseHex(called) : null;
    if (at !== null && colour) stops.push({ at: tidy(at), colour, alpha: share(much) ?? 1 });
  }
  return stops.length < MIN_STOPS ? null : stops.sort((a, b) => a.at - b.at);
}

/** Settings that may come from storage or a file, or a change of some; `fallback` for what is missing or makes no sense. */
export function normalizeGradient(value: unknown, fallback: GradientSettings = DEFAULT_GRADIENT): GradientSettings {
  const { kind, stops, reverse, opacity } = isObject(value) ? value : {};
  return {
    kind: GRADIENT_KINDS.find(known => known === kind) ?? fallback.kind,
    stops: normalizeStops(stops) ?? fallback.stops,
    reverse: typeof reverse === 'boolean' ? reverse : fallback.reverse,
    opacity: Math.max(MIN_OPACITY, share(opacity) ?? fallback.opacity),
  };
}

/** A stored gradient, or one from a backup; null for what is none. */
export function normalizePreset(value: unknown): GradientPreset | null {
  if (!isObject(value)) return null;
  const { id, name, stops: given } = value, stops = normalizeStops(given);
  if (!stops || typeof id !== 'string' || !id || id.length > 64) return null;
  return { id, name: cleanName(name) || 'Gradient', stops };
}

/** Those of a list that are any, each id once, and not more than there can be. */
export function normalizePresets(given: unknown): GradientPreset[] {
  const presets = (Array.isArray(given) ? given : []).map(normalizePreset).filter(preset => preset !== null);
  return [...new Map(presets.map(preset => [preset.id, preset])).values()].slice(0, MAX_GRADIENTS);
}

// ── What they come to ─────────────────────────────────────────

/** What the drawing's two colours are just now, or the greys that take their place on a mask. */
export interface GradientPaint {
  readonly stroke: string;
  readonly fill: string;
}

/** As the drawing has them. On a mask *Stroke* is what that is painted with and *Fill* the opposite, which shows as much as that hides. */
export function gradientPaint(state: Pick<DrawingState, 'strokeColor' | 'fillColor' | 'maskColor'> & Parameters<typeof editedMask>[0]): GradientPaint {
  return editedMask(state) ? { stroke: state.maskColor, fill: oppositeGrey(state.maskColor) } : { stroke: state.strokeColor, fill: state.fillColor };
}

export const sameStops = (a: readonly GradientStop[], b: readonly GradientStop[]): boolean => (
  a === b || (a.length === b.length && a.every(({ at, colour, alpha }, i) => at === b[i].at && colour === b[i].colour && alpha === b[i].alpha)));

export const sameGradient = (a: GradientSettings, b: GradientSettings): boolean => (
  a === b || (a.kind === b.kind && a.reverse === b.reverse && a.opacity === b.opacity && sameStops(a.stops, b.stops)));

export const uses = (stops: readonly GradientStop[], colour: 'stroke' | 'fill'): boolean => stops.some(stop => stop.colour === colour);

/** The same stops from the other end, each as far from that. */
export const turnedRound = (stops: readonly GradientStop[]): readonly GradientStop[] => stops.map(stop => ({ ...stop, at: tidy(1 - stop.at) })).reverse();

/** The stops as they lie along the line. */
export const stopsAlong = ({ stops, reverse }: Pick<GradientSettings, 'stops' | 'reverse'>): readonly GradientStop[] => (reverse ? turnedRound(stops) : stops);

/** The colour of a stop, in hex. */
export const hexOfStop = ({ colour }: GradientStop, { stroke, fill }: GradientPaint): string => (colour === 'stroke' ? stroke : colour === 'fill' ? fill : colour);

/** What the stops are to a `Gradient`; on a mask each colour counts by how bright it is (`greyCoverage`). */
export function colourStops(stops: readonly GradientStop[], paint: GradientPaint, isMask = false): ColourStop[] {
  return stops.map(stop => {
    const rgb = rgbOf(hexOfStop(stop, paint)), grey = Math.round(0.3 * rgb[0] + 0.59 * rgb[1] + 0.11 * rgb[2]);
    return { at: stop.at, rgb: isMask ? [grey, grey, grey] : rgb, alpha: stop.alpha };
  });
}

/** The stop that changes nothing where there is none yet: the colour that is there. */
export function stopAt(stops: readonly GradientStop[], place: number, paint: GradientPaint): GradientStop {
  const at = tidy(place), next = stops.findIndex(stop => stop.at > at), a = stops.at(next < 0 ? -1 : Math.max(0, next - 1))!, b = next < 0 ? a : stops[next];
  if (a === b || next === 0) return { ...a, at };
  const f = (at - a.at) / (b.at - a.at), alpha = a.alpha + (b.alpha - a.alpha) * f;
  // (Of a colour that can't be seen there is nothing in the mixture.)
  if (a.colour === b.colour || b.alpha === 0) return { at, colour: a.colour, alpha };
  if (a.alpha === 0) return { at, colour: b.colour, alpha };
  const from = rgbOf(hexOfStop(a, paint)), to = rgbOf(hexOfStop(b, paint)), share = b.alpha * f / alpha;
  const [red, green, blue] = from.map((value, i) => Math.round(value + (to[i] - value) * share));
  return { at, colour: hexOf(red, green, blue), alpha };
}

/** Stops of which one has been added, moved or taken away, and which is the chosen one then. */
export interface StopsChange {
  readonly stops: readonly GradientStop[];
  readonly stop: number;
}

/** With one more, chosen; null where there are as many as there can be. */
export function withStop(stops: readonly GradientStop[], stop: GradientStop): StopsChange | null {
  if (stops.length >= MAX_STOPS) return null;
  const index = stops.filter(({ at }) => at <= stop.at).length;
  return { stops: [...stops.slice(0, index), stop, ...stops.slice(index)], stop: index };
}

/** One of them is somewhere else, beyond others too. Those it only comes up to stay on the side they were on. */
export function movedStop(stops: readonly GradientStop[], index: number, to: number): StopsChange {
  const at = tidy(Math.max(0, Math.min(1, to))), stop = stops[index], others = stops.filter((_, i) => i !== index);
  const before = others.filter((other, i) => other.at < at || (other.at === at && i < index)).length;
  return { stops: [...others.slice(0, before), { ...stop, at }, ...others.slice(before)], stop: before };
}

/** Without one of them, the one beside it chosen; null where there are only as many as it takes. */
export const withoutStop = (stops: readonly GradientStop[], index: number): StopsChange | null => (
  stops.length <= MIN_STOPS ? null : { stops: stops.filter((_, i) => i !== index), stop: Math.min(index, stops.length - 2) });

/** With another colour or opacity for one of them. */
export const changedStop = (stops: readonly GradientStop[], index: number, change: Partial<Pick<GradientStop, 'colour' | 'alpha'>>): readonly GradientStop[] => (
  stops.map((stop, i) => (i === index ? { ...stop, ...change } : stop)));

/** The colour of a stop with how much of it there is, # and eight digits. */
export const cssOfStop = (stop: GradientStop, paint: GradientPaint): string => `${hexOfStop(stop, paint)}${hexOf(Math.round(255 * stop.alpha), 0, 0).slice(1, 3)}`;

/** A gradient from left to right as CSS draws it, which mixes colours in the same way; it begins and ends `inset` px within the edges. */
export function cssOf(stops: readonly GradientStop[], paint: GradientPaint, inset = 0): string {
  const place = (at: number) => (inset ? `calc(${inset}px + ${at} * (100% - ${2 * inset}px))` : `${tidy(at * 100)}%`);
  return `linear-gradient(to right, ${stops.map(stop => `${cssOfStop(stop, paint)} ${place(stop.at)}`).join(', ')})`;
}

const nameOfColour = (colour: string) => (colour === 'stroke' || colour === 'fill' ? colour : colourName(colour).toLowerCase());

/** What a stop is called: "stroke", "light blue", "transparent". */
export const nameOfStop = ({ colour, alpha }: GradientStop): string => (alpha === 0 ? 'transparent' : nameOfColour(colour));

/** What a gradient is roughly called, by its ends: "Light blue to transparent". */
export function nameOfStops(stops: readonly GradientStop[]): string {
  const name = `${nameOfStop(stops[0])} to ${nameOfStop(stops.at(-1)!)}`;
  return name[0].toUpperCase() + name.slice(1);
}

// ── The person's own ──────────────────────────────────────────

export const GRADIENTS_KEY = 'ketchup-gradients';
/** So many can there be. */
export const MAX_GRADIENTS = 100;

export const TOO_MANY_GRADIENTS = `There can be ${MAX_GRADIENTS} gradients of your own. Remove one you no longer need.`;
export const GRADIENT_NOT_SAVED = "Couldn't save this gradient";
export const GRADIENT_NOT_REMOVED = "Couldn't remove this gradient";

/** What of these comes in beside those that are here, from a backup: each whose stops none here has. It keeps its name, unless there is one here that has it. */
export function missingGradients(given: readonly GradientPreset[], here: readonly GradientPreset[]): GradientPreset[] {
  const missing: GradientPreset[] = [], ids = new Set(here.map(({ id }) => id));
  for (const preset of given) {
    if ([...GRADIENTS, ...here, ...missing].some(({ stops }) => sameStops(stops, preset.stops))) continue;
    missing.push({ ...preset, id: ids.has(preset.id) ? generateUUID() : preset.id, name: freePresetName(preset.name, [...here, ...missing]) });
    ids.add(preset.id);
  }
  return missing;
}

const freePresetName = (name: string, beside: readonly GradientPreset[]): string => freeName(name, [...GRADIENTS, ...beside].map(preset => preset.name));

/**
 * The person's gradients: the same for all drawings, in the browser's
 * localStorage. (Embedded, where what is stored is the host's to say, they
 * last for as long as the editor.)
 */
export class GradientShelf {
  private _list: readonly GradientPreset[] | null = null;

  /** `_isStored` says whether there is anything stored here, `_onChange` is told of each other list. */
  constructor(private _isStored: () => boolean, private _onChange: () => void) {}

  get list(): readonly GradientPreset[] {
    try {
      return this._list ??= this.stored();
    } catch { /* blocked storage or a damaged entry */
      return this._list = [];
    }
  }

  /** Those in storage, as they are now. Throws where they can't be read. */
  stored(): readonly GradientPreset[] {
    if (!this._isStored()) return this._list ?? [];
    const json = localStorage.getItem(GRADIENTS_KEY);
    return json === null ? [] : normalizePresets(JSON.parse(json));
  }

  /** Another tab may have changed them. */
  reread() {
    if (!this._list || !this._isStored()) return;
    this._list = null;
    this._onChange();
  }

  /** Keeps a gradient, under a name after its ends, or as the one that it `was` before that was removed. Gives why that couldn't be, for people. */
  save(stops: readonly GradientStop[], was?: GradientPreset): string | null {
    return this.add([was ?? { id: generateUUID(), name: freePresetName(nameOfStops(stops), this._now()), stops }]);
  }

  /** All of them or none; `problem` is what it gives where they can't be stored. */
  add(presets: readonly GradientPreset[], problem = GRADIENT_NOT_SAVED): string | null {
    const list = this._now();
    return list.length + presets.length > MAX_GRADIENTS ? TOO_MANY_GRADIENTS : this._set([...list, ...presets], problem);
  }

  remove(id: string): string | null {
    return this._set(this._now().filter(preset => preset.id !== id), GRADIENT_NOT_REMOVED);
  }

  /** With what other tabs have done, of which there may have been no word yet. */
  private _now(): readonly GradientPreset[] {
    try {
      return this.stored();
    } catch {
      return this.list;
    }
  }

  private _set(list: readonly GradientPreset[], problem: string): string | null {
    try {
      if (this._isStored()) localStorage.setItem(GRADIENTS_KEY, JSON.stringify(list));
    } catch (err) {
      console.error('Could not store the gradients:', err);
      return problem;
    }
    this._list = list;
    this._onChange();
    return null;
  }
}
