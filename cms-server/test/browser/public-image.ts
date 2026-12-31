// A helper of the browser specs: the public image widget takes no typed path, so a spec sets the image of a
// field by choosing it in the picker. The text is the English one of cms-editor/src/strings/en.ts; the file is not a spec.
import type { Locator } from 'playwright';

/**
 * Chooses the image at `path` (a file of the site's `public/` folder) in the picker that `chooseButton` opens, and waits
 * until the picker has closed.
 */
export async function chooseImage(
  chooseButton: Locator,
  path: string,
): Promise<void> {
  await chooseButton.click();
  const picker = chooseButton.page().getByRole('dialog', {
    name: 'Choose an image',
  });
  await picker
    .getByRole('searchbox')
    .fill(path.slice(path.lastIndexOf('/') + 1));
  // The radio is visually hidden: its tile is what a user clicks.
  await picker.locator(`input[type="radio"][value="${path}"]`).check({
    force: true,
  });
  await picker.getByRole('button', { name: 'Use this image' }).click();
  await picker.waitFor({ state: 'hidden' });
}

/**
 * Types `address` in the box that "Use a web address" opens in the picker of `chooseButton`, and presses its button.
 * The picker closes when the address is accepted.
 */
export async function useWebAddress(
  chooseButton: Locator,
  address: string,
): Promise<void> {
  await chooseButton.click();
  const picker = chooseButton.page().getByRole('dialog', {
    name: 'Choose an image',
  });
  await picker.getByRole('button', { name: 'Use a web address' }).click();
  await picker.getByLabel('Web address').fill(address);
  await picker.getByRole('button', { name: 'Use this address' }).click();
}

/** The Choose image button of the field with this key, inside `scope` (the form, or one block of it). */
export function chooseButtonIn(scope: Locator, key: string): Locator {
  return scope.locator(`button[id$="-${key}"]`).first();
}
