// src/engine/stack-draft.ts
//
// A stack of layers taken apart to be rearranged: siblings bottom first, the
// clipped ones among them, each with what is in it and with the filters that
// are for it alone. It holds to the rules of clipping, so nothing built on it
// leaves a layer clipped to something else than before, nor a filter with
// another layer, but where a command is meant to.

import type { Layer } from '../types.js';
import { isFilter } from './adjustments.js';

/** How deep groups can be nested, as in Photoshop. */
export const MAX_GROUP_DEPTH = 10;

/** A layer in a draft. `clipped` counts, not what its layer says. */
export interface Draft {
  layer: Layer;
  clipped: boolean;
  /** The group it is in. */
  group: Draft | null;
  /** What is in it, if it is a group. */
  inside: Draft[];
  /** The clipped filters directly above it, lowest first. They are for it alone and go wherever it goes, so they aren't among its siblings. */
  filters: Draft[];
  /** What it is for, if it is one of those. */
  of: Draft | null;
}

/** `layer` in this place: itself where that is its place. */
export function placed(layer: Layer, parent: string | undefined, clipped: boolean): Layer {
  if (layer.parent === parent && (layer.clipped === true) === clipped) return layer;
  const { parent: _parent, clipped: _clipped, ...rest } = layer;
  return { ...rest, ...(parent === undefined ? {} : { parent }), ...(clipped ? { clipped } : {}) } as Layer;
}

export class StackDraft {
  /** The top level. */
  readonly top: Draft[] = [];
  private _byId = new Map<string, Draft>();
  /** Where each stood in the array it was made from. */
  private _order = new Map<Draft, number>();

  constructor(layers: readonly Layer[]) {
    layers.forEach((layer, i) => {
      const draft = this.make(layer);
      draft.clipped = layer.clipped === true;
      this._order.set(draft, i);
    });
    for (const draft of this._byId.values()) {
      draft.group = (draft.layer.parent !== undefined && this._byId.get(draft.layer.parent)) || null;
      const of = draft.clipped && isFilter(draft.layer) ? this.layerBelow(draft.group) : null;
      if (of) this._give(draft, of, of.filters.length);
      else this.siblings(draft.group).push(draft);
    }
  }

  get(id: string): Draft | undefined {
    return this._byId.get(id);
  }

  /** What is in a group, or at the top level, bottom first, but for the filters of one of them. */
  siblings(group: Draft | null): Draft[] {
    return group ? group.inside : this.top;
  }

  /** What one is clipped to, or would be: the nearest below that isn't clipped itself, if it can be clipped to. */
  baseBelow(draft: Draft): Draft | null {
    const siblings = this.siblings(draft.group);
    for (let i = siblings.indexOf(draft) - 1; i >= 0; i--) {
      if (!siblings[i].clipped) return siblings[i].layer.kind === 'adjustment' ? null : siblings[i];
    }
    return null;
  }

  baseOf(draft: Draft): Draft | null {
    return draft.of ?? (draft.clipped ? this.baseBelow(draft) : null);
  }

  /** The nearest layer or group, clipped or not, below the place `at` in a group: what a filter that goes there would be for. */
  layerBelow(group: Draft | null, at = this.siblings(group).length): Draft | null {
    return this.siblings(group).slice(0, at).filter(({ layer }) => layer.kind !== 'adjustment').at(-1) ?? null;
  }

  /** The clipped ones directly above it, bottom first. */
  private _run(draft: Draft): Draft[] {
    const siblings = this.siblings(draft.group), from = siblings.indexOf(draft) + 1;
    const end = siblings.findIndex((other, i) => i >= from && !other.clipped);
    return siblings.slice(from, end < 0 ? siblings.length : end);
  }

  /** Those clipped to it, bottom first. */
  clippedTo(draft: Draft): Draft[] {
    return draft.clipped ? [] : this._run(draft);
  }

  /** Those named that aren't in another of them, nor its filters, bottom first. */
  topmost(ids: readonly string[]): Draft[] {
    return this._outermost(ids.map(id => this._byId.get(id)).filter(draft => draft !== undefined));
  }

  /**
   * Those given, with what is clipped to them: what moves together. One of
   * them that is in a group clipped to another goes with that group.
   */
  withClipped(drafts: readonly Draft[]): Draft[] {
    return this._outermost(drafts.flatMap(draft => [draft, ...this.clippedTo(draft)]));
  }

  /** Each once, bottom first, without those in another of them. */
  private _outermost(drafts: readonly Draft[]): Draft[] {
    const all = new Set(drafts);
    const isInside = (draft: Draft) => {
      for (let up = draft.of ?? draft.group; up; up = up.of ?? up.group) if (all.has(up)) return true;
      return false;
    };
    return [...all].filter(draft => !isInside(draft)).sort((a, b) => this._order.get(a)! - this._order.get(b)!);
  }

  /** Whether these can go into `group`, or `around` more groups in that, without groups being nested too deep. */
  fits(drafts: readonly Draft[], group: Draft | null, around = 0): boolean {
    const height = (draft: Draft): number => (
      draft.layer.kind === 'group' ? 1 + Math.max(0, ...draft.inside.map(height)) : 0);
    let depth = around;
    for (let up = group; up; up = up.group) depth++;
    return depth + Math.max(0, ...drafts.map(height)) <= MAX_GROUP_DEPTH;
  }

  /**
   * Puts layers into `group` (null: the top level), directly above `above`
   * there or lowest. What comes between a base and what is clipped to it is
   * clipped to it, too. Otherwise each is clipped only if it is to the same
   * one as before, or for a new one, to what `bases` gives for it. A layer
   * comes above the filters of the one below, never in between. A filter that
   * is or would be clipped is for the nearest layer below: directly on it
   * where that is `above`, else above the filter that is, or all it has. (With
   * none below it is on its own.)
   */
  put(drafts: readonly Draft[], group: Draft | null, above: Draft | null, bases: ReadonlyMap<Draft, Draft | null>) {
    const siblings = this.siblings(group);
    let under = above;
    for (const draft of drafts) {
      const beside = under?.of ?? under, at = beside ? siblings.indexOf(beside) + 1 : 0;
      const within = siblings[at]?.clipped === true, base = bases.get(draft) ?? null;
      const of = isFilter(draft.layer) && (within || base) ? this.layerBelow(group, at) : null;
      if (of) {
        this._give(draft, of, under === of ? 0 : under?.of === of ? of.filters.indexOf(under) + 1 : of.filters.length);
      } else {
        siblings.splice(at, 0, draft);
        for (const each of [draft, ...draft.filters]) each.group = group;
        draft.clipped = within || (!!base && this.baseBelow(draft) === base);
      }
      under = draft;
    }
  }

  /** Has a filter that isn't anywhere be for one layer alone, above so many others of that. */
  private _give(filter: Draft, of: Draft, at: number) {
    of.filters.splice(at, 0, filter);
    Object.assign(filter, { of, group: of.group, clipped: true });
  }

  /** Moves layers there, in their order. One of them as `above` stands for the next one below it that stays. */
  move(drafts: readonly Draft[], group: Draft | null, above: Draft | null) {
    const bases = new Map(drafts.map(draft => [draft, this.baseOf(draft)]));
    let stays = above;
    while (stays && (bases.has(stays) || (stays.of && bases.has(stays.of)))) stays = this._under(stays);
    this._take(drafts);
    this.put(drafts, group, stays, bases);
  }

  /** What is directly below it. */
  private _under(draft: Draft): Draft | null {
    const { of } = draft, beside = of ? of.filters : this.siblings(draft.group), next = beside[beside.indexOf(draft) - 1];
    return of ? next ?? of : next?.filters.at(-1) ?? next ?? null;
  }

  private _take(drafts: readonly Draft[]) {
    for (const draft of drafts) {
      const beside = draft.of ? draft.of.filters : this.siblings(draft.group);
      beside.splice(beside.indexOf(draft), 1);
      draft.of = null;
    }
  }

  /** What `clip` would clip it to, if it isn't clipped. */
  clipsTo(draft: Draft): Draft | null {
    return isFilter(draft.layer) ? this.layerBelow(draft.group, this.siblings(draft.group).indexOf(draft)) : this.baseBelow(draft);
  }

  /** Clips one to what is below it, with what was clipped to it. A filter is for the nearest layer below then, above those it has. */
  clip(draft: Draft) {
    const to = draft.clipped ? null : this.clipsTo(draft);
    if (!to) return;
    if (isFilter(draft.layer)) {
      this._take([draft]);
      this._give(draft, to, to.filters.length);
    } else {
      draft.clipped = true;
    }
  }

  /** Releases clipped ones, and those above them in their run. A filter goes above its layer and all that is clipped with that, or it would be for something else. */
  release(drafts: readonly Draft[]) {
    // (The topmost first, so that each of several comes out below the one before.)
    for (const filter of drafts.filter(({ of }) => of).reverse()) {
      const { of, group } = filter, base = this.baseOf(of!) ?? of!, last = this.clippedTo(base).at(-1) ?? base;
      this._take([filter]);
      this.siblings(group).splice(this.siblings(group).indexOf(last) + 1, 0, filter);
      filter.clipped = false;
    }
    for (const draft of drafts) if (draft.clipped) for (const each of [draft, ...this._run(draft)]) each.clipped = false;
  }

  /** A new layer, not yet anywhere. */
  make(layer: Layer): Draft {
    const draft: Draft = { layer, clipped: false, group: null, inside: [], filters: [], of: null };
    this._byId.set(layer.id, draft);
    return draft;
  }

  /** Takes layers away with all that is in them and their filters. What was clipped to one is clipped no more, or it would be to whatever comes next below. */
  remove(drafts: readonly Draft[]) {
    for (const draft of drafts) for (const over of this.clippedTo(draft)) over.clipped = false;
    this._take(drafts);
  }

  /** Takes a group away, with its filters, and puts what was in it in its place, clipped to what it was clipped to. */
  dissolve(group: Draft) {
    const siblings = this.siblings(group.group), below = siblings[siblings.indexOf(group) - 1] ?? null;
    const { inside } = group, base = this.baseOf(group);
    const bases = new Map(inside.map(draft => [draft, base ?? this.baseOf(draft)]));
    this.remove([group]);
    this.put(inside, group.group, below, bases);
  }

  /** The stack as it is now, each layer the same object as before where neither it nor its place changed. */
  layers(): Layer[] {
    const layers: Layer[] = [];
    const add = (siblings: readonly Draft[], parent?: string) => {
      for (const draft of siblings) {
        add(draft.inside, draft.layer.id);
        for (const each of [draft, ...draft.filters]) layers.push(placed(each.layer, parent, each.clipped));
      }
    };
    add(this.top);
    return layers;
  }
}
