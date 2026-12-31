// Browser. Click-to-field and show-in-preview in the editor on the CMS origin, driven through the real preview
// on preview.localhost. The texts are the English ones of cms-editor/src/strings/en.ts; this test does not import
// cms-editor.
import fs from 'node:fs';
import path from 'node:path';
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Frame,
  type Page,
} from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it, vi } from 'vitest';
import { chooseClicks, waitForChoice } from './clicks-choice.ts';
import { clickInFrame } from './frame-click.ts';
import { renderedAt } from './rendered-at.ts';
import { withRig } from './rig.ts';

const CMS_DIR = path.resolve(import.meta.dirname, '../..');

const BUNDLE = inject('bundleDir');
const POST = 'blog/blog-1';
const SOCIAL = 'data:src/config/social.json';
const CONFIG = 'data:src/config/config.json';
const AUTHOR = 'authors/ana-torres';
const TITLE = 'What you need to know about Photography';
const HELP = 'fixtures-help/welcome';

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

/** Opens the editor and moves the preview frame to `path`, waiting for its render. */
async function openPage(
  page: Page,
  cmsOrigin: string,
  previewOrigin: string,
  path: string,
): Promise<Frame> {
  await page.goto(`${cmsOrigin}/editor/`);
  await renderedAt(page, '/').waitFor({
    state: 'attached',
  });
  const frame = frameOf(page, previewOrigin);
  await frame.evaluate((next) => {
    location.assign(next);
  }, path);
  await frame.waitForURL(`**${path}`);
  await renderedAt(page, path).waitFor({
    state: 'attached',
  });
  return frame;
}

/** Opens a document of the page from the side panel; a document that is open is closed first, with Back. */
async function openDocument(page: Page, key: string): Promise<void> {
  const back = page.locator('.panel-back');
  if ((await back.count()) > 0) await back.click();
  await page.locator(`aside li[data-key="${key}"] > button`).first().click();
  await page.locator(`section.form[data-document="${key}"]`).waitFor();
}

/** The form row of a field whose label starts with `label`: the first one, or the one at `index`. */
function fieldRowOf(page: Page, label: RegExp, index = 0) {
  return page
    .locator('section.form .field')
    .filter({ has: page.locator('.label', { hasText: label }) })
    .nth(index);
}

/** Waits for the probe's answer to reach the form row of a field the body shows. */
async function waitForShowInPreview(page: Page, label: RegExp): Promise<void> {
  await fieldRowOf(page, label)
    .getByRole('button', { name: 'Show in preview' })
    .waitFor();
}

/** Waits until the preview element is inside the frame's viewport. */
async function waitInViewport(frame: Frame, selector: string): Promise<void> {
  await frame.waitForFunction(
    (query) => {
      const element = document.querySelector(query);
      if (element === null) return false;
      const box = element.getBoundingClientRect();
      return (
        box.height > 0 &&
        box.top >= -1 &&
        box.bottom <= window.innerHeight + 1 &&
        box.left >= -1 &&
        box.right <= window.innerWidth + 1
      );
    },
    selector,
    { timeout: 30_000 },
  );
}

/** Records the preview's scroll-to messages from the editor, so a test can check that none was sent. */
async function watchScrollTo(frame: Frame): Promise<void> {
  await frame.evaluate(() => {
    const store = window as unknown as { scrollRequests: string[] };
    store.scrollRequests = [];
    window.addEventListener('message', (event) => {
      const data = event.data as { type?: unknown } | null;
      if (data?.type === 'preview:scroll-to') store.scrollRequests.push('sent');
    });
  });
}

function scrollRequestCount(frame: Frame): Promise<number> {
  return frame.evaluate(
    () =>
      (window as unknown as { scrollRequests?: string[] }).scrollRequests
        ?.length ?? 0,
  );
}

describe('click-to-field and show in preview in the editor', () => {
  it('focuses a title, a body paragraph and an image field below the fold, and the preview scrolls to each', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const frame = await openPage(
          page,
          cmsOrigin,
          previewOrigin,
          `/${POST}`,
        );
        await openDocument(page, POST);
        await waitForShowInPreview(page, /^Title/);

        const title = fieldRowOf(page, /^Title/)
          .locator('input')
          .first();
        await title.focus();
        await waitInViewport(frame, 'article h1');

        // The heading and the first paragraph share a band, so the preview is first taken away from both.
        const awayScroll = await frame.evaluate(() => {
          window.scrollTo({
            top: document.documentElement.scrollHeight,
            behavior: 'instant',
          });
          return window.scrollY;
        });
        await waitForShowInPreview(page, /^Content/);
        await page.locator('#body-field').focus();
        await waitInViewport(frame, '.content p');
        const bodyScroll = await frame.evaluate(() => window.scrollY);
        expect(bodyScroll).not.toBe(awayScroll);

        await openDocument(page, AUTHOR);
        await waitForShowInPreview(page, /^Avatar/);
        const avatar = fieldRowOf(page, /^Avatar/)
          .getByRole('button', { name: 'Upload image' })
          .first();
        await avatar.focus();
        await waitInViewport(frame, 'aside.author-card img');
        const avatarScroll = await frame.evaluate(() => window.scrollY);
        expect(avatarScroll).not.toBe(bodyScroll);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('goes to the item of the footer when a field of a social link is focused or edited', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const frame = await openPage(page, cmsOrigin, previewOrigin, '/faq');
        await openDocument(page, SOCIAL);
        const link = (item: number) =>
          `footer .social-icons li:nth-child(${item + 1}) a`;
        const open = (item: number) =>
          page.locator('section.form .row-toggle').nth(item).click();
        const toTop = () => frame.evaluate(() => window.scrollTo(0, 0));

        // The page shows an icon as an image, so the icon's text has no position: the item's other fields have one.
        await open(1);
        const secondIcon = fieldRowOf(page, /^Icon/, 1);
        await secondIcon
          .getByRole('button', { name: 'Show in preview' })
          .waitFor();
        expect(await secondIcon.locator('.field-mark').count()).toBe(0);
        await secondIcon.locator('input').focus();
        await waitInViewport(frame, link(1));

        await toTop();
        await open(0);
        const address = page.locator('#field-main-0-link');
        await address.focus();
        await waitInViewport(frame, link(0));
        await address.fill('https://social.example/me');
        await frame
          .locator(`${link(0)}[href="https://social.example/me"]`)
          .waitFor();
        await toTop();
        const firstIcon = page.locator('#field-main-0-icon');
        // The first change of a document starts a new probe, and until it answers the icon has no field to stand for it.
        await vi.waitFor(
          async () => {
            if ((await frame.evaluate(() => window.scrollY)) > 0) return;
            await firstIcon.blur();
            await firstIcon.focus();
            throw new Error('the page did not move');
          },
          { timeout: 30_000, interval: 500 },
        );
        await waitInViewport(frame, link(0));
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('opens a picture of a settings file from the page, and goes to it from its field', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const frame = await openPage(page, cmsOrigin, previewOrigin, '/faq');
        const logo = (part: string) => `${part} img[src="/images/logo.png"]`;
        await openDocument(page, CONFIG);
        // The path gets no marker: the page knows the field by the address of its pictures.
        await waitForShowInPreview(page, /^Logo$/);
        await frame.evaluate(() =>
          window.scrollTo(0, document.body.scrollHeight),
        );
        await fieldRowOf(page, /^Logo$/)
          .getByRole('button', { name: 'Show in preview' })
          .click();
        await waitInViewport(frame, logo('header'));

        await page.locator('.panel-back').click();
        await frame.locator(logo('footer')).scrollIntoViewIfNeeded();
        await clickInFrame(page, frame.locator(logo('footer')));
        await browserExpect(
          fieldRowOf(page, /^Logo$/)
            .locator('input')
            .first(),
        ).toBeFocused();
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('marks a field that is not on the page and does not scroll when it is focused', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const frame = await openPage(page, cmsOrigin, previewOrigin, '/blog');
        // The page reads the whole blog collection and does not show this post, so the post is not in "By page": the test
        // opens it from All site content.
        await page.locator('#list-tab-all').click();
        await page
          .locator('[data-tree-id="collection:blog"] > .tree-row')
          .click();
        await page.locator(`[data-tree-id="document:${POST}"]`).click();
        await page.locator(`section.form[data-document="${POST}"]`).waitFor();
        // A document opened from the tree moves the preview to its own page, which shows the post. That move is answered
        // after the form opens: wait for it, then take the preview back to the blog list, where the post is not shown.
        await frame.waitForURL(`**/${POST}`);
        await renderedAt(page, '/blog/blog-1').waitFor({
          state: 'attached',
        });
        await frame.evaluate((next) => {
          location.assign(next);
        }, '/blog');
        await frame.waitForURL('**/blog');
        await renderedAt(page, '/blog').waitFor({
          state: 'attached',
        });
        const titleRow = fieldRowOf(page, /^Title/);
        await titleRow
          .locator('.field-mark')
          .filter({ hasText: 'Not shown on this page' })
          .waitFor();
        expect(
          await titleRow
            .getByRole('button', { name: 'Show in preview' })
            .count(),
        ).toBe(0);
        const draftRow = fieldRowOf(page, /^Draft/);
        expect(await draftRow.locator('.field-mark').count()).toBe(0);

        await watchScrollTo(frame);
        await frame.evaluate(() => window.scrollTo(0, 200));
        const before = await frame.evaluate(() => window.scrollY);
        await titleRow.locator('input').first().focus();
        await page.waitForFunction(
          () => document.activeElement?.id === 'field-title',
        );
        const after = await frame.evaluate(() => window.scrollY);
        expect(after).toBe(before);
        expect(await scrollRequestCount(frame)).toBe(0);
        expect(await titleRow.locator('[role="status"]').count()).toBe(0);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('does not move the preview while typing in a focused field that is in view', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const frame = await openPage(
          page,
          cmsOrigin,
          previewOrigin,
          `/${POST}`,
        );
        await openDocument(page, POST);
        await waitForShowInPreview(page, /^Title/);
        const title = fieldRowOf(page, /^Title/)
          .locator('input')
          .first();
        await title.focus();
        await waitInViewport(frame, 'article h1');
        await watchScrollTo(frame);
        await frame.evaluate(() => window.scrollTo(0, 240));
        const before = await frame.evaluate(() => window.scrollY);
        await title.press('End');
        await page.keyboard.type('!');
        await frame.waitForFunction(
          (text) =>
            document.querySelector('article h1')?.textContent?.startsWith(text),
          `${TITLE}!`,
          { timeout: 30_000 },
        );
        expect(await frame.evaluate(() => window.scrollY)).toBe(before);
        // The first change asks the page to come back: it shows the field, so it stays.
        expect(await scrollRequestCount(frame)).toBe(1);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('lands on the title field when its heading in the preview is clicked', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const frame = await openPage(
          page,
          cmsOrigin,
          previewOrigin,
          `/${POST}`,
        );
        await openDocument(page, AUTHOR);
        await waitForShowInPreview(page, /^Avatar/);
        // A first visit starts in Edit, so the click opens the field with no step before it.
        await waitForChoice(page, 'Edit');
        await clickInFrame(page, frame.locator('article h1'));
        await page.locator(`section.form[data-document="${POST}"]`).waitFor();
        await page.waitForFunction(
          () => document.activeElement?.id === 'field-title',
        );
        expect(await page.locator('#field-title').inputValue()).toBe(TITLE);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('lands on a field with a long help text when its text in the preview is clicked, and what is typed goes into it', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const frame = await openPage(
          page,
          cmsOrigin,
          previewOrigin,
          '/fixtures/help',
        );
        await openDocument(page, HELP);
        await waitForShowInPreview(page, /^Intro/);
        const intro = fieldRowOf(page, /^Intro/)
          .locator('input, textarea')
          .first();
        // The help text is three lines long, so it is folded behind its own button: a click must not land on that button.
        await browserExpect(
          fieldRowOf(page, /^Intro/).locator('.field-description.is-folded'),
        ).toHaveCount(1);
        const before = await intro.inputValue();
        await waitForChoice(page, 'Edit');
        await clickInFrame(page, frame.locator('#help-intro'));
        await browserExpect(intro).toBeFocused();
        await page.keyboard.press('End');
        await page.keyboard.type('!');
        await browserExpect(intro).toHaveValue(`${before}!`);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('reloads the frame on a bundle swap and probes once with the new bundle id in the key', async () => {
    const newBundleId = 'swap-bundle-browser';
    const parent = fs.mkdtempSync(path.join(CMS_DIR, '.build', 'swap-bundle-'));
    const newBundleDir = path.join(parent, 'bundle');
    try {
      fs.cpSync(BUNDLE, newBundleDir, { recursive: true });
      const manifestPath = path.join(newBundleDir, 'manifest', 'bundle.json');
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
        bundleId: string;
      };
      manifest.bundleId = newBundleId;
      fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

      await withRig(BUNDLE, async ({ running, cmsOrigin, previewOrigin }) => {
        const context: BrowserContext = await browserOf().newContext();
        try {
          await context.addInitScript(() => {
            (
              window as unknown as { __PREVIEW_BRIDGE_DEBUG__?: boolean }
            ).__PREVIEW_BRIDGE_DEBUG__ = true;
          });
          // The editor's own page records each probe answer that reaches it, so the test can wait for one.
          await context.addInitScript(() => {
            if (window.parent !== window) return;
            const answers: { path: unknown; complete: unknown }[] = [];
            (
              window as unknown as { probeAnswers: typeof answers }
            ).probeAnswers = answers;
            window.addEventListener('message', (event) => {
              const data = event.data as {
                type?: unknown;
                path?: unknown;
                complete?: unknown;
              } | null;
              if (data?.type === 'preview:shown')
                answers.push({ path: data.path, complete: data.complete });
            });
          });
          const page = await context.newPage();
          const keys: string[] = [];
          page.on('console', (message) => {
            const text = message.text();
            const prefix = '[preview-probe] key ';
            if (text.startsWith(prefix)) keys.push(text.slice(prefix.length));
          });
          const probes: string[] = [];
          context.on('request', (request) => {
            if (!request.url().startsWith(previewOrigin)) return;
            const url = new URL(request.url());
            if (url.pathname !== '/__preview/render') return;
            if (url.searchParams.get('path') !== `/${POST}`) return;
            try {
              const body = request.postDataJSON() as { probe?: unknown } | null;
              if (body?.probe === true) probes.push(request.url());
            } catch {
              // The config read and other requests have no JSON body: only a probe render needs counting.
            }
          });
          const frame = await openPage(
            page,
            cmsOrigin,
            previewOrigin,
            `/${POST}`,
          );
          const oldBundleId = running.supervisor.status().bundleId;
          if (oldBundleId === null) throw new Error('the node has no bundle');
          await vi.waitFor(
            () =>
              expect(
                keys.some((key) => key.startsWith(`${oldBundleId}|/${POST}|`)),
              ).toBe(true),
            { timeout: 30_000 },
          );
          const oldKey = keys.find((key) =>
            key.startsWith(`${oldBundleId}|/${POST}|`),
          );
          if (oldKey === undefined) throw new Error('no old probe key');
          await vi.waitFor(() => expect(probes).toHaveLength(1), {
            timeout: 30_000,
          });
          const probesBefore = probes.length;
          await frame.evaluate(() => {
            (window as unknown as { __swapMarker?: string }).__swapMarker =
              'old';
          });
          // The swap stops the node at once, so a probe still in flight is refused, and the old page probes again when
          // its next render lands. The swap therefore waits for the answer of the probe it counts.
          await page.waitForFunction(
            (path) =>
              (
                window as unknown as {
                  probeAnswers: { path: unknown; complete: unknown }[];
                }
              ).probeAnswers.some(
                (answer) => answer.path === path && answer.complete === true,
              ),
            `/${POST}`,
            { timeout: 30_000 },
          );

          expect(
            await running.supervisor.swap({
              bundleId: newBundleId,
              dir: newBundleDir,
            }),
          ).toStrictEqual({ ok: true });

          await frame.waitForFunction(
            () =>
              (window as unknown as { __swapMarker?: string }).__swapMarker ===
              undefined,
            undefined,
            { timeout: 30_000 },
          );
          await frame.waitForFunction(
            async (expected) => {
              const response = await fetch('/__preview/config', {
                cache: 'no-store',
              });
              const body = (await response.json()) as { bundleId?: unknown };
              return body.bundleId === expected;
            },
            newBundleId,
            { timeout: 30_000 },
          );
          await vi.waitFor(
            () =>
              expect(
                keys.some((key) => key.startsWith(`${newBundleId}|/${POST}|`)),
              ).toBe(true),
            { timeout: 30_000 },
          );
          const newKey = keys.find((key) =>
            key.startsWith(`${newBundleId}|/${POST}|`),
          );
          if (newKey === undefined) throw new Error('no new probe key');
          // Same path and read set: only the bundle id differs.
          expect(newKey.split('|').slice(1)).toStrictEqual(
            oldKey.split('|').slice(1),
          );
          await vi.waitFor(
            () => expect(probes).toHaveLength(probesBefore + 1),
            { timeout: 30_000 },
          );
          // The new page's probe has answered. A probe the bridge queued behind that answer starts in its idle work, and
          // idle callbacks with the same timeout run in the order they were made: a callback made here, with the bridge's
          // timeout, runs after it. The timeout lets it run on a busy page, as the bridge's own idle callbacks do.
          await page.waitForFunction(
            (path) =>
              (
                window as unknown as {
                  probeAnswers: { path: unknown; complete: unknown }[];
                }
              ).probeAnswers.filter(
                (answer) => answer.path === path && answer.complete === true,
              ).length >= 2,
            `/${POST}`,
            { timeout: 30_000 },
          );
          await frame.evaluate(
            () =>
              new Promise<void>((resolve) => {
                window.requestIdleCallback(() => resolve(), { timeout: 100 });
              }),
          );
          expect(probes).toHaveLength(probesBefore + 1);
        } finally {
          await context.close();
        }
      });
    } finally {
      fs.rmSync(parent, { recursive: true, force: true });
    }
  }, 180_000);

  it('starts in Edit with nothing stored, and remembers the Edit or Browse choice across a reload', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await page.goto(`${cmsOrigin}/editor/`);
        await renderedAt(page, '/').waitFor({
          state: 'attached',
        });
        await waitForChoice(page, 'Edit');
        expect(
          await page.evaluate(() =>
            localStorage.getItem('avc:v1:click-to-edit'),
          ),
        ).toBe(null);

        await chooseClicks(page, 'Browse');
        expect(
          await page.evaluate(() =>
            localStorage.getItem('avc:v1:click-to-edit'),
          ),
        ).toBe('false');

        await page.reload();
        await renderedAt(page, '/').waitFor({
          state: 'attached',
        });
        await waitForChoice(page, 'Browse');
        expect(
          await page.evaluate(() =>
            localStorage.getItem('avc:v1:click-to-edit'),
          ),
        ).toBe('false');

        await chooseClicks(page, 'Edit');
        expect(
          await page.evaluate(() =>
            localStorage.getItem('avc:v1:click-to-edit'),
          ),
        ).toBe('true');
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('opens the first field that holds a repeated text and offers the others under it', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        // The texts of data files get no position, so that a click on one is answered by its text.
        await context.route('**/__preview/render*', (route) => {
          const body = route.request().postDataJSON();
          return body?.probe === undefined
            ? route.continue()
            : route.continue({
                postData: JSON.stringify({ ...body, probe: { json: false } }),
              });
        });
        const page = await context.newPage();
        const frame = await openPage(
          page,
          cmsOrigin,
          previewOrigin,
          '/fixtures/json-lookup',
        );
        await openDocument(page, POST);
        await waitForShowInPreview(page, /^Title/);
        await waitForChoice(page, 'Edit');
        // Two items of the menu have this text.
        await clickInFrame(
          page,
          frame.locator('footer a[href="/pricing"]').first(),
        );
        await page.waitForFunction(
          () => document.activeElement?.id === 'field-main-2-name',
        );
        // The texts come before the addresses that hold the same word; the one beside the field reads by its label.
        await browserExpect(page.locator('.also button')).toHaveText([
          'Footer › Company › Menu › Pricing › Text',
          'Footer › Product › Menu › Pricing › Text',
          'Address',
          'Footer › Company › Menu › Pricing › Address',
          'Footer › Product › Menu › Pricing › Address',
        ]);
        await page.locator('.also button').first().click();
        await page.waitForFunction(
          () => document.activeElement?.id === 'field-footer-0-menu-0-text',
        );
      } finally {
        await context.close();
      }
    });
  }, 180_000);
});
