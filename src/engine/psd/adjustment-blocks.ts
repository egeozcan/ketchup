// Ketchup's adjustments as the blocks that a PSD has for them, in the form in
// which Photoshop writes them. The way back is in `adjustments.ts`.

import {
  ADJUSTMENTS, PSD_ONLY, PSD_TYPE, type Adjustment, type BrightnessContrast, type ColorBalance, type Curves, type Hsl, type HueSaturation, type Levels, type Settings,
} from '../adjustments.js';
import { ByteWriter } from '../adobe/writer.js';
import { brightnessAsLevels, nameOfBrightness } from './adjustments.js';

/** A block by its key. */
export type Block = readonly [key: string, bytes: Uint8Array];

/** The blocks that make a layer this adjustment; null for one that this build doesn't know. */
export function adjustmentBlocks({ type, settings }: Adjustment): Block[] | null {
  const kind = ADJUSTMENTS.get(type);
  if (kind) return WRITERS[type](kind.normalize(settings));
  const key = type.startsWith(PSD_TYPE) ? type.slice(PSD_TYPE.length) : '', bytes = PSD_ONLY.has(key) ? fromBase64(settings.block) : null;
  return bytes && [[key, bytes]];
}

function fromBase64(text: unknown): Uint8Array | null {
  try {
    return typeof text === 'string' ? Uint8Array.from(atob(text), char => char.charCodeAt(0)) : null;
  } catch {
    return null;
  }
}

function written(write: (w: ByteWriter) => void): Uint8Array {
  const w = new ByteWriter();
  write(w);
  w.pad(4);
  return w.done();
}

const CHANNELS = ['rgb', 'red', 'green', 'blue'] as const;

const WRITERS: Readonly<Record<string, (settings: Settings) => Block[]>> = {
  'brightness-contrast': settings => {
    const { brightness, contrast } = settings as BrightnessContrast;
    return [['levl', levels(brightnessAsLevels(brightness, contrast))], ['CgEd', preset(nameOfBrightness(brightness, contrast))]];
  },
  levels: settings => [['levl', levels(settings as Levels)]],
  curves: settings => [['curv', curves(settings as Curves)]],
  'hue-saturation': settings => [['hue2', hue(settings as HueSaturation)]],
  'color-balance': settings => [['blnc', balance(settings as ColorBalance)]],
  invert: () => [['nvrt', new Uint8Array(0)]],
};

/** How many channels Photoshop has levels for, whatever the file: first in the form of old, then more of them. */
const OLDER_LEVELS = 29, ALL_LEVELS = 62;

const levels = (settings: Levels) => written(w => {
  const range = (channel: number) => {
    const { black, white, outBlack, outWhite, gamma } = settings[CHANNELS[channel]] ?? { black: 0, white: 255, outBlack: 0, outWhite: 255, gamma: 1 };
    w.u16(black, white, outBlack, outWhite, Math.round(gamma * 100));
  };
  w.u16(2);
  for (let channel = 0; channel < OLDER_LEVELS; channel++) range(channel);
  w.text('Lvls');
  w.u16(3, ALL_LEVELS);
  for (let channel = OLDER_LEVELS; channel < ALL_LEVELS; channel++) range(channel);
});

const curves = (settings: Curves) => written(w => {
  const isStraight = (channel: number) => JSON.stringify(settings[CHANNELS[channel]]) === '[[0,0],[255,255]]';
  const changed = [0, 1, 2, 3].filter(channel => channel === 0 || !isStraight(channel));
  const points = (channel: number) => {
    const curve = settings[CHANNELS[channel]];
    w.u16(curve.length);
    for (const [input, output] of curve) w.u16(output, input);
  };
  // Twice: by the bits of a number which there are, and again each with its own.
  w.u8(0);
  w.u16(1);
  w.u32(changed.reduce((bits, channel) => bits | 1 << channel, 0));
  changed.forEach(points);
  w.text('Crv ');
  w.u16(4);
  w.u32(changed.length);
  for (const channel of changed) {
    w.u16(channel);
    points(channel);
  }
});

const hue = ({ colorize, tint, ...all }: HueSaturation) => written(w => {
  const triple = ({ hue, saturation, lightness }: Hsl) => w.i16(hue, saturation, lightness);
  w.u16(2);
  w.u8(colorize ? 1 : 0, 0);
  // Its slider goes round from 0 to 360, ours from the middle.
  triple({ ...tint, hue: (tint.hue + 360) % 360 });
  triple(all);
  // Reds, yellows and so on, for which nothing is set: where each begins and ends, in degrees.
  for (let middle = 0; middle < 360; middle += 60) {
    w.i16(...[-45, -15, 15, 45].map(by => (middle + by + 360) % 360), 0, 0, 0);
  }
});

const balance = ({ shadows, midtones, highlights, keepBrightness }: ColorBalance) => written(w => {
  w.i16(...shadows, ...midtones, ...highlights);
  w.u8(keepBrightness ? 1 : 0);
});

/** What a panel of Photoshop's remembers of the settings: that they came of a preset, and its name. */
const preset = (name: string) => written(w => {
  const key = (text: string, type: string) => {
    w.u32(text.length === 4 ? 0 : text.length);
    w.text(text);
    w.text(type);
  };
  w.u32(16);
  w.unicode('\0');
  key('null', '');
  w.u32(3);
  key('Vrsn', 'long');
  w.i32(1);
  key('presetKind', 'long');
  w.i32(1);
  key('presetFileName', 'TEXT');
  w.unicode(`${name}\0`);
});
