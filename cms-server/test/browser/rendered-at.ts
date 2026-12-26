// The preview frame once the newest render of a page has answered: the editor names that page in `data-rendered` on the
// frame, and clears it when the frame loads again. The browser specs wait on it, instead of on a line of the status bar.
import type { Locator, Page } from 'playwright';

/** The preview frame, when its newest render answered for the page at `path`. */
export function renderedAt(page: Page, path: string): Locator {
  return page.locator(`iframe#preview[data-rendered=${JSON.stringify(path)}]`);
}
