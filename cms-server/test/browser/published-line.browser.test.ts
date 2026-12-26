// Browser. The line under the buttons after a publish: the time of the publish, or Nothing to publish, with the commit in its
// tooltip. It stays after the button is Publish again, goes at the next edit, and a publish error stays in the strip above the
// buttons with no line. The texts are those of cms-editor/src/strings/en.ts; this test does not import cms-editor.
import { type Browser, chromium, type Page, type Route } from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { renderedAt } from './rendered-at.ts';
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

/** The editor, with its first render done: the home page's documents are listed. */
async function openEditor(page: Page, cmsOrigin: string): Promise<void> {
  await page.goto(`${cmsOrigin}/editor/`);
  await page.locator(`#list-panel-page li[data-key="${HOME}"]`).waitFor();
}

const formOf = (page: Page) =>
  page.locator(`section.form[data-document="${HOME}"]`);

/** Edits the first text field of the open home document, so the document has a draft to save. */
async function editHome(page: Page, text: string): Promise<void> {
  await page
    .locator(`#list-panel-page li[data-key="${HOME}"] > button`)
    .first()
    .click();
  await formOf(page).waitFor();
  await formOf(page).locator('input[type="text"]').first().fill(text);
}

/** The button of an action: Save is the first, Publish the last. */
const saveButton = (page: Page) =>
  page.locator('.save-actions > button').nth(0);
const publishButton = (page: Page) =>
  page.locator('.save-actions > button').nth(1);

/** The one line under the buttons: the notice of the next action, the publish line among them. */
const actionLine = (page: Page) => page.locator('.save-bar .action-line');

/** Saves once, so that Publish has something to publish. */
async function saveOnce(page: Page): Promise<void> {
  await saveButton(page).click();
  await page.locator('.save-bar .drawer-saved .drawer-toggle').waitFor();
}

/** Holds each POST to /api/publish until the test releases it: it is answered as the server does, or with a failure. */
async function holdPublish(
  page: Page,
): Promise<(outcome: 'ok' | 'fail') => void> {
  const waiting: Array<(outcome: 'ok' | 'fail') => void> = [];
  await page.route('**/api/publish', async (route: Route) => {
    if (route.request().method() !== 'POST') return route.continue();
    const outcome = await new Promise<'ok' | 'fail'>((resolve) =>
      waiting.push(resolve),
    );
    if (outcome === 'fail')
      return route.fulfill({
        status: 500,
        json: { error: 'publish-failed', message: 'The publish failed.' },
      });
    return route.continue();
  });
  return (outcome) => {
    for (const resolve of waiting.splice(0)) resolve(outcome);
  };
}

/** Where the line and the buttons are in the bar: the line must sit under them, not beside or above them. */
function placesOf(page: Page) {
  return page.evaluate(() => {
    const buttons = document.querySelector('.save-bar .save-actions');
    const line = document.querySelector('.save-bar .action-line');
    if (buttons === null || line === null) throw new Error('no bar parts');
    return {
      buttonsBottom: buttons.getBoundingClientRect().bottom,
      lineTop: line.getBoundingClientRect().top,
    };
  });
}

describe('the line under the buttons after a publish (Chromium)', () => {
  it('says the time of a publish under the buttons, keeps it once the button is Publish again, and drops it at the next edit', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context = await browserOf().newContext({
        locale: 'en-US',
        viewport: { width: 1440, height: 900 },
      });
      try {
        const page = await context.newPage();
        await openEditor(page, cmsOrigin);
        await editHome(page, 'Published line, first');
        await saveOnce(page);

        const published = page.waitForResponse(
          (response) =>
            response.url().endsWith('/api/publish') &&
            response.request().method() === 'POST',
        );
        await publishButton(page).click();
        const answer = await published;
        if (answer.status() !== 200)
          throw new Error(`publish answered ${answer.status()}`);

        // The line says the time of the publish, under the buttons; its tooltip names the commit.
        const line = actionLine(page);
        await browserExpect(line).toHaveText(/^Published at \d{2}:\d{2}\.$/);
        await browserExpect(line).toHaveAttribute(
          'title',
          /^Published [0-9a-f]{7}\.$/,
        );
        const places = await placesOf(page);
        expect(places.lineTop).toBeGreaterThanOrEqual(places.buttonsBottom - 1);
        // The strip above the buttons holds no line of the publish.
        await browserExpect(
          page.locator('.save-bar .bar-messages p'),
        ).toHaveCount(0);

        // The button is Publish again once its confirmation ends; the line stays.
        await browserExpect(publishButton(page)).toHaveText(
          /^Publish( \(\d+\))?$/,
          {
            timeout: 15_000,
          },
        );
        await browserExpect(line).toHaveText(/^Published at \d{2}:\d{2}\.$/);

        // The next edit takes the line away.
        // The document stays open after the publish: its first field is edited where it is.
        await formOf(page)
          .locator('input[type="text"]')
          .first()
          .fill('Published line, second');
        await browserExpect(line).not.toHaveText(/^Published at /);
      } finally {
        await context.close();
      }
    });
  }, 240_000);

  it('keeps a publish error in the strip above the buttons, and the line under them shows no publish time', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context = await browserOf().newContext({
        locale: 'en-US',
        viewport: { width: 1440, height: 900 },
      });
      try {
        const page = await context.newPage();
        await openEditor(page, cmsOrigin);
        await editHome(page, 'Published line, failing');
        await saveOnce(page);
        const release = await holdPublish(page);
        await publishButton(page).click();
        await browserExpect(publishButton(page)).toHaveAttribute(
          'aria-busy',
          'true',
        );
        release('fail');

        await browserExpect(
          page.locator('.save-bar .bar-messages [role="alert"]'),
        ).toHaveCount(1);
        await browserExpect(actionLine(page)).not.toHaveText(/^Published /);
      } finally {
        await context.close();
      }
    });
  }, 240_000);

  it('shows Publishing, then the publish line, after a delete the server refused for a document in use', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context = await browserOf().newContext({
        locale: 'en-US',
        viewport: { width: 1440, height: 900 },
      });
      try {
        const page = await context.newPage();
        await openEditor(page, cmsOrigin);
        await editHome(page, 'Published line, after a refused delete');
        await saveOnce(page);

        // A post names this author, so the server refuses its delete: the refusal is an alert in the strip. The editor asks for
        // the places first; it is answered none, as when the post names the author just after, so the delete is sent.
        await page.route('**/api/documents/usage?*', (route) =>
          route.fulfill({ json: { places: [] } }),
        );
        // The open home document hides the list: Back closes it first, and its saved change stays.
        const back = page.locator('.panel-back');
        if ((await back.count()) > 0) await back.click();
        await renderedAt(page, '/').waitFor({ state: 'attached' });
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
        await page
          .locator('.form-delete')
          .getByRole('button', { name: 'Delete it' })
          .click();
        await browserExpect(
          page.locator('.save-bar .bar-messages [role="alert"]').filter({
            hasText: 'authors/ana-torres is used by',
          }),
        ).toHaveCount(1);

        // Publish is held: its action line says it is publishing, and the old refusal is gone from the strip.
        const release = await holdPublish(page);
        await publishButton(page).click();
        await browserExpect(actionLine(page)).toHaveText(/^Publishing\./);
        await browserExpect(
          page.locator('.save-bar .bar-messages [role="alert"]'),
        ).toHaveCount(0);

        release('ok');
        await browserExpect(actionLine(page)).toHaveText(
          /^Published at \d{2}:\d{2}\.$/,
        );
        await browserExpect(
          page.locator('.save-bar .bar-messages [role="alert"]'),
        ).toHaveCount(0);
      } finally {
        await context.close();
      }
    });
  }, 240_000);
});
