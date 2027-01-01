// Browser. The two drawers at the foot of the panel, on the sample site: "Unsaved changes" and "Saved, not published". Both
// list the documents of every page, on both tabs and with a form open. A discard is asked about in the place of the rows:
// the red button is never under the point of the press that asked, and the question is whole without scrolling. The bar is
// at most 35% of the panel with both closed and 70% with both open, and Save and Publish do not move under the pointer. The
// texts are those of cms-editor/src/strings/en.ts and es.ts; this test does not import cms-editor (a cms-server test never
// does).
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Locator,
  type Page,
} from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
const HOME = 'homepage/-index';
const CONFIG = 'data:src/config/config.json';
const THEME = 'data:src/config/theme.json';
const POSTS = [1, 2, 3, 4, 5].map((n) => `blog/blog-${n}`);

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

/** The editor in a context of its own, with its first render done: the home page's documents are listed. */
async function withEditor(
  options: {
    readonly locale?: string;
    readonly width?: number;
    readonly height?: number;
    /** A finger for a pointer, as on a phone. */
    readonly touch?: boolean;
    /** How many saved changes the server is made to answer with, instead of its own. */
    readonly saved?: number;
    /** True when the server cannot list the saved changes, so the saved drawer's line says so, with its retry. */
    readonly failSaved?: boolean;
  },
  check: (page: Page) => Promise<void>,
): Promise<void> {
  await withRig(BUNDLE, async ({ cmsOrigin }) => {
    if (browser === undefined) throw new Error('Chromium did not start');
    const context: BrowserContext = await browser.newContext({
      locale: options.locale ?? 'en-US',
      viewport: {
        width: options.width ?? 1440,
        height: options.height ?? 900,
      },
      hasTouch: options.touch ?? false,
      isMobile: options.touch ?? false,
    });
    try {
      const page = await context.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      const { saved } = options;
      if (options.failSaved === true) {
        await page.route('**/api/changes', (route) =>
          route.request().method() === 'GET'
            ? route.fulfill({ status: 500, json: { error: 'unreadable' } })
            : route.continue(),
        );
      }
      if (saved !== undefined) {
        await page.route('**/api/changes', async (route) => {
          if (route.request().method() !== 'GET') return route.continue();
          const documents = Array.from({ length: saved }, (_, index) => ({
            key: `blog/saved-${index}`,
            status: 'modified',
            baseRevision: `r${index}`,
            revision: `s${index}`,
          }));
          return route.fulfill({
            json: { documents, createdRecords: [], fileErrors: [] },
          });
        });
      }
      await page.goto(`${cmsOrigin}/editor/`);
      await page.locator(`#list-panel-page li[data-key="${HOME}"]`).waitFor();
      await check(page);
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });
}

const unsaved = (page: Page) => page.locator('.save-bar .drawer-unsaved');
const saved = (page: Page) => page.locator('.save-bar .drawer-saved');
const toggleOf = (page: Page, drawer: 'unsaved' | 'saved') =>
  page.locator(`.drawer-${drawer} .drawer-toggle`);
const linkOf = (page: Page, key: string) =>
  unsaved(page).locator(`li[data-key="${key}"] .drawer-link`);
const red = (page: Page) => page.locator('.drawer-ask .btn-danger-filled');
const cancel = (page: Page) => page.locator('.drawer-ask .drawer-cancel');
const saveButton = (page: Page) =>
  page.locator('.save-actions > button').first();
const publishButton = (page: Page) =>
  page.locator('.save-actions > button').last();
const rowsOf = (page: Page, drawer: 'unsaved' | 'saved') =>
  page
    .locator(`.drawer-${drawer} li`)
    .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-key')));

/** Changes the first field that shows of the open form, then goes back to the list. */
async function changeOpen(
  page: Page,
  key: string,
  text: string,
): Promise<void> {
  const form = page.locator(`section.form[data-document="${key}"]`);
  await form.locator('input[type="text"]:visible').first().fill(text);
  await page.locator('.panel-back').click();
}

/** Changes a document of the page's list. */
async function change(page: Page, key: string, text: string): Promise<void> {
  await page.locator(`#list-panel-page li[data-key="${key}"] > button`).click();
  await changeOpen(page, key, text);
}

/** Changes blog posts, opened from the content tree. The list is left on that tab. */
async function changePosts(
  page: Page,
  posts: readonly string[],
): Promise<void> {
  for (const key of posts) {
    await page
      .getByRole('tab', { name: /All site content|Todo el contenido/ })
      .click();
    const post = page.locator(`[data-tree-id="document:${key}"]`);
    if (!(await post.isVisible()))
      await page
        .locator('[data-tree-id="collection:blog"] > .tree-row')
        .click();
    await post.click();
    await changeOpen(page, key, `Changed ${key}`);
  }
}

/** Where the bar, its parts and its buttons are. */
async function places(page: Page) {
  return page.evaluate(() => {
    const boxOf = (selector: string) => {
      const box = document.querySelector(selector)?.getBoundingClientRect();
      if (box === undefined) throw new Error(`no ${selector}`);
      return box;
    };
    const pane = boxOf('#editor-pane');
    const bar = boxOf('#editor-pane > .save-bar');
    const buttons = [
      ...document.querySelectorAll('.save-actions > button'),
    ].map((button) => {
      const box = button.getBoundingClientRect();
      const middle = document.elementFromPoint(
        box.left + box.width / 2,
        box.top + box.height / 2,
      );
      return {
        x: box.left,
        y: box.top,
        width: box.width,
        covered: middle === null || !button.contains(middle),
      };
    });
    return {
      share: bar.height / pane.height,
      barTop: bar.top,
      barBottom: bar.bottom,
      innerHeight: window.innerHeight,
      buttons,
    };
  });
}

/** The question shows whole: it is inside the bar and the window, and nothing of it scrolls away. */
async function expectWholeQuestion(page: Page): Promise<void> {
  const state = await page.evaluate(() => {
    const ask = document.querySelector('.drawer-ask');
    const body = ask?.closest('.drawer-body');
    const drawers = document.querySelector('.drawers');
    if (!ask || !body || !drawers) throw new Error('no question');
    const box = ask.getBoundingClientRect();
    const around = drawers.getBoundingClientRect();
    return {
      clipped: body.scrollHeight > body.clientHeight + 1,
      inside: box.top >= around.top - 1 && box.bottom <= around.bottom + 1,
    };
  });
  expect(state).toStrictEqual({ clipped: false, inside: true });
}

/** Presses a link, and checks that the red button that comes is nowhere along the link's width, and Cancel as wide. */
async function expectSafeAnswer(
  page: Page,
  link: ReturnType<typeof linkOf>,
): Promise<void> {
  const pressed = await link.boundingBox();
  await link.click();
  await browserExpect(cancel(page)).toBeFocused();
  const danger = await red(page).boundingBox();
  const safe = await cancel(page).boundingBox();
  if (pressed === null || danger === null || safe === null)
    throw new Error('no box');
  expect(danger.x + danger.width).toBeLessThanOrEqual(pressed.x);
  expect(safe.width).toBeGreaterThanOrEqual(pressed.width);
  await expectWholeQuestion(page);
}

const LIGHT_BACKGROUND = 'rgb(246, 248, 248)';
const DARK_BACKGROUND = 'rgb(22, 28, 29)';

type Box = NonNullable<Awaited<ReturnType<Locator['boundingBox']>>>;

/** Where a locator is in the window. */
async function boxOf(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox();
  if (box === null) throw new Error('no box');
  return box;
}

/**
 * A drawer's line, in its closed and its open state: the press at the far right of the closed line opens the drawer,
 * and the button takes the hover colour there; the button ends where the link starts, a press just before the link closes
 * the drawer, and the link still asks; the ring of the keyboard focus is whole. Ends with the drawer closed.
 */
async function expectWholeLine(
  page: Page,
  toggle: Locator,
  line: Locator,
  link: Locator,
): Promise<void> {
  await browserExpect(toggle).toHaveAttribute('aria-expanded', 'false');
  const far = await boxOf(line);
  const press = { x: far.x + far.width - 2, y: far.y + far.height / 2 };
  await page.mouse.move(1, 1);
  const resting = await toggle.evaluate(
    (element) => getComputedStyle(element).backgroundColor,
  );
  await page.mouse.move(press.x, press.y);
  expect(
    await toggle.evaluate(
      (element, at) => element.contains(document.elementFromPoint(at.x, at.y)),
      press,
    ),
  ).toBe(true);
  expect(
    await toggle.evaluate(
      (element) => getComputedStyle(element).backgroundColor,
    ),
  ).not.toBe(resting);
  await page.mouse.click(press.x, press.y);
  await browserExpect(toggle).toHaveAttribute('aria-expanded', 'true');

  const button = await boxOf(toggle);
  const action = await boxOf(link);
  expect(button.x + button.width).toBeCloseTo(action.x, 0);
  await page.mouse.click(action.x - 2, action.y + action.height / 2);
  await browserExpect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  await browserExpect(toggle).toHaveAttribute('aria-expanded', 'true');

  await link.click();
  await browserExpect(page.locator('.drawer-ask')).toHaveCount(1);
  await browserExpect(red(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await browserExpect(page.locator('.drawer-ask')).toHaveCount(0);

  await toggle.focus();
  expect(
    await toggle.evaluate((element) => element.matches(':focus-visible')),
  ).toBe(true);
  expect(
    await toggle.evaluate((element) => {
      const style = getComputedStyle(element);
      return [style.outlineStyle, style.outlineWidth, style.outlineOffset];
    }),
  ).toStrictEqual(['solid', '2px', '-2px']);
  await page.keyboard.press('Enter');
  await browserExpect(toggle).toHaveAttribute('aria-expanded', 'false');
}

/**
 * What each element draws, in the window: its height, how many lines its text takes, and whether its box or its text lies
 * out of the drawers, which hide what is outside them.
 */
function measureLines(page: Page, selectors: readonly string[]) {
  return page.evaluate((targets) => {
    const drawers = document.querySelector('.drawers');
    if (drawers === null) throw new Error('no drawers');
    const around = drawers.getBoundingClientRect();
    const inside = (box: DOMRect) =>
      box.left >= around.left - 0.5 &&
      box.right <= around.right + 0.5 &&
      box.top >= around.top - 0.5 &&
      box.bottom <= around.bottom + 0.5;
    return targets.map((selector) => {
      const element = document.querySelector(selector);
      if (element === null) throw new Error(`no ${selector}`);
      const text: DOMRect[] = [];
      for (const node of element.childNodes) {
        if (node.nodeType !== Node.TEXT_NODE) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        text.push(...range.getClientRects());
      }
      const box = element.getBoundingClientRect();
      return {
        selector,
        height: box.height,
        lines: text.length,
        cut: !inside(box) || !text.every((rect) => inside(rect)),
      };
    });
  }, selectors);
}

describe('the two drawers, on the sample site', () => {
  it('list every change on both tabs and with a form open, and discard only what is confirmed', async () => {
    await withEditor({}, async (page) => {
      const heading = page
        .frameLocator('#editor-preview, iframe')
        .locator('h1')
        .first();
      const original = (await heading.textContent()) ?? '';
      await browserExpect(unsaved(page)).toContainText('No unsaved changes');
      await browserExpect(saved(page)).toContainText(
        'Nothing waiting to publish',
      );
      await browserExpect(publishButton(page)).toHaveAttribute(
        'aria-disabled',
        'true',
      );
      await change(page, CONFIG, 'Saved config');
      await saveButton(page).click();
      await browserExpect(toggleOf(page, 'saved')).toHaveText(
        'Saved, not published (1)',
        { timeout: 30_000 },
      );
      await browserExpect(publishButton(page)).toHaveText('Publish (1)');
      await browserExpect(publishButton(page)).toHaveClass(/btn-filled/);
      await browserExpect(saveButton(page)).toHaveClass(/btn-outlined/);
      await change(page, HOME, 'Changed home');
      await change(page, THEME, 'changed theme');
      await browserExpect(heading).toHaveText('Changed home');
      await browserExpect(toggleOf(page, 'unsaved')).toHaveText(
        'Unsaved changes (2)',
      );
      await browserExpect(toggleOf(page, 'unsaved')).toHaveAttribute(
        'aria-expanded',
        'false',
      );
      await toggleOf(page, 'unsaved').click();
      await toggleOf(page, 'saved').click();
      const both = async () => {
        expect(await rowsOf(page, 'unsaved')).toStrictEqual([HOME, THEME]);
        expect(await rowsOf(page, 'saved')).toStrictEqual([CONFIG]);
      };
      await both();
      await page.getByRole('tab', { name: 'All site content' }).click();
      await both();
      await page.getByRole('tab', { name: 'By page' }).click();
      // A row opens its document, as a row of the page's list does; its row is the marked one.
      await unsaved(page)
        .getByRole('button', { name: /^Homepage/ })
        .click();
      await page.locator(`section.form[data-document="${HOME}"]`).waitFor();
      await both();
      await browserExpect(
        unsaved(page).locator(`li[data-key="${HOME}"] .drawer-open`),
      ).toHaveAttribute('aria-current', 'true');
      // Cancel keeps everything.
      await linkOf(page, HOME).click();
      await browserExpect(page.locator('.drawer-ask p')).toHaveText(
        'Discard the unsaved changes in Homepage? This cannot be undone.',
      );
      await cancel(page).click();
      await both();
      await browserExpect(linkOf(page, HOME)).toBeFocused();
      // Confirming drops that one, and the preview shows the saved text.
      await linkOf(page, HOME).click();
      await red(page).click();
      await browserExpect(toggleOf(page, 'unsaved')).toHaveText(
        'Unsaved changes (1)',
      );
      await browserExpect(heading).toHaveText(original);
      await browserExpect(linkOf(page, THEME)).toBeFocused();
      await browserExpect(page.locator('.drawers [role="status"]')).toHaveText(
        'Changes discarded.',
      );
      await browserExpect(page.locator('.save-bar .undo-discard')).toHaveCount(
        0,
      );
      // Discard all leaves nothing unsaved.
      await unsaved(page).locator('.drawer-all').click();
      await browserExpect(page.locator('.drawer-ask p')).toHaveText(
        'Discard the unsaved changes in 1 document? This cannot be undone.',
      );
      await red(page).click();
      await browserExpect(unsaved(page)).toContainText('No unsaved changes');
      await browserExpect(saved(page).locator('li')).toHaveCount(1);
      await browserExpect(page.locator('#drawer-note-unsaved')).toBeFocused();
    });
  }, 240_000);

  it.each([
    { locale: 'en-US', width: 1440, height: 900 },
    { locale: 'es-ES', width: 1024, height: 768 },
  ])(
    'never puts the red button under the press that asked, with one row and with five: $locale at $width x $height',
    async (size) => {
      await withEditor(size, async (page) => {
        await changePosts(page, POSTS.slice(0, 1));
        await toggleOf(page, 'unsaved').click();
        const one = async (link: ReturnType<typeof linkOf>) => {
          await expectSafeAnswer(page, link);
          await page.keyboard.press('Escape');
          await browserExpect(page.locator('.drawer-ask')).toHaveCount(0);
          await browserExpect(link).toBeFocused();
        };
        await one(linkOf(page, POSTS[0] as string));
        await one(unsaved(page).locator('.drawer-all'));
        await changePosts(page, POSTS.slice(1));
        await browserExpect(unsaved(page).locator('li')).toHaveCount(5);
        for (const key of POSTS) await one(linkOf(page, key));
        await one(unsaved(page).locator('.drawer-all'));
      });
    },
    240_000,
  );

  it('opens a drawer, and does nothing else, on a double click of its line', async () => {
    await withEditor({ saved: 3 }, async (page) => {
      await change(page, CONFIG, 'Changed once');
      await toggleOf(page, 'unsaved').dblclick();
      await browserExpect(toggleOf(page, 'unsaved')).toHaveAttribute(
        'aria-expanded',
        'true',
      );
      await browserExpect(page.locator('.drawer-ask')).toHaveCount(0);
      await browserExpect(page.locator('#list-view')).toBeVisible();
      await toggleOf(page, 'saved').dblclick();
      await browserExpect(toggleOf(page, 'saved')).toHaveAttribute(
        'aria-expanded',
        'true',
      );
    });
  }, 180_000);

  it('gives a finger lines, rows and answers at least 44 px high on a phone', async () => {
    await withEditor(
      { width: 390, height: 844, touch: true, saved: 2 },
      async (page) => {
        await change(page, THEME, 'changed by a finger');
        await toggleOf(page, 'unsaved').tap();
        await toggleOf(page, 'saved').tap();
        const tooLow = (selector: string) =>
          page
            .locator(selector)
            .evaluateAll((items) =>
              items
                .filter((item) => item.getBoundingClientRect().height < 43.5)
                .map((item) => item.className),
            );
        expect(
          await tooLow('.drawer-toggle, .drawer-row, .drawer-link'),
        ).toStrictEqual([]);
        await linkOf(page, THEME).tap();
        expect(await tooLow('.drawer-ask button')).toStrictEqual([]);
      },
    );
  }, 180_000);

  it.each([
    { locale: 'en-US', width: 1440, height: 900 },
    { locale: 'en-US', width: 1024, height: 768 },
    { locale: 'es-ES', width: 1440, height: 900 },
    { locale: 'es-ES', width: 1024, height: 768 },
  ])(
    'is at most 35% of the panel closed and 70% open, and Save and Publish stay where they are: $locale at $width x $height',
    async (size) => {
      await withEditor({ ...size, saved: 30 }, async (page) => {
        await change(page, CONFIG, 'Changed for the height');
        const closed = await places(page);
        expect(closed.share).toBeLessThanOrEqual(0.35);
        const still = async () => {
          const now = await places(page);
          expect(now.share).toBeLessThanOrEqual(0.7);
          expect(now.barBottom).toBeLessThanOrEqual(now.innerHeight);
          expect(now.buttons.map((button) => button.covered)).toStrictEqual([
            false,
            false,
          ]);
          expect(now.buttons.map((button) => button.y)).toStrictEqual(
            closed.buttons.map((button) => button.y),
          );
          return now;
        };
        await toggleOf(page, 'unsaved').click();
        await still();
        await toggleOf(page, 'saved').click();
        await still();
        // The one unsaved row needs less than half: it shows whole, and the saved list takes the rest and scrolls.
        const lists = await page.evaluate(() =>
          [...document.querySelectorAll('.drawer-body')].map((body) => ({
            height: body.clientHeight,
            content: body.scrollHeight,
          })),
        );
        expect(lists[0]?.height).toBe(lists[0]?.content);
        expect(lists[1]?.height).toBeLessThan(lists[1]?.content ?? 0);
        expect(lists[1]?.height).toBeGreaterThan(2 * (lists[0]?.height ?? 0));
        await linkOf(page, CONFIG).click();
        await expectWholeQuestion(page);
        await still();
      });
    },
    240_000,
  );

  it('keeps Save and Publish in view on a short, narrow panel with a question, the drawers scrolling instead', async () => {
    await withEditor(
      { locale: 'es-ES', width: 1024, height: 500, saved: 30 },
      async (page) => {
        await change(page, CONFIG, 'Cambiado');
        await toggleOf(page, 'saved').click();
        await toggleOf(page, 'unsaved').click();
        await linkOf(page, CONFIG).click();
        await browserExpect(cancel(page)).toBeFocused();
        const now = await places(page);
        expect(now.share).toBeLessThanOrEqual(0.7 + 0.005);
        expect(now.barBottom).toBeLessThanOrEqual(now.innerHeight);
        expect(now.buttons.map((button) => button.covered)).toStrictEqual([
          false,
          false,
        ]);
        await browserExpect(cancel(page)).toBeInViewport({ ratio: 1 });
        await browserExpect(red(page)).toBeInViewport({ ratio: 1 });
      },
    );
  }, 180_000);

  it('works by keyboard from start to end', async () => {
    await withEditor({}, async (page) => {
      await change(page, CONFIG, 'Changed by hand');
      await change(page, THEME, 'changed too');
      await toggleOf(page, 'unsaved').focus();
      await page.keyboard.press('Enter');
      await page.keyboard.press('Tab');
      await browserExpect(page.locator('.drawer-all')).toBeFocused();
      await page.keyboard.press('Tab');
      await page.keyboard.press('Tab');
      await browserExpect(linkOf(page, CONFIG)).toBeFocused();
      await browserExpect(linkOf(page, CONFIG)).toHaveAccessibleName(
        'Discard Config',
      );
      await page.keyboard.press('Enter');
      await browserExpect(cancel(page)).toBeFocused();
      await page.keyboard.press('Escape');
      await browserExpect(linkOf(page, CONFIG)).toBeFocused();
      await page.keyboard.press('Space');
      await page.keyboard.press('Shift+Tab');
      await browserExpect(red(page)).toBeFocused();
      await page.keyboard.press('Enter');
      await browserExpect(linkOf(page, THEME)).toBeFocused();
      await page.keyboard.press('Enter');
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Enter');
      await browserExpect(page.locator('#drawer-note-unsaved')).toBeFocused();
      await browserExpect(unsaved(page)).toContainText('No unsaved changes');
    });
  }, 180_000);

  it('shows that an undo runs until the answer, and takes its rows away at the yes, before the reads', async () => {
    await withEditor({}, async (page) => {
      await changePosts(page, POSTS.slice(0, 2));
      await saveButton(page).click();
      await browserExpect(saved(page)).toContainText(
        'Saved, not published (2)',
        { timeout: 30_000 },
      );
      const answer = Promise.withResolvers<void>();
      const reads = Promise.withResolvers<void>();
      await page.route('**/api/changes/undo', async (route) => {
        await answer.promise;
        await route.continue();
      });
      await page.route('**/api/documents?key=*', async (route) => {
        await reads.promise;
        await route.continue();
      });
      await toggleOf(page, 'saved').click();
      const first = POSTS[0] as string;
      const second = POSTS[1] as string;
      await saved(page).locator(`li[data-key="${first}"] .drawer-link`).click();
      await red(page).click();
      await browserExpect(red(page)).toHaveText('Undoing…');
      await page.keyboard.press('Escape');
      await browserExpect(cancel(page)).toHaveAttribute(
        'aria-disabled',
        'true',
      );
      answer.resolve();
      // The undo is a git commit: on a busy machine it takes more than the default wait.
      await browserExpect(page.locator('.drawer-ask')).toHaveCount(0, {
        timeout: 60_000,
      });
      expect(await rowsOf(page, 'saved')).toStrictEqual([second]);
      await browserExpect(page.locator('.drawers [role="status"]')).toHaveText(
        'Saved changes undone.',
      );
      await browserExpect(
        saved(page).locator(`li[data-key="${second}"] .drawer-link`),
      ).toBeFocused();
      reads.resolve();
      await browserExpect(
        saved(page).locator(`li[data-key="${second}"] .drawer-link`),
      ).not.toHaveAttribute('aria-disabled', 'true');
    });
  }, 240_000);

  it('leaves an open page menu as it is when an undo that was running ends', async () => {
    await withEditor({}, async (page) => {
      await changePosts(page, POSTS.slice(0, 1));
      await saveButton(page).click();
      await browserExpect(saved(page)).toContainText(
        'Saved, not published (1)',
        { timeout: 30_000 },
      );
      const answer = Promise.withResolvers<void>();
      await page.route('**/api/changes/undo', async (route) => {
        await answer.promise;
        await route.continue();
      });
      await toggleOf(page, 'saved').click();
      await saved(page).locator('li .drawer-link').click();
      await red(page).click();
      await page.getByRole('tab', { name: 'By page' }).click();
      await page.locator('.page-button').click();
      // A row the menu has on every page: a post, where the preview may be by now, is not in its list.
      const row = page.locator('.page-menu button[data-page="/"]');
      await row.focus();
      await browserExpect(row).toBeFocused();
      const read = page.waitForResponse(
        (response) =>
          response.url().endsWith('/api/changes') &&
          response.request().method() === 'GET',
        { timeout: 60_000 },
      );
      answer.resolve();
      await read;
      await browserExpect(saved(page)).toContainText(
        'Nothing waiting to publish',
      );
      await browserExpect(row).toBeFocused();
    });
  }, 240_000);

  it('shows in one tab what was saved in another, without a reload', async () => {
    await withEditor({}, async (page) => {
      const other = await page.context().newPage();
      await other.goto(page.url());
      await other.locator(`#list-panel-page li[data-key="${HOME}"]`).waitFor();
      await browserExpect(saved(other)).toContainText(
        'Nothing waiting to publish',
      );
      await change(page, HOME, 'Saved in the other tab');
      await saveButton(page).click();
      await browserExpect(toggleOf(other, 'saved')).toContainText(
        'Saved, not published (1)',
        { timeout: 20_000 },
      );
      await browserExpect(publishButton(other)).not.toHaveAttribute(
        'aria-disabled',
        'true',
      );
    });
  });

  it('opens and closes the unsaved drawer from its whole line, up to its link, in both themes; keeps the lines whole at 320 and 390 px with the saved changes unreadable', async () => {
    await withEditor({}, async (page) => {
      await browserExpect(saved(page).locator('.drawer-toggle')).toHaveCount(0);
      await change(page, CONFIG, 'Changed for the whole line');
      const toggle = toggleOf(page, 'unsaved');
      const line = unsaved(page).locator('.drawer-line');
      const link = unsaved(page).locator('.drawer-all');
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme });
        expect(
          await page.evaluate(
            () => getComputedStyle(document.body).backgroundColor,
          ),
        ).toBe(colorScheme === 'light' ? LIGHT_BACKGROUND : DARK_BACKGROUND);
        await expectWholeLine(page, toggle, line, link);
      }
    });
    // At 320 and 390 px, in both languages, with the saved changes unreadable: nothing is cut, the link is one line, the
    // retry of the saved drawer is whole, and the press of each line works as it does on a wide panel.
    for (const size of [
      { locale: 'en-US', width: 320 },
      { locale: 'en-US', width: 390 },
      { locale: 'es-ES', width: 320 },
      { locale: 'es-ES', width: 390 },
    ]) {
      await withEditor(
        { ...size, height: 844, failSaved: true },
        async (page) => {
          await change(page, CONFIG, 'Changed at a narrow width');
          const toggle = toggleOf(page, 'unsaved');
          const line = unsaved(page).locator('.drawer-line');
          const link = unsaved(page).locator('.drawer-all');
          const closed = await measureLines(page, [
            '.drawer-unsaved > .drawer-line',
            '.drawer-unsaved .drawer-toggle',
            '.drawer-saved .drawer-note',
            '.drawer-saved .drawer-link',
          ]);
          expect(closed.some((item) => item.cut)).toBe(false);
          expect(closed[0]?.height).toBe(36);
          expect(closed[3]?.lines).toBe(1);
          if (size.locale === 'es-ES' && size.width === 320)
            expect(closed[2]?.lines).toBeGreaterThan(1);
          await toggle.click();
          const open = await measureLines(page, [
            '.drawer-unsaved .drawer-all',
            '.drawer-unsaved .drawer-toggle',
          ]);
          expect(open.some((item) => item.cut)).toBe(false);
          expect(open[0]?.lines).toBe(1);
          await toggle.click();
          await expectWholeLine(page, toggle, line, link);
        },
      );
    }
  }, 360_000);
});
