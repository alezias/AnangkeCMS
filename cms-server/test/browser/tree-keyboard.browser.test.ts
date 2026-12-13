// The tree view's keyboard in Chromium (WORKPLAN 3.11b, PHASE-3-TREES-DESIGN 3): one walk of the W3C tree keys over a page that
// mounts the component alone (cms-editor/scripts/tree-harness.ts), with the editor's shell.css and the tree inside a form
// section, as the editor places it. The assertions read what assistive technology reads: the roles, aria-expanded and
// aria-selected, and the one row with tabindex 0. The walk covers the entry on the selected row, a collapse from outside the
// tree while focus is on a child, re-entry after focus leaves, and the group reset inside a form.
import { type Browser, chromium, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  bundleTreeHarness,
  type TreeHarness,
} from '../../../cms-editor/scripts/tree-harness.ts';

let browser: Browser | undefined;
let harness: TreeHarness | undefined;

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

/** The id of the one treeitem with tabindex 0 (the tab stop). */
function tabStop(page: Page): Promise<string | null> {
  return page
    .locator('[role="treeitem"][tabindex="0"]')
    .getAttribute('data-tree-id');
}

/** The aria-expanded of the treeitem with this label. */
function expandedOf(page: Page, label: string): Promise<string | null> {
  return page
    .getByRole('treeitem', { name: label, exact: true })
    .getAttribute('aria-expanded');
}

describe('the tree view with the keyboard (Chromium)', () => {
  it('enters on the selected row, walks the keys, keeps focus through a collapse, and re-enters on the selection', async () => {
    if (harness === undefined || browser === undefined) {
      throw new Error('Chromium or the harness did not start');
    }
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      await page.setContent(
        '<!doctype html><main><section class="form" id="host"></section><button id="outside">Outside</button></main>',
      );
      await page.addStyleTag({ content: harness.css });
      await page.addScriptTag({ content: harness.script });
      expect(
        await page.getByRole('tree', { name: 'Sample tree' }).count(),
      ).toBe(1);
      expect(
        await page.locator('[role="treeitem"][tabindex="0"]').count(),
      ).toBe(1);

      // Tab lands on the selected row (Bravo), not on the first row: the one tab stop.
      await page.keyboard.press('Tab');
      expect(await focusedLabel(page)).toBe('Bravo');
      expect(await tabStop(page)).toBe('b');
      expect(
        await page
          .getByRole('treeitem', { name: 'Bravo', selected: true })
          .count(),
      ).toBe(1);

      // ArrowRight opens Alpha, then moves into it; ArrowLeft goes back up and closes it.
      await page.keyboard.press('ArrowUp');
      expect(await focusedLabel(page)).toBe('Alpha');
      await page.keyboard.press('ArrowRight');
      expect(await expandedOf(page, 'Alpha')).toBe('true');
      expect(await focusedLabel(page)).toBe('Alpha');
      await page.keyboard.press('ArrowRight');
      expect(await focusedLabel(page)).toBe('Apple');

      // A collapse from outside the tree (F2) while Apple has focus: the focus goes to Alpha, the row still shown.
      await page.keyboard.press('F2');
      expect(await expandedOf(page, 'Alpha')).toBe('false');
      expect(await focusedLabel(page)).toBe('Alpha');
      expect(await tabStop(page)).toBe('a');
      // Without tabbing back in, the arrows work.
      await page.keyboard.press('ArrowDown');
      expect(await focusedLabel(page)).toBe('Bravo');
      await page.keyboard.press('ArrowUp');

      await page.keyboard.press('End');
      expect(await focusedLabel(page)).toBe('Charlie');
      await page.keyboard.press('Home');
      expect(await focusedLabel(page)).toBe('Alpha');

      // Typeahead: a letter moves focus to the row that starts with it.
      await page.keyboard.press('c');
      expect(await focusedLabel(page)).toBe('Charlie');

      // Enter selects Charlie; it is now the tab stop, and the only one.
      await page.keyboard.press('Enter');
      expect(
        await page
          .getByRole('treeitem', { name: 'Charlie', selected: true })
          .count(),
      ).toBe(1);
      expect(await tabStop(page)).toBe('c');
      expect(
        await page.locator('[role="treeitem"][tabindex="0"]').count(),
      ).toBe(1);

      // Inside the form section the group keeps the tree's reset (no fieldset border, padding or grid).
      await page.keyboard.press('ArrowRight');
      expect(await expandedOf(page, 'Charlie')).toBe('true');
      const group = await page.evaluate(() => {
        const style = getComputedStyle(
          document.querySelector('.tree-group') as Element,
        );
        return [style.display, style.paddingTop, style.borderTopWidth];
      });
      expect(group).toStrictEqual(['block', '0px', '0px']);

      // Tab leaves the tree for the button outside it. F2 then collapses the tree, and the button keeps focus.
      await page.keyboard.press('Tab');
      expect(await focusedLabel(page)).toBe('BUTTON');
      await page.keyboard.press('F2');
      expect(await focusedLabel(page)).toBe('BUTTON');
      expect(await expandedOf(page, 'Charlie')).toBe('false');

      // Shift+Tab re-enters on the selected row (Charlie), not on the row focus left from.
      await page.keyboard.press('Shift+Tab');
      expect(await focusedLabel(page)).toBe('Charlie');
      expect(await tabStop(page)).toBe('c');
    } finally {
      await context.close();
    }
  });
});
