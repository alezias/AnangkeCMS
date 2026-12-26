// Browser. The controls of the editor's panel, in Chromium, by their computed style. A disabled control has a solid edge, a
// not-allowed pointer and muted words, and keeps its disabled state. A list's first up arrow and last down arrow are hidden with
// visibility, not removed, so every row keeps its place. A row's remove button is muted until its row or its own button is
// hovered or focused from the keyboard, then it is the danger colour. The disclosure chevron of a group, a list row and a tree row
// turns a quarter when open in 0.12 s, not at all under reduced motion, and points the other way when closed in a right-to-left
// line. The colours are the editor's tokens in cms-editor/src/ui/shell.css, light first. This test does not import cms-editor.
import { type Browser, chromium, type Locator, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
const LANDING = 'landing/product';
const HOME = 'homepage/-index';

type Scheme = 'light' | 'dark';
const SCHEMES: readonly Scheme[] = ['light', 'dark'];

/** The computed colours of the tokens --ink-muted, --danger and --edge, in each theme. */
const PALETTE: Record<Scheme, { muted: string; danger: string; edge: string }> =
  {
    light: {
      muted: 'rgb(91, 106, 109)',
      danger: 'rgb(176, 0, 32)',
      edge: 'rgb(112, 127, 130)',
    },
    dark: {
      muted: 'rgb(154, 170, 173)',
      danger: 'rgb(255, 138, 138)',
      edge: 'rgb(123, 139, 142)',
    },
  };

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

/**
 * The transform as its shape: 'none' for the identity, else the a and b of its matrix. A quarter turn is '0,1', and the mirror
 * of a right-to-left closed chevron is '-1,0'.
 */
function shapeOf(transform: string): string {
  if (transform === 'none') return 'none';
  const [a = Number.NaN, b = Number.NaN] = transform
    .slice('matrix('.length, -1)
    .split(',')
    .map(Number);
  return `${Math.round(a)},${Math.round(b)}`;
}

async function shapeNow(locator: Locator): Promise<string> {
  return shapeOf(
    await locator.evaluate((node) => getComputedStyle(node).transform),
  );
}

async function colorNow(locator: Locator): Promise<string> {
  return locator.evaluate((node) => getComputedStyle(node).color);
}

async function visibilityOf(locator: Locator): Promise<string> {
  return locator.evaluate((node) => getComputedStyle(node).visibility);
}

/** A row's own up or down arrow: in its header, in the end of its control, or in its actions when it is a list of lists. */
function arrowOf(row: Locator, kind: 'up' | 'down'): Locator {
  return row.locator(
    `:scope > .row-head > .row-actions > .row-${kind}, :scope > .row-actions > .row-${kind}, :scope > .row-field > .row-end > .row-actions > .row-${kind}`,
  );
}

/** Each row of a list keeps its own arrows, except that the first row has no up arrow and the last no down arrow. */
async function expectArrowsOf(rows: Locator): Promise<void> {
  const count = await rows.count();
  expect(count).toBeGreaterThanOrEqual(2);
  for (let index = 0; index < count; index += 1) {
    const row = rows.nth(index);
    expect(await visibilityOf(arrowOf(row, 'up'))).toBe(
      index === 0 ? 'hidden' : 'visible',
    );
    expect(await visibilityOf(arrowOf(row, 'down'))).toBe(
      index === count - 1 ? 'hidden' : 'visible',
    );
  }
}

/** The editor on the landing page, with its document open in the form. */
async function openLanding(
  page: Page,
  cmsOrigin: string,
  previewOrigin: string,
): Promise<void> {
  await page.goto(`${cmsOrigin}/editor/`);
  await page
    .locator('footer p[data-level="ok"]')
    .filter({ hasText: /^Page \/ rendered in / })
    .waitFor({ state: 'attached' });
  const frame = page
    .frames()
    .find((item) => item.url().startsWith(previewOrigin));
  if (frame === undefined) throw new Error('no preview frame');
  await frame.evaluate((next) => {
    location.assign(next);
  }, `/${LANDING}`);
  await page
    .locator('footer p[data-level="ok"]')
    .filter({ hasText: /^Page \/landing\/product rendered in / })
    .waitFor({ state: 'attached' });
  await page
    .locator('aside li', { hasText: LANDING })
    .getByRole('button')
    .click();
  await page.locator(`section.form[data-document="${LANDING}"]`).waitFor();
}

/** The editor on the home page (the preview's first page), with its document open in the form. */
async function openHome(page: Page, cmsOrigin: string): Promise<void> {
  await page.goto(`${cmsOrigin}/editor/`);
  const home = page
    .locator('aside li', { hasText: /homepage/i })
    .getByRole('button')
    .first();
  await home.waitFor({ timeout: 60_000 });
  await home.click();
  await page.locator(`section.form[data-document="${HOME}"]`).waitFor();
}

/** The editor on the blog post of the page /blog/blog-1, with its document open in the form. */
async function openPost(
  page: Page,
  cmsOrigin: string,
  previewOrigin: string,
): Promise<void> {
  await page.goto(`${cmsOrigin}/editor/`);
  await page
    .locator('footer p[data-level="ok"]')
    .filter({ hasText: /^Page \/ rendered in |^Página \/ renderizada en / })
    .waitFor({ state: 'attached' });
  const frame = page
    .frames()
    .find((item) => item.url().startsWith(previewOrigin));
  if (frame === undefined) throw new Error('no preview frame');
  await frame.evaluate(() => {
    location.assign('/blog/blog-1');
  });
  await frame.waitForURL('**/blog/blog-1');
  await page
    .locator('aside li[data-key="blog/blog-1"] > button')
    .first()
    .click();
  await page.locator('section.form[data-document="blog/blog-1"]').waitFor();
}

/** The list of the form with two rows or more: its rows are the list's own. */
function listWithRows(page: Page): Locator {
  return page
    .locator('section.form .list-rows')
    .filter({ has: page.locator('.list-row:nth-child(2)') })
    .first();
}

describe('the controls of the panel (Chromium)', () => {
  it.each(SCHEMES)(
    'keeps the disabled, hidden and muted controls as they are drawn, in the %s theme',
    async (scheme) => {
      await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
        const context = await browserOf().newContext({
          viewport: { width: 1440, height: 900 },
          colorScheme: scheme,
        });
        try {
          const page = await context.newPage();
          await openLanding(page, cmsOrigin, previewOrigin);
          const palette = PALETTE[scheme];

          // A disabled button: a solid edge, muted words, the not-allowed pointer, and still aria-disabled.
          for (const index of [0, 1]) {
            const button = page
              .locator('#editor-pane > section.save-bar .save-actions > button')
              .nth(index);
            expect(await button.getAttribute('aria-disabled')).toBe('true');
            const style = await button.evaluate((node) => {
              const computed = getComputedStyle(node);
              return {
                borderStyle: computed.borderTopStyle,
                borderColor: computed.borderTopColor,
                cursor: computed.cursor,
                color: computed.color,
              };
            });
            expect(style).toStrictEqual({
              borderStyle: 'solid',
              borderColor: palette.edge,
              cursor: 'not-allowed',
              color: palette.muted,
            });
          }

          // The list: its first row has no up arrow and its last row no down arrow. Both are hidden, still disabled, and keep
          // their size, so the rows stay aligned.
          const rows = listWithRows(page).locator(':scope > .list-row');
          const count = await rows.count();
          expect(count).toBeGreaterThanOrEqual(2);
          const visibilityOf = (locator: Locator) =>
            locator.evaluate((node) => getComputedStyle(node).visibility);
          const up = rows
            .nth(0)
            .locator(':scope > .row-head > .row-actions > .row-up');
          const upNext = rows
            .nth(1)
            .locator(':scope > .row-head > .row-actions > .row-up');
          const down = rows
            .nth(count - 1)
            .locator(':scope > .row-head > .row-actions > .row-down');
          const downBefore = rows
            .nth(count - 2)
            .locator(':scope > .row-head > .row-actions > .row-down');
          expect(await visibilityOf(up)).toBe('hidden');
          expect(await visibilityOf(upNext)).toBe('visible');
          expect(await visibilityOf(down)).toBe('hidden');
          expect(await visibilityOf(downBefore)).toBe('visible');
          expect(await up.isDisabled()).toBe(true);
          expect(await down.isDisabled()).toBe(true);
          const upBox = await up.boundingBox();
          const upNextBox = await upNext.boundingBox();
          expect(upBox).not.toBeNull();
          expect(upBox?.width).toBe(upNextBox?.width);
          expect(upBox?.height).toBe(upNextBox?.height);
          const downBox = await down.boundingBox();
          const downBeforeBox = await downBefore.boundingBox();
          expect(downBox?.width).toBe(downBeforeBox?.width);
          expect(downBox?.height).toBe(downBeforeBox?.height);

          // The remove button: muted at rest, the danger colour under the pointer on its row, under its own pointer, and from
          // the keyboard focus in its row, then muted again.
          const trash = rows
            .nth(0)
            .locator(':scope > .row-head > .row-actions > .row-remove');
          const head = rows.nth(0).locator(':scope > .row-head > .row-toggle');
          await page.mouse.move(0, 0);
          await expect.poll(() => colorNow(trash)).toBe(palette.muted);
          await head.hover();
          await expect.poll(() => colorNow(trash)).toBe(palette.danger);
          await trash.hover();
          await expect.poll(() => colorNow(trash)).toBe(palette.danger);
          await page.mouse.move(0, 0);
          await expect.poll(() => colorNow(trash)).toBe(palette.muted);
          await trash.focus();
          await page.keyboard.press('Shift+Tab');
          await page.keyboard.press('Tab');
          expect(
            await trash.evaluate((node) => node.matches(':focus-visible')),
          ).toBe(true);
          await expect.poll(() => colorNow(trash)).toBe(palette.danger);
          // Focus on the row's down arrow is still focus in the row, so the button stays red; once focus leaves the row it is muted.
          await page.keyboard.press('Shift+Tab');
          await expect.poll(() => colorNow(trash)).toBe(palette.danger);
          await page.evaluate(() => {
            (document.activeElement as HTMLElement | null)?.blur();
          });
          await expect.poll(() => colorNow(trash)).toBe(palette.muted);

          // The chevron of a list row: a quarter turn when the row is open, and none when it is closed.
          const chevron = rows
            .nth(0)
            .locator(':scope > .row-head > .row-toggle > .chevron');
          const expanded = await rows
            .nth(0)
            .locator(':scope > .row-head > .row-toggle')
            .getAttribute('aria-expanded');
          await expect
            .poll(() => shapeNow(chevron))
            .toBe(expanded === 'true' ? '0,1' : 'none');
          await head.click();
          await expect
            .poll(() => shapeNow(chevron))
            .toBe(expanded === 'true' ? 'none' : '0,1');
        } finally {
          await context.close();
        }
      });
    },
    300_000,
  );

  it('turns the chevrons of groups and the tree, mirrors them in a right-to-left line, and holds still under reduced motion', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context = await browserOf().newContext({
        viewport: { width: 1440, height: 900 },
      });
      try {
        const page = await context.newPage();
        await openHome(page, cmsOrigin);

        // A group in the form: a quarter turn when open, none when closed, in 0.12 s.
        const group = page.locator('section.form details').first();
        const summary = group.locator(':scope > summary');
        const chevron = summary.locator(':scope > .chevron');
        expect(
          await chevron.evaluate(
            (node) => getComputedStyle(node).transitionDuration,
          ),
        ).toBe('0.12s');
        const isOpen = () =>
          group.evaluate((node) => (node as HTMLDetailsElement).open);
        const open = await isOpen();
        await expect.poll(() => shapeNow(chevron)).toBe(open ? '0,1' : 'none');
        await summary.click();
        await expect.poll(() => shapeNow(chevron)).toBe(open ? 'none' : '0,1');
        if (await isOpen()) await summary.click();
        await expect.poll(() => shapeNow(chevron)).toBe('none');

        // Right-to-left: the closed chevron points toward the inline end, which is the left; the open one still points down.
        await page.evaluate(() => {
          document.documentElement.setAttribute('dir', 'rtl');
        });
        await expect.poll(() => shapeNow(chevron)).toBe('-1,0');
        await summary.click();
        await expect.poll(() => shapeNow(chevron)).toBe('0,1');
        await summary.click();
        await expect.poll(() => shapeNow(chevron)).toBe('-1,0');

        // The content tree, still right-to-left: its own chevron, on a row with children.
        await page.locator('.panel-back').first().click();
        await page
          .getByRole('tab', { name: /All site content|Todo el contenido/ })
          .click();
        const tree = page.locator('[role="tree"]').first();
        await tree.waitFor();
        const toggle = tree
          .locator('.tree-item[aria-expanded] > .tree-row > .tree-toggle')
          .first();
        const treeChevron = toggle.locator(':scope > .chevron');
        const treeOpen = await toggle.evaluate((node) =>
          node.classList.contains('is-open'),
        );
        await expect
          .poll(() => shapeNow(treeChevron))
          .toBe(treeOpen ? '0,1' : '-1,0');
        await toggle.click();
        await expect
          .poll(() => shapeNow(treeChevron))
          .toBe(treeOpen ? '-1,0' : '0,1');
        await page.evaluate(() => {
          document.documentElement.removeAttribute('dir');
        });
      } finally {
        await context.close();
      }
    });
  }, 300_000);

  it('keeps the arrows of the lists nested in a first and a last row, and keeps the remove buttons of the rows apart', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browserOf().newContext({
        viewport: { width: 1440, height: 900 },
      });
      try {
        const page = await context.newPage();
        await openLanding(page, cmsOrigin, previewOrigin);
        // The pricing block's plans list: its first plan and its last plan each hold a list of features, so both nested lists
        // sit in an edge row. Their own arrows must keep their own edges.
        const blocks = page.locator('section.form .list-rows').first();
        const pricing = blocks.locator(':scope > .list-row').nth(2);
        await pricing.locator(':scope > .row-head > .row-toggle').click();
        const plans = pricing
          .locator('.list-rows')
          .first()
          .locator(':scope > .list-row');
        expect(await plans.count()).toBe(3);
        await expectArrowsOf(plans);
        for (const index of [0, 2]) {
          await plans
            .nth(index)
            .locator(':scope > .row-head > .row-toggle')
            .click();
        }
        for (const index of [0, 2]) {
          const features = plans
            .nth(index)
            .locator('.list-rows')
            .first()
            .locator(':scope > .list-row');
          expect(await features.count()).toBe(3);
          await expectArrowsOf(features);
        }

        // Hovering a row nested in the first plan reddens its own remove button, and leaves the remove button of the plan red-free.
        const outerTrash = plans
          .nth(0)
          .locator(':scope > .row-head > .row-actions > .row-remove');
        const nestedRow = plans
          .nth(0)
          .locator('.list-rows')
          .first()
          .locator(':scope > .list-row')
          .nth(1);
        const nestedTrash = nestedRow.locator(
          ':scope > .row-actions > .row-remove, :scope > .row-field > .row-end > .row-actions > .row-remove',
        );
        // The rows get a Show in preview line when the preview answers, which moves the rows below: the pointer waits for it.
        await nestedRow
          .locator('button[data-preview-action="show"]')
          .first()
          .waitFor();
        await page.mouse.move(0, 0);
        await nestedRow.hover();
        await expect
          .poll(() => colorNow(nestedTrash))
          .toBe(PALETTE.light.danger);
        expect(await colorNow(outerTrash)).toBe(PALETTE.light.muted);
      } finally {
        await context.close();
      }
    });
  }, 300_000);

  it('wraps the buttons of a row of one value under its control when the panel is narrow, and keeps them at the right edge of every row', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browserOf().newContext({
        viewport: { width: 1280, height: 900 },
      });
      try {
        // The panel's minimum width: a control of a row of one value is narrower than its 140 px, so the buttons wrap.
        await context.addInitScript(() => {
          if (location.hostname === 'cms.localhost')
            localStorage.setItem('avc:v1:panel-width', '320');
        });
        const page = await context.newPage();
        await openPost(page, cmsOrigin, previewOrigin);
        const rows = page
          .getByRole('group', { name: 'Tags' })
          .locator(':scope > .list-rows > .list-row');
        const count = await rows.count();
        expect(count).toBeGreaterThanOrEqual(2);
        for (let index = 0; index < count; index += 1) {
          const placed = await rows.nth(index).evaluate((row) => {
            const field = row.querySelector(':scope > .row-field');
            const control = field?.querySelector(':scope > .row-control');
            const end = field?.querySelector(':scope > .row-end');
            if (!field || !control || !end)
              throw new Error('no row of one value');
            return {
              controlBottom: control.getBoundingClientRect().bottom,
              endTop: end.getBoundingClientRect().top,
              endRight: end.getBoundingClientRect().right,
              fieldRight: field.getBoundingClientRect().right,
            };
          });
          expect(
            placed.endTop,
            `row ${index + 1} wraps`,
          ).toBeGreaterThanOrEqual(placed.controlBottom - 1);
          expect(
            placed.endRight,
            `row ${index + 1} at the right edge`,
          ).toBeCloseTo(placed.fieldRight, 0);
        }
        // A checkbox in such a control keeps its own width: the stretch of the text fields is not for it. No list of
        // checkboxes is in the sample site, so one is put in the first row's control for the measure, and taken out again.
        const checkbox = await rows.nth(0).evaluate((row) => {
          const control = row.querySelector(
            ':scope > .row-field > .row-control',
          );
          if (!control) throw new Error('no control');
          const box = document.createElement('input');
          box.type = 'checkbox';
          control.append(box);
          const width = Number.parseFloat(getComputedStyle(box).width);
          const controlWidth = control.getBoundingClientRect().width;
          box.remove();
          return { width, controlWidth };
        });
        expect(checkbox.width).toBeLessThan(checkbox.controlWidth / 2);
      } finally {
        await context.close();
      }
    });
  }, 300_000);

  it('holds the chevron still under reduced motion', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin }) => {
      const context = await browserOf().newContext({
        viewport: { width: 1440, height: 900 },
        reducedMotion: 'reduce',
      });
      try {
        const page = await context.newPage();
        await openHome(page, cmsOrigin);
        const group = page.locator('section.form details').first();
        const summary = group.locator(':scope > summary');
        const chevron = summary.locator(':scope > .chevron');
        expect(
          await chevron.evaluate(
            (node) => getComputedStyle(node).transitionDuration,
          ),
        ).toBe('0s');
        const open = await group.evaluate(
          (node) => (node as HTMLDetailsElement).open,
        );
        await summary.click();
        // With no transition, the new shape is there at once, with no in-between state.
        expect(await shapeNow(chevron)).toBe(open ? 'none' : '0,1');
      } finally {
        await context.close();
      }
    });
  }, 300_000);
});
