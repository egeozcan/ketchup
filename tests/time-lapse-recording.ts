import type { SymmetryTransform } from '../src/engine/symmetry.ts';
import type { RecordHead, TimeLapseRow } from '../src/storage/types.ts';
import type { FilmSource } from '../src/time-lapse/film.ts';
import { framesIn, packFrame } from '../src/time-lapse/frame.ts';
import { encodePatch, newPicture, type Coding, type Patch, type Picture } from '../src/time-lapse/picture-codec.ts';
import { makeSmaller, withSmaller, type Way } from '../src/time-lapse/shorten.ts';
import { StrokeTrace, type StrokePath } from '../src/time-lapse/stroke-path.ts';

export type Colour = [r: number, g: number, b: number, a: number];
export type Paint = (x: number, y: number, was: Colour) => Colour;

export function finish<T>(work: Generator<void, T>): T {
  let step = work.next();
  while (!step.done) step = work.next();
  return step.value;
}

/** Makes recordings without a drawing: what a recorder would, of pictures that are painted here. */
export class Recording implements FilmSource {
  records: RecordHead[] = [];
  rows = new Map<number, TimeLapseRow[]>();
  /** The recorded picture. */
  last = newPicture(1, 1);
  /** The recorded picture after each frame of each record, as `n/frame`. */
  pictures = new Map<string, Uint8ClampedArray>();

  /** A record with its first picture: of another page, of this one painted anew, or going on from what there is. */
  async begin(begins: RecordHead['begins'], w = this.last.width, h = this.last.height, paint: Paint = (_x, _y, was) => was): Promise<number> {
    const n = (this.records[this.records.length - 1]?.n ?? 0) + 1, was = this.last;
    if (begins !== 'on') this.last = newPicture(w, h);
    const patch = this._paint({ x: 0, y: 0, w, h }, (x, y) => paint(x, y, x < was.width && y < was.height ? at(was, x, y) : [0, 0, 0, 0]), begins === 'on' ? 'exact' : 'whole', begins === 'on' ? was : this.last);
    this.records.push({ n, w, h, begins, frames: 0, bytes: 0, ms: 0, detail: 'full' });
    this.rows.set(n, []);
    await this._add([], patch ? [patch] : [], 0);
    return n;
  }

  /** A frame of the present record; `paint` is asked for every pixel of the box. */
  async frame(box: { x: number; y: number; w: number; h: number }, paint: Paint, { strokes = [], ms = strokes.reduce((sum, stroke) => sum + stroke.ms, 0) || 300 }: { strokes?: StrokePath[]; ms?: number } = {}) {
    const patch = this._paint(box, paint, 'changed', this.last);
    await this._add(strokes, patch ? [patch] : [], ms);
  }

  private _paint({ x, y, w, h }: { x: number; y: number; w: number; h: number }, paint: Paint, coding: Coding, was: Picture): Patch | null {
    const pixels = new Uint8ClampedArray(w * h * 4);
    for (let j = 0, i = 0; j < h; j++) for (let k = 0; k < w; k++, i += 4) pixels.set(paint(x + k, y + j, at(was, x + k, y + j)), i);
    return finish(encodePatch(this.last, { x, y, w, h }, pixels, coding))?.patch ?? null;
  }

  private async _add(strokes: StrokePath[], patches: Patch[], ms: number) {
    const head = this.records[this.records.length - 1], row = await packFrame({ strokes, patches }, ms);
    this.pictures.set(`${head.n}/${head.frames}`, this.last.data.slice());
    this.rows.get(head.n)!.push(row);
    head.frames++;
    head.bytes += row.byteLength;
    if (head.frames > 1) head.ms += ms;
  }

  record = async (n: number) => {
    const head = this.records.find(record => record.n === n), rows = this.rows.get(n);
    return head && rows ? { head: { ...head }, rows } : null;
  };

  /** Makes a record smaller, as whoever stores it does. */
  async shorten(n: number, way: Way): Promise<void> {
    const smaller = await makeSmaller((await this.record(n))!, way, async () => {});
    this.records = withSmaller({ records: this.records, steps: [] }, [smaller]).records;
    this.rows.set(n, [...this.rows.get(n)!.slice(0, smaller.cut.frame), ...smaller.add.map(({ data }) => data)]);
  }

  /** This recording as something else changes it: heads and rows of its own. */
  copy(): Recording {
    const copy = new Recording();
    copy.records = structuredClone(this.records);
    copy.rows = new Map([...this.rows].map(([n, rows]) => [n, [...rows]]));
    return copy;
  }

  msOf(n: number, frame: number): number {
    return framesIn(new Uint8Array(this.rows.get(n)![frame] as ArrayBuffer)).frames[0].ms;
  }

  framesOf(n: number): number {
    return this.rows.get(n)!.reduce((sum, row) => sum + framesIn(new Uint8Array(row as ArrayBuffer)).frames.length, 0);
  }
}

export function at({ data, width }: Picture, x: number, y: number): Colour {
  const i = (y * width + x) * 4;
  return [data[i], data[i + 1], data[i + 2], data[i + 3]];
}

/** The path of a stroke along points, with a dab every so many pixels (a tenth of its reach). */
export function pathAlong(points: [x: number, y: number][], reach: number, { solid = 100, ms = 1000, symmetry = undefined as SymmetryTransform[] | undefined, step = Math.max(0.5, reach / 10) } = {}): StrokePath {
  const trace = new StrokeTrace(1, 1), length = points.slice(1).reduce((sum, [x, y], i) => sum + Math.hypot(x - points[i][0], y - points[i][1]), 0);
  trace.solid = solid;
  trace.add(points[0][0], points[0][1], reach, 0);
  let gone = 0;
  points.slice(1).forEach(([x, y], i) => {
    const [px, py] = points[i], own = Math.hypot(x - px, y - py), dabs = Math.ceil(own / step);
    for (let k = 1; k <= dabs; k++) trace.add(px + (x - px) * k / dabs, py + (y - py) * k / dabs, reach, ms * (gone + own * k / dabs) / length);
    gone += own;
  });
  return trace.end(symmetry)!;
}
