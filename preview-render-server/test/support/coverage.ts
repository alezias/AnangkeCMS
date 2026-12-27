/** The figures a site report gives for the fields of each route, and the pages it did not count. A test compares them with
 *  the ones it holds, so a change of the page map that moves one is seen and has to be judged. More fields that have an
 *  element is not better by itself: a field that goes from `page` to `near` or `unsure`, or a wrong `own`, is not a gain.
 *  Look at the page before you write a new figure. */
export function coverageIn(report: string): string[] {
  const [, section = ''] = report.split(/^Fields on the sampled pages.*\n/m);
  return section
    .split('\n\n', 1)
    .join('')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
}
