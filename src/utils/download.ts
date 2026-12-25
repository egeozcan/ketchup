/** Browsers read a download's URL some time after the click. */
const REVOKE_DELAY_MS = 60_000;

/** Hands the browser a file to download under its name. */
export function downloadFile(file: File) {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.download = file.name;
  link.href = url;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
}

/**
 * Whether this is a touch device that can hand such a file to other apps. It
 * goes by name and type, so an empty one tells too.
 */
export function canShareFile(file: File): boolean {
  if (!window.matchMedia?.('(pointer: coarse)').matches || !navigator.canShare || !navigator.share) return false;
  try {
    return navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}

/**
 * Offers a file to the device's other apps. `late` means that the press which
 * asked for it was too long ago once the file was ready: another one does it.
 */
export async function shareFile(file: File): Promise<'shared' | 'called off' | 'late' | 'failed'> {
  try {
    await navigator.share({ files: [file] });
    return 'shared';
  } catch (err) {
    const reason = (err as { name?: string } | null)?.name;
    return reason === 'AbortError' ? 'called off' : reason === 'NotAllowedError' ? 'late' : 'failed';
  }
}
