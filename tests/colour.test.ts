import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  colourName, fillRing, fillSquare, greyName, hexOf, hsvOfRgb, hueName, parseHex, rgbOf, rgbOfHsv, ringAt, squareAt, type Rgb,
} from '../src/utils/colour.ts';
import { COLOUR_SETTINGS_KEY, loadColourSettings, MAX_RECENT, NO_COLOUR_SETTINGS, storeColourSettings, withPainted } from '../src/utils/colour-settings.ts';

describe('hue, saturation and brightness', () => {
  it('give every one of the 16 777 216 colours back', () => {
    let wrong = 0;
    for (let n = 0; n < 1 << 24; n++) {
      const rgb: Rgb = [n >> 16, (n >> 8) & 255, n & 255], [r, g, b] = rgbOfHsv(hsvOfRgb(rgb));
      if (r !== rgb[0] || g !== rgb[1] || b !== rgb[2]) wrong++;
    }
    expect(wrong).toBe(0);
  }, 60_000);

  it('are what everybody calls them', () => {
    const of = (hex: string) => { const { h, s, v } = hsvOfRgb(rgbOf(hex)); return [h, s, v].map(n => Math.round(n * 100) / 100); };
    expect(['#ff0000', '#ffff00', '#00ff00', '#00ffff', '#0000ff', '#ff00ff'].map(hex => of(hex)[0])).toEqual([0, 60, 120, 180, 240, 300]);
    expect([of('#804040'), of('#cccccc'), of('#ff0001')]).toEqual([[0, 0.5, 0.5], [0, 0, 0.8], [359.76, 1, 1]]);
  });

  it('keep of the colour before what a grey and black haven\'t got', () => {
    const like = { h: 210.5, s: 0.75, v: 0.3 };
    expect(hsvOfRgb([0, 0, 0], like)).toEqual({ h: 210.5, s: 0.75, v: 0 });
    expect(hsvOfRgb([51, 51, 51], like)).toEqual({ h: 210.5, s: 0, v: 0.2 });
    expect(hsvOfRgb([255, 0, 0], like)).toEqual({ h: 0, s: 1, v: 1 });
  });
});

describe('the square and the ring', () => {
  const at = (data: Uint8ClampedArray, i: number) => hexOf(data[i], data[i + 1], data[i + 2]);

  // 144 CSS pixels at 1, 1.25, 1.5 and 2 device pixels to each.
  it.each([144, 180, 216, 288])('the square of %i pixels shows on each what is picked there, with the ends in its corners', n => {
    const data = new Uint8ClampedArray(n * n * 4);
    for (const h of [0, 17.3, 60, 211.9, 359.99]) {
      fillSquare(data, n, h);
      let wrong = 0;
      for (let y = 0; y < n; y++) {
        for (let x = 0; x < n; x++) if (at(data, (y * n + x) * 4) !== hexOf(...rgbOfHsv({ h, ...squareAt(x, y, n) }))) wrong++;
      }
      expect(wrong).toBe(0);
      expect([at(data, 0), at(data, (n - 1) * 4), at(data, (n - 1) * n * 4), at(data, (n * n - 1) * 4)])
        .toEqual(['#ffffff', hexOf(...rgbOfHsv({ h, s: 1, v: 1 })), '#000000', '#000000']);
    }
    // A drag past its edges is at the end there.
    expect([squareAt(-40, -3, n), squareAt(n + 200, n, n)]).toEqual([{ s: 0, v: 1 }, { s: 1, v: 0 }]);
  });

  it.each([264, 330, 396, 528])('the ring of %i pixels shows the hue picked there at its fullest', n => {
    const data = new Uint8ClampedArray(n * n * 4), outer = n / 2 - 0.5, inner = n * 106 / 264;
    fillRing(data, n, inner, outer);
    let wrong = 0, seen = 0;
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const i = (y * n + x) * 4, r = Math.hypot(x + 0.5 - n / 2, y + 0.5 - n / 2);
        if (r > inner + 0.5 && r < outer - 0.5 ? data[i + 3] !== 255 : (r < inner - 0.5 || r > outer + 0.5) && data[i + 3] !== 0) wrong++;
        if (data[i + 3] === 0) continue;
        seen++;
        if (at(data, i) !== hexOf(...rgbOfHsv({ h: ringAt(x, y, n), s: 1, v: 1 }))) wrong++;
      }
    }
    expect([wrong, seen > 0]).toEqual([0, true]);
  });

  it('the hues go clockwise from red at the top', () => {
    const n = 201, middle = 100;
    expect([ringAt(middle, 0, n), ringAt(200, middle, n), ringAt(middle, 200, n), ringAt(0, middle, n)]).toEqual([0, 90, 180, 270]);
  });
});

describe('colours as text', () => {
  it('are three or six digits, with # or without', () => {
    expect(['#12ab34', '12AB34', ' #FfF ', 'a1b'].map(parseHex)).toEqual(['#12ab34', '#12ab34', '#ffffff', '#aa11bb']);
    expect(['', '#', '#12', '#1234', '12ab3', '#12ab345', '#12ab3g', 'red', '# 12ab34'].map(parseHex)).toEqual(Array(9).fill(null));
  });

  it('have names', () => {
    expect(['#000000', '#ffffff', '#808080', '#333333', '#eeeeee'].map(colourName)).toEqual(['Black', 'White', 'Grey', 'Dark grey', 'Light grey']);
    expect(['#ff0000', '#99ccff', '#000080', '#996633', '#cc33cc'].map(colourName)).toEqual(['Red', 'Light blue', 'Dark blue', 'Brown', 'Pink']);
    expect([greyName('#000000'), greyName('#010101'), greyName('#ffffff'), greyName('#000001')]).toEqual(['Black', 'Grey', 'White', null]);
    expect([hueName(0), hueName(210), hueName(360)]).toEqual(['red', 'blue', 'red']);
  });
});

describe('what the browser remembers of them', () => {
  beforeEach(() => localStorage.clear());

  it('are the last twelve painted with, newest first and each once', () => {
    const colours = Array.from({ length: 14 }, (_, i) => hexOf(i, 0, 0));
    let recent: readonly string[] = [];
    for (const hex of colours) recent = withPainted(recent, [hex]);
    expect(recent).toEqual(colours.slice(2).reverse());
    expect(withPainted(recent, [colours[5]])).toEqual([colours[5], ...recent.filter(hex => hex !== colours[5])]);
    // A shape has two.
    expect(withPainted(['#010000'], ['#020000', '#030000'])).toEqual(['#020000', '#030000', '#010000']);
    expect(withPainted(recent, [recent[0]])).toBe(recent);
    expect(MAX_RECENT).toBe(12);
  });

  it('are there again, but for what is damaged', () => {
    expect(loadColourSettings()).toEqual(NO_COLOUR_SETTINGS);
    storeColourSettings({ recent: ['#12ab34', '#000000'], numbers: true });
    expect(loadColourSettings()).toEqual({ recent: ['#12ab34', '#000000'], numbers: true });
    localStorage.setItem(COLOUR_SETTINGS_KEY, JSON.stringify({ recent: ['#12AB34', 7, null, 'url(x)', '#12ab34', '#fff'], numbers: 'yes' }));
    expect(loadColourSettings()).toEqual({ recent: ['#12ab34', '#ffffff'], numbers: false });
    for (const damaged of ['{', 'null', '3', '[]', '{"recent":{}}']) {
      localStorage.setItem(COLOUR_SETTINGS_KEY, damaged);
      expect(loadColourSettings()).toEqual(NO_COLOUR_SETTINGS);
    }
  });

  it('do without a browser that stores anything', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(loadColourSettings()).toEqual(NO_COLOUR_SETTINGS);
    expect(() => storeColourSettings(NO_COLOUR_SETTINGS)).not.toThrow();
    vi.restoreAllMocks();
  });
});
