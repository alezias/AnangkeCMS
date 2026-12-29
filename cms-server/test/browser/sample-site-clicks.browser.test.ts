// Browser. What one click in Edit opens on the words of the sample site that a script, a data file or a mark stands
// behind: the billing switch and the price it shows, the links and the page number of a tag page, and the words before the
// date of a stat and the year of a partner.
import { type Browser, chromium, type Locator, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, inject, it, vi } from 'vitest';
import { clickInFrame, drawnAt } from './frame-click.ts';
import { renderedAt } from './rendered-at.ts';
import { withRig } from './rig.ts';

const BUNDLE = inject('bundleDir');
const CONFIG = 'data:src/config/config.json';
const PRICING = 'pricing/-index';
const PRICE = '.card span.text-5xl';

interface Case {
  readonly name: string;
  readonly path: string;
  readonly selector: string;
  /** The word to click inside the element, for one that holds more than one field. */
  readonly word?: string;
  /** Turns the billing switch to Yearly, in Browse, before the click. */
  readonly yearly?: true;
  /** The document and the field that the click opens. */
  readonly opens: string;
}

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

/** Opens the editor and moves the preview frame to `path`, and returns a locator of the preview. */
async function openedAt(
  page: Page,
  cmsOrigin: string,
  previewOrigin: string,
  path: string,
): Promise<(selector: string) => Locator> {
  await page.goto(`${cmsOrigin}/editor/`);
  await renderedAt(page, '/').waitFor({ state: 'attached' });
  const frame = page
    .frames()
    .find((item) => item.url().startsWith(previewOrigin));
  if (frame === undefined) throw new Error('no preview frame');
  await frame.evaluate((next) => {
    location.assign(next);
  }, path);
  await frame.waitForURL(`**${path}`);
  await renderedAt(page, path).waitFor({ state: 'attached' });
  return (selector) => frame.locator(selector).first();
}

/** Turns the billing switch to Yearly, with a click in Browse, and goes back to Edit. */
async function switchToYearly(
  page: Page,
  preview: (selector: string) => Locator,
): Promise<void> {
  const mode = (name: string) =>
    page.getByRole('radio', { name, exact: true }).check({ force: true });
  await mode('Browse');
  // The switch works once its script has run, so it is clicked until it answers.
  await vi.waitFor(
    async () => {
      await clickInFrame(page, preview('button:text-is("Yearly")'));
      expect(
        await preview('button:text-is("Yearly")').getAttribute('aria-pressed'),
      ).toBe('true');
    },
    { timeout: 30_000, interval: 500 },
  );
  await mode('Edit');
}

/** Clicks the middle of `word` where the element's own text holds it. */
async function clickWord(
  page: Page,
  target: Locator,
  word: string,
): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  const inside = await target.evaluate((element, wanted) => {
    const text = [...element.childNodes].find(
      (node) =>
        node.nodeType === Node.TEXT_NODE && node.textContent?.includes(wanted),
    );
    const start = text?.textContent?.indexOf(wanted);
    if (text === undefined || start === undefined)
      throw new Error(`no text "${wanted}"`);
    const range = document.createRange();
    range.setStart(text, start);
    range.setEnd(text, start + wanted.length);
    const box = range.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  }, word);
  const at = await drawnAt(page, inside);
  await page.mouse.click(at.x, at.y);
}

/** The document of the open form and the id of the focused control. */
function opened(page: Page): Promise<string> {
  return page.evaluate(() => {
    const form = document.querySelector('section.form[data-document]');
    return `${form?.getAttribute('data-document')} #${document.activeElement?.id}`;
  });
}

describe('a click in Edit on the words of the sample site', () => {
  it('opens a field for each, and on the price the field of the price that is shown', async () => {
    const cases: readonly Case[] = [
      {
        name: 'Monthly',
        path: '/pricing',
        selector: 'button:text-is("Monthly")',
        yearly: true,
        opens: `${PRICING} #field-billing-monthly`,
      },
      {
        name: 'Yearly',
        path: '/pricing',
        selector: 'button:text-is("Yearly")',
        opens: `${PRICING} #field-billing-yearly`,
      },
      {
        name: 'the monthly price',
        path: '/pricing',
        selector: PRICE,
        opens: `${PRICING} #field-plans-0-price`,
      },
      {
        name: 'the yearly price',
        path: '/pricing',
        selector: PRICE,
        yearly: true,
        opens: `${PRICING} #field-plans-0-price_yearly`,
      },
      {
        name: 'Next',
        path: '/tags/design',
        selector: 'nav[aria-label="Pagination"] a:text-is("Next")',
        opens: `${CONFIG} #field-labels-next`,
      },
      {
        name: 'Previous',
        path: '/tags/design/2',
        selector: 'nav[aria-label="Pagination"] a:text-is("Previous")',
        opens: `${CONFIG} #field-labels-previous`,
      },
      {
        name: 'Page',
        path: '/tags/design/2',
        selector: 'nav[aria-label="Pagination"] > span:has-text("Page")',
        word: 'Page',
        opens: `${CONFIG} #field-labels-page`,
      },
      {
        name: 'Updated',
        path: '/landing/home-v2',
        selector: 'dd:has-text("Updated")',
        word: 'Updated',
        opens: `${CONFIG} #field-labels-updated`,
      },
      {
        name: 'since',
        path: '/landing/home-v2',
        selector: 'li span:has-text("since")',
        word: 'since',
        // A known limit: the name of the partner and this word are one text on the page, and a click on it opens the
        // first field of that text.
        opens: 'partners/loop #field-name',
      },
    ];
    await withRig(BUNDLE, async ({ cmsOrigin, previewOrigin }) => {
      if (browser === undefined) throw new Error('Chromium did not start');
      const found: Record<string, string> = {};
      for (const one of cases) {
        const context = await browser.newContext({ locale: 'en-US' });
        try {
          const page = await context.newPage();
          const preview = await openedAt(
            page,
            cmsOrigin,
            previewOrigin,
            one.path,
          );
          if (one.yearly) await switchToYearly(page, preview);
          const target = preview(one.selector);
          if (one.word === undefined) await clickInFrame(page, target);
          else await clickWord(page, target, one.word);
          // A click that opens something else is kept as it is, so that one run names every word that fails.
          await vi
            .waitFor(async () => expect(await opened(page)).toBe(one.opens), {
              timeout: 15_000,
              interval: 250,
            })
            .catch(() => undefined);
          found[one.name] = await opened(page);
          if (one.path === '/pricing')
            console.log(
              `${one.name}: Yearly pressed after the click: ${await preview('button:text-is("Yearly")').getAttribute('aria-pressed')}`,
            );
        } finally {
          await context.close();
        }
      }
      expect(found).toStrictEqual(
        Object.fromEntries(cases.map((one) => [one.name, one.opens])),
      );
    });
  }, 280_000);
});
