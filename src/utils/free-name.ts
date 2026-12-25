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
