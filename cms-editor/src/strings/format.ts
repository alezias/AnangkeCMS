// Numbers and times for the texts, through Intl. Pure: the locale and the time zone are arguments. Only the language files
// call these, each with its own tag, so no view formats a number or a time itself.

/** A number in the locale's form: `1234` is `1,234` in English. */
export function numberOf(value: number, locale: string): string {
  return new Intl.NumberFormat(locale).format(value);
}

/** The time of an ISO date in the locale's form. A text that is not a date is returned as it is. */
export function timeOf(iso: string, locale: string, timeZone?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
    ...(timeZone === undefined ? {} : { timeZone }),
  }).format(date);
}
