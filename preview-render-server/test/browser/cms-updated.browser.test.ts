// The cms:updated event on a test-only page whose own script formats a price (/fixtures/price). The script runs on load
// and again after each edit that changes the page; the price it wrote is what the reader sees after the edit.
import { afterEach, describe, expect, it } from 'vitest';
import {
  openPreview,
  type Preview,
  sampleContent,
  waitUntil,
} from './harness.ts';

interface Fixture {
  title: string;
  label: string;
  name: string;
  price: number;
}

const PATH = '/fixtures/price';
const KEY = 'fixtures/define-vars';

let preview: Preview | undefined;
afterEach(() => {
  preview?.close();
  preview = undefined;
});

/** The fixture entry as the sample content has it, with some fields changed. */
const entry = async (overrides: Partial<Fixture> = {}) => ({
  ...(await sampleContent<Fixture>('fixtures/define-vars.json')),
  ...overrides,
});

const priceText = (page: Preview) =>
  page.eval<string>(`document.getElementById('price').textContent`);
const labelText = (page: Preview) =>
  page.eval<string>(`document.getElementById('fixture-label').textContent`);
const priceRuns = (page: Preview) => page.eval<number>('window.priceRuns');

/** Opens the page and waits until the site's script has formatted the price on load. */
async function openFormatted(): Promise<Preview> {
  const page = await openPreview(PATH);
  preview = page;
  await waitUntil(async () => (await priceText(page)) === '€1,200.00');
  return page;
}

describe('cms:updated on a page whose script formats a price', () => {
  it('the script formats the price on load', async () => {
    const page = await openFormatted();

    expect(await labelText(page)).toBe('Monthly');
    expect(await priceRuns(page)).toBe(1);
  });

  it('an edit to the price shows the new price, formatted by the script again', async () => {
    const page = await openFormatted();
    const runs = await priceRuns(page);

    await page.draft({ [KEY]: await entry({ price: 1350 }) });

    expect(await priceText(page)).toBe('€1,350.00');
    expect(await priceRuns(page)).toBe(runs + 1);
  });

  it('the formatted price survives an edit to another part of the page', async () => {
    const page = await openFormatted();
    await page.draft({ [KEY]: await entry({ price: 1350 }) });
    const runs = await priceRuns(page);

    // The label changes and the price does not: the page's markup changed, so the script runs again.
    await page.draft({ [KEY]: await entry({ price: 1350, label: 'Yearly' }) });

    expect(await labelText(page)).toBe('Yearly');
    expect(await priceText(page)).toBe('€1,350.00');
    expect(await priceRuns(page)).toBe(runs + 1);
  });

  it('an edit that leaves the page as it was does not run the script again', async () => {
    const page = await openFormatted();
    await page.draft({ [KEY]: await entry({ price: 1350 }) });
    const runs = await priceRuns(page);

    // The name is not on this page, so the render is the same as the last one and nothing is patched.
    await page.draft({ [KEY]: await entry({ price: 1350, name: 'Renamed' }) });

    expect(await priceText(page)).toBe('€1,350.00');
    expect(await priceRuns(page)).toBe(runs);
  });

  it('a script that throws on the event does not stop the answer', async () => {
    const page = await openFormatted();
    await page.eval(
      `document.addEventListener('cms:updated', () => { throw new Error('site script failed'); })`,
    );

    const answer = await page.draft({ [KEY]: await entry({ price: 1400 }) });

    expect(answer.type).toBe('preview:rendered');
    expect(await priceText(page)).toBe('€1,400.00');
  });
});
