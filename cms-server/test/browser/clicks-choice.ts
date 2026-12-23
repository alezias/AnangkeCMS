// The Edit or Browse choice of the preview toolbar, for the browser specs. The two radios are visually hidden: their labels are
// what a user clicks, and the checked radio's label is the one that is drawn filled.
import type { Page } from 'playwright';

/** Waits until the checked option of the Edit or Browse choice is `name`. */
export async function waitForChoice(
  page: Page,
  name: 'Edit' | 'Browse',
): Promise<void> {
  await page
    .locator('.preview-clicks > label > input:checked + span', {
      hasText: name,
    })
    .waitFor();
}

/** Chooses Edit or Browse with a click on its label, and waits until it is the checked option. */
export async function chooseClicks(
  page: Page,
  name: 'Edit' | 'Browse',
): Promise<void> {
  await page.locator('.preview-clicks > label', { hasText: name }).click();
  await waitForChoice(page, name);
}
