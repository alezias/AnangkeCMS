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
  options: {
    readonly width?: number;
    readonly height?: number;
    /** A collection the site's settings would mark as shared across the site. */
    readonly shared?: string;
  } = {},
): Promise<void> {
  const { width = 1280, height = 800, shared } = options;
  await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
    if (browser === undefined) throw new Error('Chromium did not start');
    const context = await browser.newContext({
      viewport: { width, height },
    });
    try {
      const page = await context.newPage();
      if (shared !== undefined) await markShared(page, shared);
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

/** Answers the editor's read of the schema as for a collection the settings file marks shared. */
async function markShared(page: Page, collection: string): Promise<void> {
  await page.addInitScript((name) => {
    const real = window.fetch;
    window.fetch = async (input, init) => {
      const response = await real(input, init);
      const asked = input instanceof Request ? input.url : String(input);
      if (!asked.endsWith('/api/schema')) return response;
      const answer = (await response.json()) as {
        collections: { name: string; shared?: boolean }[];
      };
      for (const entry of answer.collections)
        if (entry.name === name) entry.shared = true;
      return new Response(JSON.stringify(answer), response);
    };
  }, collection);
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

  it('puts the link at the end of the line under the name and the key, at every width of the panel', async () => {
    await withEditor(async (page, frame) => {
      await go(page, frame(), '/blog');
      await page.locator(`#list-view li[data-key="${POST}"] > button`).click();
      const link = seeItsPage(page);
      await browserExpect(link).toBeVisible();
      // A key longer than its share of the name's line is cut with an ellipsis.
      const id = page.locator('section.form .doc-title > .doc-id');
      expect(
        await id.evaluate((element) => {
          element.textContent = 'blog/a-key-that-goes-on-and-on-and-on-and-on';
          return [
            element.scrollWidth > element.clientWidth,
            getComputedStyle(element).textOverflow,
          ];
        }),
      ).toEqual([true, 'ellipsis']);
      const separator = page.getByRole('separator', { name: 'Resize panel' });
      for (const key of ['End', 'Home', undefined]) {
        if (key !== undefined) await separator.press(key);
        const [name, id, end, title] = await boxesOf(
          page.locator('section.form h2'),
          page.locator('section.form .doc-title > .doc-id'),
          page.locator('section.form .see-page'),
          page.locator('section.form .doc-title'),
        );
        expect(end.y).toBeGreaterThanOrEqual(name.y + name.height);
        expect(end.y).toBeGreaterThanOrEqual(id.y + id.height);
        expect(Math.abs(right(end) - right(title))).toBeLessThan(1);
        expect(
          await link.evaluate((el) => el.scrollWidth > el.clientWidth),
        ).toBe(false);
      }
    });
  }, 240_000);

  it('moves the fields by the line of the link at the top of the form, and nothing of what a scrolled form shows', async () => {
    await withEditor(
      async (page, frame) => {
        await openFromTree(page, POST);
        await rendered(page, `/${POST}`);
        const link = seeItsPage(page);
        const pane = page.locator('.pane-scroll');
        const first = page.locator('section.form .visibility-row');
        await browserExpect(link).toHaveCount(0);
        const without = await boxOf(first);
        // The blog list reads the post, so the form there has no note that the post is not on the page.
        await go(page, frame(), '/blog');
        await browserExpect(link).toBeVisible();
        const line = (await boxOf(first)).y - without.y;
        expect(line).toBeGreaterThan(12);
        expect(line).toBeLessThan(32);

        for (const scrolled of [60, 140, 260]) {
          await pane.evaluate((el, to) => {
            el.scrollTop = to;
          }, scrolled);
          expect(await pane.evaluate((el) => el.scrollTop)).toBe(scrolled);
          const top = await markInView(page);
          await go(page, frame(), `/${POST}`);
          await browserExpect(link).toHaveCount(0);
          await browserExpect.poll(() => markedTop(page)).toBe(top);
          await go(page, frame(), '/blog');
          await browserExpect(link).toBeVisible();
          await browserExpect.poll(() => markedTop(page)).toBe(top);
        }
      },
      { height: 500 },
    );
  }, 240_000);

  it('has the chip of a shared document at the start of that line, and the link at its end, under the chip where both do not fit', async () => {
    await withEditor(
      async (page, frame) => {
        await openFromTree(page, POST);
        await rendered(page, `/${POST}`);
        await go(page, frame(), '/blog');
        const chip = page.locator('section.form .doc-chip');
        const link = page.locator('section.form .see-page');
        const title = page.locator('section.form .doc-title');
        const name = page.locator('section.form h2');
        await browserExpect(chip).toBeVisible();
        await browserExpect(link).toBeVisible();
        await page.locator('footer select').selectOption('es');
        await browserExpect(link).toHaveText('Ver su página');
        const separator = page.getByRole('separator').first();
        const measure = async () => {
          const [mark, end, box, head] = await boxesOf(chip, link, title, name);
          expect(mark.y).toBeGreaterThanOrEqual(head.y + head.height);
          expect(Math.abs(mark.x - box.x)).toBeLessThan(1);
          expect(Math.abs(right(end) - right(box))).toBeLessThan(1);
          return { under: end.y >= mark.y + mark.height };
        };
        await separator.press('End');
        expect(await measure()).toEqual({ under: false });
        // The link that goes from beside the chip moves nothing.
        const field = page.locator('section.form .visibility-row');
        const before = await boxOf(field);
        await link.evaluate((el) => {
          (el.parentElement as HTMLElement).style.display = 'none';
        });
        expect(await boxOf(field)).toEqual(before);
        await link.evaluate((el) => {
          (el.parentElement as HTMLElement).style.display = '';
        });
        await separator.press('Home');
        expect(await measure()).toEqual({ under: true });
      },
      { shared: 'blog' },
    );
  }, 240_000);

  it('is in order, and nothing moves when the switch is pressed and its bubble shows under it', async () => {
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
      await underTheSwitch(page);
      expect(await tops(page)).toEqual(before);

      await page.keyboard.press('Escape');
      await browserExpect(bubble).toHaveCSS('opacity', '0');
      expect(await tops(page)).toEqual(before);
    });
  }, 240_000);

  it.each([
    ['the narrowest panel', 1280],
    ['one column', 700],
  ])(
    'keeps the bubble whole in %s, and a press on it reaches the field under it',
    async (_, width) => {
      await withEditor(
        async (page) => {
          await openFromTree(page, POST);
          await rendered(page, `/${POST}`);
          if (width === 1280)
            await page
              .getByRole('separator', { name: 'Resize panel' })
              .press('Home');
          const control = page.getByRole('switch');
          const bubble = page.locator('.visibility-bubble');
          await control.evaluate((element) =>
            element.scrollIntoView({ block: 'center' }),
          );
          await control.hover();
          await browserExpect(bubble).toHaveCSS('opacity', '1');
          await underTheSwitch(page);
          // A button in the bubble, as a folded help text has, takes the pointer on the way down from the switch.
          await bubble.evaluate((element) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'field-description-toggle';
            button.textContent = 'More';
            button.addEventListener('click', () => {
              button.textContent = 'Pressed';
            });
            element.append(button);
          });
          const toggle = bubble.locator('button');
          const to = await boxOf(toggle);
          await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, {
            steps: 8,
          });
          await page.mouse.down();
          await page.mouse.up();
          await browserExpect(toggle).toHaveText('Pressed');
          await browserExpect(bubble).toHaveCSS('opacity', '1');

          // What the bubble lies over takes the press: the next field's label or control, which focuses the field.
          await control.hover();
          await browserExpect(bubble).toHaveCSS('opacity', '1');
          const spot = await page.evaluate(() => {
            const over = (
              document.querySelector('.visibility-bubble') as Element
            ).getBoundingClientRect();
            for (const part of document.querySelectorAll<HTMLElement>(
              'section.form .field .label, section.form input[type="text"], section.form textarea',
            )) {
              const box = part.getBoundingClientRect();
              const x = Math.max(over.left, box.left) + 2;
              const y = Math.max(over.top, box.top) + 2;
              if (y < Math.min(over.bottom, box.bottom)) {
                const control = part.matches('.label')
                  ? part.closest('label')?.control
                  : part;
                if (!control) continue;
                (control as HTMLElement).dataset.under = 'true';
                return { x, y };
              }
            }
            return undefined;
          });
          if (spot === undefined) throw new Error('nothing under the bubble');
          await page.mouse.click(spot.x, spot.y);
          await browserExpect(page.locator('[data-under]')).toBeFocused();
        },
        { width },
      );
    },
    240_000,
  );
});

type Box = { x: number; y: number; width: number; height: number };

async function boxOf(part: Locator): Promise<Box> {
  const box = await part.boundingBox();
  if (box === null) throw new Error('not drawn');
  return box;
}

/** The boxes of the parts, in their order. */
async function boxesOf<Parts extends Locator[]>(
  ...parts: Parts
): Promise<{ [K in keyof Parts]: Box }> {
  return (await Promise.all(parts.map(boxOf))) as { [K in keyof Parts]: Box };
}

function right(box: Box): number {
  return box.x + box.width;
}

/** The bubble begins under the switch's row and is whole between the panel's sides. */
async function underTheSwitch(page: Page): Promise<void> {
  const [bubble, row, pane] = await boxesOf(
    page.locator('.visibility-bubble'),
    page.locator('.visibility-row'),
    page.locator('.pane-scroll'),
  );
  expect(bubble.y).toBeGreaterThanOrEqual(row.y + row.height - 0.5);
  expect(bubble.x).toBeGreaterThanOrEqual(pane.x);
  expect(right(bubble)).toBeLessThanOrEqual(right(pane));
}

/** Marks the first label or control of a field that shows under the bar, and gives its top. */
async function markInView(page: Page): Promise<number> {
  return page.evaluate(() => {
    const view = (
      document.querySelector('.pane-scroll') as Element
    ).getBoundingClientRect();
    document
      .querySelector('[data-looked-at]')
      ?.removeAttribute('data-looked-at');
    for (const part of document.querySelectorAll<HTMLElement>(
      'section.form .field .label, section.form input, section.form textarea',
    )) {
      const { top, height } = part.getBoundingClientRect();
      if (height > 0 && top >= view.top + 60 && top < view.bottom - 20) {
        part.dataset.lookedAt = 'true';
        return Math.round(top);
      }
    }
    throw new Error('no field in view');
  });
}

async function markedTop(page: Page): Promise<number> {
  return page
    .locator('[data-looked-at]')
    .evaluate((part) => Math.round(part.getBoundingClientRect().top));
}
