// The report as the lines of text the command prints. A section with nothing to say is left out.
import type { CollectionReport, Level, SiteReport } from './report.ts';

const LEVEL_NAMES: Record<Level, string> = {
  1: 'tier 1, built for it; its texts on the pages were not checked',
  2: 'tier 2, described',
  3: 'tier 3, as it comes',
};

function section(title: string, lines: readonly string[]): string[] {
  return lines.length === 0
    ? []
    : ['', title, ...lines.map((line) => `  ${line}`)];
}

function pagesOf(collection: CollectionReport, complete: boolean): string {
  const { entries, withPage } = collection;
  const found = `${withPage} of ${entries} ${entries === 1 ? 'entry has a page' : 'entries have a page'} of their own`;
  return complete || withPage === entries
    ? found
    : `${found}; for the others it is not known`;
}

function collectionLines(report: SiteReport): string[] {
  return report.collections.flatMap((collection) => [
    `${collection.name}: ${LEVEL_NAMES[collection.level]} (${pagesOf(collection, report.pages.complete)})`,
    ...collection.missing.map((line) => `  - ${line}`),
  ]);
}

function pageLines({ pages }: SiteReport): string[] {
  if (pages.unavailable)
    return [
      "No list of addresses: this bundle cannot list them, so no page's own document is known. Rebuild the preview.",
    ];
  return [
    `${pages.listed} addresses listed${pages.complete ? '' : '. The list is not complete'}.`,
    ...pages.failed.map(
      ({ route, reason }) =>
        `Not known: the addresses of ${route} could not be listed (${reason}).`,
    ),
    ...pages.notRendered.map(
      ({ path, reason }) =>
        `Not known: ${path} could not be rendered (${reason}).`,
    ),
    ...(pages.stopped === undefined
      ? []
      : [
          `Not known: the run stopped after 3 jobs in a row with no answer; pages not rendered then: ${pages.stopped.pages}.`,
        ]),
    ...pages.onDemand.map(
      (route) =>
        `Not listed: ${route} is rendered on demand, so its pages are not known.`,
    ),
  ];
}

const COVERAGE_TITLE =
  "Fields on the sampled pages, by what the page answers for each (own: an element shows it; near: its part does; unsure: the element may be another field's; page: no place; none: nothing of its document)";

function coverageLines({ coverage, uncounted }: SiteReport): string[] {
  if (!coverage)
    return [
      '',
      'The fields on the sampled pages were not counted: the development packages are not installed.',
    ];
  return section(COVERAGE_TITLE, [
    ...coverage.map(
      ({ route, pages, fields: { own, near, unsure, page, none } }) =>
        `${route} (${pages} ${pages === 1 ? 'page' : 'pages'}): own ${own}, near ${near}, unsure ${unsure}, page ${page}, none ${none}`,
    ),
    ...uncounted.map((path) => `Not counted: ${path}.`),
  ]);
}

export function formatReport(report: SiteReport): string[] {
  const { commit, id } = report.bundle;
  return [
    `Site report: bundle ${id}${commit === null ? '' : `, commit ${commit.slice(0, 8)}`}`,
    report.settings === 'none'
      ? 'Settings file: none (anangke.json).'
      : 'Settings file: anangke.json, as this bundle was built with it.',
    ...(report.hiddenFiles === 0
      ? []
      : [
          `Hidden from the editor (hidden in anangke.json): ${report.hiddenFiles} ${report.hiddenFiles === 1 ? 'file' : 'files'}.`,
        ]),
    ...section('Levels, by collection', collectionLines(report)),
    ...section('Names that match nothing', report.unmatched),
    ...section('Warnings about the settings file', report.warnings),
    ...section('Pages', pageLines(report)),
    ...section('Pages with nothing to edit', report.nothingToEdit),
    ...section(
      'Fixed pages with no document of their own',
      report.fixedWithoutDocument,
    ),
    ...section(
      "Sampled pages that read a whole collection (the page's list does not show its entries)",
      report.readsWhole.map(
        ({ path, collections }) => `${path}: ${collections.join(', ')}`,
      ),
    ),
    ...section('Sets that look like lists', report.sets),
    ...section(
      'Marks that name nothing, on the sampled pages (a click ignores them)',
      report.marks.map(
        ({ path, mark }) => `${path}: data-cms=${JSON.stringify(mark)}`,
      ),
    ),
    ...coverageLines(report),
    '',
    'Not checked: whether every text on a page can be found or is marked. Click through your pages to see it.',
  ];
}
