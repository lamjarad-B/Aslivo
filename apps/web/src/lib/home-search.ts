/** Advance the Moroccan calendar day even when a clock change makes it 23 or 25 hours. */
export function localDays(now: Date) {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Casablanca' }).format(now);
  const tomorrow = new Date(Date.parse(today) + 86400000).toISOString().slice(0, 10);
  return { today, tomorrow };
}

export function validDate(day: string | string[] | undefined) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return undefined;
  const parsed = new Date(day);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === day
    ? day
    : undefined;
}

export function partySize(input: string | string[] | undefined) {
  return typeof input === 'string' && /^(?:[1-9]|1[0-2])$/.test(input) ? Number(input) : 2;
}
