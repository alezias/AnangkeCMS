// The tree view's keyboard in Chromium (WORKPLAN 3.11b, PHASE-3-TREES-DESIGN 3): one walk of the W3C tree keys over a page that
// mounts the component alone (cms-editor/scripts/tree-harness.ts). The assertions read what assistive technology reads: the
// roles, aria-expanded and aria-selected, and the one row with tabindex 0.
import { type Browser, chromium, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bundleTreeHarness } from '../../../cms-editor/scripts/tree-harness.ts';

let browser: Browser | undefined;
let harness = '';

beforeAll(async () => {
  harness = await bundleTreeHarness();
  browser = await chromium.launch({ headless: true });
}, 120_000);

afterAll(async () => {
  await browser?.close();
});

/** The label of the focused treeitem, or the tag of whatever has focus. */
function focusedLabel(page: Page): Promise<string | null | undefined> {
  return page.evaluate(() => {
    const active = document.activeElement;
    if (active?.getAttribute('role') !== 'treeitem') return active?.tagName;
    return active.querySelector('.tree-label')?.textContent;
  });
}

/** The aria-expanded of the treeitem with this label. */
function expandedOf(page: Page, label: string): Promise<string | null> {
  return page
    .getByRole('treeitem', { name: label, exact: true })
    .getAttribute('aria-expanded');
}

describe('the tree view with the keyboard (Chromium)', () => {
  it('walks the tree: Tab in, arrows, Home and End, typeahead, and Enter selects', async () => {
    const context = await browser?.newContext();
    if (context === undefined) throw new Error('Chromium did not start');
    try {
      const page = await context.newPage();
      await page.setContent('<!doctype html><main id="host"></main>');
      await page.addScriptTag({ content: harness });
      expect(
        await page.getByRole('tree', { name: 'Sample tree' }).count(),
      ).toBe(1);
      expect(
        await page.locator('[role="treeitem"][tabindex="0"]').count(),
      ).toBe(1);

      // Tab lands on the first row, the one tab stop.
      await page.keyboard.press('Tab');
      expect(await focusedLabel(page)).toBe('Alpha');
      expect(await expandedOf(page, 'Alpha')).toBe('false');

      await page.keyboard.press('ArrowDown');
      expect(await focusedLabel(page)).toBe('Bravo');
      await page.keyboard.press('ArrowUp');

      // ArrowRight opens Alpha, then moves into it; ArrowLeft goes back up and closes it.
      await page.keyboard.press('ArrowRight');
      expect(await expandedOf(page, 'Alpha')).toBe('true');
      expect(await focusedLabel(page)).toBe('Alpha');
      await page.keyboard.press('ArrowRight');
      expect(await focusedLabel(page)).toBe('Apple');
      await page.keyboard.press('ArrowLeft');
      expect(await focusedLabel(page)).toBe('Alpha');
      await page.keyboard.press('ArrowLeft');
      expect(await expandedOf(page, 'Alpha')).toBe('false');

      await page.keyboard.press('End');
      expect(await focusedLabel(page)).toBe('Charlie');
      await page.keyboard.press('Home');
      expect(await focusedLabel(page)).toBe('Alpha');

      // Typeahead: a letter moves focus to the row that starts with it.
      await page.keyboard.press('c');
      expect(await focusedLabel(page)).toBe('Charlie');

      await page.keyboard.press('Enter');
      expect(
        await page
          .getByRole('treeitem', { name: 'Charlie', selected: true })
          .count(),
      ).toBe(1);
      expect(
        await page.locator('[role="treeitem"][tabindex="0"]').count(),
      ).toBe(1);
      expect(
        await page
          .locator('[role="treeitem"][tabindex="0"]')
          .getAttribute('aria-selected'),
      ).toBe('true');
    } finally {
      await context.close();
    }
  });
});
