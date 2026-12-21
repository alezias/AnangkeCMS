// Numbers and times for the texts, through Intl. Pure: the locale and the time zone are arguments. Only the language files
// call these, each with its own tag, so no view formats a number or a time itself.

/** A number in the locale's form: `1234` is `1,234` in English. */
export function numberOf(value: number, locale: string): string {
  return new Intl.NumberFormat(locale).format(value);
}

/** The time of an ISO date in the locale's form, with its seconds. A text that is not a date is returned as it is. */
export function timeOf(iso: string, locale: string, timeZone?: string): string {
  return clockOf(iso, locale, timeZone, { second: '2-digit' });
}

/** The hour and minute of an ISO date in the locale's form, without seconds. A text that is not a date is returned as it is. */
export function minuteOf(
  iso: string,
  locale: string,
  timeZone?: string,
): string {
  return clockOf(iso, locale, timeZone, {});
}

function clockOf(
  iso: string,
  locale: string,
  timeZone: string | undefined,
  seconds: { readonly second?: '2-digit' },
): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    ...seconds,
    hourCycle: 'h23',
    ...(timeZone === undefined ? {} : { timeZone }),
  }).format(date);
}
