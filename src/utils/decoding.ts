// src/utils/decoding.ts
import { freeCanvas } from './canvas-helpers.js';

/** What may be decoded at a time, in bytes of pixels or coverage: a project of twenty large layers would otherwise take as much again beside their canvases. */
export const DECODING_LIMIT = 256 * 1024 * 1024;

/**
 * What one load decodes: as much at a time as there is room for, in the order
 * it is asked for, and at least one thing, however large. Where a part fails,
 * or the load is called off, no other part begins, and once the last of those
 * under way has ended nothing is left of the canvases made (`all`).
 */
export class Decoding {
  /** Bytes of what is under way. */
  private _taken = 0;
  private _waiting: { bytes: number; go: () => void }[] = [];
  private _underWay = new Set<Promise<unknown>>();
  private _failure: { error: unknown } | null = null;
  private _canvases: HTMLCanvasElement[] = [];

  constructor(private _signal?: AbortSignal) {}

  /** Runs `decode`, which takes `bytes` of memory until it is done. */
  run<T>(bytes: number, decode: () => Promise<T>): Promise<T> {
    const run = this._inTurn(bytes, decode);
    this._underWay.add(run);
    const ended = () => { this._underWay.delete(run); };
    run.then(ended, ended);
    return run;
  }

  private async _inTurn<T>(bytes: number, decode: () => Promise<T>): Promise<T> {
    await new Promise<void>(go => {
      this._waiting.push({ bytes, go });
      this._letIn();
    });
    try {
      if (this._failure) throw this._failure.error;
      this._signal?.throwIfAborted();
      return await decode();
    } finally {
      this._taken -= bytes;
      this._letIn();
    }
  }

  private _letIn() {
    for (let next; (next = this._waiting[0]) && (!this._taken || this._taken + next.bytes <= DECODING_LIMIT);) {
      this._waiting.shift();
      this._taken += next.bytes;
      next.go();
    }
  }

  /** `canvas`, which is freed if the load comes to nothing. */
  keep(canvas: HTMLCanvasElement): HTMLCanvasElement {
    this._canvases.push(canvas);
    return canvas;
  }

  /** What the parts of the load give, or the first error among them. */
  async all<T>(parts: Promise<T>[]): Promise<T[]> {
    try {
      return await Promise.all(parts);
    } catch (error) {
      this._failure = { error };
      while (this._underWay.size) await Promise.allSettled(this._underWay);
      for (const canvas of this._canvases) freeCanvas(canvas);
      throw error;
    }
  }
}
