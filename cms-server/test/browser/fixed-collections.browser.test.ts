// Browser. A collection the site config lists in `fixedCollections` (the bundle's schema.json marks it `fixed`; here the
// home page's collection) keeps a fixed set of documents. The "New document" form leaves it out and names it as not offered,
// its saved document opens with no Delete action and stays editable and savable, and a draft of a new document in it,
// restored from before the site fixed it, is refused by the server with a message the editor words itself. The texts are the
// English ones of cms-editor/src/strings/en.ts; this test does not import cms-editor.
import fs from 'node:fs';
import path from 'node:path';
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Page,
} from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { withRig } from './rig.ts';

const HOME = 'homepage/-index';
const POST = 'blog/blog-1';
const DRAFTS_PREFIX = 'avc:v1:';
const BUILD_DIR = path.resolve(import.meta.dirname, '../../.build');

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

/** A copy of the built bundle whose schema.json marks the `homepage` collection fixed (every collection, with `all`), as the site config's `fixedCollections` does. */
function withFixedHomepage(all = false): string {
  fs.mkdirSync(BUILD_DIR, { recursive: true });
  const copy = fs.mkdtempSync(path.join(BUILD_DIR, 'fixed-collections-'));
  fs.cpSync(inject('bundleDir'), copy, { recursive: true });
  const file = path.join(copy, 'manifest', 'schema.json');
  const schema = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<
    string,
    object
  >;
  for (const name of all ? Object.keys(schema) : ['homepage'])
    schema[name] = { ...schema[name], fixed: true };
  fs.writeFileSync(file, JSON.stringify(schema));
  return copy;
}

/** Runs `check` over the rig of the copy, and removes the copy. */
async function withFixedRig(
  check: (cmsOrigin: string) => Promise<void>,
  all = false,
): Promise<void> {
  const copy = withFixedHomepage(all);
  try {
    await withRig(copy, ({ cmsOrigin }) => check(cmsOrigin));
  } finally {
    fs.rmSync(copy, { recursive: true, force: true });
  }
}

/** The editor, with its first render done: the home page's documents are listed. */
async function openEditor(page: Page, cmsOrigin: string): Promise<void> {
  await page.goto(`${cmsOrigin}/editor/`);
  await page.locator(`#list-panel-page li[data-key="${HOME}"]`).waitFor();
}

const formOf = (page: Page, key: string) =>
  page.locator(`section.form[data-document="${key}"]`);

describe('a fixed collection at /editor/ on the CMS origin', () => {
  it('is left out of the new document form, which says why', async () => {
    await withFixedRig(async (cmsOrigin) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await openEditor(page, cmsOrigin);
        await page.getByRole('tab', { name: 'All site content' }).click();
        await page.getByRole('button', { name: 'New document' }).click();
        const form = page.locator('form.content-create');
        const options = await form
          .locator('option')
          .evaluateAll((nodes) =>
            nodes.map((node) => (node as HTMLOptionElement).value),
          );
        expect(options).toContain('blog');
        expect(options).not.toContain('homepage');
        await browserExpect(form.locator('.content-create-fixed')).toHaveText(
          'Not offered, because their documents are a fixed set: Homepage, Contact, Pricing, FAQ.',
        );
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('opens a saved document with no Delete action, editable and savable', async () => {
    await withFixedRig(async (cmsOrigin) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await openEditor(page, cmsOrigin);
        await page
          .locator(`#list-panel-page li[data-key="${HOME}"] > button`)
          .first()
          .click();
        await formOf(page, HOME).waitFor();
        await browserExpect(page.locator('.form-delete')).toHaveCount(0);
        await browserExpect(
          formOf(page, HOME).locator('p[role="note"]'),
        ).toHaveText(
          "This document is part of the site's fixed set: it can be edited, not deleted.",
        );
        const field = formOf(page, HOME).locator('input[type="text"]').first();
        await browserExpect(field).toBeEnabled();
        await field.fill('A new heading');
        await page
          .locator('.save-bar')
          .getByRole('button', { name: /^Save( \(\d+\))?$/ })
          .click();
        await page.locator('.save-bar .drawer-saved .drawer-toggle').click();
        await browserExpect(
          page.locator('.save-bar .drawer-saved li'),
        ).toHaveCount(1);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('has no such note, and keeps Delete, on a document of a collection that is not fixed', async () => {
    await withFixedRig(async (cmsOrigin) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await openEditor(page, cmsOrigin);
        await page.getByRole('tab', { name: 'All site content' }).click();
        await page
          .locator('[data-tree-id="collection:blog"] > .tree-row')
          .click();
        await page.locator(`[data-tree-id="document:${POST}"]`).click();
        await formOf(page, POST).waitFor();
        await browserExpect(page.locator('.form-delete')).toHaveCount(1);
        await browserExpect(
          page.locator('section.form p[role="note"]'),
        ).toHaveCount(0);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('shows New document disabled, with its reason, when every collection is fixed', async () => {
    await withFixedRig(async (cmsOrigin) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await openEditor(page, cmsOrigin);
        await page.getByRole('tab', { name: 'All site content' }).click();
        const button = page.getByRole('button', { name: 'New document' });
        await browserExpect(button).toHaveAttribute('aria-disabled', 'true');
        await browserExpect(button).toHaveAttribute(
          'aria-describedby',
          'new-document-fixed',
        );
        await browserExpect(page.locator('#new-document-fixed')).toContainText(
          'Not offered, because their documents are a fixed set: ',
        );
        // Playwright will not click an aria-disabled button, so the click event is sent to it directly.
        await button.dispatchEvent('click');
        await browserExpect(page.locator('form.content-create')).toHaveCount(0);
      } finally {
        await context.close();
      }
    }, true);
  }, 180_000);

  it('refuses a restored draft of a new document in it, in the editor’s own words', async () => {
    await withFixedRig(async (cmsOrigin) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => pageErrors.push(error.message));
        await openEditor(page, cmsOrigin);
        // The draft holds a copy of the home document's value, so it passes the form's own checks and reaches the server.
        await page.evaluate(
          async ({ prefix, key }) => {
            const response = await fetch(
              `/api/documents?key=${encodeURIComponent(key)}`,
            );
            const doc: { value: unknown } = await response.json();
            const site = document.getElementById('app')?.dataset.site ?? '';
            localStorage.setItem(
              `${prefix}${site}:homepage/extra`,
              JSON.stringify({ baseRevision: null, value: doc.value }),
            );
          },
          { prefix: DRAFTS_PREFIX, key: HOME },
        );
        await page.reload();
        await page.locator(`#list-panel-page li[data-key="${HOME}"]`).waitFor();
        await page
          .locator('.save-bar')
          .getByRole('button', { name: /^Save( \(\d+\))?$/ })
          .click();
        // The whole line: the sentence names the document, so its name is not in front of it too.
        await browserExpect(
          page
            .locator('section[aria-label="Save and publish"] [role="alert"]')
            .filter({ hasText: 'fixed set of documents' }),
        ).toHaveText(
          '"Extra" is in a collection with a fixed set of documents, so it cannot be created, deleted or moved, and its type cannot change.',
        );
        expect(pageErrors).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }, 180_000);
});
