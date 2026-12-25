// Dates as the editor's own sentences and file names have them.

/** "20 December", with the year where that isn't this one. */
export function dayAndMonth(time: number, now = new Date()): string {
  const date = new Date(time), isThisYear = date.getFullYear() === now.getFullYear();
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...(isThisYear ? {} : { year: 'numeric' }) });
}

/** "14:05". */
export const timeOfDay = (time: number): string => new Date(time).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

/** "2026-12-25", by the clock on the wall, so that files sort by it. */
export function sortableDay(date = new Date()): string {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(n => String(n).padStart(2, '0')).join('-');
}
