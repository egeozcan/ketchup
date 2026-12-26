// Reads PSD and PSB files into projects: first only what is in one and what
// becomes of it here, in a moment, then its picture or its layers. (How a PSD
// is written is in `write.ts`.)

import { FileProblem, LAYERS_DAMAGED, NOTHING_IN_PSD, incomplete, noSuchColour, tooManyLayers } from '../../files/file-problem.js';
import { MAX_LAYERS } from '../../files/normalize-state.js';
import type { SerializedLayer } from '../../storage/types.js';
import { imageDataToBlob, smallPicture } from '../../utils/canvas-helpers.js';
import { HeldBlobs, newProjectState, noBrushes, type ProjectContents } from '../../utils/project-contents.js';
import { Slices, type SliceOptions } from '../../utils/slices.js';
import type { SerializedPixelLayer } from '../../utils/storage-serialization.js';
import { generateUUID } from '../../utils/uuid.js';
import { getBool } from '../adobe/descriptor.js';
import { ByteReader } from '../adobe/reader.js';
import { FileColours } from './colour.js';
import { isSamePicture, onWhite } from './compare.js';
import { settingsOf } from './fills.js';
import { LayerPlanner, newLayer } from './layers.js';
import { MadeLayers, listOf, type ListedLayer } from './make.js';
import { Notes, type PsdNotes } from './notes.js';
import { Grid, Page } from './page.js';
import { OwnPicture, extraChannels, hasPicture, type ExtraChannels } from './picture.js';
import { RESOURCE, readStructure, type PsdHeader, type PsdStructure } from './read.js';
import { canvasesOf, leastForSides, roomForMasks, scalesFor, type Scales } from './scale.js';

export type { PsdNotes } from './notes.js';
export { psdNotes } from './outgoing.js';
export { writePsd, type PsdDrawing } from './write.js';

export interface PsdResult {
  /** The project, named as `readPsd` was told. */
  contents: ProjectContents;
  /** What it looks like on white, as large as `PsdPlan.saved`; null where not even the memory for that could be had. */
  picture: ImageData | null;
  /** Whether that is what the file's own picture shows; null where there is nothing to compare. */
  matches: boolean | null;
  /** It isn't, and nothing in the notes says why. */
  isUnexplained: boolean;
  /** All there is to say, now with what only the pixels tell. */
  notes: PsdNotes;
  /** It is as large as the file at 1/scale: smaller than was asked for if it took more than there is room for. */
  scale: number;
}

/** What is in a file, and what of it can be opened. */
export interface PsdPlan {
  /** The page in the file. */
  readonly width: number;
  readonly height: number;
  /** How many layers it would have here, groups and adjustments among them; 0 where it can only be opened as one picture. */
  readonly layerCount: number;
  /** Why that is so of a file that has layers: a sentence without its full stop. */
  readonly whyFlat: string | null;
  /** Whether it can be opened as one picture, for which it has to have one of its own. */
  readonly hasPicture: boolean;
  /** It ends too early. */
  readonly isCut: boolean;
  /** What it opens at, with its layers if it has any: 1/scale. */
  readonly scale: number;
  /** The same if this device had room for as much as any project may take. `layers` can be asked for it, but may still give less. */
  readonly leastScale: number;
  /** As one picture, and that if this device had the room. */
  readonly flatScale: number;
  readonly leastFlatScale: number;
  /** What is lost with its layers, and what as one picture. */
  readonly notes: PsdNotes;
  readonly flatNotes: PsdNotes;
  /** By what is known already the person has to be asked: something looks different or becomes pixels, its layers can't be opened, or it has to be smaller. */
  readonly certain: boolean;
  sizeAt(scale: number): { width: number; height: number };
  /** The file's own picture on white, at most 640 pixels a side; null if it has none or that is damaged. */
  saved(options?: Pick<SliceOptions, 'signal'>): Promise<ImageData | null>;
  /** The project with its layers, if it has any. Told how many of them are done. */
  layers(options?: SliceOptions & { scale?: number }): Promise<PsdResult>;
  /** The project with its picture as the only layer, if it has one. Told how many of its rows are done. */
  flat(options?: SliceOptions & { scale?: number }): Promise<PsdResult>;
}

/** Reads what is in a PSD, but none of its pixels. Fails with a `FileProblem` where nothing of it can be opened. */
export async function readPsd(file: Blob, { name = 'Picture', signal }: { name?: string; signal?: AbortSignal } = {}): Promise<PsdPlan> {
  const slices = new Slices({ signal }), structure = await readStructure(file, slices), { header } = structure;
  if (header.mode === 'lab') throw new FileProblem(noSuchColour('Lab colour'));
  if (header.mode === 'multichannel') throw new FileProblem(noSuchColour('multichannel colour'));
  const colours = new FileColours(structure), extra = extraChannels(structure, colours), flatNotes = new Notes();
  addDocumentNotes(flatNotes, structure, colours, extra);
  const { list, notes, whyFlat } = await layersIn(structure, colours, flatNotes, slices), hasOwn = hasPicture(structure);
  // What was written with layers says so if its picture is none; without them it is all there is.
  const hasSaved = hasOwn || (!list.length && !whyFlat && structure.picture.length > 2);
  if (!list.length && !hasSaved) throw new FileProblem(structure.isCut ? incomplete(null) : whyFlat ? `${whyFlat}.` : NOTHING_IN_PSD);
  const scales = await scalesFor(list, header, slices);
  return new Plan(name, structure, colours, list, whyFlat, notes, flatNotes, scales, hasSaved ? new OwnPicture(structure, colours, extra.hasAlpha) : null);
}

/** What there is to say of the file itself, however it is opened. */
function addDocumentNotes(notes: Notes, { header, isCut, resources }: PsdStructure, colours: FileColours, { spots, hasSelections }: ExtraChannels) {
  const { profile, isLinear, space } = colours, has = (id: number) => resources.has(id), of = (id: number) => resources.get(id);
  const add = (name: string) => notes.add('document', { name, isHidden: false });
  if (isCut) notes.add('cut');
  if (space === 'print') notes.add('print');
  if (isLinear) notes.add('linear');
  if (header.depth === 16) notes.add('depth');
  if (typeof profile === 'object') {
    if (profile.kind === 'unread') notes.add('profile', null, profile.name);
    // Soft edges of 32 bits differ anyway, and that has been said.
    else if (!isLinear) notes.add('converted', null, profile.name);
  }
  for (const name of spots) notes.add('spots', { name, isHidden: false });
  const guides = of(RESOURCE.guides), resolution = of(RESOURCE.resolution);
  // The number of guides is behind the grid's.
  if (guides && guides.length >= 16 && new ByteReader(guides, 12, 16).u32() > 0) add('guides');
  if (has(RESOURCE.workingPath) || [...resources.keys()].some(id => id >= RESOURCE.firstPath && id <= RESOURCE.lastPath)) add('paths');
  if (hasSelections) add('saved selections');
  if (has(RESOURCE.layerComps)) add('layer comps');
  if (getBool(settingsOf(of(RESOURCE.timeline)), 'hasMotion')) add('animations');
  const ppi = resolution && resolution.length >= 4 ? Math.round(new ByteReader(resolution, 0, 4).u32() / 65536 * 100) / 100 : 0;
  if (ppi > 0 && ppi !== 72) notes.add('resolution', null, String(ppi));
}

/** What the layers become, with what is said of them besides; none if they can't be opened. */
async function layersIn(
  structure: PsdStructure, colours: FileColours, flatNotes: Notes, slices: Slices,
): Promise<{ list: ListedLayer[]; notes: Notes; whyFlat: string | null }> {
  const { header, records, hasLostLayers } = structure, notes = flatNotes.copy(), without = (whyFlat: string) => ({ list: [], notes: flatNotes, whyFlat });
  if (hasLostLayers) return without(LAYERS_DAMAGED);
  const layers = await new LayerPlanner(colours, new Page(header.width, header.height, leastForSides(header)), notes, slices).plan(records);
  let list = listOf(layers);
  if (records.some(({ blocks }) => blocks.get('lclr')?.some(byte => byte > 0))) notes.add('document', { name: 'colour labels', isHidden: false });
  // There is always one to paint on, even where the file has only groups and adjustments.
  if (list.length && !canvasesOf(list)) list = listOf([newLayer({ noted: { name: 'Layer 1', isHidden: false } }), ...layers]);
  return list.length > MAX_LAYERS ? without(tooManyLayers(list.length, MAX_LAYERS)) : { list, notes, whyFlat: null };
}

/** Sides of the pictures that are compared and shown, and the bytes that those of all layers together may take. */
const PICTURE_SIDE = 640, PICTURE_BYTES = 64 * 1024 * 1024;

function gridFor({ width, height }: PsdHeader, layers: number): Grid {
  const share = Math.min(1, PICTURE_SIDE / Math.max(width, height), Math.sqrt(PICTURE_BYTES / 4 / Math.max(1, layers) / width / height));
  return new Grid(new Page(width, height, 1), Math.max(1, Math.round(width * share)), Math.max(1, Math.round(height * share)));
}

class Plan implements PsdPlan {
  readonly width: number;
  readonly height: number;
  readonly layerCount: number;
  readonly hasPicture: boolean;
  readonly isCut: boolean;
  readonly scale: number;
  readonly leastScale: number;
  readonly flatScale: number;
  readonly leastFlatScale: number;
  readonly notes: PsdNotes;
  readonly flatNotes: PsdNotes;
  readonly certain: boolean;
  private _grid: Grid;
  private _saved: Promise<ImageData | null> | null = null;

  constructor(
    private _name: string, private _structure: PsdStructure, private _colours: FileColours, private _list: readonly ListedLayer[],
    readonly whyFlat: string | null, private _notes: Notes, private _flatNotes: Notes, { layered, least, flat, leastFlat }: Scales, private _own: OwnPicture | null,
  ) {
    const { header } = _structure, hasLayers = _list.length > 0;
    this.width = header.width;
    this.height = header.height;
    this.layerCount = _list.length;
    this.hasPicture = _own !== null;
    this.isCut = _structure.isCut;
    this.scale = hasLayers ? layered : flat;
    this.leastScale = hasLayers ? least : leastFlat;
    this.flatScale = flat;
    this.leastFlatScale = leastFlat;
    this.notes = _notes.sentences();
    this.flatNotes = _flatNotes.sentences();
    // As its picture a file without layers is all it was, whatever is said of that.
    this.certain = this.scale > 1 || whyFlat !== null || (hasLayers && this.notes.looks.length + this.notes.becomes.length > 0);
    this._grid = gridFor(header, _list.length);
  }

  private _page(scale: number): Page {
    return new Page(this.width, this.height, scale);
  }

  sizeAt(scale: number): { width: number; height: number } {
    const { width, height } = this._page(scale);
    return { width, height };
  }

  async saved({ signal }: Pick<SliceOptions, 'signal'> = {}): Promise<ImageData | null> {
    if (!this._own) return null;
    const found = this._saved ??= this._own.saved(this._page(1), this._grid, new Slices({ signal })).then(image => image && onWhite(image));
    try {
      return await found;
    } catch (err) {
      // What was called off can be asked for again.
      if (this._saved === found) this._saved = null;
      throw err;
    }
  }

  async layers({ signal, onProgress, scale: asked }: SliceOptions & { scale?: number } = {}): Promise<PsdResult> {
    const { _list: list } = this, slices = new Slices({ signal, onProgress });
    if (!list.length) throw new Error('This file has no layers that can be opened.');
    for (let scale = Math.max(asked ?? this.scale, this.leastScale); ; scale++) {
      const page = this._page(scale), notes = this._notes.copy(), made = new MadeLayers(this._structure, this._colours, page, this._grid, notes);
      // At the size that was asked for it may take all that any project may.
      const room = roomForMasks(canvasesOf(list), page, asked !== undefined);
      if (room < 0 || !await made.make(list, room, slices)) continue;
      const picture = await this._lookAt(made, notes, slices), saved = await this.saved({ signal });
      const matches = picture && saved && isSamePicture(picture, saved), isUnsaid = matches === false && !notes.explain, said = notes.sentences(isUnsaid);
      return {
        contents: await this._contents(made.records, made.blobs, page, picture, signal), picture, matches,
        isUnexplained: isUnsaid && said.looks.length === notes.sentences().looks.length, notes: said, scale,
      };
    }
  }

  /**
   * What the layers look like, and in the notes what only that tells. The
   * large drawing that is still open may leave a page no room for even the
   * few small canvases it takes. The layers can be had all the same, since
   * that one is let go of first, so then it is done without.
   */
  private async _lookAt(made: MadeLayers, notes: Notes, slices: Slices): Promise<ImageData | null> {
    try {
      const picture = onWhite(await made.picture(slices));
      for (const { layer: { id, noted, wasCut } } of this._list) if (wasCut && await made.paintsOnNothing(id, slices)) notes.add('uncut', noted);
      return picture;
    } catch (err) {
      if (!(err instanceof RangeError)) throw err;
      console.warn('Could not make a picture of the layers:', err);
      return null;
    }
  }

  async flat({ signal, onProgress, scale: asked = this.flatScale }: SliceOptions & { scale?: number } = {}): Promise<PsdResult> {
    if (!this._own) throw new Error('This file has no picture of its own.');
    const scale = Math.max(asked, this.leastFlatScale), page = this._page(scale), notes = this._flatNotes.copy(), blobs = new HeldBlobs();
    const { image, small, isWhole, isCut } = await this._own.flat(page, this._grid, new Slices({ signal, onProgress }));
    if (!isWhole) notes.add(isCut ? 'cut' : 'pictureDamaged');
    const record: SerializedPixelLayer = {
      id: generateUUID(), name: this._name, visible: true, opacity: 1, blendMode: 'normal', alphaLocked: false,
      imageBlobRef: await blobs.put(await imageDataToBlob(image, { quickly: true })),
    };
    const picture = onWhite(small);
    return { contents: await this._contents([record], blobs, page, picture, signal), picture, matches: null, isUnexplained: false, notes: notes.sentences(), scale };
  }

  private async _contents(layers: SerializedLayer[], blobs: HeldBlobs, { width, height }: Page, picture: ImageData | null, signal?: AbortSignal): Promise<ProjectContents> {
    const thumbnail = picture && await smallPicture(picture, picture.width, picture.height);
    const thumbnailRef = thumbnail && await blobs.put(thumbnail);
    signal?.throwIfAborted();
    return { meta: { name: this._name }, state: newProjectState(layers, width, height), stamps: [], thumbnailRef, brushes: noBrushes(), timeLapse: null, blobs: blobs.blobs };
  }
}
