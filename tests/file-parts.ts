import { expect } from 'vitest';
import { readBlob } from './helpers.ts';
import { crc32 } from './pictures.ts';

// Ketchup files as bytes, read and written without the code that is tested.

/** What stands before the manifest. */
export const HEAD = 20;
export type Json = any;

/** A file taken apart, as only these tests do it. */
export async function takeApart(file: Blob): Promise<{ manifest: Json; blobs: Uint8Array[] }> {
  const bytes = new Uint8Array(await readBlob(file)), length = new DataView(bytes.buffer).getUint32(12);
  const manifest = JSON.parse(new TextDecoder().decode(bytes.subarray(HEAD, HEAD + length)));
  let at = HEAD + length;
  const blobs = manifest.blobs.map(([size]: [number]) => bytes.subarray(at, at += size));
  expect(at).toBe(bytes.length);
  return { manifest, blobs };
}

/** A file with this for a manifest, a sound checksum and what follows. */
export function put(manifest: unknown, blobs: readonly (Uint8Array | Blob)[] = [], { version = 1, crc }: { version?: number; crc?: number } = {}): Blob {
  const text = new TextEncoder().encode(typeof manifest === 'string' ? manifest : JSON.stringify(manifest));
  const head = new DataView(new ArrayBuffer(HEAD));
  [0x89, 0x4b, 0x54, 0x43, 0x0d, 0x0a, 0x1a, 0x0a].forEach((byte, i) => head.setUint8(i, byte));
  [version, text.length, crc ?? crc32(text)].forEach((n, i) => head.setUint32(8 + i * 4, n));
  return new Blob([head.buffer, text, ...blobs as BlobPart[]]);
}
