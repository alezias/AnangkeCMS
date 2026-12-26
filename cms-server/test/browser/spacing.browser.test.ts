// Browser. The room the editor's bars and the new document form take, at 1440x900 and 1024x768, in English and Spanish:
// the status bar at the foot of the window is about 11% lower than it was (47 px against 53 px) with a shorter, narrower language
// select; the save bar shows the message of the last action under the drawers; and the new
// document form keeps one rhythm between its fields, its id line and its button pair, whose two buttons share a shape. The
// texts are those of cms-editor/src/strings/en.ts and es.ts; this test does not import cms-editor (a cms-server test never does).
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Page,
  type Route,
} from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
const HOME = 'homepage/-index';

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

const SIZES = [
  { width: 1440, height: 900 },
  { width: 1024, height: 768 },
];

const EN = {
  locale: 'en-US',
  contentTab: 'All site content',
  newDocument: 'New document',
  createDocument: 'Create',
  cancel: 'Cancel',
} as const;

const ES = {
  locale: 'es-ES',
  contentTab: 'Todo el contenido',
  newDocument: 'Nuevo documento',
  createDocument: 'Crear',
  cancel: 'Cancelar',
} as const;

const LANGUAGES = [EN, ES] as const;

/** The editor, with its first render done: the home page's documents are listed. */
async function openEditor(page: Page, cmsOrigin: string): Promise<void> {
  await page.goto(`${cmsOrigin}/editor/`);
  await page.locator(`#list-panel-page li[data-key="${HOME}"]`).waitFor();
}

/** The CMS's own answer to the page's request. Node does not resolve `cms.localhost`, so the fetch goes to 127.0.0.1. */
function cmsAnswer(route: Route) {
  const url = new URL(route.request().url());
  url.hostname = '127.0.0.1';
  return route.fetch({ url: url.toString() });
}

describe('the room of the bars and of the new document form, on the sample site', () => {
  it.each(
    LANGUAGES.flatMap((language) =>
      SIZES.map((size) => ({ ...language, ...size })),
    ),
  )(
    'makes the status bar 10 to 15% lower than its former 53 px, with a language select of 32 x at most 84 px: $locale at $width x $height',
    async ({ locale, width, height }) => {
      await withRig(BUNDLE, async ({ cmsOrigin }) => {
        const context: BrowserContext = await browserOf().newContext({
          locale,
          viewport: { width, height },
        });
        try {
          const page = await context.newPage();
          await openEditor(page, cmsOrigin);
          const bar = await page.evaluate(() => {
            const footer = document.querySelector('main > footer');
            const select = footer?.querySelector('.language select');
            if (footer === null || footer === undefined)
              throw new Error('no status bar');
            if (select === null || select === undefined)
              throw new Error('no language select');
            return {
              footer: footer.getBoundingClientRect().height,
              select: select.getBoundingClientRect().height,
              selectWidth: select.getBoundingClientRect().width,
              bottom: footer.getBoundingClientRect().bottom,
              innerHeight: window.innerHeight,
            };
          });
          expect(bar.footer).toBeGreaterThanOrEqual(53 * 0.85);
          expect(bar.footer).toBeLessThanOrEqual(53 * 0.9);
          expect(bar.select).toBe(32);
          expect(bar.selectWidth).toBeLessThanOrEqual(84);
          expect(bar.bottom).toBe(bar.innerHeight);
        } finally {
          await context.close();
        }
      });
    },
    240_000,
  );

  it.each([
    { ...EN, width: 1440, height: 900 },
    { ...ES, width: 1024, height: 768 },
  ] as const)(
    'puts the message of the last action under the saved drawer, over buttons that stay on one row: $locale at $width x $height',
    async ({ locale, width, height }) => {
      await withRig(BUNDLE, async ({ cmsOrigin }) => {
        const context: BrowserContext = await browserOf().newContext({
          locale,
          viewport: { width, height },
        });
        try {
          const page = await context.newPage();
          await openEditor(page, cmsOrigin);
          // The list of changes is kept as the save left it, so the saved drawer stays counted beside the message that the publish leaves.
          let kept: string | undefined;
          let last = '';
          await page.route('**/api/changes', async (route) => {
            if (route.request().method() !== 'GET') return route.continue();
            if (kept !== undefined)
              return route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: kept,
              });
            const answer = await cmsAnswer(route);
            last = await answer.text();
            return route.fulfill({ response: answer, body: last });
          });
          await page
            .locator(`#list-panel-page li[data-key="${HOME}"] > button`)
            .first()
            .click();
          await page
            .locator(`section.form[data-document="${HOME}"] input[type="text"]`)
            .first()
            .fill('Edited for the notices');
          await page.keyboard.press('ControlOrMeta+s');
          const saved = page.locator('.save-bar .drawer-saved .drawer-toggle');
          await saved.waitFor();
          await browserExpect(
            page.locator('.save-bar .bar-messages'),
          ).toHaveCount(0);
          kept = last;
          // A publish that worked is told under the buttons; one that failed is a message over them.
          await page.route('**/api/publish', (route) =>
            route.request().method() === 'POST'
              ? route.fulfill({
                  status: 500,
                  json: {
                    error: 'publish-failed',
                    message: 'The publish failed.',
                  },
                })
              : route.continue(),
          );
          await page.locator('.save-actions > button').last().click();
          const message = page.locator('.save-bar .bar-messages p');
          await message.first().waitFor();
          await browserExpect(saved).toBeVisible();
          const place = await page.evaluate(() => {
            const boxOf = (selector: string) => {
              const box = document
                .querySelector(selector)
                ?.getBoundingClientRect();
              if (box === undefined) throw new Error(`no ${selector}`);
              return box;
            };
            const bar = boxOf('#editor-pane > .save-bar');
            const pane = boxOf('#editor-pane');
            const buttons = [
              ...document.querySelectorAll('.save-actions > button'),
            ].map((button) => button.getBoundingClientRect());
            return {
              line: boxOf('.save-bar .drawer-saved .drawer-line'),
              message: boxOf('.save-bar .bar-messages p'),
              share: bar.height / pane.height,
              barBottom: bar.bottom,
              paneBottom: pane.bottom,
              buttonTops: [...new Set(buttons.map((item) => item.top))],
              buttonTop: Math.min(...buttons.map((item) => item.top)),
            };
          });
          expect(place.message.top).toBeGreaterThanOrEqual(place.line.bottom);
          expect(place.message.bottom).toBeLessThanOrEqual(place.buttonTop);
          expect(place.share).toBeLessThanOrEqual(0.35);
          expect(place.barBottom).toBeCloseTo(place.paneBottom, 0);
          expect(place.buttonTops).toHaveLength(1);
        } finally {
          await context.close();
        }
      });
    },
    240_000,
  );

  it.each(
    LANGUAGES.flatMap((language) =>
      SIZES.map((size) => ({ ...language, ...size })),
    ),
  )(
    'keeps one 12 px rhythm between the fields and the id line of the new document form, 16 px above its button pair, and gives the pair one shape: $locale at $width x $height',
    async ({ locale, contentTab, newDocument, width, height }) => {
      await withRig(BUNDLE, async ({ cmsOrigin }) => {
        const context: BrowserContext = await browserOf().newContext({
          locale,
          viewport: { width, height },
        });
        try {
          const page = await context.newPage();
          await openEditor(page, cmsOrigin);
          await page.getByRole('tab', { name: contentTab }).click();
          await page.getByRole('button', { name: newDocument }).click();
          const form = page.locator('form.content-create');
          await form.locator('input[type="text"]').fill('Spring Notes');
          await form.locator('.content-create-id').waitFor();
          const place = await form.evaluate((element) => {
            const box = (item: Element) => item.getBoundingClientRect();
            const labels = [...element.querySelectorAll(':scope > label')];
            // The fields, the line about the fixed collections and the id line, in the order they are in.
            const above12 = [
              ...element.querySelectorAll(
                ':scope > label, :scope > .content-create-fixed, :scope > .content-create-id',
              ),
            ];
            const buttons = [
              ...element.querySelectorAll('.content-create-actions > button'),
            ];
            if (element.querySelector('.content-create-id') === null)
              throw new Error('no id line');
            const blocks = [...above12, buttons[0]].filter(
              (item): item is Element => item !== undefined,
            );
            const gaps: number[] = [];
            let above: Element | undefined;
            for (const item of blocks) {
              if (above !== undefined)
                gaps.push(box(item).top - box(above).bottom);
              above = item;
            }
            return {
              gaps,
              pairGap:
                buttons.length === 2 && buttons[0] && buttons[1]
                  ? box(buttons[1]).left - box(buttons[0]).right
                  : -1,
              shapes: buttons.map((button) => {
                const style = getComputedStyle(button);
                return {
                  height: box(button).height,
                  radius: style.borderTopLeftRadius,
                  clipped: button.scrollWidth > button.clientWidth,
                };
              }),
              labels: labels.length,
              fixedLines: above12.filter((item) =>
                item.matches('.content-create-fixed'),
              ).length,
            };
          });
          const rounded = place.gaps.map((gap) => Math.round(gap * 10) / 10);
          expect(place.labels).toBeGreaterThanOrEqual(2);
          expect(place.fixedLines).toBe(1);
          // Between the fields, the fixed line and the id line: 12 px each; then the id line to the button pair: 12 px and 4 px more.
          expect(rounded.slice(0, -1).every((gap) => gap === 12)).toBe(true);
          expect(rounded.at(-1)).toBe(16);
          expect(Math.round(place.pairGap * 10) / 10).toBe(12);
          expect(place.shapes).toStrictEqual([
            { height: 40, radius: '8px', clipped: false },
            { height: 40, radius: '8px', clipped: false },
          ]);
        } finally {
          await context.close();
        }
      });
    },
    240_000,
  );

  it('fits the new document form with the longest type list in the window at 1024 x 768 in Spanish: the buttons in view, no scroll', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context: BrowserContext = await browserOf().newContext({
        locale: ES.locale,
        viewport: { width: 1024, height: 768 },
      });
      try {
        const page = await context.newPage();
        await openEditor(page, cmsOrigin);
        await page.getByRole('tab', { name: ES.contentTab }).click();
        await page.getByRole('button', { name: ES.newDocument }).click();
        const form = page.locator('form.content-create');
        const collection = form.locator('select').first();
        // The collection whose document type list is the longest: a list that is not shown, when there is none, is 0.
        const typesOf = async (): Promise<number> =>
          (await form.locator('select').count()) > 1
            ? await form.locator('select').nth(1).locator('option').count()
            : 0;
        let longest = { name: '', count: 0 };
        for (const name of await collection
          .locator('option')
          .allTextContents()) {
          await collection.selectOption(name);
          const count = await typesOf();
          if (count > longest.count) longest = { name, count };
        }
        expect(longest.count).toBeGreaterThan(1);
        await collection.selectOption(longest.name);
        await form.locator('input[type="text"]').fill('Spring Notes');
        await form.locator('.content-create-id').waitFor();
        expect(await typesOf()).toBe(longest.count);
        const place = await page.evaluate(() => {
          const pane = document.querySelector<HTMLElement>('.pane-scroll');
          const dialog = document.querySelector<HTMLElement>(
            'form.content-create',
          );
          if (pane === null || dialog === null)
            throw new Error('no pane or form');
          const paneBox = pane.getBoundingClientRect();
          const dialogBox = dialog.getBoundingClientRect();
          const buttons = [
            ...dialog.querySelectorAll('.content-create-actions > button'),
          ].map((button) => button.getBoundingClientRect().bottom);
          return {
            innerHeight: window.innerHeight,
            paneScrollTop: pane.scrollTop,
            paneBottom: paneBox.bottom,
            dialogBottom: dialogBox.bottom,
            buttonBottom: Math.max(...buttons),
          };
        });
        // The whole form is in the window, its buttons are above the bottom of the pane, and the pane has not scrolled.
        expect(place.paneScrollTop).toBe(0);
        expect(place.dialogBottom).toBeLessThanOrEqual(place.innerHeight);
        expect(place.buttonBottom).toBeLessThanOrEqual(place.paneBottom);
        await browserExpect(
          form.getByRole('button', { name: ES.createDocument }),
        ).toBeInViewport({ ratio: 1 });
        await browserExpect(
          form.getByRole('button', { name: ES.cancel }),
        ).toBeInViewport({ ratio: 1 });
      } finally {
        await context.close();
      }
    });
  }, 240_000);
});
