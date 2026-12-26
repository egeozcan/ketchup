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

/** "today", "yesterday", "5 days ago", "3 weeks ago", by the days of the calendar. */
export function ago(time: number, now = Date.now()): string {
  const midnight = (of: number) => new Date(of).setHours(0, 0, 0, 0);
  // (Days with a change of the clock are an hour shorter or longer.)
  const days = Math.max(0, Math.round((midnight(now) - midnight(time)) / 86_400_000));
  if (days < 2) return days === 0 ? 'today' : 'yesterday';
  const [n, unit] = days < 14 ? [days, 'day'] : days < 61 ? [Math.floor(days / 7), 'week'] : days < 730 ? [Math.floor(days / 30.4), 'month'] : [Math.floor(days / 365), 'year'];
  return `${n} ${unit}s ago`;
}
