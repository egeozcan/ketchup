const FILES = import.meta.glob<string>('./fixtures/**/*.{psd,psb,ketchup}', { query: '?url&inline', import: 'default' });

/** A file of `fixtures`, by its path there. */
export async function fixture(path: string): Promise<File> {
  const url = await FILES[`./fixtures/${path}`](), text = atob(url.slice(url.indexOf(',') + 1));
  return new File([Uint8Array.from(text, c => c.charCodeAt(0))], path.slice(path.lastIndexOf('/') + 1));
}
