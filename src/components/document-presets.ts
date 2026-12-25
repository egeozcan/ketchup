export interface DocumentSize {
  width: number;
  height: number;
}

/** Document sizes offered for a new project; the first is the one it starts with (but on a phone). */
export const documentPresets = [
  { label: '800 \u00d7 600', width: 800, height: 600 },
  { label: '1024 \u00d7 768', width: 1024, height: 768 },
  { label: '1280 \u00d7 720 (HD)', width: 1280, height: 720 },
  { label: '1920 \u00d7 1080 (Full HD)', width: 1920, height: 1080 },
  { label: '2560 \u00d7 1440 (QHD)', width: 2560, height: 1440 },
  { label: '1080 \u00d7 1920 (Portrait)', width: 1080, height: 1920 },
  { label: 'A4 (794 \u00d7 1123)', width: 794, height: 1123 },
  { label: 'Square 1024', width: 1024, height: 1024 },
];

/** Longest side of a document made to fill the screen: as the largest preset, so a phone's layers stay small enough. */
const MAX_SCREEN_SIDE = 2560;

/** The view in device pixels, scaled down in proportion if it is very large: what "This screen" makes. */
export function screenSize(view: DocumentSize | null | undefined, dpr = window.devicePixelRatio || 1): DocumentSize {
  if (!view || !(view.width >= 1 && view.height >= 1)) return { width: 800, height: 600 };
  const scale = Math.min(dpr, MAX_SCREEN_SIDE / Math.max(view.width, view.height));
  return { width: Math.max(1, Math.round(view.width * scale)), height: Math.max(1, Math.round(view.height * scale)) };
}

/**
 * `name`, or the first of "name 2", "name 3", … that no project has. One that
 * is numbered so already, beside the "name" it was numbered after, isn't given
 * a second number: "name 2" becomes "name 3", not "name 2 2".
 */
export function freeName(name: string, taken: readonly string[]): string {
  const inList = (names => (name: string) => names.has(name.trim().toLowerCase()))(new Set(taken.map(other => other.trim().toLowerCase())));
  if (!inList(name)) return name;
  const stem = /^(.*\S) [1-9]\d*$/.exec(name.trim())?.[1], base = stem && inList(stem) ? stem : name;
  for (let n = 2; ; n++) if (!inList(`${base} ${n}`)) return `${base} ${n}`;
}

/** What a new project is called until it is given a name. */
export const freeProjectName = (taken: readonly string[]): string => freeName('Untitled', taken);
