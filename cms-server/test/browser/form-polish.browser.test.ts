// Browser. Chromium opens the blog post's form at /editor/ and checks what the form does with the real layout: a text
// input stays an input when it is typed past 60 characters, a long saved description is a text area that refuses Enter, the
// required star and the end-of-form Delete are where they should be, and a focus change moves nothing in the breadcrumb line.
// The texts are the English ones of cms-editor/src/strings/en.ts; this test does not import cms-editor.
import { type Browser, chromium, type Frame, type Page } from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { renderedAt } from './rendered-at.ts';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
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

/** The frame on the preview origin, whatever its path is now. */
function frameOf(page: Page, previewOrigin: string): Frame {
  const frame = page
    .frames()
    .find((item) => item.url().startsWith(previewOrigin));
  if (frame === undefined) throw new Error('no preview frame');
  return frame;
}

/** Shows the post in the frame and opens its form from the side panel. */
async function openPost(page: Page, cmsOrigin: string, previewOrigin: string) {
  await page.goto(`${cmsOrigin}/editor/`);
  await renderedAt(page, '/').waitFor({ state: 'attached' });
  await frameOf(page, previewOrigin).evaluate((next) => {
    location.assign(next);
  }, '/blog/blog-1');
  await frameOf(page, previewOrigin).waitForURL('**/blog/blog-1');
  await renderedAt(page, '/blog/blog-1').waitFor({ state: 'attached' });
  await page
    .locator('aside li', { hasText: POST })
    .getByRole('button')
    .first()
    .click();
  await page.locator(`section.form[data-document="${POST}"]`).waitFor();
}

/** The control of the form's field whose label starts with `label`. */
function fieldOf(page: Page, label: RegExp) {
  return page
    .locator('section.form .field')
    .filter({ has: page.locator('.label', { hasText: label }) })
    .locator('input, textarea, select')
    .first();
}

describe('the form polish at /editor/ on the CMS origin', () => {
  it('keeps the input while typing, grows a hinted text area with its text, and puts Delete last', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browserOf().newContext();
      try {
        const page = await context.newPage();
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => pageErrors.push(error.message));
        await openPost(page, cmsOrigin, previewOrigin);

        // Typing past 60 characters in an input never swaps the control: the same element keeps the focus and the text.
        const title = fieldOf(page, /^Title/);
        expect(await title.evaluate((node) => node.tagName)).toBe('INPUT');
        await title.evaluate((node) => {
          (window as unknown as { held: Element }).held = node;
        });
        await title.click();
        await page.keyboard.press('End');
        await page.keyboard.type(' and then some more words to pass sixty');
        expect(
          await page.evaluate(() => {
            const held = (window as unknown as { held: HTMLInputElement }).held;
            return {
              same: document.activeElement === held,
              tag: held.tagName,
              connected: held.isConnected,
              length: held.value.length,
            };
          }),
        ).toEqual({
          same: true,
          tag: 'INPUT',
          connected: true,
          length:
            'What you need to know about Photography'.length +
            ' and then some more words to pass sixty'.length,
        });

        // The description has a textarea hint: a text area at once, and Enter keeps its line break. It is the first row of the
        // body's own area that grows with its text, so its height follows the value.
        const description = fieldOf(page, /^Description/);
        expect(await description.evaluate((node) => node.tagName)).toBe(
          'TEXTAREA',
        );
        const before = await description.inputValue();
        const rowHeight = await description.evaluate(
          (node) => node.getBoundingClientRect().height,
        );
        await description.click();
        await page.keyboard.press('Control+End');
        await page.keyboard.press('Enter');
        await page.keyboard.type('x');
        expect(await description.inputValue()).toBe(`${before}\nx`);
        expect(
          await description.evaluate(
            (node) => node.getBoundingClientRect().height,
          ),
        ).toBeGreaterThan(rowHeight);

        // The star after the label, aria-required on the control, and the legend line.
        await browserExpect(
          page
            .locator('section.form .field')
            .filter({ has: page.locator('.label', { hasText: /^Title/ }) })
            .locator('.required'),
        ).toHaveText('*');
        expect(await title.getAttribute('aria-required')).toBe('true');
        await browserExpect(page.locator('.required-legend')).toHaveText(
          '* Required',
        );

        // Delete is the last element of the form, with no rule, in red text, its bin where the fields start.
        const last = page.locator('section.form').locator('> :last-child');
        await browserExpect(last).toHaveClass('form-delete');
        const style = await last.evaluate((node) => {
          const button = node.querySelector('button');
          const field = node.parentElement?.querySelector('.field');
          return {
            offset:
              (button?.querySelector('svg')?.getBoundingClientRect().left ??
                0) - (field?.getBoundingClientRect().left ?? 0),
            ruleWidth: getComputedStyle(node).borderTopWidth,
            color: button === null ? '' : getComputedStyle(button).color,
          };
        });
        expect(style.ruleWidth).toBe('0px');
        expect(Math.abs(style.offset)).toBeLessThan(0.5);
        expect(style.color).not.toBe(
          await page.evaluate(() => getComputedStyle(document.body).color),
        );
        expect(pageErrors).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }, 180_000);

  it('moves nothing in the top line or the fields when a field takes the focus', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await openPost(page, cmsOrigin, previewOrigin);
        // Heights, and each field's place below the top of the form (a scroll the focus causes moves them all alike).
        const boxes = () =>
          page.evaluate(() => {
            const form = document.querySelector('section.form');
            const top = form === null ? 0 : form.getBoundingClientRect().top;
            return [
              ...document.querySelectorAll(
                '.editor-header, section.form .field',
              ),
            ].map((node) => {
              const box = node.getBoundingClientRect();
              return [Math.round(box.top - top), Math.round(box.height)];
            });
          });
        // The field rows get their Show in preview buttons when the page's probe answers, which can be after the form is
        // drawn and changes their height. A layout measured before that is not the layout the focus acts on, so wait for a
        // button, then for two equal reads one frame apart.
        await page
          .locator('section.form .field', {
            has: page.locator('.label', { hasText: /^Title/ }),
          })
          .getByRole('button', { name: 'Show in preview' })
          .waitFor();
        let steady = await boxes();
        for (let tries = 0; tries < 50; tries++) {
          await page.evaluate(
            () => new Promise((resolve) => requestAnimationFrame(resolve)),
          );
          const next = await boxes();
          if (JSON.stringify(next) === JSON.stringify(steady)) break;
          steady = next;
        }
        await fieldOf(page, /^Title/).focus();
        const first = await boxes();
        await fieldOf(page, /^Description/).focus();
        const second = await boxes();
        // Name the box that moved: its index in the list (the top line, then each field), and its box before and after.
        const moved = second.flatMap((box, index) =>
          JSON.stringify(box) === JSON.stringify(first[index])
            ? []
            : [{ index, before: first[index], after: box }],
        );
        expect({
          settled: JSON.stringify(first) === JSON.stringify(steady),
          moved,
        }).toEqual({
          settled: true,
          moved: [],
        });
      } finally {
        await context.close();
      }
    });
  }, 180_000);
  it('opens a saved long one-line title as a text area that refuses Enter and keeps the caret where line breaks come in', async () => {
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      const context = await browserOf().newContext();
      try {
        const page = await context.newPage();
        await openPost(page, cmsOrigin, previewOrigin);
        const text =
          'A single line title that is a good deal longer than sixty characters';
        await fieldOf(page, /^Title/).fill(text);
        await page.getByRole('button', { name: /^Save( \(\d+\))?$/ }).click();
        await page.getByText('Saved.', { exact: true }).waitFor();
        // Closed and opened again: the saved value is long, so the title is now the one-line text area.
        await page.reload();
        await openPost(page, cmsOrigin, previewOrigin);
        const title = fieldOf(page, /^Title/);
        expect(await title.evaluate((node) => node.tagName)).toBe('TEXTAREA');
        await title.evaluate((node) => {
          (window as unknown as { held: Element }).held = node;
        });
        const state = () =>
          title.evaluate((node) => {
            const area = node as HTMLTextAreaElement;
            return {
              value: area.value,
              start: area.selectionStart,
              end: area.selectionEnd,
              same:
                (window as unknown as { held: Element }).held === node &&
                document.activeElement === node,
            };
          });
        const caretAt = (at: number) =>
          title.evaluate((node, position) => {
            (node as HTMLTextAreaElement).setSelectionRange(position, position);
          }, at);

        // (1) Enter does nothing.
        await title.click();
        await caretAt(10);
        await page.keyboard.press('Enter');
        expect(await state()).toEqual({
          value: text,
          start: 10,
          end: 10,
          same: true,
        });

        // (2) A paste with a line break, mid-text, inserts spaces and leaves the caret right after them.
        await title.evaluate((node) => {
          const data = new DataTransfer();
          data.setData('text/plain', 'a\nb');
          node.dispatchEvent(
            new ClipboardEvent('paste', {
              clipboardData: data,
              bubbles: true,
              cancelable: true,
            }),
          );
        });
        const pasted = `${text.slice(0, 10)}a b${text.slice(10)}`;
        expect(await state()).toEqual({
          value: pasted,
          start: 13,
          end: 13,
          same: true,
        });

        // (3) Text with a line break that comes in as input (not a paste): spaces, and the caret stays right after it.
        await caretAt(20);
        await page.keyboard.insertText('x\ny');
        expect(await state()).toEqual({
          value: `${pasted.slice(0, 20)}x y${pasted.slice(20)}`,
          start: 23,
          end: 23,
          same: true,
        });
      } finally {
        await context.close();
      }
    });
  }, 240_000);
});
