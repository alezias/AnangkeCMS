// Pages of public templates, frozen, with what the page map answered for every field then. Some answers are known to be
// wrong and are marked so; the fixtures' README says how far the others were checked. A change of a rule that moves any
// answer shows here, row by row.
import type { ProbeResult, RenderResponse } from 'preview-protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { commands } from 'vitest/browser';
import { roundTrip } from '../page-map/checks.ts';
import { mapOf } from '../page-map/map-of.ts';
import { addressOf, fieldOf } from '../page-map/page-of.ts';

/** Each page with the number of its rows: a field with no marker, such as a number, is known by its row alone. */
const PAGES = [
  ['astro-paper/archives', 267],
  ['astroplate/author', 209],
  ['pinwheel/pricing', 160],
  ['stratus/configuration', 274],
  ['stratus/token-reference', 274],
  ['stratus/writing-content', 274],
] as const;

/** What the marker render of a page said, beside its HTML. */
type Probe = Pick<ProbeResult, 'tokens' | 'references'> &
  Pick<RenderResponse, 'own'>;

interface Answers {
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

const noteOf = ({ wrong = {}, loose = {} }: Answers, row: string): string => {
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

describe('frozen pages of public templates', () => {
  it.each(PAGES)('%s', async (page, count) => {
    const read = (file: string) =>
      commands.readFile(`test/fixtures/judged-pages/${page}/${file}`);
    const kept = JSON.parse(await read('answers.json')) as Answers;
    const { own, ...probe } = JSON.parse(await read('probe.json')) as Probe;
    const { map, evidence, fields } = await mapOf(
      { html: await read('page.html') },
      { html: await read('marked.html'), probe, own },
      {},
      // The frozen page has no styles: it says which elements nobody saw.
      (element) => element.hasAttribute('data-unseen'),
    );
    const moved = Object.entries(kept.rows).flatMap(([row, expected]) => {
      const { document: key, path } = fieldOf(row);
      const { step, element, hidden } = map.resolve(key, path);
      const now = element
        ? `${step} ${nameOf(element)}${hidden ? ' (hidden)' : ''}`
        : step;
      return now === expected
        ? []
        : [`${row}: ${expected}${noteOf(kept, row)} -> ${now}`];
    });
    expect(moved).toEqual([]);
    expect(Object.keys(kept.rows)).toHaveLength(count);
    // A field that the map has and no row names would move unseen.
    expect(fields.map(addressOf).filter((row) => !(row in kept.rows))).toEqual(
      [],
    );
    expect(roundTrip(map, evidence)).toEqual([]);
  });
});
