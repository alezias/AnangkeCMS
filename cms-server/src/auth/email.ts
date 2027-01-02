import { z } from 'zod';

// The rule a browser applies to an email field, so a form that the browser sends is not refused here.
const EmailSchema = z.string().trim().max(254).regex(z.regexes.html5Email);

/** The email of a text, without the space around it, or undefined when it is none. */
export function emailOf(text: string): string | undefined {
  return EmailSchema.safeParse(text).data;
}
