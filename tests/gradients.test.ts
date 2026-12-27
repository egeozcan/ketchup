import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_GRADIENT, GRADIENTS, GRADIENTS_KEY, GRADIENT_NOT_REMOVED, GRADIENT_NOT_SAVED, GradientShelf, MAX_GRADIENTS, MAX_STOPS, TOO_MANY_GRADIENTS,
  changedStop, colourStops, cssOf, missingGradients, movedStop, nameOfStops, normalizeGradient, normalizePresets, normalizeStops, stopAt, stopsAlong,
  turnedRound, withStop, withoutStop, type GradientPreset, type GradientStop,
} from '../src/utils/gradients.ts';

const stop = (at: number, colour: string, alpha = 1): GradientStop => ({ at, colour, alpha });
const TWO = [stop(0, '#102030'), stop(1, 'fill', 0.5)];

describe('what a gradient is read as', () => {
  it('is what each control could have set, whatever is stored', () => {
    expect(normalizeGradient(undefined)).toEqual(DEFAULT_GRADIENT);
    expect(normalizeGradient({ kind: 'angle', stops: TWO, reverse: true, opacity: 0.25 })).toEqual({ kind: 'angle', stops: TWO, reverse: true, opacity: 0.25 });
    expect(normalizeGradient({ kind: 'spiral', stops: 'red', reverse: 1, opacity: NaN })).toEqual(DEFAULT_GRADIENT);
    expect(normalizeGradient({ opacity: 7 }).opacity).toBe(1);
    // A change of some leaves the others be.
    const now = normalizeGradient({ kind: 'radial', stops: TWO });
    expect(normalizeGradient({ reverse: true }, now)).toEqual({ ...now, reverse: true });
    expect(normalizeGradient({}, now).stops).toBe(now.stops);
  });

  it('has from 2 to 16 stops, in their order, each a colour somewhere between the ends', () => {
    expect(normalizeStops([stop(0.7, '#ABC'), stop(-3, 'stroke', 9), { at: 0.2, colour: 'fill' }])).toEqual([stop(0, 'stroke'), stop(0.2, 'fill'), stop(0.7, '#aabbcc')]);
    expect(normalizeStops([stop(0, 'red'), null, 5, stop(NaN, 'fill'), stop(1, 'fill')])).toBeNull();
    expect(normalizeStops({ length: 3 })).toBeNull();
    expect(normalizeStops(Array.from({ length: 40 }, (_, i) => stop(i / 40, 'fill')))).toHaveLength(MAX_STOPS);
    // Two at one place are a hard edge, whose sides stay where they are.
    expect(normalizeStops([stop(0.5, '#000000'), stop(0.5, '#ffffff')])).toEqual([stop(0.5, '#000000'), stop(0.5, '#ffffff')]);
  });

  it('is among those that are always there as it is stored', () => {
    for (const { stops } of GRADIENTS) expect(normalizeStops(JSON.parse(JSON.stringify(stops)))).toEqual(stops);
    expect(new Set(GRADIENTS.map(({ id }) => id)).size).toBe(6);
    expect(DEFAULT_GRADIENT.stops).toBe(GRADIENTS[0].stops);
  });

  it('is the very same once it was turned round and back, as whoever sets it does with Reverse', () => {
    for (const stops of [...GRADIENTS.map(preset => preset.stops), normalizeStops([stop(0.123456789, 'fill'), stop(1 / 3, 'stroke'), stop(0.7, 'fill')])!]) {
      expect(turnedRound(turnedRound(stops))).toEqual(stops);
      const { stop: moved, stops: others } = movedStop(turnedRound(stops), 0, 0);
      expect([moved, turnedRound(others)]).toEqual([0, [...stops.slice(0, -1), { ...stops.at(-1)!, at: 1 }]]);
    }
  });

  it('gets a stop where it has that colour already, up to 16 of them', () => {
    const paint = { stroke: '#000000', fill: '#ffffff' }, ends = [stop(0, 'stroke'), stop(1, 'fill')];
    expect(stopAt(ends, 0.25, paint)).toEqual(stop(0.25, '#404040'));
    // One of the drawing's colours stays that, and one that can't be seen has no say in the mixture.
    expect(stopAt(DEFAULT_GRADIENT.stops, 0.25, paint)).toEqual(stop(0.25, 'stroke', 0.75));
    expect(stopAt([stop(0, '#ff0000'), stop(1, '#0000ff', 0)], 0.5, paint)).toEqual(stop(0.5, '#ff0000', 0.5));
    expect(stopAt([stop(0, '#ff0000', 0), stop(1, '#0000ff')], 0.5, paint)).toEqual(stop(0.5, '#0000ff', 0.5));
    // By as much as there is of each.
    expect(stopAt([stop(0, '#ff0000'), stop(1, '#0000ff', 0.5)], 0.5, paint)).toEqual(stop(0.5, '#aa0055', 0.75));
    // Beyond the first and the last it goes on as they are, and between two in one place it is one of them.
    expect([stopAt([stop(0.4, '#112233'), stop(0.6, '#445566')], 0.1, paint), stopAt([stop(0.4, '#112233'), stop(0.6, '#445566')], 0.9, paint)]).toEqual([stop(0.1, '#112233'), stop(0.9, '#445566')]);
    expect(stopAt([stop(0, '#112233'), stop(0.5, '#112233'), stop(0.5, '#445566'), stop(1, '#445566')], 0.5, paint).colour).toBe('#445566');
    expect(withStop(ends, stop(0.25, '#404040'))).toEqual({ stops: [ends[0], stop(0.25, '#404040'), ends[1]], stop: 1 });
    expect(withStop(ends, stop(1, 'stroke'))!.stop).toBe(2);
    expect(withStop(Array.from({ length: MAX_STOPS }, () => stop(0.5, 'fill')), stop(0, 'fill'))).toBeNull();
  });

  it('has a stop moved past others, removed or set, but for the last two', () => {
    const [a, b, c] = [stop(0, '#111111'), stop(0.5, '#222222'), stop(1, '#333333')], all = [a, b, c];
    expect(movedStop(all, 0, 0.7)).toEqual({ stops: [b, { ...a, at: 0.7 }, c], stop: 1 });
    expect(movedStop(all, 0, 7)).toEqual({ stops: [b, c, { ...a, at: 1 }].sort((x, y) => x.at - y.at || (x.colour === '#111111' ? -1 : 1)), stop: 1 });
    // Up to another it stays on its side of that, or a hard edge would turn over.
    expect(movedStop(all, 0, 0.5)).toEqual({ stops: [{ ...a, at: 0.5 }, b, c], stop: 0 });
    expect(movedStop(all, 2, 0.5)).toEqual({ stops: [a, b, { ...c, at: 0.5 }], stop: 2 });
    expect([withoutStop(all, 2), withoutStop(all, 0), withoutStop([a, c], 0)]).toEqual([{ stops: [a, b], stop: 1 }, { stops: [b, c], stop: 0 }, null]);
    expect(changedStop(all, 1, { colour: 'fill', alpha: 0 })).toEqual([a, stop(0.5, 'fill', 0), c]);
  });

  it('is drawn with the colours of the drawing, or on a mask by how bright each is', () => {
    const paint = { stroke: '#ff0000', fill: '#ffffff' }, stops = [stop(0, 'stroke'), stop(0.3, '#0000ff', 0.5), stop(1, 'fill')];
    expect(colourStops(stops, paint).map(({ rgb }) => rgb)).toEqual([[255, 0, 0], [0, 0, 255], [255, 255, 255]]);
    expect(colourStops(stops, paint, true).map(({ rgb }) => rgb[1])).toEqual([77, 28, 255]);
    expect(cssOf(stops, paint)).toBe('linear-gradient(to right, #ff0000ff 0%, #0000ff80 30%, #ffffffff 100%)');
    expect(stopsAlong({ stops, reverse: true })).toEqual([stop(0, 'fill'), stop(0.7, '#0000ff', 0.5), stop(1, 'stroke')]);
    expect([nameOfStops(DEFAULT_GRADIENT.stops), nameOfStops(TWO), nameOfStops(GRADIENTS[5].stops)]).toEqual(['Stroke to transparent', 'Dark blue to fill', 'Blue to light blue']);
  });
});

describe('the person\'s gradients', () => {
  beforeEach(() => { localStorage.clear(); });
  afterEach(() => { vi.restoreAllMocks(); });
  const shelf = (isStored = true) => {
    const changed = vi.fn();
    return { changed, own: new GradientShelf(() => isStored, changed) };
  };

  it('are there in the next session, under names of their own', () => {
    const { own, changed } = shelf();
    expect(own.list).toEqual([]);
    expect([own.save(TWO), own.save(TWO), own.save(DEFAULT_GRADIENT.stops)]).toEqual([null, null, null]);
    expect(changed).toHaveBeenCalledTimes(3);
    const { own: next } = shelf();
    expect(next.list.map(({ name }) => name)).toEqual(['Dark blue to fill', 'Dark blue to fill 2', 'Stroke to transparent 2']);
    expect(next.list[0].stops).toEqual(TWO);
    expect(next.remove(next.list[0].id)).toBeNull();
    expect(shelf().own.list).toHaveLength(2);
  });

  it('don\'t lose what another tab has done', () => {
    const { own: here, changed } = shelf(), { own: there } = shelf();
    expect([here.list, there.list]).toEqual([[], []]);
    there.save(TWO);
    // No word of it has come yet.
    here.save(GRADIENTS[3].stops);
    expect(here.list).toHaveLength(2);
    there.reread();
    expect(there.list).toHaveLength(2);
    changed.mockClear();
    here.reread();
    expect(changed).toHaveBeenCalled();
  });

  it('are read as far as they are any, and not more than there can be', () => {
    const good = { id: 'a', name: '  Mine\n too ', stops: TWO };
    localStorage.setItem(GRADIENTS_KEY, JSON.stringify([good, null, { id: 'b', name: 'x', stops: [TWO[0]] }, { ...good, name: 'Again' }, { id: 'c', stops: TWO }]));
    expect(shelf().own.list).toEqual([{ id: 'a', name: 'Again', stops: TWO }, { id: 'c', name: 'Gradient', stops: TWO }]);
    expect(normalizePresets(Array.from({ length: 150 }, (_, i) => ({ ...good, id: `${i}` })))).toHaveLength(MAX_GRADIENTS);
    localStorage.setItem(GRADIENTS_KEY, '{"half a');
    const { own } = shelf();
    expect(own.list).toEqual([]);
    expect(() => own.stored()).toThrow();
    // The next one is kept all the same.
    expect(own.save(TWO)).toBeNull();
    expect(shelf().own.list).toHaveLength(1);
  });

  it('are refused where there are too many, or no room, and then nothing is changed', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { own } = shelf(), many = Array.from({ length: MAX_GRADIENTS }, (_, i): GradientPreset => ({ id: `${i}`, name: `No. ${i}`, stops: TWO }));
    expect(own.add(many)).toBeNull();
    expect(own.save(TWO)).toBe(TOO_MANY_GRADIENTS);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    expect(own.remove('5')).toBe(GRADIENT_NOT_REMOVED);
    const { own: other } = shelf();
    expect(own.list).toHaveLength(MAX_GRADIENTS);
    vi.mocked(Storage.prototype.setItem).mockRestore();
    other.remove('5');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    expect(other.save(TWO)).toBe(GRADIENT_NOT_SAVED);
    expect(other.list).toHaveLength(MAX_GRADIENTS - 1);
  });

  it('are kept for as long as the editor where nothing is to be stored', () => {
    const { own } = shelf(false);
    own.save(TWO);
    expect([own.list.length, own.stored().length, localStorage.getItem(GRADIENTS_KEY)]).toEqual([1, 1, null]);
    own.reread();
    expect(own.list).toHaveLength(1);
  });

  it('come out of a backup where none here has their stops', () => {
    const here: GradientPreset[] = [{ id: 'a', name: 'Dawn', stops: TWO }], other = [stop(0, '#111111'), stop(1, '#222222')];
    const missing = missingGradients([
      { id: 'x', name: 'As mine', stops: [...TWO] }, { id: 'y', name: 'As one of all', stops: GRADIENTS[4].stops }, { id: 'a', name: 'Dawn', stops: other }, { id: 'b', name: 'Twice', stops: other },
    ], here);
    expect(missing).toEqual([{ id: expect.not.stringMatching(/^a$/), name: 'Dawn 2', stops: other }]);
    expect(missingGradients(missing, [...here, ...missing])).toEqual([]);
  });
});
