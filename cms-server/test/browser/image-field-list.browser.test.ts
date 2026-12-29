// Browser. Chromium opens the editor at /editor/ on cms.localhost, opens the first item of the services block of
// landing/long, and checks the images of its list, which are single images: each image is its picture beside a row of its
// name with the row's buttons, and a row of its buttons; the web address box of a row is in its text column, and the tips of
// a path and a web address and the focus ring of the web link are drawn. In a list the copy icon is not drawn, and a web
// image is its host alone, as a link. With IMAGE_FIELD_CAPTURES set to a folder, it also saves screenshots of the list with
// a web image in it, in both themes, in English and Spanish, and of the list with a web address box open. The texts are the
// English ones of cms-editor/src/strings/en.ts, and the Spanish button names are those of cms-editor/src/strings/es.ts; this
// test does not import cms-editor (a cms-server test never does).
import {
  type Browser,
  chromium,
  type Frame,
  type Locator,
  type Page,
} from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { testFontEnabled } from '../helpers/browser-test-font.ts';
import { ROW_WORDS } from './block-words.ts';
import { chooseImage } from './public-image.ts';
import { renderedAt } from './rendered-at.ts';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
const PAGE = 'landing/long';
const PATH = '/landing/long';
/** Where the screenshots of a run go (an absolute folder). Unset, no screenshot is taken. */
const CAPTURE_DIR = process.env.IMAGE_FIELD_CAPTURES;
/** The pictures of the public folder: the first one is chosen into the second row, which then differs from the saved page. */
const SLIDE = '/images/service-slide-3.png';
/** A web address that is long enough to wrap in its tip. */
const WEB =
  'https://cdn.example.com/photos/services/the-long-folder-name/service-slide-number-12.png';

let browser: Browser | undefined;

beforeAll(async () => {
  browser = await chromium.launch({
    headless: true,
    executablePath:
      process.env.CHROME_PATH ??
      'C:/Program Files/Google/Chrome/Application/chrome.exe',
  });
}, 120_000);

afterAll(async () => {
  await browser?.close();
});

function browserOf(): Browser {
  if (browser === undefined) throw new Error('Chromium did not start');
  return browser;
}

/** The frame on the preview origin, whatever its path is now. */
function frameOf(page: Page, previewOrigin: string): Frame {
  const frame = page
    .frames()
    .find((item) => item.url().startsWith(previewOrigin));
  if (frame === undefined) throw new Error('no preview frame');
  return frame;
}

/** Opens landing/long in the form, and returns the first item of its services block, open. */
async function openFirstService(
  page: Page,
  cmsOrigin: string,
  previewOrigin: string,
  language?: 'es',
): Promise<Locator> {
  await page.goto(`${cmsOrigin}/editor/`);
  await renderedAt(page, '/').waitFor({ state: 'attached' });
  if (language !== undefined) {
    await page.locator('footer select').selectOption(language);
  }
  await frameOf(page, previewOrigin).evaluate((next) => {
    location.assign(next);
  }, PATH);
  await frameOf(page, previewOrigin).waitForURL(`**${PATH}`);
  await renderedAt(page, PATH).waitFor({ state: 'attached' });
  await page.locator('aside li', { hasText: PAGE }).getByRole('button').click();
  await page.locator(`section.form[data-document="${PAGE}"]`).waitFor();
  const services = page
    .getByRole('group', { name: /^Blocks/ })
    .locator('.list-row')
    .filter({
      has: page.locator(ROW_WORDS, { hasText: /^services$/i }),
    })
    .first();
  await services.locator(':scope > .row-head > .row-toggle').click();
  const item = services.locator('.list-row').first();
  await item.locator(':scope > .row-head > .row-toggle').click();
  return item;
}

/** The rows of the images of one item: each is a row of one value that holds an image. */
function imageRowsOf(item: Locator): Locator {
  return item
    .locator('.list-row.inline')
    .filter({ has: item.page().locator('.image-row') });
}

/** The list that holds the image rows of one item. */
function listOf(item: Locator): Locator {
  return imageRowsOf(item)
    .first()
    .locator(
      'xpath=ancestor::*[contains(concat(" ", normalize-space(@class), " "), " list-rows ")][1]',
    );
}

/**
 * Checks the open web address box of a list row: it sits in the row's text column, from the name's left edge to the row
 * end's right edge, and clear of the picture when the row has one.
 */
async function expectBoxInColumn(
  row: Locator,
  withPicture: boolean,
): Promise<void> {
  const measured = await row.evaluate((element) => {
    const box = element.querySelector('.address');
    const input = element.querySelector('.address input');
    const name = element.querySelector('.image-line');
    const end = element.querySelector('.row-end');
    const picture = element.querySelector('.thumbnail');
    if (box === null || input === null || name === null || end === null) {
      throw new Error('the row has no open box');
    }
    const at = box.getBoundingClientRect();
    return {
      left: at.left,
      right: at.right,
      inputWidth: input.getBoundingClientRect().width,
      nameLeft: name.getBoundingClientRect().left,
      endRight: end.getBoundingClientRect().right,
      pictureRight:
        picture === null ? undefined : picture.getBoundingClientRect().right,
    };
  });
  expect(Math.abs(measured.left - measured.nameLeft)).toBeLessThanOrEqual(1);
  expect(Math.abs(measured.right - measured.endRight)).toBeLessThanOrEqual(1);
  expect(measured.inputWidth).toBeGreaterThanOrEqual(120);
  if (withPicture) {
    expect(measured.pictureRight).toBeDefined();
    expect(measured.left).toBeGreaterThanOrEqual(measured.pictureRight ?? 0);
  } else {
    expect(measured.pictureRight).toBeUndefined();
  }
}

/** Chooses a picture into the second row of the images, and a web address into the third. */
async function changeImages(item: Locator): Promise<void> {
  await chooseImage(
    imageRowsOf(item).nth(1).getByRole('button', { name: 'Choose image' }),
    SLIDE,
  );
  const web = imageRowsOf(item).nth(2);
  await web.getByRole('button', { name: 'Web address' }).click();
  await web.locator('input[type="url"]').fill(WEB);
  await web.getByRole('button', { name: 'Use this address' }).click();
}

describe('The images of a list of single images, at /editor/ on the CMS origin', () => {
  it('draws each image as its picture beside its name and its row end, with its buttons under them at the default panel width', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const item = await openFirstService(page, cmsOrigin, previewOrigin);
        const image = imageRowsOf(item).first();
        await browserExpect(image.getByRole('group')).toHaveAccessibleName(
          /\S/,
        );
        await browserExpect(
          image.getByRole('button', { name: 'Copy path' }),
        ).toHaveCount(0);
        const measured = await image.evaluate((row) => {
          const box = (selector: string) => {
            const found = row.querySelector(selector);
            if (found === null) throw new Error(`no ${selector}`);
            return found.getBoundingClientRect();
          };
          const buttons = [...row.querySelectorAll('.actions button')].map(
            (button) => button.getBoundingClientRect(),
          );
          return {
            picture: box('.thumbnail'),
            name: box('.image-line'),
            end: box('.row-end'),
            tops: buttons.map((rect) => rect.top),
            bottom: Math.max(...buttons.map((rect) => rect.bottom)),
          };
        });
        const { picture, name, end } = measured;
        // The name and the row's end share the first line; the buttons come under them, all on one line.
        expect(
          Math.abs(end.top + end.height / 2 - (name.top + name.height / 2)),
        ).toBeLessThanOrEqual(8);
        expect(name.right).toBeLessThanOrEqual(end.left);
        expect(Math.min(...measured.tops)).toBeGreaterThanOrEqual(name.bottom);
        // With the system fonts the three buttons fit on one line at the default width, and the image is as high as its
        // picture. The test font is wider, so there the copy icon may take a line of its own and the row grows.
        if (!testFontEnabled()) {
          expect(
            Math.max(...measured.tops) - Math.min(...measured.tops),
          ).toBeLessThanOrEqual(1);
          expect(
            Math.abs(measured.bottom - picture.top - picture.height),
          ).toBeLessThanOrEqual(8);
        }
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('draws the tip of a path left to right, keeps the line of a web link unclipped, and draws the focus ring of the link', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const item = await openFirstService(page, cmsOrigin, previewOrigin);
        const image = imageRowsOf(item).first();
        // The tip of a path is drawn left to right: the path itself is set right to left.
        const path = image.locator('.image-line > .path');
        await path.hover();
        expect(
          await path.evaluate(
            (element) => getComputedStyle(element, '::after').direction,
          ),
        ).toBe('ltr');
        await image.getByRole('button', { name: 'Web address' }).click();
        await image.locator('input[type="url"]').fill(WEB);
        await image.getByRole('button', { name: 'Use this address' }).click();
        const external = image.locator('.image-line > .external');
        await browserExpect(external).toBeVisible();
        // In a list the web image is its host alone, as the link, with no badge; its whole address is in the tip.
        await browserExpect(external.getByRole('link')).toHaveText(
          'cdn.example.com',
        );
        await browserExpect(external.locator('.badge')).toHaveCount(0);
        await browserExpect(external).toHaveAttribute('data-tip', WEB);
        // The host is cut at its end, on the link itself, so the ring of the link is not clipped by its line.
        const cut = await external.getByRole('link').evaluate((link) => {
          const style = getComputedStyle(link);
          return {
            overflow: style.overflow,
            textOverflow: style.textOverflow,
            whiteSpace: style.whiteSpace,
          };
        });
        expect(cut).toStrictEqual({
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        });
        await external.hover();
        // The tip wraps (its text is not on one line), and the line does not clip the focus ring of the link.
        const tip = await external.evaluate((element) => ({
          whiteSpace: getComputedStyle(element, '::after').whiteSpace,
          overflow: getComputedStyle(element).overflow,
        }));
        expect(tip.whiteSpace).toBe('normal');
        expect(tip.overflow).toBe('visible');
        // A focus that shows its ring, as a keyboard focus does.
        await external
          .getByRole('link')
          .evaluate((link) =>
            (link as HTMLElement).focus({ focusVisible: true } as FocusOptions),
          );
        await browserExpect(external.getByRole('link')).toBeFocused();
        const ring = await external.getByRole('link').evaluate((link) => ({
          style: getComputedStyle(link).outlineStyle,
          width: getComputedStyle(link).outlineWidth,
        }));
        expect(ring.style).not.toBe('none');
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('opens the web address box of a list row in its text column, with a picture and without one', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const item = await openFirstService(page, cmsOrigin, previewOrigin);
        const withPicture = imageRowsOf(item).nth(0);
        await withPicture.getByRole('button', { name: 'Web address' }).click();
        await expectBoxInColumn(withPicture, true);
        await withPicture.getByRole('button', { name: 'Cancel' }).click();
        // A web image has no picture, so the box of its row is in the text column with no picture beside it.
        const web = imageRowsOf(item).nth(2);
        await web.getByRole('button', { name: 'Web address' }).click();
        await web.locator('input[type="url"]').fill(WEB);
        await web.getByRole('button', { name: 'Use this address' }).click();
        await web.getByRole('button', { name: 'Web address' }).click();
        await expectBoxInColumn(web, false);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('keeps the two buttons of an image on one line in Spanish at the default width, with the system fonts', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const item = await openFirstService(
          page,
          cmsOrigin,
          previewOrigin,
          'es',
        );
        const image = imageRowsOf(item).first();
        await browserExpect(
          image.getByRole('button', { name: 'Elegir imagen' }),
        ).toBeVisible();
        await browserExpect(
          image.getByRole('button', { name: 'Dirección web' }),
        ).toBeVisible();
        // The test font is wider, so the buttons may take a line each there.
        if (!testFontEnabled()) {
          const tops = await image
            .locator('.actions button')
            .evaluateAll((buttons) =>
              buttons.map((button) => button.getBoundingClientRect().top),
            );
          expect(tops).toHaveLength(2);
          expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(1);
        }
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it.skipIf(CAPTURE_DIR === undefined)(
    'saves the images of the services list with a web image in it, in both themes and in English and Spanish',
    async () => {
      await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
        const light = await browserOf().newContext();
        const dark = await browserOf().newContext();
        try {
          const lightPage = await light.newPage();
          await lightPage.emulateMedia({ colorScheme: 'light' });
          const item = await openFirstService(
            lightPage,
            cmsOrigin,
            previewOrigin,
          );
          await changeImages(item);
          const list = listOf(item);
          await list.screenshot({
            path: `${CAPTURE_DIR}/services-list-light.png`,
          });
          await imageRowsOf(item)
            .nth(0)
            .getByRole('button', { name: 'Web address' })
            .click();
          await list.screenshot({
            path: `${CAPTURE_DIR}/services-list-box-light.png`,
          });
          await imageRowsOf(item)
            .nth(0)
            .getByRole('button', { name: 'Cancel' })
            .click();
          await lightPage.locator('footer select').selectOption('es');
          await list.screenshot({
            path: `${CAPTURE_DIR}/services-list-es-light.png`,
          });

          const darkPage = await dark.newPage();
          await darkPage.emulateMedia({ colorScheme: 'dark' });
          const darkItem = await openFirstService(
            darkPage,
            cmsOrigin,
            previewOrigin,
          );
          await changeImages(darkItem);
          const darkList = listOf(darkItem);
          await darkList.screenshot({
            path: `${CAPTURE_DIR}/services-list-dark.png`,
          });
          await darkPage.locator('footer select').selectOption('es');
          await darkList.screenshot({
            path: `${CAPTURE_DIR}/services-list-es-dark.png`,
          });
        } finally {
          await dark.close();
          await light.close();
        }
      });
    },
    300_000,
  );
});
