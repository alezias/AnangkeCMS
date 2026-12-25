import { reportingPageHtml } from './reporting-page.ts';

/** The 404 page of an address the site has no page for. A browser tab shows "Not Found". */
export function missingPageHtml(editorOrigins: readonly string[]): string {
  return reportingPageHtml(
    { title: 'Not Found', message: { type: 'preview:missing' } },
    editorOrigins,
  );
}
