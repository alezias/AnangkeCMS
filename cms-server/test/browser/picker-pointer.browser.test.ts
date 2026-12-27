// Browser. While the preview takes clicks for editing, every element of the page shows the crosshair pointer: a menu link, a
// button, an input and a paragraph. The crosshair stays after a page change and after a patch in place, and in Browse the
// link has the site's own pointer again.
import { type Browser, chromium, type Frame, type Page } from 'playwright';
import { expect, inject, it } from 'vitest';
import { chooseClicks } from './clicks-choice.ts';
import { clickInFrame } from './frame-click.ts';
import { renderedAt } from './rendered-at.ts';
import { withRig } from './rig.ts';

const CONTACT = '/contact';
const CONTACT_DOCUMENT = 'contact/-index';
const ELEMENTS = {
  link: 'nav a[href="/contact"]',
  button: 'button[type="submit"]',
  input: 'input[name="name"]',
  paragraph: 'p.mt-4',
} as const;

function launch(): Promise<Browser> {
  return chromium.launch({
    headless: true,
    executablePath:
      process.env.CHROME_PATH ??
      'C:/Program Files/Google/Chrome/Application/chrome.exe',
  });
}

/** The frame on the preview origin, whatever its path is now. */
function frameOf(page: Page, previewOrigin: string): Frame {
  const frame = page
    .frames()
    .find((item) => item.url().startsWith(previewOrigin));
  if (frame === undefined) throw new Error('no preview frame');
  return frame;
}

/** Moves the frame to a page of the site by a full load, and waits for its render to be reported. */
async function goTo(
  page: Page,
  previewOrigin: string,
  path: string,
): Promise<void> {
  await frameOf(page, previewOrigin).evaluate((next) => {
    location.assign(next);
  }, path);
  await frameOf(page, previewOrigin).waitForURL(`**${path}`);
  await renderedAt(page, path).waitFor({
    state: 'attached',
  });
}

/** The computed pointer of the first element that matches `selector` in the frame. */
function cursorOf(frame: Frame, selector: string): Promise<string> {
  return frame
    .locator(selector)
    .first()
    .evaluate((element) => getComputedStyle(element).cursor);
}

/** The Title field of the open document. */
function titleInput(page: Page) {
  return page
    .locator('section.form .field')
    .filter({ has: page.locator('.label', { hasText: /^Title/ }) })
    .locator('input')
    .first();
}

it('the preview shows a crosshair on a link, a button, an input and a paragraph in Edit, and the site pointer in Browse', async () => {
  await withRig(inject('bundleDir'), async ({ cmsOrigin, previewOrigin }) => {
    const browser = await launch();
    try {
      const page = await browser.newPage();
      const pageErrors: string[] = [];
      page.on('pageerror', (error) => pageErrors.push(error.message));
      await page.goto(`${cmsOrigin}/editor/`);
      await renderedAt(page, '/').waitFor({
        state: 'attached',
      });

      // Browse, then a link to the contact page: a client-side navigation.
      await chooseClicks(page, 'Browse');
      await clickInFrame(
        page,
        frameOf(page, previewOrigin).locator(ELEMENTS.link).first(),
      );
      await frameOf(page, previewOrigin).waitForURL(`**${CONTACT}`);
      const contact = frameOf(page, previewOrigin);
      await contact.locator(ELEMENTS.input).waitFor();
      const siteLink = await cursorOf(contact, ELEMENTS.link);
      expect(siteLink).not.toBe('crosshair');

      // Edit on the contact page: every element shows the crosshair.
      await chooseClicks(page, 'Edit');
      const expectCrosshair = async () => {
        const frame = frameOf(page, previewOrigin);
        for (const selector of Object.values(ELEMENTS)) {
          expect(await cursorOf(frame, selector)).toBe('crosshair');
        }
      };
      await expectCrosshair();

      // The button of a file input keeps the arrow, even where the site sets a pointer on it; its input still shows the
      // crosshair.
      await contact.evaluate(() => {
        const style = document.createElement('style');
        style.textContent =
          '#picker-file::file-selector-button { cursor: pointer }';
        const picker = document.createElement('input');
        picker.type = 'file';
        picker.id = 'picker-file';
        document.body.append(style, picker);
      });
      expect(await cursorOf(contact, '#picker-file')).toBe('crosshair');
      expect(
        await contact
          .locator('#picker-file')
          .evaluate(
            (element) =>
              getComputedStyle(element, '::file-selector-button').cursor,
          ),
      ).toBe('default');

      // A patch in place keeps the page, and the crosshair.
      await page
        .locator('aside li', { hasText: CONTACT_DOCUMENT })
        .getByRole('button')
        .click();
      await page
        .locator(`section.form[data-document="${CONTACT_DOCUMENT}"]`)
        .waitFor();
      await contact.evaluate(() => {
        (window as unknown as { marker: string }).marker = 'kept';
      });
      const input = titleInput(page);
      await input.focus();
      await input.press('End');
      await input.press('x');
      const expected = `${await input.inputValue()}`;
      await contact.waitForFunction(
        (value) => document.title.trim() === value,
        expected,
        { timeout: 30_000 },
      );
      expect(
        await contact.evaluate(
          () => (window as unknown as { marker: string }).marker,
        ),
      ).toBe('kept');
      await expectCrosshair();

      // A full page change with Edit on: the new page takes the crosshair too.
      await goTo(page, previewOrigin, '/faq');
      expect(await cursorOf(frameOf(page, previewOrigin), ELEMENTS.link)).toBe(
        'crosshair',
      );
      await goTo(page, previewOrigin, CONTACT);
      await expectCrosshair();

      // Browse: the link has the site's own pointer again.
      await chooseClicks(page, 'Browse');
      expect(await cursorOf(frameOf(page, previewOrigin), ELEMENTS.link)).toBe(
        siteLink,
      );
      expect(pageErrors).toEqual([]);
    } finally {
      await browser.close();
    }
  });
}, 300_000);
