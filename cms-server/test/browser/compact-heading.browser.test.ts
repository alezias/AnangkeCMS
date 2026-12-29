// Browser. The heading of the open document in the real editor on the sample site, and how its page gets into the preview.
// Only the blog collection has a permalink there, so a post has a page of its own and an author has none. A post opened from
// the content tree shows its page; one opened by a click in the preview or a row of the list leaves the preview where it is,
// and the link in the heading takes it to the post's page. The heading is in order and nothing in it moves when its switch
// is pressed.
// The texts are the English ones of cms-editor/src/strings/en.ts; this test does not import cms-editor.
import {
  type Browser,
  chromium,
  type Frame,
  type Locator,
  type Page,
} from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { clickInFrame } from './frame-click.ts';
import { renderedAt } from './rendered-at.ts';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
const POST = 'blog/blog-5';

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

/** The editor on a fresh page, with the home page of the preview rendered. */
async function withEditor(
  run: (page: Page, frame: () => Frame) => Promise<void>,
): Promise<void> {
  await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
    if (browser === undefined) throw new Error('Chromium did not start');
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    try {
      const page = await context.newPage();
      await page.goto(`${cmsOrigin}/editor/`);
      await rendered(page, '/');
      await run(page, () => {
        const frame = page
          .frames()
          .find((item) => item.url().startsWith(previewOrigin));
        if (frame === undefined) throw new Error('no preview frame');
        return frame;
      });
    } finally {
      await context.close();
    }
  });
}

async function rendered(page: Page, path: string): Promise<void> {
  await renderedAt(page, path).waitFor({ state: 'attached' });
}

/** Moves the frame to a page of the site, as a link in it would. */
async function go(page: Page, frame: Frame, path: string): Promise<void> {
  await frame.evaluate((next) => location.assign(next), path);
  await rendered(page, path);
}

/** Opens a document from the content tree, opening its collection when it is closed. */
async function openFromTree(page: Page, key: string): Promise<void> {
  const collection = key.slice(0, key.indexOf('/'));
  await page.getByRole('tab', { name: 'All site content' }).click();
  const row = page.locator(`[data-tree-id="document:${key}"]`);
  const branch = page.locator(
    `[data-tree-id="collection:${collection}"] > .tree-row`,
  );
  await branch.waitFor();
  if (!(await row.isVisible())) await branch.click();
  await row.click();
  await formOf(page, key).waitFor();
}

function seeItsPage(page: Page): Locator {
  return page.getByRole('button', { name: 'See its page' });
}

function formOf(page: Page, key: string): Locator {
  return page.locator(`section.form[data-document="${key}"]`);
}

/** The top of each part of the heading and of the first field, from the top of the window, to a tenth of a pixel. */
async function tops(page: Page): Promise<number[]> {
  return page.evaluate(() =>
    [
      '.editor-header',
      'section.form .doc-title',
      'section.form .visibility-row',
      'section.form .field .label',
    ].map((selector) => {
      const element = document.querySelector(selector);
      if (element === null) throw new Error(`no ${selector}`);
      return Math.round(element.getBoundingClientRect().top * 10) / 10;
    }),
  );
}

describe('the heading of the open document, and its page in the preview', () => {
  it('shows the page of a post opened from the tree while on Home, and keeps the post open with its unsaved change', async () => {
    await withEditor(async (page, frame) => {
      await openFromTree(page, POST);
      await rendered(page, `/${POST}`);
      const title = formOf(page, POST).locator('input[type="text"]').first();
      await title.fill('A title not saved yet');
      await page.locator('.panel-back').click();
      await go(page, frame(), '/');

      await openFromTree(page, POST);
      await frame().waitForURL(`**/${POST}`);
      await rendered(page, `/${POST}`);
      await browserExpect(formOf(page, POST)).toBeVisible();
      await browserExpect(title).toHaveValue('A title not saved yet');
      await browserExpect(seeItsPage(page)).toHaveCount(0);
    });
  }, 240_000);

  it('leaves the preview where it is for an author opened from the tree', async () => {
    await withEditor(async (page, frame) => {
      const asked: string[] = [];
      page.on('request', (request) => {
        if (request.url().includes('/api/preview-url'))
          asked.push(request.url());
      });
      await page.getByRole('tab', { name: 'All site content' }).click();
      await page
        .locator('[data-tree-id="collection:authors"] > .tree-row')
        .click();
      await page.locator('[data-tree-id^="document:authors/"]').first().click();
      await page.locator('section.form h2').waitFor();
      await browserExpect(seeItsPage(page)).toHaveCount(0);
      expect(asked).toEqual([]);
      expect(new URL(frame().url()).pathname).toBe('/');
    });
  }, 240_000);

  it('leaves the preview for a post clicked on the blog list, and the link reached by the keyboard shows the post', async () => {
    await withEditor(async (page, frame) => {
      await go(page, frame(), '/blog');
      await clickInFrame(
        page,
        page.frameLocator('#preview').locator(`a[href$="/${POST}"]`).first(),
      );
      await formOf(page, POST).waitFor();
      const link = seeItsPage(page);
      await browserExpect(link).toBeVisible();
      expect(new URL(frame().url()).pathname).toBe('/blog');

      await page.locator('section.form h2').focus();
      await page.keyboard.press('Tab');
      await browserExpect(link).toBeFocused();
      await page.keyboard.press('Enter');
      await rendered(page, `/${POST}`);
      await browserExpect(link).toHaveCount(0);
      await browserExpect(page.locator('section.form h2')).toBeFocused();
      await browserExpect(formOf(page, POST)).toBeVisible();
    });
  }, 240_000);

  it('keeps unsaved text from the list to the post, back by the arrow and by the back link', async () => {
    await withEditor(async (page, frame) => {
      const row = page.locator(`#list-view li[data-key="${POST}"] > button`);
      const title = formOf(page, POST).locator('input[type="text"]').first();
      const link = seeItsPage(page);
      await go(page, frame(), '/blog');
      await row.click();
      await title.fill('A title not saved yet');
      await browserExpect(page.locator('.panel-back')).toHaveText('By page');

      await link.click();
      await rendered(page, `/${POST}`);
      await browserExpect(title).toHaveValue('A title not saved yet');
      await browserExpect(title).toBeFocused();
      await browserExpect(page.locator('.panel-back')).toHaveText('By page');
      // The arrow moves the preview back, as a link of the page does.
      await page
        .getByRole('button', { name: 'Previous page', exact: true })
        .click();
      await rendered(page, '/blog');
      await browserExpect(page.locator('section.form')).toHaveCount(0);

      await row.click();
      await browserExpect(title).toHaveValue('A title not saved yet');
      await link.click();
      await rendered(page, `/${POST}`);
      await page.locator('.panel-back').click();
      await rendered(page, '/blog');
      await browserExpect(page.locator('section.form')).toHaveCount(0);
      await browserExpect(row).toBeVisible();
      await row.click();
      await browserExpect(title).toHaveValue('A title not saved yet');
    });
  }, 240_000);

  it('has no link for a post that was never saved', async () => {
    await withEditor(async (page) => {
      await page.getByRole('tab', { name: 'All site content' }).click();
      await page.getByRole('button', { name: 'New document' }).click();
      const create = page.locator('form.content-create');
      await create.locator('select').first().selectOption('blog');
      await create.locator('input[type="text"]').fill('A new one');
      await create.getByRole('button', { name: 'Create' }).click();
      await formOf(page, 'blog/a-new-one').waitFor();
      await browserExpect(seeItsPage(page)).toHaveCount(0);
      expect(await page.locator('.panel-back').textContent()).toBe(
        'All site content',
      );
    });
  }, 240_000);

  it('cuts a long key before the link, and puts the link on its own line in a narrow panel', async () => {
    await withEditor(async (page, frame) => {
      await go(page, frame(), '/blog');
      await page.locator(`#list-view li[data-key="${POST}"] > button`).click();
      const link = seeItsPage(page);
      const key = page.locator('.doc-title > .doc-id');
      await browserExpect(link).toBeVisible();
      await key.evaluate((element) => {
        element.textContent = 'blog/a-key-that-goes-on-and-on-and-on-and-on';
      });
      const measure = async () => {
        const [text, end] = await Promise.all([
          key.boundingBox(),
          link.boundingBox(),
        ]);
        return {
          cut: await key.evaluate((el) => el.scrollWidth > el.clientWidth),
          linkCut: await link.evaluate((el) => el.scrollWidth > el.clientWidth),
          under: (end?.y ?? 0) >= (text?.y ?? 0) + (text?.height ?? 0),
        };
      };
      expect(await measure()).toEqual({
        cut: true,
        linkCut: false,
        under: false,
      });

      await page.getByRole('separator', { name: 'Resize panel' }).press('Home');
      expect(await measure()).toMatchObject({ linkCut: false, under: true });
    });
  }, 240_000);

  it('is in order, and nothing moves when the switch is pressed and its bubble shows', async () => {
    await withEditor(async (page) => {
      await openFromTree(page, POST);
      await rendered(page, `/${POST}`);
      const control = page.getByRole('switch', {
        name: 'Show this page on the site',
      });
      await browserExpect(page.locator('nav.breadcrumbs li')).toHaveCount(0);
      const bubble = page.locator('.visibility-bubble');
      await browserExpect(bubble).toHaveCSS('opacity', '0');
      const before = await tops(page);
      expect(before).toEqual([...before].sort((a, b) => a - b));

      await control.click();
      await browserExpect(control).not.toBeChecked();
      await browserExpect(bubble).toHaveCSS('opacity', '1');
      await browserExpect(bubble).toContainText(
        "Visitors won't see it once you publish.",
      );
      // The bubble is over the switch's row, inside the panel, and clear of the document's name.
      const [above, row, pane, name] = await Promise.all(
        [
          bubble,
          page.locator('.visibility-row'),
          page.locator('.pane-scroll'),
          page.locator('section.form h2'),
        ].map((part) => part.boundingBox()),
      );
      expect(above?.y ?? 0).toBeGreaterThanOrEqual(
        (name?.y ?? 0) + (name?.height ?? 0),
      );
      expect((above?.y ?? 0) + (above?.height ?? 0)).toBeLessThanOrEqual(
        row?.y ?? 0,
      );
      expect((above?.x ?? 0) + (above?.width ?? 0)).toBeLessThanOrEqual(
        (pane?.x ?? 0) + (pane?.width ?? 0),
      );
      expect(await tops(page)).toEqual(before);

      await page.keyboard.press('Escape');
      await browserExpect(bubble).toHaveCSS('opacity', '0');
    });
  }, 240_000);
});
