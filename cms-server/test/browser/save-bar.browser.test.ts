// Browser. The save bar is pinned to the bottom of the panel, in both views: the two drawers, Save and Publish, their reasons
// and the action line are in view without scrolling at 1440x900 and 1024x768, in English and Spanish, and with both drawers
// closed the bar is at most 35% of the panel's height. It is the last thing in the panel, so Tab goes through the content
// first. A conflict shows at the top of the scroll area, not in the bar. Ctrl+S saves, and a discard from the drawer offers no
// Undo. The drawers themselves are in drawers.browser.test.ts. The texts are those of cms-editor/src/strings/en.ts and es.ts;
// this test does not import cms-editor (a cms-server test never does).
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
const POST = 'blog/blog-1';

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

const rowOf = (page: Page, key: string) =>
  page.locator(`#list-panel-page li[data-key="${key}"] > button`).first();

const formOf = (page: Page, key: string) =>
  page.locator(`section.form[data-document="${key}"]`);

const barOf = (page: Page) => page.locator('#editor-pane > section.save-bar');

/** The line of the saved drawer: a button only when something waits to be published. */
const savedToggle = (page: Page) =>
  page.locator('.save-bar .drawer-saved .drawer-toggle');

/** Edits the first text field of the open home document, so the document has a draft to save. */
async function editHome(page: Page, text: string): Promise<void> {
  await rowOf(page, HOME).click();
  await formOf(page, HOME).waitFor();
  await formOf(page, HOME).locator('input[type="text"]').first().fill(text);
}

/** Where the bar and its controls are, against the panel and the window. */
async function barPlace(page: Page) {
  return page.evaluate(() => {
    const pane = document.getElementById('editor-pane');
    const bar = document.querySelector('#editor-pane > .save-bar');
    const scroll = document.querySelector('.pane-scroll');
    if (pane === null || bar === null || scroll === null)
      throw new Error('no pane, bar or scroll area');
    const paneBox = pane.getBoundingClientRect();
    const barBox = bar.getBoundingClientRect();
    const controls = [...bar.querySelectorAll('.save-actions > button')].map(
      (button) => {
        const box = button.getBoundingClientRect();
        const middle = document.elementFromPoint(
          box.left + box.width / 2,
          box.top + box.height / 2,
        );
        return {
          top: box.top,
          bottom: box.bottom,
          left: box.left,
          right: box.right,
          covered: middle === null || !button.contains(middle),
        };
      },
    );
    return {
      innerHeight: window.innerHeight,
      innerWidth: window.innerWidth,
      pane: {
        top: paneBox.top,
        bottom: paneBox.bottom,
        height: paneBox.height,
      },
      bar: { top: barBox.top, bottom: barBox.bottom, height: barBox.height },
      controls,
      scrollBottom: scroll.getBoundingClientRect().bottom,
      gutter: getComputedStyle(scroll).scrollbarGutter,
      overflowY: getComputedStyle(scroll).overflowY,
      last: pane.lastElementChild === bar,
    };
  });
}

type Place = Awaited<ReturnType<typeof barPlace>>;

/** The bar and its two buttons are inside the window, whole, with nothing over them, and the bar is at most 35% of the panel. */
function expectBarInView(place: Place): void {
  expect(place.last).toBe(true);
  expect(place.bar.top).toBeGreaterThanOrEqual(place.pane.top);
  expect(place.bar.bottom).toBeLessThanOrEqual(place.innerHeight);
  expect(place.bar.bottom).toBeCloseTo(place.pane.bottom, 0);
  expect(place.bar.height / place.pane.height).toBeLessThanOrEqual(0.35);
  expect(place.controls).toHaveLength(2);
  for (const control of place.controls) {
    expect(control.top).toBeGreaterThanOrEqual(place.bar.top);
    expect(control.bottom).toBeLessThanOrEqual(place.bar.bottom);
    expect(control.left).toBeGreaterThanOrEqual(0);
    expect(control.right).toBeLessThanOrEqual(place.innerWidth);
    expect(control.covered).toBe(false);
  }
  // The scroll area ends where the bar begins, and keeps its gutter.
  expect(place.scrollBottom).toBeLessThanOrEqual(place.bar.top + 1);
  expect(place.gutter).toBe('stable');
  expect(place.overflowY).toBe('auto');
}

/** The two buttons are on one row. */
async function expectOneRow(page: Page): Promise<void> {
  const row = await page.evaluate(() => {
    const bar = document.querySelector<HTMLElement>('#editor-pane > .save-bar');
    if (bar === null) throw new Error('no bar');
    const buttons = [...bar.querySelectorAll('.save-actions > button')].map(
      (button) => {
        const box = button.getBoundingClientRect();
        return { top: box.top, height: box.height, right: box.right };
      },
    );
    return {
      buttons,
      barRight: bar.getBoundingClientRect().right,
    };
  });
  expect(row.buttons).toHaveLength(2);
  expect(new Set(row.buttons.map((button) => button.top)).size).toBe(1);
  expect(row.buttons.map((button) => button.height)).toStrictEqual([40, 40]);
  // At rest they leave at least 8% of the bar's inner width spare, for a font wider than this browser's.
  expect(row.buttons[1]?.right).toBeLessThanOrEqual(row.barRight - 16 - 31);
}

/** The share of the bar's inner width (its width less the 16 px padding on each side) that is spare to the right of the buttons. */
function spareShare(state: {
  right: number;
  barRight?: number | undefined;
  barWidth?: number | undefined;
}): number {
  const inner = (state.barWidth ?? 0) - 32;
  return ((state.barRight ?? 0) - 16 - state.right) / inner;
}

/**
 * The least spare to the right of the buttons while Save or Publish is busy, as a share of the bar's inner width. The test
 * font is a deliberately wide case: about what a Linux desktop shows without the system UI font (DejaVu), the worst case this
 * suite supports, not what most users see. A label that falls under this floor on this font should be shortened, with the owner.
 */
const BUSY_SPARE_FLOOR = 0.03;

describe('the save bar, on the sample site', () => {
  it("shows Save's shortcut in a tooltip above the button, on hover and on keyboard focus, and not in its label", async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context: BrowserContext = await browserOf().newContext({
        viewport: { width: 1024, height: 768 },
      });
      try {
        const page = await context.newPage();
        await openEditor(page, cmsOrigin);
        await editHome(page, 'Edited for the tooltip');
        const save = page.locator('.save-actions > button').first();
        const tip = () =>
          save.evaluate((button) => {
            const after = getComputedStyle(button, '::after');
            return { text: after.content, position: after.position };
          });
        expect((await tip()).text).toBe('none');
        await save.hover();
        expect(await tip()).toStrictEqual({
          text: '"Ctrl+S" / ""',
          position: 'fixed',
        });
        // Above the button: the bar is at the foot of the panel, so a tooltip below would leave the window.
        const place = await save.evaluate((button) => {
          const after = getComputedStyle(button, '::after');
          return { translate: after.translate };
        });
        expect(place.translate).toBe('0px calc(-50% - 26px)');
        await page.mouse.move(200, 30);
        await expect.poll(async () => (await tip()).text).toBe('none');
        await page.locator('.save-actions > button').nth(1).focus();
        await page.keyboard.press('Shift+Tab');
        expect((await tip()).text).toBe('"Ctrl+S" / ""');
        expect(await save.textContent()).toBe('Save (1)');
      } finally {
        await context.close();
      }
    });
  }, 240_000);

  it.each([
    { locale: 'en-US', width: 1440, height: 900 },
    { locale: 'en-US', width: 1024, height: 768 },
    { locale: 'es-ES', width: 1440, height: 900 },
    { locale: 'es-ES', width: 1024, height: 768 },
  ])(
    'is in view without scrolling in the list view and the document view, within 35% of the panel, even with something saved: $locale at $width x $height',
    async ({ locale, width, height }) => {
      await withRig(BUNDLE, async ({ cmsOrigin }) => {
        const context: BrowserContext = await browserOf().newContext({
          locale,
          viewport: { width, height },
        });
        try {
          const page = await context.newPage();
          const pageErrors: string[] = [];
          page.on('pageerror', (error) => pageErrors.push(error.message));
          await openEditor(page, cmsOrigin);
          // The list view, with nothing saved: the saved drawer has no rows to open.
          await browserExpect(page.locator('#list-view')).toBeVisible();
          await browserExpect(savedToggle(page)).toHaveCount(0);
          expectBarInView(await barPlace(page));
          await expectOneRow(page);
          // The document view, with its draft and its reasons.
          await editHome(page, 'Edited for the bar');
          expectBarInView(await barPlace(page));
          await expectOneRow(page);
          // Saved: the saved drawer counts it, and the bar still holds its limit.
          await page.keyboard.press('ControlOrMeta+s');
          await savedToggle(page).waitFor();
          expectBarInView(await barPlace(page));
          await expectOneRow(page);
          await page.locator('.panel-back').click();
          await browserExpect(page.locator('#list-view')).toBeVisible();
          expectBarInView(await barPlace(page));
          await expectOneRow(page);
          expect(pageErrors).toEqual([]);
        } finally {
          await context.close();
        }
      });
    },
    240_000,
  );

  it.each([
    { locale: 'en-US', width: 1440, height: 900 },
    { locale: 'en-US', width: 1024, height: 768 },
    { locale: 'es-ES', width: 1440, height: 900 },
    { locale: 'es-ES', width: 1024, height: 768 },
  ])(
    'keeps the bar as tall as at rest, with the two buttons on one row, 40 px high, and 3% spare, while Save and while Publish are busy: $locale at $width x $height',
    async ({ locale, width, height }) => {
      await withRig(BUNDLE, async ({ cmsOrigin }) => {
        const context: BrowserContext = await browserOf().newContext({
          locale,
          viewport: { width, height },
        });
        try {
          const page = await context.newPage();
          await openEditor(page, cmsOrigin);
          await editHome(page, 'Edited while busy');
          // The two requests wait until the test lets them go, so the busy label stays on screen.
          const gates: Array<() => void> = [];
          const hold = async (route: Route): Promise<void> => {
            if (route.request().method() === 'GET') return route.continue();
            await new Promise<void>((resolve) => gates.push(resolve));
            return route.continue();
          };
          await page.route('**/api/changes', hold);
          await page.route('**/api/publish', hold);
          const bar = () =>
            page.evaluate(() => {
              const box = document
                .querySelector('#editor-pane > .save-bar')
                ?.getBoundingClientRect();
              const buttons = [
                ...document.querySelectorAll('.save-actions > button'),
              ].map((button) => button.getBoundingClientRect());
              const pane = document
                .getElementById('editor-pane')
                ?.getBoundingClientRect();
              return {
                height: box?.height,
                tops: [...new Set(buttons.map((item) => item.top))].length,
                heights: [...new Set(buttons.map((item) => item.height))],
                right: Math.max(...buttons.map((item) => item.right)),
                paneRight: pane?.right,
                barRight: box?.right,
                barWidth: box?.width,
              };
            });
          const rest = await bar();
          expect(rest.tops).toBe(1);
          expect(rest.heights).toStrictEqual([40]);
          expect(spareShare(rest)).toBeGreaterThanOrEqual(0.08);
          const buttons = page.locator('.save-actions > button');
          // Save is busy.
          await buttons.first().click();
          await browserExpect(buttons.first()).toHaveAttribute(
            'aria-busy',
            'true',
          );
          const saving = await bar();
          expect(saving.height).toBe(rest.height);
          expect(saving.tops).toBe(1);
          expect(saving.heights).toStrictEqual([40]);
          expect(saving.right).toBeLessThanOrEqual(
            (saving.paneRight ?? 0) - 16,
          );
          expect(spareShare(saving)).toBeGreaterThanOrEqual(BUSY_SPARE_FLOOR);
          for (const open of gates.splice(0)) open();
          await savedToggle(page).waitFor();
          await browserExpect(buttons.first()).not.toHaveAttribute(
            'aria-busy',
            'true',
          );
          // Publish is busy.
          const afterSave = await bar();
          await buttons.last().click();
          await browserExpect(buttons.last()).toHaveAttribute(
            'aria-busy',
            'true',
          );
          const publishing = await bar();
          // Publish is compared with the bar just before it, which already counts the saved change.
          expect(publishing.height).toBe(afterSave.height);
          expect(publishing.tops).toBe(1);
          expect(publishing.heights).toStrictEqual([40]);
          expect(publishing.right).toBeLessThanOrEqual(
            (publishing.paneRight ?? 0) - 16,
          );
          expect(spareShare(publishing)).toBeGreaterThanOrEqual(
            BUSY_SPARE_FLOOR,
          );
          for (const open of gates.splice(0)) open();
        } finally {
          await context.close();
        }
      });
    },
    240_000,
  );

  it('comes last in the panel, so Tab goes through the content first and then the bar', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context: BrowserContext = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await openEditor(page, cmsOrigin);
        await editHome(page, 'Edited to tab');
        await page.keyboard.press('ControlOrMeta+s');
        await savedToggle(page).waitFor();
        // From the last stop of the content, Tab goes to the bar, and Shift+Tab from its first stop comes back to the content.
        await page.evaluate(() => {
          const stops = [
            ...document.querySelectorAll<HTMLElement>(
              '.pane-scroll :is(button, input, select, textarea, summary, [tabindex]):not([disabled], [tabindex="-1"])',
            ),
          ].filter((stop) => stop.getClientRects().length > 0);
          stops.at(-1)?.focus();
        });
        const where = async (): Promise<string> =>
          page.evaluate(() => {
            const active = document.activeElement;
            if (active === null) return 'none';
            if (active.closest('#editor-pane > .save-bar') !== null)
              return 'bar';
            if (active.closest('.pane-scroll') !== null) return 'scroll';
            return 'other';
          });
        expect(await where()).toBe('scroll');
        await page.keyboard.press('Tab');
        expect(await where()).toBe('bar');
        await page.keyboard.press('Shift+Tab');
        expect(await where()).toBe('scroll');
        // Through the whole bar, and out of the panel: the bar is one run of stops, and the content is not after it.
        await page.keyboard.press('Tab');
        const after: string[] = [];
        for (let step = 0; step < 8; step += 1) {
          after.push(await where());
          await page.keyboard.press('Tab');
        }
        const runs = after.filter(
          (place, index) => index === 0 || after[index - 1] !== place,
        );
        expect(runs).toEqual(['bar', 'other']);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('shows a conflict at the top of the scroll area, not in the bar, and keeps the bar in view', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context: BrowserContext = await browserOf().newContext({
        viewport: { width: 1024, height: 768 },
      });
      try {
        const page = await context.newPage();
        await openEditor(page, cmsOrigin);
        // A draft of a document, then the same document changed elsewhere: the restored draft is in conflict.
        await page.getByRole('tab', { name: 'All site content' }).click();
        await page
          .locator('[data-tree-id="collection:blog"] > .tree-row')
          .click();
        await page.locator(`[data-tree-id="document:${POST}"]`).click();
        await formOf(page, POST).waitFor();
        await formOf(page, POST)
          .locator('input[type="text"]')
          .first()
          .fill('My conflicting draft');
        await page.waitForFunction(() =>
          Object.keys(localStorage).some((key) => key.endsWith('blog/blog-1')),
        );
        await page.evaluate(async (key) => {
          const response = await fetch(
            `/api/documents?key=${encodeURIComponent(key)}`,
          );
          const doc: {
            revision: string;
            value: { data: Record<string, unknown>; body: string };
          } = await response.json();
          await fetch('/api/changes', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              changes: [
                {
                  document: key,
                  baseRevision: doc.revision,
                  data: {
                    ...doc.value,
                    data: { ...doc.value.data, title: 'Changed elsewhere' },
                  },
                },
              ],
            }),
          });
        }, POST);
        await page.reload();
        await page.locator(`#list-panel-page li[data-key="${HOME}"]`).waitFor();
        const conflict = page.locator('.pane-scroll > .conflict');
        await conflict.waitFor();
        const place = await page.evaluate(() => {
          const scroll = document.querySelector('.pane-scroll');
          const conflictBox = document
            .querySelector('.pane-scroll > .conflict')
            ?.getBoundingClientRect();
          const header = document
            .querySelector('.pane-scroll > .editor-header')
            ?.getBoundingClientRect();
          const list = document
            .querySelector('#list-view')
            ?.getBoundingClientRect();
          if (
            scroll === null ||
            conflictBox === undefined ||
            header === undefined ||
            list === undefined
          )
            throw new Error('missing');
          return {
            scrollTop: scroll.scrollTop,
            conflictTop: conflictBox.top,
            headerBottom: header.bottom,
            listTop: list.top,
            inBar:
              document.querySelector('.save-bar .conflict') !== null ||
              document
                .querySelector('.save-bar')
                ?.textContent?.includes('Keep mine') === true,
          };
        });
        expect(place.scrollTop).toBe(0);
        // Under the heading row and above everything else the area holds.
        expect(place.conflictTop).toBeGreaterThanOrEqual(place.headerBottom);
        expect(place.conflictTop).toBeLessThan(place.listTop);
        expect(place.inBar).toBe(false);
        await browserExpect(
          conflict.getByRole('button', { name: 'Keep mine' }),
        ).toBeVisible();
        await browserExpect(
          conflict.getByRole('button', { name: 'Use the others' }),
        ).toBeVisible();
        expectBarInView(await barPlace(page));
        // Publish says why it waits, in the bar.
        await browserExpect(
          barOf(page).getByText('Resolve the conflicting changes to publish.'),
        ).toBeVisible();
      } finally {
        await context.close();
      }
    });
  }, 240_000);

  it('keeps Save and Publish reachable in a short window with the narrowest panel in Spanish, with something saved and a message in the bar', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context: BrowserContext = await browserOf().newContext({
        locale: 'es-ES',
        viewport: { width: 1024, height: 500 },
      });
      try {
        await context.addInitScript(() => {
          localStorage.setItem('avc:v1:panel-width', '320');
        });
        const page = await context.newPage();
        await openEditor(page, cmsOrigin);
        await editHome(page, 'Guardado una vez');
        await page.keyboard.press('ControlOrMeta+s');
        await browserExpect(savedToggle(page)).toHaveText(
          'Guardados, sin publicar (1)',
          { timeout: 30_000 },
        );
        // A second save that the server refuses leaves a message in the bar, above the buttons.
        await page.route('**/api/changes', async (route) => {
          if (route.request().method() !== 'PUT') return route.continue();
          return route.fulfill({
            status: 500,
            json: { error: 'save-failed', message: 'The save failed.' },
          });
        });
        await formOf(page, HOME)
          .locator('input[type="text"]')
          .first()
          .fill('Guardado otra vez');
        await page.keyboard.press('ControlOrMeta+s');
        await barOf(page)
          .locator('.bar-messages')
          .waitFor({ state: 'attached' });
        const place = await page.evaluate(() => {
          const pane = document.getElementById('editor-pane');
          const bar = document.querySelector('#editor-pane > .save-bar');
          if (pane === null || bar === null) throw new Error('no pane or bar');
          const paneBox = pane.getBoundingClientRect();
          const barBox = bar.getBoundingClientRect();
          return {
            width: paneBox.width,
            paneBottom: paneBox.bottom,
            barBottom: barBox.bottom,
            ratio: barBox.height / paneBox.height,
            innerHeight: window.innerHeight,
            sideways: bar.scrollWidth > bar.clientWidth,
          };
        });
        expect(place.width).toBe(320);
        // The bar keeps to its share of the panel and inside the window.
        expect(place.ratio).toBeLessThanOrEqual(0.55);
        expect(place.barBottom).toBeLessThanOrEqual(place.innerHeight);
        expect(place.barBottom).toBeCloseTo(place.paneBottom, 0);
        expect(place.sideways).toBe(false);
        // Both buttons are in view as they are, inside the window, with nothing over them.
        for (const name of ['Guardar', 'Publicar']) {
          const button = barOf(page).getByRole('button', {
            name: new RegExp(`^${name}`),
          });
          await browserExpect(button).toBeInViewport({ ratio: 1 });
          const covered = await button.evaluate((el) => {
            const box = el.getBoundingClientRect();
            const middle = document.elementFromPoint(
              box.left + box.width / 2,
              box.top + box.height / 2,
            );
            return middle === null || !el.contains(middle);
          });
          expect(covered).toBe(false);
        }
        // Save can be pressed: the refused save answers again.
        const save = barOf(page).getByRole('button', { name: /^Guardar/ });
        const asked = page.waitForRequest(
          (request) =>
            request.url().includes('/api/changes') &&
            request.method() === 'PUT',
        );
        await save.click();
        await asked;
      } finally {
        await context.close();
      }
    });
  }, 240_000);

  it('saves with Ctrl+S from a field, and discards the next edit from the drawer with no Undo', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context: BrowserContext = await browserOf().newContext({
        viewport: { width: 1024, height: 768 },
      });
      try {
        const page = await context.newPage();
        await openEditor(page, cmsOrigin);
        await editHome(page, 'Saved with the shortcut');
        const save = barOf(page).getByRole('button', { name: /^Save/ });
        await browserExpect(save).toHaveText(/Save \(1\)/);
        await page.keyboard.press('ControlOrMeta+s');
        await browserExpect(savedToggle(page)).toHaveText(
          'Saved, not published (1)',
          { timeout: 30_000 },
        );
        await browserExpect(barOf(page).getByText('Saved.')).toBeAttached();
        // A second edit, discarded from the drawer: the field shows the saved text, and nothing offers to bring the edit back.
        await formOf(page, HOME)
          .locator('input[type="text"]')
          .first()
          .fill('Another edit');
        await barOf(page).locator('.drawer-unsaved .drawer-toggle').click();
        await barOf(page).locator('.drawer-unsaved li .drawer-link').click();
        await barOf(page).locator('.drawer-ask .btn-danger-filled').click();
        await browserExpect(
          formOf(page, HOME).locator('input[type="text"]').first(),
        ).toHaveValue('Saved with the shortcut');
        await browserExpect(
          barOf(page).getByRole('button', { name: 'Undo' }),
        ).toHaveCount(0);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it.each([
    { locale: 'en-US', unsaved: 'Save your changes to publish them.' },
    { locale: 'es-ES', unsaved: 'Guarda tus cambios para publicarlos.' },
  ])(
    'shows one notice under the buttons in the list view: $locale',
    async ({ locale, unsaved }) => {
      await withRig(BUNDLE, async ({ cmsOrigin }) => {
        const context: BrowserContext = await browserOf().newContext({
          locale,
          viewport: { width: 1024, height: 768 },
        });
        try {
          const page = await context.newPage();
          await openEditor(page, cmsOrigin);
          await editHome(page, 'Edited for one notice');
          await page.locator('.panel-back').click();
          await browserExpect(page.locator('#list-view')).toBeVisible();
          // The list view has a draft to save: Publish's reason is the one notice.
          const shown = page.locator(
            '.save-bar .bar-reasons > p:not(.visually-hidden), .save-bar .action-line:not(.visually-hidden)',
          );
          await browserExpect(shown).toHaveCount(1);
          await browserExpect(shown).toHaveText(unsaved);
        } finally {
          await context.close();
        }
      });
    },
    180_000,
  );
});
