// Browser. What stays at the top of the form in the real editor on the sample site: the slim bar that comes once the heading
// has scrolled away. A field that is revealed or focused does not end under it, by each way of revealing one, in the two-pane layout and in the narrow one. The texts
// are the English ones of cms-editor/src/strings/en.ts; this test does not import cms-editor.
import {
  type Browser,
  type BrowserContext,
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

interface Editor {
  readonly page: Page;
  readonly frame: () => Frame;
}

async function withEditor(
  viewport: { readonly width: number; readonly height: number },
  run: (editor: Editor) => Promise<void>,
): Promise<void> {
  await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
    if (browser === undefined) throw new Error('Chromium did not start');
    const context: BrowserContext = await browser.newContext({ viewport });
    try {
      const page = await context.newPage();
      await page.goto(`${cmsOrigin}/editor/`);
      await renderedAt(page, '/').waitFor({ state: 'attached' });
      await run({
        page,
        frame: () => {
          const frame = page
            .frames()
            .find((item) => item.url().startsWith(previewOrigin));
          if (frame === undefined) throw new Error('no preview frame');
          return frame;
        },
      });
    } finally {
      await context.close();
    }
  });
}

/** Opens the post by its row in the blog list's page list: the preview stays on the list, so the link to its page shows. */
async function openPostFromBlog({ page, frame }: Editor): Promise<void> {
  await frame().evaluate(() => location.assign('/blog'));
  await renderedAt(page, '/blog').waitFor({ state: 'attached' });
  await page.locator(`aside li[data-key="${POST}"] > button`).click();
  await page.locator(`section.form[data-document="${POST}"]`).waitFor();
}

/** Scrolls the form by the pane, or by the page where the layout is one column. */
async function scrollForm(page: Page, to: number): Promise<void> {
  await page.evaluate((top) => {
    const pane = document.querySelector('.pane-scroll');
    if (pane !== null && pane.scrollHeight > pane.clientHeight)
      pane.scrollTop = top;
    else document.documentElement.scrollTop = top;
  }, to);
}

/** The bottom of the bar at the top of the form, from the top of the window. */
const coveredTo = (page: Page): Promise<number> =>
  page.evaluate(
    () =>
      document.querySelector('.form-bar:not([hidden])')?.getBoundingClientRect()
        .bottom ?? 0,
  );

/** Whether the focused control of the form is under nothing that stays at the top, once the editor has settled. */
async function expectClear(page: Page): Promise<void> {
  await browserExpect
    .poll(async () => {
      const [top, covered] = await Promise.all([
        page.evaluate(
          () => document.activeElement?.getBoundingClientRect().top ?? -1,
        ),
        coveredTo(page),
      ]);
      return top - covered;
    })
    .toBeGreaterThanOrEqual(0);
}

const boxOf = async (locator: Locator) => {
  const box = await locator.boundingBox();
  if (box === null) throw new Error('not shown');
  return box;
};

/** Where each field's label is, from the top of the form: a scroll moves the form, not them. */
const layoutOf = (page: Page) =>
  page.evaluate(() => {
    const form = document.querySelector('section.form');
    const top = form?.getBoundingClientRect().top ?? 0;
    return [...document.querySelectorAll('section.form .field .label')].map(
      (label) => Math.round(label.getBoundingClientRect().top - top),
    );
  });

describe('the top of the form', () => {
  it('keeps a slim bar at the top, moves nothing, and keeps the place as the preview goes to the post', async () => {
    await withEditor({ width: 1280, height: 700 }, async (editor) => {
      const { page, frame } = editor;
      await openPostFromBlog(editor);
      const bar = page.locator('.form-bar');
      const own = page.getByRole('button', { name: 'See its page' });
      await browserExpect(bar).toBeHidden();
      await browserExpect(own).toBeVisible();
      // The heading's first line is level with the middle of the preview's toolbar.
      const header = await boxOf(page.locator('.editor-header'));
      expect(header.y + header.height / 2).toBeCloseTo(27, 0);
      const before = await layoutOf(page);
      // The long name gives way, not the key.
      const cut = (selector: string) =>
        page
          .locator(selector)
          .evaluate((el) => el.scrollWidth > el.clientWidth);
      expect(await cut('.doc-title > h2')).toBe(true);
      expect(await cut('.doc-title > .doc-id')).toBe(false);

      await scrollForm(page, 500);
      await browserExpect(bar).toBeVisible();
      expect(await layoutOf(page)).toEqual(before);
      const pane = await boxOf(page.locator('.pane-scroll'));
      const barBox = await boxOf(bar);
      expect(barBox.y).toBe(pane.y);
      expect(barBox.height).toBe(44);
      await browserExpect(page.locator('.bar-back')).toHaveText('By page');
      // With no trail, the name has the room there is.
      expect((await boxOf(page.locator('.bar-name'))).width).toBeGreaterThan(
        barBox.width / 2,
      );

      // A focus on what stays at the top scrolls nothing.
      const scrolled = () =>
        page.evaluate(
          () => document.querySelector('.pane-scroll')?.scrollTop ?? -1,
        );
      const at = await scrolled();
      await page.locator('.bar-back').focus();
      expect(await scrolled()).toBe(at);
      // Scrolled back to the top from the bar, the focus goes to the document's name, not to the body.
      await page.locator('.bar-back').focus();
      await scrollForm(page, 0);
      await browserExpect(
        page.locator('[data-document-heading]'),
      ).toBeFocused();
      expect(await scrolled()).toBe(0);

      // A focus on a field above the view brings it in below the bar.
      await scrollForm(page, 2000);
      const title = page.locator('section.form input[type="text"]').first();
      await title.evaluate((input: HTMLElement) => input.focus());
      await expectClear(page);
      await title.fill('A title not saved yet');

      // A press on the link with a field focused, the form a little scrolled: the field keeps the focus and its place, and the
      // form's scroll takes up the line that the link leaves.
      await scrollForm(page, 30);
      await title.evaluate((input: HTMLElement) =>
        input.focus({ preventScroll: true }),
      );
      const place = (await boxOf(title)).y;
      // A press where the link is: "click" on a locator would scroll the form first.
      const target = await boxOf(own);
      await page.mouse.click(
        target.x + target.width / 2,
        target.y + target.height / 2,
      );
      await renderedAt(page, `/${POST}`).waitFor({ state: 'attached' });
      await browserExpect(own).toHaveCount(0);
      await browserExpect(title).toBeFocused();
      await browserExpect(title).toHaveValue('A title not saved yet');
      await browserExpect.poll(async () => (await boxOf(title)).y).toBe(place);
      await browserExpect(page.locator('.panel-back')).toHaveAttribute(
        'title',
        'By page',
      );

      await page.locator('.panel-back').click();
      await renderedAt(page, '/blog').waitFor({ state: 'attached' });
      expect(new URL(frame().url()).pathname).toBe('/blog');
      await browserExpect(page.locator('section.form')).toHaveCount(0);
    });
  }, 240_000);

  for (const viewport of [
    { width: 1280, height: 700 },
    { width: 700, height: 700 },
  ]) {
    it(`reveals a clicked text below the bar, at ${viewport.width} px`, async () => {
      await withEditor(viewport, async (editor) => {
        const { page } = editor;
        await openPostFromBlog(editor);
        await page.getByRole('button', { name: 'See its page' }).click();
        await renderedAt(page, `/${POST}`).waitFor({ state: 'attached' });
        // What the page shows of each field comes after its render, and adds a line under one: in one column that
        // moves the preview. The press is aimed once the line is there.
        await page
          .getByText("In the page's information, not visible")
          .waitFor();
        await scrollForm(page, 100_000);
        await clickInFrame(
          page,
          page.frameLocator('#preview').locator('h1').first(),
        );
        await browserExpect(
          page.locator('section.form input[type="text"]').first(),
        ).toBeFocused();
        await expectClear(page);
      });
    }, 240_000);
  }

  it('names the section at the top, and a step of the trail lands its field below the bar', async () => {
    await withEditor({ width: 1280, height: 600 }, async ({ page }) => {
      await page
        .locator('aside li[data-key="homepage/-index"] > button')
        .click();
      await page
        .locator('section.form[data-document="homepage/-index"]')
        .waitFor();
      await page
        .locator(
          `.list-row[data-path='["data","feature","features",0]'] > .row-head > .row-toggle`,
        )
        .click();
      const name = page.locator('#field-feature-features-0-name');
      await name.focus();
      await name.evaluate((input) => input.scrollIntoView({ block: 'center' }));
      const trail = page.locator('.form-bar nav li');
      // The steps between the first and the last fold on a line this short.
      await browserExpect(trail).toHaveText(['Feature', '…', 'Name']);
      // Scrolled to the end, the focused field is out of view: the trail is of what is at the top.
      await scrollForm(page, 100_000);
      await browserExpect(trail.filter({ hasText: 'Name' })).toHaveCount(0);

      await scrollForm(page, 0);
      await name.evaluate((input) => input.scrollIntoView({ block: 'center' }));
      await page
        .locator('.form-bar nav')
        .getByRole('button', { name: 'Feature', exact: true })
        .click();
      await expectClear(page);
    });
  }, 240_000);

  it('keeps a trail shown in full on the 44 px of the bar, and reachable, in a narrow window', async () => {
    await withEditor({ width: 360, height: 700 }, async ({ page, frame }) => {
      await frame().evaluate(() => location.assign('/landing/long'));
      await renderedAt(page, '/landing/long').waitFor({ state: 'attached' });
      await page.locator('aside li[data-key="landing/long"] > button').click();
      for (const row of ['["blocks",2]', '["blocks",2,"items",0]'])
        await page
          .locator(`.list-row[data-path='${row}'] > .row-head > .row-toggle`)
          .click();
      await page
        .locator(`details[data-path='["blocks",2,"items",0,"button"]']`)
        .evaluate((group: HTMLDetailsElement) => {
          group.open = true;
        });
      await page
        .locator('#field-blocks-2-items-0-button-label')
        .evaluate((input: HTMLElement) => {
          input.focus();
          input.scrollIntoView({ block: 'center' });
        });
      const bar = page.locator('.form-bar');
      const more = bar.getByRole('button', {
        name: 'Show the steps in between',
      });
      await more.press('Enter');
      const steps = bar.getByRole('listitem');
      await browserExpect(steps).toHaveCount(6);
      await browserExpect(steps.nth(1).getByRole('button')).toBeFocused();
      await browserExpect(steps.nth(1)).toBeInViewport({ ratio: 1 });
      await browserExpect(bar.locator('.bar-name')).toBeHidden();
      // The back button is its arrow alone, and keeps its name.
      await browserExpect(bar.locator('.panel-back-name')).toBeHidden();
      await browserExpect(bar.locator('.bar-back')).toHaveAccessibleName(
        /^Back to /,
      );

      const barBox = await boxOf(bar);
      expect(barBox.height).toBe(44);
      for (const step of await steps.all()) {
        const box = await boxOf(step);
        expect(box.y).toBeGreaterThanOrEqual(barBox.y);
        expect(box.y + box.height).toBeLessThanOrEqual(barBox.y + 44);
      }
      // It does not all fit: the line scrolls, and a Tab gets to its end.
      expect(
        await bar
          .locator('ol')
          .evaluate((line) => line.scrollWidth - line.clientWidth),
      ).toBeGreaterThan(0);
      for (let press = 0; press < 4; press += 1)
        await page.keyboard.press('Tab');
      await browserExpect(steps.last()).toBeFocused();
      await browserExpect(steps.last()).toBeInViewport({ ratio: 1 });
      expect((await boxOf(bar)).height).toBe(44);
    });
  }, 240_000);

  it('lands a place of a refused delete below the bar', async () => {
    await withEditor({ width: 1280, height: 600 }, async ({ page }) => {
      await page.getByRole('tab', { name: 'All site content' }).click();
      await page
        .locator('[data-tree-id="collection:authors"] > .tree-row')
        .click();
      await page
        .locator('[data-tree-id="document:authors/ana-torres"]')
        .click();
      await page
        .locator('section.form[data-document="authors/ana-torres"]')
        .waitFor();
      await page
        .locator('.form-delete')
        .getByRole('button', { name: 'Delete', exact: true })
        .click();
      const place = page.locator('.form-delete .delete-place').first();
      await place.click();
      await browserExpect(
        page.locator('section.form[data-document="authors/ana-torres"]'),
      ).toHaveCount(0);
      await browserExpect(page.locator('section.form :focus')).toHaveCount(1);
      await expectClear(page);
    });
  }, 240_000);
});
