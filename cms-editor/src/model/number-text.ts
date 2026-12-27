// A number as people type it: with a comma or a point. Pure.
import type { Strings } from '../strings/strings.ts';

/** What a typed text reads as: a number; one of two numbers, when its one separator may be either a thousands mark or
 *  a decimal sign; a number not finished yet; nothing typed; or no number. */
export type NumberReading =
  | { readonly kind: 'number'; readonly value: number }
  | { readonly kind: 'two'; readonly choices: readonly [number, number] }
  | { readonly kind: 'partial' | 'empty' | 'none' };

/** One separator with three digits after it, and one to three before it that do not start with 0. */
const TWO_WAYS = /^-?[1-9]\d{0,2}[.,]\d{3}$/;
/** Thousands marks: with the other sign for the decimals (`1.250,00`, `1,250.00`), or the same sign twice or more with
 *  three digits after each (`1.250.000`). */
const GROUPED =
  /^-?[1-9]\d{0,2}(?:(?:\.\d{3})+,\d*|(?:,\d{3})+\.\d*|(?:\.\d{3}){2,}|(?:,\d{3}){2,})$/;
const PLAIN = /^-?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:e[+-]?\d+)?$/i;
/** A sign, a separator or an exponent that waits for its digits. */
const UNFINISHED = /^(?:-?[.,]?|-?(?:\d+(?:[.,]\d*)?|[.,]\d+)e[+-]?)$/i;

/** A grouped number on its way: a second thousands mark with less than its three digits (`1.250.`, `1,250,00`). */
const UNGROUPED = /^-?[1-9]\d{0,2}([.,])\d{3}(?:\1\d{3})*\1\d{0,2}$/;

/** Reads a typed text. A whole number has no decimals to mistake a thousands mark for, so it is never asked about. */
export function readNumber(text: string, integer: boolean): NumberReading {
  const typed = text.trim();
  if (typed === '') return { kind: 'empty' };
  if (TWO_WAYS.test(typed)) {
    const whole = Number(typed.replace(/[.,]/, ''));
    return integer
      ? { kind: 'number', value: whole }
      : { kind: 'two', choices: [whole, Number(typed.replace(',', '.'))] };
  }
  // In a grouped number the first separator is the thousands mark.
  const plain = GROUPED.test(typed)
    ? typed.replaceAll(typed.charAt(typed.search(/[.,]/)), '')
    : typed;
  if (PLAIN.test(plain)) {
    const value = Number(plain.replace(',', '.'));
    return Number.isFinite(value)
      ? { kind: 'number', value }
      : { kind: 'none' };
  }
  const partial = UNFINISHED.test(typed) || UNGROUPED.test(typed);
  return { kind: partial ? 'partial' : 'none' };
}

/** The number a text reads as, or undefined when it reads as none or as two. */
export function valueRead(text: string, integer: boolean): number | undefined {
  const reading = readNumber(text, integer);
  return reading.kind === 'number' ? reading.value : undefined;
}

/** A number with the decimal sign of the editor's language, with no thousands marks. */
export function numberText(value: number, decimalSign: string): string {
  return String(value).replace('.', decimalSign);
}

/** A number moved by a step, without the noise of binary fractions. */
export function steppedNumber(value: number, by: number): number {
  return Number((value + by).toPrecision(15));
}

/** What Save says of a text a number box holds. */
export function heldWords(text: string, strings: Strings): string {
  const reading = readNumber(text, false);
  if (reading.kind !== 'two') return strings.notANumber;
  const choices = reading.choices
    .map((choice) => numberText(choice, strings.decimalSign))
    .join(' · ');
  return `${strings.whichNumber} ${choices}`;
}
