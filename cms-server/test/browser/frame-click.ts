// A click in the preview frame, aimed where the frame draws the element. Playwright's own click inside a scaled iframe aims
// without the scale, so it misses an element that is not near the frame's top left corner, and Fit scales the frame whenever
// the pane is narrower than the chosen width.
import type { Locator, Page } from 'playwright';

/** Clicks the middle of a preview element (a locator in the preview frame) with the real pointer, at the place where the
 *  scaled frame draws it. */
export async function clickInFrame(page: Page, target: Locator): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  const inside = await target.evaluate((element) => {
    const box = element.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  });
  const drawn = await page.evaluate(() => {
    const iframe = document.querySelector<HTMLIFrameElement>('#preview');
    if (iframe === null) throw new Error('no preview');
    const box = iframe.getBoundingClientRect();
    return {
      left: box.left,
      top: box.top,
      scale: box.width / iframe.offsetWidth,
    };
  });
  await page.mouse.click(
    drawn.left + inside.x * drawn.scale,
    drawn.top + inside.y * drawn.scale,
  );
}
