// src/components/layer-drag.ts
//
// Dragging in the layers list: where something let go of at a point would go
// (`dropAt`, pure), and the gesture itself, by mouse, pen and touch.

import { isFilter } from '../engine/adjustments.js';
import { baseOf, depthOf, itemOf, movesWith, placeAt, type Place } from '../engine/layer-tree.js';
import type { Layer } from '../types.js';
import { EdgeScroll } from '../utils/edge-scroll.js';

/** A row of the list as it stands on the screen. */
export interface RowBox {
  id: string;
  top: number;
  bottom: number;
  /** Where its picture begins. */
  picture: number;
}

/** Where what is dragged would go. */
export interface Drop {
  place: Place;
  /** The group on whose row it is, to go into it; else it goes where the line is. */
  into: string | null;
  /** Where the line is: how far down, how many groups deep, and whether what goes there is clipped then, or a filter for one that is clipped itself. */
  y: number;
  depth: number;
  clipped: boolean;
  onClipped: boolean;
}

/** How much further left takes a layer out of one group more. */
const OUT_STEP = 12;

/**
 * Where layers go that are let go of at a point; null where that would change
 * nothing or can't be. On the middle half of a group's row it is into the
 * group, on top; elsewhere the gap nearest to the point. Below the last thing
 * in a group that can be in the group, or below it: left of the picture of the
 * row above it is outside, and further left outside of more groups. The line
 * is where they will stand: a filter goes down onto the nearest layer below the
 * gap, and anything else goes above the filters of that.
 */
export function dropAt(layers: readonly Layer[], rows: readonly RowBox[], ids: readonly string[], x: number, y: number): Drop | null {
  const found = rows.findIndex(row => y < row.bottom), index = found < 0 ? rows.length - 1 : found, row = rows[index];
  if (!row) return null;
  const siblings = (parent: string | null) => layers.filter(layer => (layer.parent ?? null) === parent);
  const topOf = (parent: string | null): Place => ({ parent, above: siblings(parent).at(-1)?.id ?? null });
  const isOpen = (id: string) => {
    const layer = itemOf(layers, id)?.layer;
    return layer?.kind === 'group' && !layer.closed;
  };
  const depthIn = (parent: string | null) => (parent === null ? 0 : depthOf(layers, parent) + 1);
  const moving = movesWith(layers, ids);
  const offer = (place: Place, into: string | null, lineY: number): Drop | null => {
    const after = placeAt(layers, ids, place);
    if (after === layers) return null;
    const at = after.findIndex(({ id }) => moving.has(id)), isOnLayer = (layer?: Layer) => !!layer?.clipped && isFilter(layer);
    const under = isOnLayer(after[at]) || isOnLayer(after[at - 1]) ? rows.find(({ id }) => id === after[at - 1].id) : undefined;
    return {
      place, into, y: under?.top ?? lineY, depth: depthIn(place.parent),
      clipped: ids.every(id => after.some(layer => layer.id === id && layer.clipped)),
      onClipped: ids.every(id => baseOf(after, id)?.clipped),
    };
  };

  const down = (y - row.top) / (row.bottom - row.top);
  if (itemOf(layers, row.id)?.layer.kind === 'group' && down >= 0.25 && down <= 0.75) return offer(topOf(row.id), row.id, row.top);

  // What is dragged leaves its place, so the rows around that are next to each other.
  const stays = ({ id }: RowBox) => !moving.has(id);
  const gap = down < 0.5 ? index : index + 1;
  const upper = rows.slice(0, gap).filter(stays).at(-1), lower = rows.slice(gap).find(stays);
  const lineY = gap < rows.length ? rows[gap].top : rows[gap - 1].bottom;
  if (!upper) return offer(topOf(null), null, lineY);
  /** From the innermost out. */
  const places: Place[] = isOpen(upper.id) ? [topOf(upper.id)] : [];
  const lowerIn = lower && (itemOf(layers, lower.id)?.parent?.layer.id ?? null);
  if (lowerIn !== upper.id) {
    for (let item = itemOf(layers, upper.id); item; item = item.parent ?? undefined) {
      const { id } = item.layer, parent = item.parent?.layer.id ?? null, beside = siblings(parent);
      places.push({ parent, above: beside[beside.findIndex(layer => layer.id === id) - 1]?.id ?? null });
      // With more of this group below the gap it isn't its end.
      if (lowerIn === parent) break;
    }
  }
  let first = 0;
  if (moving.has(row.id)) {
    // On its own row it doesn't go further in, or a press that slips would put it into the group above.
    let own = itemOf(layers, row.id)!;
    while (own.parent && moving.has(own.parent.layer.id)) own = own.parent;
    const depth = depthOf(layers, own.layer.id);
    first = places.findIndex(({ parent }) => depthIn(parent) <= depth);
  }
  const out = Math.ceil((upper.picture - x) / OUT_STEP), at = Math.max(first, Math.min(out, places.length - 1));
  // A filter that is for one layer has to have one below it there.
  const isForOne = ids.some(id => {
    const item = itemOf(layers, id);
    return item?.base && isFilter(item.layer) && !moving.has(item.base.layer.id);
  });
  const canStand = ({ parent, above }: Place) => {
    const beside = siblings(parent);
    return !isForOne || beside.slice(0, beside.findIndex(({ id }) => id === above) + 1).some(({ id, kind }) => kind !== 'adjustment' && !moving.has(id));
  };
  return offer(places.slice(at).find(canStand) ?? places.slice(first, at).filter(canStand).at(-1) ?? places[at], null, lineY);
}

/** What a drag needs of the panel. */
export interface LayerDragHost {
  layers(): readonly Layer[];
  /** The element with the rows in it, which scrolls. */
  list(): HTMLElement | null;
  /** What is dragged by a row: that layer, or all that are marked with it. */
  idsFor(id: string): readonly string[];
  dropLayers(ids: readonly string[], place: Place): void;
  openGroup(id: string): void;
  requestUpdate(): void;
}

/** How far a press moves before it is a drag. */
const SLOP = 5;
/** How far a finger that waits to pick a row up may stray. */
const HOLD_SLOP = 8;
const HOLD_MS = 300;
const OPEN_MS = 600;

/** What in a row is a button only for the keyboard's sake: a press on it is one on the row. */
export const ROW_BUTTONS = '.layer-name, .pic-btn';

/** Whether there is more in the list than it has room for. */
export const listScrolls = (list: HTMLElement): boolean => list.scrollHeight > list.clientHeight + 1;

/**
 * A press on a row and what comes of it. A mouse drags at once, and so does a
 * finger while the whole list fits. Where the list has to scroll, a swipe does
 * that (the rows have `touch-action: pan-y` then), and a finger held still for
 * a moment picks the row up.
 */
export class LayerDrag {
  /** Everything that is being moved, also what goes along; null without a drag. */
  moving: ReadonlySet<string> | null = null;
  /** Picked up by holding, which should show. */
  lifted = false;
  drop: Drop | null = null;
  /** What the last press on the list was made with. */
  pressedWith = '';

  private _press: { id: string; pointerId: number; x: number; y: number; waits: boolean } | null = null;
  private _ids: readonly string[] = [];
  private _x = 0;
  private _y = 0;
  private _holdTimer = 0;
  private _openTimer = 0;
  /** The closed group that opens when that timer is up. */
  private _opening: string | null = null;
  private _scroll = new EdgeScroll({
    scroller: () => (this.moving ? this._host.list() : null), y: () => this._y, scrolled: () => this.aim(),
  });
  /** A drag has just ended, and the click that a browser makes of it isn't one. */
  private _endedDrag = false;

  constructor(private _host: LayerDragHost) {}

  onPointerDown = (e: PointerEvent) => {
    this.pressedWith = e.pointerType;
    if (this.moving) return;
    this._endedDrag = false;
    this._forget();
    if (e.button !== 0) return;
    const path = e.composedPath().filter((node): node is Element => node instanceof Element);
    // A control in the row (the opacity slider, say) has a drag of its own; the name and the pictures, buttons too, haven't.
    const control = path[0]?.closest('input, select, button, textarea');
    if (control && !control.matches(ROW_BUTTONS)) return;
    const id = path.find((el): el is HTMLElement => el.classList.contains('layer-row'))?.dataset.layerId;
    const list = this._host.list();
    if (id === undefined || !list) return;
    // Pens scroll lists as fingers do.
    const waits = e.pointerType !== 'mouse' && e.pointerType !== '' && listScrolls(list);
    this._press = { id, pointerId: e.pointerId, x: e.clientX, y: e.clientY, waits };
    this._x = e.clientX;
    this._y = e.clientY;
    if (waits) this._holdTimer = window.setTimeout(() => this._pickUp(), HOLD_MS);
  };

  onPointerMove = (e: PointerEvent) => {
    const press = this._press;
    if (!press || e.pointerId !== press.pointerId) return;
    this._x = e.clientX;
    this._y = e.clientY;
    if (!this.moving) {
      const moved = Math.max(Math.abs(e.clientX - press.x), Math.abs(e.clientY - press.y));
      // Let go of beside the list, or a swipe.
      if (e.buttons === 0 || (press.waits && moved > HOLD_SLOP)) this._forget();
      else if (!press.waits && moved >= SLOP) this._pickUp();
      return;
    }
    this.aim();
  };

  onPointerUp = (e: PointerEvent) => {
    if (e.pointerId !== this._press?.pointerId) return;
    if (!this.moving) return this._forget();
    this._x = e.clientX;
    this._y = e.clientY;
    this.aim();
    const { drop, _ids: ids } = this;
    this.cancel();
    if (drop) this._host.dropLayers(ids, drop.place);
  };

  /** The browser took the touch away, to scroll or for a gesture of its own. */
  onPointerCancel = (e: PointerEvent) => {
    if (e.pointerId === this._press?.pointerId) this.cancel();
  };

  /** Seen before the rows do. */
  onClick = {
    capture: true,
    handleEvent: (e: MouseEvent) => {
      // (By key there is no press before it.)
      if (this._endedDrag && e.detail !== 0) e.stopPropagation();
      this._endedDrag = false;
    },
  };

  /**
   * Once a row is picked up the list mustn't scroll with the finger, which
   * `touch-action` allowed when it was put down. Only a listener that was
   * there from the start, and isn't passive, can still say so.
   */
  onTouchMove = {
    passive: false,
    handleEvent: (e: TouchEvent) => {
      if (this.moving && e.cancelable) e.preventDefault();
    },
  };

  /** Ends the drag with everything where it was. */
  cancel() {
    const { moving, _press: press } = this;
    this._forget();
    if (!moving) return;
    this._scroll.stop();
    this.moving = this.drop = null;
    this.lifted = false;
    this._endedDrag = true;
    const list = this._host.list();
    if (press && list?.hasPointerCapture?.(press.pointerId)) list.releasePointerCapture(press.pointerId);
    this._host.requestUpdate();
  }

  /** Finds the place under the pointer again: it, the list or the layers may have moved. */
  aim() {
    const layers = this._host.layers(), list = this._host.list();
    if (!this.moving || !list) return;
    // Undone meanwhile, or another document.
    if (!this._ids.every(id => itemOf(layers, id))) return this.cancel();
    const rows = [...list.querySelectorAll<HTMLElement>('.layer-row')].map((row): RowBox => {
      const { top, bottom } = row.getBoundingClientRect();
      return { id: row.dataset.layerId!, top, bottom, picture: row.querySelector('.layer-pic')?.getBoundingClientRect().left ?? 0 };
    });
    const before = this.drop, drop = this.drop = dropAt(layers, rows, this._ids, this._x, this._y);
    this._openSoon(drop?.into ?? null);
    if (JSON.stringify(drop) !== JSON.stringify(before)) this._host.requestUpdate();
  }

  private _pickUp() {
    const press = this._press!, layers = this._host.layers(), list = this._host.list();
    if (!list || !itemOf(layers, press.id)) return this._forget();
    clearTimeout(this._holdTimer);
    list.setPointerCapture?.(press.pointerId);
    this._ids = this._host.idsFor(press.id);
    this.moving = movesWith(layers, this._ids);
    this.lifted = press.waits;
    if (press.waits) navigator.vibrate?.(10);
    this._host.requestUpdate();
    this.aim();
    this._scroll.start();
  }

  /** Forgets a press nothing has come of. */
  private _forget() {
    clearTimeout(this._holdTimer);
    this._openSoon(null);
    this._press = null;
  }

  /** Opens a closed group once the pointer has been over it for a while. */
  private _openSoon(id: string | null) {
    const layer = id === null ? undefined : itemOf(this._host.layers(), id)?.layer;
    const closed = layer?.kind === 'group' && layer.closed ? layer.id : null;
    if (closed === this._opening) return;
    clearTimeout(this._openTimer);
    this._opening = closed;
    if (closed !== null) this._openTimer = window.setTimeout(() => this._host.openGroup(closed), OPEN_MS);
  }
}
