// Pages of public templates, frozen, with what the page map answered for every field when a person judged its boxes. Some
// answers are known to be wrong and are marked so. A change of a rule that moves any answer shows here, row by row.
import type { ProbeResult, RenderResponse } from 'preview-protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { commands } from 'vitest/browser';
import { mapOf } from '../page-map/map-of.ts';
import { fieldOf } from '../page-map/page-of.ts';

const PAGES = [
  'astro-paper/archives',
  'astroplate/author',
  'pinwheel/pricing',
  'stratus/configuration',
  'stratus/token-reference',
  'stratus/writing-content',
];

/** What the marker render of a page said, beside its HTML. */
type Probe = Pick<ProbeResult, 'tokens' | 'references'> &
  Pick<RenderResponse, 'own'>;

interface Judged {
  /** By reason, the rows whose answer is wrong. A rule that puts one right changes it here. */
  wrong?: Record<string, string[]>;
  /** By reason, the rows whose answer is wider than it could be, and was not counted as wrong. */
  loose?: Record<string, string[]>;
  /** By field, the step of the map and the element: its tag, which one of that tag it is, and the start of its text. */
  rows: Record<string, string>;
}

/** An element by what a person can find in the page. */
const nameOf = (element: Element): string => {
  const same = element.ownerDocument.body.getElementsByTagName(
    element.localName,
  );
  const text = (element.textContent ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40)
    .trim();
  return `${element.localName}[${Array.prototype.indexOf.call(same, element)}]${text ? ` "${text}"` : ''}`;
};

const noteOf = ({ wrong = {}, loose = {} }: Judged, row: string): string => {
  for (const [kind, reasons] of Object.entries({ wrong, loose })) {
    const found = Object.entries(reasons).find(([, rows]) =>
      rows.includes(row),
    );
    if (found) return ` (known ${kind}: ${found[0]})`;
  }
  return '';
};

afterEach(() => {
  document.body.innerHTML = '';
});

describe('pages of public templates, with judged answers', () => {
  it.each(PAGES)('%s', async (page) => {
    const read = (file: string) =>
      commands.readFile(`test/fixtures/judged-pages/${page}/${file}`);
    const judged = JSON.parse(await read('answers.json')) as Judged;
    const { own, ...probe } = JSON.parse(await read('probe.json')) as Probe;
    const { map } = await mapOf(
      { html: await read('page.html') },
      { html: await read('marked.html'), probe, own },
      {},
      // The frozen page has no styles: it says which elements nobody saw.
      (element) => element.hasAttribute('data-unseen'),
    );
    const moved = Object.entries(judged.rows).flatMap(([row, expected]) => {
      const { document: key, path } = fieldOf(row);
      const { step, element, hidden } = map.resolve(key, path);
      const now = element
        ? `${step} ${nameOf(element)}${hidden ? ' (hidden)' : ''}`
        : step;
      return now === expected
        ? []
        : [`${row}: ${expected}${noteOf(judged, row)} -> ${now}`];
    });
    expect(moved).toEqual([]);
  });
});
