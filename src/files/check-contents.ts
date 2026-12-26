// What only decoding shows: whether each part of a project, from a file or
// from storage, can be read, and how it is without those that can't.

import { PixelDecodeError, checkImage, decodePicture, imageDataToBlob } from '../utils/canvas-helpers.js';
import { checkMask } from '../utils/mask-codec.js';
import { mapBlobRefs, newBlobRef, noBrushes, withoutUnnamed, type BlobPlace, type ProjectContents, type StoredTimeLapse } from '../utils/project-contents.js';
import { Slices, type SliceOptions } from '../utils/slices.js';
import type { BlobRef } from '../storage/types.js';
import { bytesOf, framesIn } from '../time-lapse/frame.js';
import { DAMAGED, FileProblem, listed, quoted } from './file-problem.js';
import { pictureSize, storedImageSize } from './sniff.js';

/** The largest picture that the stamps' tray takes in. */
export const MAX_STAMP_BYTES = 10 * 1024 * 1024, MAX_STAMP_SIDE = 4096;

/** A part of a project that can't be read. */
export interface DamagedPart {
  kind: 'layer' | 'mask' | 'selection' | 'stamp' | 'brush' | 'time-lapse';
  /** Of the layer whose pixels or mask it is, or of the brush; of a time-lapse how much of it that is, in words. */
  name: string;
  /** The blobs of it that are damaged. */
  refs: ReadonlySet<BlobRef>;
}

const PART_OF: Record<Exclude<BlobPlace['kind'], 'thumbnail' | 'time-lapse'>, DamagedPart['kind']> = {
  image: 'layer', patch: 'layer', mask: 'mask', selection: 'selection', stamp: 'stamp', tip: 'brush', pattern: 'brush',
};

/**
 * Decodes each blob once, one after another and in slices, and keeps nothing
 * of it. The parts that are damaged come back, in the order they have in the
 * drawing; a thumbnail isn't looked at, as the next save makes another, and of
 * a time-lapse only whether there is anything in it (`lostRecording`). A project
 * of which no layer's pixels can be read is a `FileProblem`. Of progress it
 * tells in layers.
 */
export async function checkContents(contents: ProjectContents, options: SliceOptions = {}): Promise<DamagedPart[]> {
  const slices = new Slices(options), { layers } = contents.state;
  const blobs: { ref: BlobRef; place: BlobPlace }[] = [];
  mapBlobRefs(contents, (ref, place) => {
    blobs.push({ ref, place });
    return ref;
  });
  /** What came of each blob for the kind and size it is said to be. */
  const known = new Map<string, boolean>();
  const parts = new Map<string, DamagedPart & { refs: Set<BlobRef> }>();
  let layersDone = 0;
  const tell = (done: number) => {
    if (done > layersDone) slices.progress(layersDone = done, layers.length);
  };
  for (const { ref, place } of blobs) {
    const { kind, at, size } = place;
    if (kind === 'thumbnail' || kind === 'time-lapse') continue;
    const isOfLayer = kind === 'image' || kind === 'patch' || kind === 'mask';
    tell(isOfLayer ? at : layers.length);
    const key = [ref, kind === 'patch' ? 'image' : kind, size?.width, size?.height].join(' ');
    let isSound = known.get(key);
    if (isSound === undefined) known.set(key, isSound = await canBeRead(contents.blobs.get(ref)!, place));
    await slices.pause();
    if (isSound) continue;
    const part = `${PART_OF[kind]} ${at}`, name = isOfLayer ? layers[at].name
      : kind === 'tip' || kind === 'pattern' ? (contents.brushes.presets[0] ?? contents.brushes[`${kind}s`][at]).name : '';
    if (!parts.has(part)) parts.set(part, { kind: PART_OF[kind], name, refs: new Set() });
    parts.get(part)!.refs.add(ref);
  }
  tell(layers.length);
  const recording = contents.timeLapse && await lostRecording(contents.timeLapse, contents.blobs, slices);
  const damaged = [...parts.values(), ...(recording ? [recording] : [])];
  const lost = blobs.filter(({ ref, place }) => place.kind === 'image' && parts.get(`layer ${place.at}`));
  if (lost.length === blobs.filter(({ place }) => place.kind === 'image').length) throw new FileProblem(DAMAGED);
  return damaged;
}

/** What there is to say of a recording: nothing where there is something to watch, as that ends where it is damaged and the viewer says so. */
async function lostRecording({ records, isDamaged }: StoredTimeLapse, blobs: ReadonlyMap<BlobRef, Blob>, slices: Slices): Promise<DamagedPart | null> {
  for (const { blobRef } of records) {
    if (framesIn(await bytesOf(blobs.get(blobRef)!)).frames.length > 0) return isDamaged ? { kind: 'time-lapse', name: 'a part of the time-lapse', refs: new Set() } : null;
    await slices.pause();
  }
  return isDamaged || records.length ? { kind: 'time-lapse', name: 'the time-lapse', refs: new Set(records.map(({ blobRef }) => blobRef)) } : null;
}

/** Whether a blob is what its place says. That it can't be read at all just now, or not by this browser, is an error. */
async function canBeRead(blob: Blob, { kind, size }: BlobPlace): Promise<boolean> {
  try {
    if (kind === 'image' || kind === 'patch') {
      const own = await storedImageSize(blob);
      if (!own || (size && (own.width !== size.width || own.height !== size.height))) return false;
      await checkImage(blob);
    } else if (kind === 'stamp') {
      const own = await pictureSize(blob);
      if (blob.size > MAX_STAMP_BYTES || (own && Math.max(own.width, own.height) > MAX_STAMP_SIDE)) return false;
      const picture = await decodePicture(blob), { width, height } = picture;
      picture.close();
      return Math.max(width, height) <= MAX_STAMP_SIDE;
    } else {
      await checkMask({ id: '', ...size!, bytes: 0, blob });
    }
    return true;
  } catch (error) {
    if (error instanceof PixelDecodeError) return false;
    throw error;
  }
}

/**
 * The same project without the parts that are damaged. A layer stays in its
 * place with its name, flags and mask, blank, so that what is clipped to it
 * doesn't show on the next one below; a mask loses only its damaged blocks,
 * which are then as beyond the page.
 */
export async function withoutParts(contents: ProjectContents, parts: readonly DamagedPart[]): Promise<ProjectContents> {
  const refsOf = (...kinds: DamagedPart['kind'][]) => new Set(parts.filter(({ kind }) => kinds.includes(kind)).flatMap(({ refs }) => [...refs]));
  const pixels = refsOf('layer'), masks = refsOf('mask'), others = refsOf('selection', 'stamp', 'time-lapse');
  const isGone = (refs: Set<BlobRef>, ref: BlobRef | undefined) => ref !== undefined && refs.has(ref);
  // A single pixel does: what a layer's image doesn't reach is see-through.
  const blank = newBlobRef(), blobs = new Map(contents.blobs).set(blank, await imageDataToBlob(new ImageData(1, 1)));
  const { selection, ...state } = contents.state, { on, records = [] } = contents.timeLapse ?? {}, left = records.filter(({ blobRef }) => !isGone(others, blobRef));
  return withoutUnnamed({
    ...contents, blobs,
    state: {
      ...state,
      ...(selection && !isGone(others, selection.blobRef) ? { selection } : {}),
      layers: state.layers.map(layer => {
        const { imageBlobRef, patches, pixelHash, mask, ...rest } = layer;
        const isLost = isGone(pixels, imageBlobRef) || patches?.some(({ blobRef }) => isGone(pixels, blobRef));
        return {
          ...(isLost ? { ...rest, imageBlobRef: blank } : layer),
          ...(mask ? { mask: { ...mask, blocks: mask.blocks.map(block => (block && isGone(masks, block.blobRef) ? null : block)) } } : {}),
        };
      }),
    },
    stamps: contents.stamps.filter(({ blobRef }) => !isGone(others, blobRef)),
    brushes: parts.some(({ kind }) => kind === 'brush') ? noBrushes() : contents.brushes,
    timeLapse: on === false || left.length ? { version: 1, ...(on === false ? { on } : {}), records: left } : null,
  });
}

const namesOf = (parts: readonly DamagedPart[], kind: DamagedPart['kind']) => parts.filter(part => part.kind === kind).map(({ name }) => quoted(name));
const recordingsIn = (parts: readonly DamagedPart[]) => parts.filter(({ kind }) => kind === 'time-lapse').map(({ name }) => name);

/** What a project is, or `will` be, like without its damaged parts, as a sentence: "The layer "Ink" will be empty, what was selected is missing." */
export function whatIsLost(parts: readonly DamagedPart[], tense: 'will' | 'is' = 'will'): string {
  const layers = namesOf(parts, 'layer'), recordings = recordingsIn(parts), others = parts.filter(({ kind }) => kind !== 'layer' && kind !== 'time-lapse');
  const kinds = new Set(others.map(({ kind }) => kind)).size, stamps = namesOf(others, 'stamp').length;
  const said = [
    ...(layers.length ? [`the ${layers.length > 1 ? 'layers' : 'layer'} ${listed(layers)} ${tense === 'will' ? 'will be' : layers.length > 1 ? 'are' : 'is'} empty`] : []),
    ...(others.length ? [`${describeParts(others)} ${kinds > 1 || stamps > 1 ? 'are' : 'is'} missing`] : []),
    ...recordings.map(name => `${name} can't be read`),
  ].join(', ');
  return `${said[0].toUpperCase()}${said.slice(1)}.`;
}

/** Damaged parts as a sentence lists them: 'the layers "Ink" and "Shade", a part of the mask of "Head" and what was selected'. */
export function describeParts(parts: readonly DamagedPart[]): string {
  const of = (kind: DamagedPart['kind']) => namesOf(parts, kind);
  const layers = of('layer'), masks = of('mask'), stamps = of('stamp').length, [brush] = of('brush');
  return listed([
    ...(layers.length ? [`the ${layers.length > 1 ? 'layers' : 'layer'} ${listed(layers)}`] : []),
    ...(masks.length ? [`a part of the ${masks.length > 1 ? 'masks' : 'mask'} of ${listed(masks)}`] : []),
    ...(of('selection').length ? ['what was selected'] : []),
    ...(stamps ? [stamps > 1 ? `${stamps} recent stamps` : 'a recent stamp'] : []),
    ...(brush ? [`the brush ${brush}`] : []),
    ...recordingsIn(parts),
  ]);
}
