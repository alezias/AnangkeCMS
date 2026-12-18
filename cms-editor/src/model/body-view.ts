// How the form shows the body of a Markdown or MDX document: from what the site says about the body (does its page show
// the text?) and from the text in the draft. A body under the `hidden` hint that has text is shown collapsed: a closed details
// element under a note, which the author can open. Pure.

/** The site's word about the body: its page shows it, or never does. Absent: the site said nothing. */
export type BodyHint = 'shown' | 'hidden';

/** What the form offers for the body:
 *  - `field`: the text area;
 *  - `add`: a button that reveals the text area, because the body is empty and the site did not say it shows it;
 *  - `collapsed`: the text area under a closed note, because the page does not show this text;
 *  - `none`: nothing, because the body is empty and its page never shows it. */
export type BodyView = 'field' | 'add' | 'collapsed' | 'none';

/** The view of a body. A body is empty when it is no text at all (a draft body that is only a line break is text, and stays
 *  shown), so what the author wrote is never hidden. */
export function bodyViewOf(
  hint: BodyHint | undefined,
  body: unknown,
): BodyView {
  if (hint === 'shown') return 'field';
  const filled = typeof body === 'string' && body !== '';
  if (hint === 'hidden') return filled ? 'collapsed' : 'none';
  return filled ? 'field' : 'add';
}
