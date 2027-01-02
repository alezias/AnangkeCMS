// Browser. A session that ends while someone types: the editor says so above Save, keeps what was typed, and after signing
// in again the person is back on the same document with it there, and saves it. The texts are those of
// cms-editor/src/strings/en.ts; this test does not import cms-editor (a cms-server test never does).
import path from 'node:path';
import { type Browser, chromium, type Page } from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, inject, it } from 'vitest';
import { type AuthStore, openAuthStore } from '../../src/auth/store.ts';
import { makeTestRoot, removeTestRoot } from '../helpers/git.ts';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
const POST = 'blog/blog-1';
const SIGN_IN = 'Sign in to save and publish';
const LINE = `You are signed out. Your changes are kept in this browser. ${SIGN_IN}`;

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

/** Signs in with a new emergency link, as whoever runs the server would give one. */
async function signIn(
  page: Page,
  cmsOrigin: string,
  store: AuthStore,
  userId: string,
): Promise<void> {
  // From about:blank, so a link to the page already shown is loaded again.
  await page.goto('about:blank');
  await page.goto(`${cmsOrigin}/sign-in#${store.createEmergencyLink(userId)}`);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL(`${cmsOrigin}/`);
}

const title = (page: Page) =>
  page
    .locator('section.form .field')
    .filter({ has: page.locator('.label', { hasText: /^Title/ }) })
    .locator('input, textarea')
    .first();

const line = (page: Page) => page.locator('.save-bar > .signed-out');

const saveOf = (page: Page) =>
  page.locator('.save-actions > button', { hasText: /^Save/ });

describe('a session that ends while editing', () => {
  it('keeps what was typed, comes back to the document after signing in, and signs out', async () => {
    const root = await makeTestRoot();
    const store = await openAuthStore(path.join(root, 'accounts'));
    const owner = store.createUser({
      email: 'sam@example.org',
      name: 'Sam Rivers',
      role: 'owner',
    });
    try {
      await withRig(
        BUNDLE,
        async ({ cmsOrigin }) => {
          if (browser === undefined) throw new Error('Chromium did not start');
          const context = await browser.newContext({ locale: 'en-US' });
          try {
            const page = await context.newPage();
            await signIn(page, cmsOrigin, store, owner.id);
            await page.getByRole('tab', { name: 'All site content' }).click();
            await page
              .locator('[data-tree-id="collection:blog"] > .tree-row')
              .click();
            await page.locator(`[data-tree-id="document:${POST}"]`).click();
            await title(page).fill('Typed before');

            store.endSessionsOf(owner.id);
            // The status poll finds it out; the person goes on typing meanwhile.
            await title(page).focus();
            await browserExpect(line(page)).toHaveText(LINE, {
              timeout: 15_000,
            });
            await browserExpect(title(page)).toBeFocused();
            await page.keyboard.press('End');
            await page.keyboard.type(' and after');
            await browserExpect(saveOf(page)).toHaveAttribute(
              'aria-disabled',
              'true',
            );

            await line(page).getByRole('link', { name: SIGN_IN }).click();
            await page.waitForURL(`${cmsOrigin}/sign-in`);
            await signIn(page, cmsOrigin, store, owner.id);
            await page
              .locator(`section.form[data-document="${POST}"]`)
              .waitFor();
            await browserExpect(title(page)).toHaveValue(
              'Typed before and after',
            );
            await saveOf(page).click();
            await page.getByText('Saved.', { exact: true }).waitFor();
            await browserExpect(line(page)).toHaveText('');

            // Ended again, and signed in from another tab: the line goes by itself.
            store.endSessionsOf(owner.id);
            await browserExpect(line(page)).toHaveText(LINE, {
              timeout: 15_000,
            });
            const other = await context.newPage();
            await signIn(other, cmsOrigin, store, owner.id);
            await browserExpect(line(page)).toHaveText('', { timeout: 15_000 });
            await other.close();

            await browserExpect(page.locator('footer .account')).toHaveText(
              'Sam Rivers · Sign out',
            );
            await page.getByRole('button', { name: 'Sign out' }).click();
            await page.waitForURL(`${cmsOrigin}/sign-in`);
            await page.goto(`${cmsOrigin}/`);
            await page.waitForURL(`${cmsOrigin}/sign-in`);
          } finally {
            await context.close();
          }
        },
        { accounts: store },
      );
    } finally {
      store.close();
      await removeTestRoot(root);
    }
  });
});
