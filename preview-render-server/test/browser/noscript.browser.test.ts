// What a `noscript` holds stays without effect after an edit, as on the site: its styles do not apply, its images and
// frames are not asked for, its scripts do not run and its meta refresh does not leave the page. The page is the
// picture-site fixture's /scripts-off.
import { afterEach, describe, expect, inject, it } from 'vitest';
import { openPreview, type Preview, waitUntil } from './harness.ts';

const KEY = 'data:src/data/scripts-off.json';

let preview: Preview | undefined;
afterEach(() => {
  preview?.close();
  preview = undefined;
});

/** Everything a `noscript` of the page would change if it were taken for elements. */
const census = (page: Preview) =>
  page.eval<unknown>(`({
    path: location.pathname + location.search,
    reloaded: window.stayed !== true,
    ran: window.noscriptRan ?? null,
    hidden: ['head-styled', 'body-styled', 'region-styled'].filter(
      (id) => getComputedStyle(document.getElementById(id)).display === 'none',
    ),
    asked: performance
      .getEntriesByType('resource')
      .map((entry) => new URL(entry.name).pathname)
      .filter((path) => path.startsWith('/unwanted')),
    elements: document.querySelectorAll('img, iframe, meta[http-equiv="refresh"]').length,
    noscripts: document.querySelectorAll('noscript').length,
  })`);

const text = (page: Preview, id: string) =>
  page.eval<string>(`document.getElementById('${id}').textContent`);

const AS_LOADED = {
  path: '/scripts-off',
  reloaded: false,
  ran: null,
  hidden: [],
  asked: [],
  elements: 0,
  noscripts: 11,
};

describe('a noscript on an edited page', () => {
  it('stays as it was loaded through edits outside and inside a region', async () => {
    preview = await openPreview('/scripts-off', inject('pictureSiteUrl'));
    const page = preview;
    await page.eval('window.stayed = true');
    expect(await census(page)).toEqual(AS_LOADED);

    for (const [outside, inside] of [
      ['Evening reading', 'North post'],
      ['Evening reading', 'South post'],
      ['Night reading', 'East post'],
    ]) {
      const answer = await page.draft({ [KEY]: { outside, inside } });
      expect(answer.type).toBe('preview:rendered');
      await waitUntil(async () => (await text(page, 'inside')) === inside);
      expect(await text(page, 'outside')).toBe(outside);
    }
    // Time for a refresh, a frame or an image to start.
    await new Promise((resolve) => setTimeout(resolve, 1000));

    expect(await census(page)).toEqual(AS_LOADED);
  });
});
