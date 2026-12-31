import { describe, expect, it } from 'vitest';
import { formatReport } from './format.ts';
import type { SiteReport } from './report.ts';

function reportOf(part: Partial<SiteReport> = {}): SiteReport {
  return {
    bundle: { id: 'b1', commit: null },
    settings: 'none',
    hiddenFiles: 0,
    collections: [],
    unmatched: [],
    warnings: [],
    pages: {
      listed: 2,
      complete: true,
      unavailable: false,
      failed: [],
      notRendered: [],
      onDemand: [],
    },
    readsWhole: [],
    nothingToEdit: [],
    fixedWithoutDocument: [],
    sets: [],
    marks: [],
    coverage: [],
    uncounted: [],
    ...part,
  };
}

const LAST = [
  '',
  'Not checked: whether every text on a page can be found or is marked. Click through your pages to see it.',
];

describe('formatReport', () => {
  it('leaves out the sections with nothing to say', () => {
    expect(formatReport(reportOf())).toStrictEqual([
      'Site report: bundle b1',
      'Settings file: none (anangke.json).',
      '',
      'Pages',
      '  2 addresses listed.',
      ...LAST,
    ]);
  });

  it('prints each section', () => {
    const lines = formatReport(
      reportOf({
        bundle: { id: 'b1', commit: '0123456789' },
        settings: 'read',
        collections: [
          {
            name: 'a',
            level: 1,
            entries: 1,
            withPage: 1,
            missing: [],
          },
          {
            name: 'b',
            level: 2,
            entries: 3,
            withPage: 2,
            missing: ['x', 'y'],
          },
          { name: 'c', level: 3, entries: 0, withPage: 0, missing: [] },
        ],
        unmatched: ['u'],
        warnings: ['w'],
        nothingToEdit: ['/n'],
        fixedWithoutDocument: ['/f'],
        readsWhole: [{ path: '/r', collections: ['a', 'b'] }],
        sets: ['s'],
        marks: [{ path: '/m', mark: 'a/b#"c' }],
        pages: {
          listed: 4,
          complete: false,
          unavailable: false,
          failed: [{ route: '/[x]', reason: '500' }],
          notRendered: [{ path: '/y', reason: 'late' }],
          onDemand: ['/[z]'],
          stopped: { pages: 7 },
        },
      }),
    );
    expect(lines).toStrictEqual([
      'Site report: bundle b1, commit 01234567',
      'Settings file: anangke.json, as this bundle was built with it.',
      '',
      'Levels, by collection',
      '  a: tier 1, built for it; its texts on the pages were not checked (1 of 1 entry has a page of their own)',
      '  b: tier 2, described (2 of 3 entries have a page of their own; for the others it is not known)',
      '    - x',
      '    - y',
      '  c: tier 3, as it comes (0 of 0 entries have a page of their own)',
      '',
      'Names that match nothing',
      '  u',
      '',
      'Warnings about the settings file',
      '  w',
      '',
      'Pages',
      '  4 addresses listed. The list is not complete.',
      '  Not known: the addresses of /[x] could not be listed (500).',
      '  Not known: /y could not be rendered (late).',
      '  Not known: the run stopped after 3 jobs in a row with no answer; pages not rendered then: 7.',
      '  Not listed: /[z] is rendered on demand, so its pages are not known.',
      '',
      'Pages with nothing to edit',
      '  /n',
      '',
      'Fixed pages with no document of their own',
      '  /f',
      '',
      "Sampled pages that read a whole collection (the page's list does not show its entries)",
      '  /r: a, b',
      '',
      'Sets that look like lists',
      '  s',
      '',
      'Marks that name nothing, on the sampled pages (a click ignores them)',
      '  /m: data-cms="a/b#\\"c"',
      ...LAST,
    ]);
  });

  it('says only that there is no list when the bundle cannot make one', () => {
    const report = reportOf();
    report.pages.unavailable = true;
    expect(formatReport(report).slice(2, 5)).toStrictEqual([
      '',
      'Pages',
      "  No list of addresses: this bundle cannot list them, so no page's own document is known. Rebuild the preview.",
    ]);
  });

  it('says in one line that nothing was counted', () => {
    expect(
      formatReport(reportOf({ coverage: undefined })).slice(5),
    ).toStrictEqual([
      '',
      'The fields on the sampled pages were not counted: the development packages are not installed.',
      ...LAST,
    ]);
  });

  it('prints what the pages answer for their fields, and the pages not counted', () => {
    const lines = formatReport(
      reportOf({
        coverage: [
          {
            route: '/a',
            pages: 1,
            fields: { own: 1, near: 2, unsure: 3, page: 4, none: 5 },
          },
          {
            route: '/[id]',
            pages: 2,
            fields: { own: 6, near: 0, unsure: 0, page: 0, none: 0 },
          },
        ],
        uncounted: ['/tags/x'],
      }),
    );
    expect(lines.slice(6, -LAST.length)).toStrictEqual([
      "Fields on the sampled pages, by what the page answers for each (own: an element shows it; near: its part does; unsure: the element may be another field's; page: no place; none: nothing of its document)",
      '  /a (1 page): own 1, near 2, unsure 3, page 4, none 5',
      '  /[id] (2 pages): own 6, near 0, unsure 0, page 0, none 0',
      '  Not counted: /tags/x.',
    ]);
  });
});

describe('formatReport: hidden files', () => {
  it.each<[number, string]>([
    [1, 'Hidden from the editor (hidden in anangke.json): 1 file.'],
    [2, 'Hidden from the editor (hidden in anangke.json): 2 files.'],
  ])('says %i in one line under the settings file', (hiddenFiles, line) => {
    expect(formatReport(reportOf({ hiddenFiles }))[2]).toBe(line);
  });
});
