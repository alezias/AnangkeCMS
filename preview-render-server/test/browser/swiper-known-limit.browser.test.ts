// An empty draft must leave the built page's carousels initialized. So must an edit of another block, and a click on a
// carousel must still move its active slide.
import { afterEach, describe, expect, it } from 'vitest';
import {
  openPreview,
  type Preview,
  sampleContent,
  waitUntil,
} from './harness.ts';

interface Block {
  type: string;
  title?: string;
}
interface Landing {
  title: string;
  description: string;
  blocks: Block[];
}

const EDITED_TITLE = 'Edited banner for the carousel check';
// The counts of initialized carousels, of their slides and of their active slides on the page.
const CENSUS = `JSON.stringify({ initialised: document.querySelectorAll('.swiper-initialized').length, slides: document.querySelectorAll('.swiper-slide').length, activeSlides: document.querySelectorAll('.swiper-slide-active').length })`;

let preview: Preview | undefined;
afterEach(() => {
  preview?.close();
  preview = undefined;
});

describe('Swiper carousel', () => {
  it('keeps the carousels initialized after an empty draft', async () => {
    preview = await openPreview('/landing/home-v2');
    const page = preview;
    // Let the carousel initialise (its script runs at page load).
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const before = await page.eval<string>(CENSUS);

    const answer = await page.draft({});
    expect(answer.type).toBe('preview:rendered');
    await new Promise((resolve) => setTimeout(resolve, 500));

    expect(before).toBe('{"initialised":3,"slides":9,"activeSlides":3}');
    expect(await page.eval<string>(CENSUS)).toBe(before);
  });

  it('keeps the carousels initialized after a banner edit, and a click on a carousel moves its active slide', async () => {
    preview = await openPreview('/landing/home-v2');
    const page = preview;
    // Let the carousel initialise (its script runs at page load).
    await new Promise((resolve) => setTimeout(resolve, 1000));
    expect(await page.eval<string>(CENSUS)).toBe(
      '{"initialised":3,"slides":9,"activeSlides":3}',
    );

    const home = await sampleContent<Landing>('landing/home-v2.json');
    const banner = home.blocks.find((block) => block.type === 'banner');
    if (!banner) throw new Error('landing/home-v2 has no banner block');
    const edited = {
      ...home,
      blocks: home.blocks.map((block) =>
        block === banner ? { ...block, title: EDITED_TITLE } : block,
      ),
    };
    const answer = await page.draft({ 'landing/home-v2': edited });
    expect(answer.type).toBe('preview:rendered');
    await waitUntil(() =>
      page.eval<boolean>(
        `document.body.textContent.includes(${JSON.stringify(EDITED_TITLE)})`,
      ),
    );
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(await page.eval<string>(CENSUS)).toBe(
      '{"initialised":3,"slides":9,"activeSlides":3}',
    );

    // The carousels have no next button, so their clickable pagination bullets are the controls: bullet 3 of the first one.
    const first = "document.querySelector('.swiper-initialized')";
    const activeIndex = `(() => { const slides = [...${first}.querySelectorAll('.swiper-slide')]; return slides.indexOf(${first}.querySelector('.swiper-slide-active')); })()`;
    expect(await page.eval<number>(activeIndex)).not.toBe(2);
    await page.eval(
      `${first}.querySelectorAll('.swiper-pagination-bullet')[2].click()`,
    );
    await waitUntil(() => page.eval<boolean>(`${activeIndex} === 2`));
    expect(await page.eval<number>(activeIndex)).toBe(2);
  });
});
