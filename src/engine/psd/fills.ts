// What a shape or a fill layer is filled with, and the colours that Photoshop
// writes in settings.

import { fromInks, fromLab, type Rgb } from '../adobe/colours.js';
import { getBool, getNumber, getObject, readDescriptorBody, type DescObject } from '../adobe/descriptor.js';
import { AdobeParseError } from '../adobe/errors.js';
import { ByteReader } from '../adobe/reader.js';
import { levelOf, type FileColours } from './colour.js';
import type { PsdRecord } from './read.js';

export interface Fill {
  what: 'colour' | 'gradient' | 'pattern';
  /** The plain colour, if it is one and it can be read. */
  colour: Rgb | null;
  isFilled: boolean;
  isStroked: boolean;
}

const KINDS: Readonly<Record<string, Fill['what']>> = { SoCo: 'colour', GdFl: 'gradient', PtFl: 'pattern' };

/** The settings in a block: behind its version, or two of them, or whatever else `before` says. */
export function settingsOf(block: Uint8Array | null | undefined, before = 4): DescObject | undefined {
  if (!block) return undefined;
  try {
    const r = new ByteReader(block);
    r.skip(before);
    return readDescriptorBody(r, 0, { nodes: 0 });
  } catch (err) {
    if (err instanceof AdobeParseError) return undefined;
    throw err;
  }
}

/** The fill of a shape or a fill layer; null for a layer of another kind. */
export function fillOf(blocks: PsdRecord['blocks'], colours: FileColours): Fill | null {
  let key = Object.keys(KINDS).find(key => blocks.has(key)), settings = key && settingsOf(blocks.get(key));
  if (!key && blocks.has('vscg')) {
    // Of what newer versions stroke there is only this one, which says first which of them it is.
    const block = blocks.get('vscg');
    key = block && block.length >= 4 ? new ByteReader(block).fourCC() : '';
    settings = settingsOf(block, 8);
  }
  if (key === undefined) return null;
  const what = KINDS[key] ?? 'pattern', stroke = settingsOf(blocks.get('vstk')), colour = getObject(settings || undefined, 'Clr ');
  return {
    what, colour: what === 'colour' && colour ? colourIn(colour, colours) : null,
    isFilled: getBool(stroke, 'fillEnabled') ?? true, isStroked: getBool(stroke, 'strokeEnabled') ?? false,
  };
}

/** The colour of an artboard, or null if it has none. */
export function artboardColour(settings: DescObject | undefined, colours: FileColours): Rgb | null {
  const kind = getNumber(settings, 'artboardBackgroundType') ?? 1, colour = getObject(settings, 'Clr ');
  return kind === 1 ? [255, 255, 255] : kind === 2 ? [0, 0, 0] : kind === 4 && colour ? colourIn(colour, colours) : null;
}

/** A colour as the app has it, where it is of a kind that is made of numbers. */
function colourIn(colour: DescObject, colours: FileColours): Rgb | null {
  const numbers = (keys: string[], most: number) => {
    const found = keys.map(key => getNumber(colour, key));
    return found.every(v => v !== undefined) ? found.map(v => v / most) : null;
  };
  // What is of the file's own kind of colours goes the way its pixels go.
  const own = ([r, g, b]: number[]) => colours.colour(colours.space === 'grey' ? [0.3 * r + 0.59 * g + 0.11 * b] : [r, g, b]);
  switch (colour.classId) {
    case 'RGBC': {
      const rgb = numbers(['Rd  ', 'Grn ', 'Bl  '], 255) ?? numbers(['redFloat', 'greenFloat', 'blueFloat'], 1);
      return rgb && own(rgb);
    }
    case 'HSBC': {
      const hue = getNumber(colour, 'H   '), rest = numbers(['Strt', 'Brgh'], 100);
      return hue === undefined || !rest ? null : own([5, 3, 1].map(from => {
        const k = (from + hue / 60) % 6;
        return rest[1] * (1 - rest[0] * Math.max(0, Math.min(k, 4 - k, 1)));
      }));
    }
    case 'Grsc': {
      const ink = numbers(['Gry '], 100);
      return ink && own(Array(3).fill(1 - ink[0]));
    }
    case 'CMYC': {
      const inks = numbers(['Cyn ', 'Mgnt', 'Ylw ', 'Blck'], 100);
      return inks && fromInks(inks[0], inks[1], inks[2], inks[3]).map(levelOf) as Rgb;
    }
    case 'LbCl': {
      const lab = numbers(['Lmnc', 'A   ', 'B   '], 1);
      return lab && fromLab(lab[0], lab[1], lab[2]).map(levelOf) as Rgb;
    }
    default: return null;
  }
}
