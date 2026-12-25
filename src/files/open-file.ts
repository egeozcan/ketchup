// From a file to the parts of a project that can be stored as they are: all of
// it is read and decoded once, and the person asked about what won't be as it
// was, before anything is stored or the open project is left.

import type { SerializedPixelLayer } from '../utils/storage-serialization.js';
import { canvasToBlob, freeCanvas, imageDataToBlob, loadImage, makeLayerCanvas } from '../utils/canvas-helpers.js';
import { MAX_DOCUMENT_SIDE } from '../utils/document-transform.js';
import { HeldBlobs, MAX_NAME_LENGTH, newProjectState, noBrushes, type ProjectContents } from '../utils/project-contents.js';
import { Slices } from '../utils/slices.js';
import { generateUUID } from '../utils/uuid.js';
import { checkContents, whatIsLost, withoutParts } from './check-contents.js';
import { FileProblem, UNREADABLE_PICTURE, pictureTooLarge, veryLarge, withoutFeatures } from './file-problem.js';
import { openKetchupFile, type KetchupBackup } from './ketchup-file.js';
import { pictureSize } from './sniff.js';

/** What the person is asked before a file is opened that won't be all it was, or may be too much. */
export interface FileQuestion {
  sentences: string[];
  /** The button that opens it all the same. */
  goOn: string;
}

export interface ReadingOptions {
  signal?: AbortSignal;
  /** Told what is being done, and how much of all that is done, 0 to 1. */
  onStep?: (what: string, share: number) => void;
  /** Asks; false if the person would rather leave it. */
  ask: (question: FileQuestion) => Promise<boolean>;
}

export interface ReadProject {
  contents: ProjectContents;
  /** The names of brushes that can't be taken into the library. */
  leftOut: string[];
}

/** The project of a Ketchup file, or the backup that it is, of which only the list has been read; null if the person left it at a question. */
export async function readProjectFile(file: Blob, { signal, onStep, ask }: ReadingOptions): Promise<ReadProject | KetchupBackup | null> {
  const found = await openKetchupFile(file, { signal });
  if ('projects' in found) return found;
  const { contents, unknown, leftOut, isLarge } = found;
  const { layers, canvasWidth, canvasHeight } = contents.state;
  if (unknown.length || isLarge) {
    const sentences = [
      ...(unknown.length ? [withoutFeatures(unknown)] : []),
      ...(isLarge ? [veryLarge(layers.filter(layer => layer.imageBlobRef).length, canvasWidth, canvasHeight)] : []),
    ];
    if (!await ask({ sentences, goOn: unknown.length && !isLarge ? 'Open without them' : 'Open anyway' })) return null;
  }
  const damaged = await checkContents(contents, {
    signal, onProgress: (done, total) => onStep?.(`Checking layer ${Math.min(done + 1, total)} of ${total}`, done / total),
  });
  if (damaged.length === 0) return { contents, leftOut };
  if (!await ask({ sentences: [`Part of this file is damaged. ${whatIsLost(damaged)}`], goOn: 'Open anyway' })) return null;
  return { contents: await withoutParts(contents, damaged), leftOut };
}

/** Longest side of the small picture that a project has in lists. */
const THUMBNAIL_SIDE = 256;
/** How many rows of a picture are drawn at a time: a canvas for all of it may be refused beside those of the open drawing. */
const ROWS_AT_ONCE = 512;

/**
 * A project of a picture: a page of its size with one layer, both named after
 * the file. It is refused before it is decoded if its header says that it is
 * larger than a page can be, as a small file can hold one of gigabytes.
 */
export async function readPictureFile(file: File, { signal, onStep }: Omit<ReadingOptions, 'ask'> = {}): Promise<ReadProject> {
  const slices = new Slices({ signal }), name = nameOfFile(file);
  const checkSize = ({ width, height }: { width: number; height: number }) => {
    if (Math.max(width, height) > MAX_DOCUMENT_SIDE) throw new FileProblem(pictureTooLarge(width, height));
  };
  const said = await pictureSize(file);
  if (said) checkSize(said);
  onStep?.('Reading the picture', 0);
  const { image, width, height, close } = await decoded(file);
  const blobs = new HeldBlobs();
  let pixels: ImageData, thumbnail: Blob | null;
  try {
    checkSize({ width, height });
    await slices.pause();
    pixels = new ImageData(width, height);
    const rows = makeLayerCanvas(width, Math.min(height, ROWS_AT_ONCE)), ctx = rows.getContext('2d', { willReadFrequently: true })!;
    try {
      for (let y = 0; y < height; y += rows.height) {
        ctx.clearRect(0, 0, width, rows.height);
        ctx.drawImage(image, 0, -y, width, height);
        pixels.data.set(ctx.getImageData(0, 0, width, Math.min(rows.height, height - y)).data, y * width * 4);
        onStep?.('Reading the picture', Math.min(1, (y + rows.height) / height) / 2);
        await slices.pause();
      }
    } finally {
      freeCanvas(rows);
    }
    thumbnail = await smallPicture(image, width, height);
  } finally {
    close();
  }
  const imageBlobRef = await blobs.put(await imageDataToBlob(pixels));
  signal?.throwIfAborted();
  const layer: SerializedPixelLayer = { id: generateUUID(), name, visible: true, opacity: 1, blendMode: 'normal', alphaLocked: false, imageBlobRef };
  return {
    contents: {
      meta: { name }, state: newProjectState([layer], width, height), stamps: [],
      thumbnailRef: thumbnail && await blobs.put(thumbnail), brushes: noBrushes(), blobs: blobs.blobs,
    },
    leftOut: [],
  };
}

/** What a file is called without its extension. */
export function nameOfFile(file: File): string {
  return file.name.replace(/\.[^.]+$/, '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME_LENGTH) || 'Picture';
}

interface DecodedPicture {
  image: CanvasImageSource;
  width: number;
  height: number;
  close: () => void;
}

async function decoded(file: Blob): Promise<DecodedPicture> {
  try {
    const image = await createImageBitmap(file), { width, height } = image;
    return { image, width, height, close: () => image.close() };
  } catch (cause) {
    // It takes no SVG, for one, and maybe not every kind that a page can show.
    const image = await loadImage(file).catch(() => null);
    if (!image?.naturalWidth || !image.naturalHeight) throw Object.assign(new FileProblem(UNREADABLE_PICTURE), { cause });
    return { image, width: image.naturalWidth, height: image.naturalHeight, close: () => {} };
  }
}

/** On white, as a list shows it; null where there can't be one, as it can be done without. */
async function smallPicture(image: CanvasImageSource, width: number, height: number): Promise<Blob | null> {
  const scale = Math.min(1, THUMBNAIL_SIDE / Math.max(width, height));
  try {
    const canvas = makeLayerCanvas(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await canvasToBlob(canvas).finally(() => freeCanvas(canvas));
  } catch (err) {
    console.warn('Could not make a small picture:', err);
    return null;
  }
}
