/**
 * A blob's bytes apart from the file that they are of. Storage that is in
 * memory, a host's or that of a private window, keeps a blob as what it is:
 * for a file that is a reference, which ends as soon as the file is saved
 * over, moved or deleted.
 */
export async function ownBlob(blob: Blob): Promise<Blob> {
  return new Blob([await blob.arrayBuffer()], { type: blob.type });
}
