// The effects of a layer (shadows, glows, strokes...), which Ketchup lacks: here
// they are only named.

import { getBool, readDescriptorBody, type DescObject, type DescValue } from '../adobe/descriptor.js';
import { AdobeParseError } from '../adobe/errors.js';
import { ByteReader } from '../adobe/reader.js';
import type { PsdRecord } from './read.js';

/** By their keys, with those of newer versions where there may be several of a kind, in the order of Photoshop's menu. */
const EFFECTS: readonly (readonly [name: string, ...keys: string[]])[] = [
  ['bevel', 'ebbl', 'bevl'], ['stroke', 'FrFX', 'frameFXMulti'], ['inner shadow', 'IrSh', 'innerShadowMulti', 'isdw'], ['inner glow', 'IrGl', 'iglw'],
  ['satin', 'ChFX'], ['colour overlay', 'SoFi', 'solidFillMulti', 'sofi'], ['gradient overlay', 'GrFl', 'gradientFillMulti'],
  ['pattern overlay', 'patternFill'], ['outer glow', 'OrGl', 'oglw'], ['drop shadow', 'DrSh', 'dropShadowMulti', 'dsdw'],
];

const isObject = (value: DescValue | undefined): value is DescObject => (
  typeof value === 'object' && !Array.isArray(value) && !(value instanceof Uint8Array) && value.kind === 'object');

/** The keys of the effects in a block that are on. */
function inDescriptor(bytes: Uint8Array): string[] {
  const r = new ByteReader(bytes);
  r.skip(8);
  const effects = readDescriptorBody(r, 0, { nodes: 0 });
  // One switch turns off all of them.
  if (getBool(effects, 'masterFXSwitch') === false) return [];
  return [...effects.items].filter(([, value]) => (Array.isArray(value) ? value : [value]).some(one => isObject(one) && getBool(one, 'enab'))).map(([key]) => key);
}

/** How far into the data of each kind, as older versions wrote it, stands whether it is on. */
const SWITCHES: Readonly<Record<string, number>> = { dsdw: 38, isdw: 38, oglw: 30, iglw: 30, bevl: 57, sofi: 23 };

function inOlderBlock(bytes: Uint8Array): string[] {
  const r = new ByteReader(bytes), on: string[] = [];
  r.skip(2);
  for (let i = r.u16(); i > 0 && r.remaining >= 12; i--) {
    r.skip(4);
    const key = r.fourCC(), data = r.slice(r.u32());
    if (key === 'cmnS') {
      data.skip(4);
      if (data.u8() === 0) return [];
    } else if (SWITCHES[key] !== undefined) {
      data.skip(SWITCHES[key]);
      if (data.u8() !== 0) on.push(key);
    }
  }
  return on;
}

/** What a layer's effects are called that show: "drop shadow and stroke", or nothing. Some may be unread, since a block is damaged or too large. */
export function effectsOf(blocks: PsdRecord['blocks']): { names: string; areUnread: boolean } {
  const newer = ['lfx2', 'lmfx', 'lfxs'].filter(key => blocks.has(key)), on = new Set<string>();
  let areUnread = false;
  for (const key of newer.length ? newer : ['lrFX']) {
    const bytes = blocks.get(key);
    try {
      if (bytes) for (const effect of newer.length ? inDescriptor(bytes) : inOlderBlock(bytes)) on.add(effect);
      else areUnread ||= bytes === null;
    } catch (err) {
      if (!(err instanceof AdobeParseError)) throw err;
      areUnread = true;
    }
  }
  const names = EFFECTS.filter(([, ...keys]) => keys.some(key => on.has(key))).map(([name]) => name);
  return { names: names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names.join(''), areUnread };
}
