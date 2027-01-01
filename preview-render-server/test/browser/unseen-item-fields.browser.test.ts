// A list of blocks of which one is hidden by its own switch, so that the page renders nothing for it. No field of that block
// has a place: its tag stands alone, and nothing else is outlined or scrolled to. /fixtures/blocks is a test-only page.
import { afterEach, describe, expect, it } from 'vitest';
import { openPreview, type Preview, waitUntil } from './harness.ts';

const KEY = 'fixtures-sections/blocks';
const TITLES = ['Harbour walk', 'Forest walk', 'Garden walk'];

let preview: Preview | undefined;
afterEach(() => {
  preview?.close();
  preview = undefined;
});

/** The blocks, with the one at `hidden` switched off. */
const documentOf = (hidden?: number) => ({
  [KEY]: {
    title: 'Blocks fixture',
    sections: TITLES.map((title, index) => ({
      title,
      note: `About the ${title.toLowerCase()}.`,
      anchor: 'walk',
      hidden: index === hidden,
      tone: 'light',
    })),
  },
});

/** What the outline goes round (the title of a block, or `text` in it), its tag, and the tag that stands alone. */
const MARKS = `(() => {
  const shows = (one) => !!one && getComputedStyle(one).display !== 'none' && one.getClientRects().length > 0;
  const box = document.querySelector('avc-outline');
  const inBox = box?.querySelector('avc-tag');
  const alone = [...document.querySelectorAll('avc-tag')].find((tag) => !tag.parentElement.closest('avc-outline, avc-hover, avc-new') && shows(tag));
  let round = null;
  if (shows(box)) {
    const at = box.getBoundingClientRect();
    const near = (one) => {
      const to = one.getBoundingClientRect();
      return Math.abs(to.top - at.top) < 8 && Math.abs(to.bottom - at.bottom) < 8;
    };
    const block = [...document.querySelectorAll('#blocks > section')].find(near);
    const text = [...document.querySelectorAll('#blocks h2, #blocks p')].find(near);
    round = block ? block.querySelector('h2').textContent : text ? 'text ' + text.textContent : 'something else';
  }
  return { round, tag: round && shows(inBox) ? inBox.textContent : null, alone: alone ? alone.textContent : null };
})()`;

const shownCount = (page: Preview): number =>
  page.messages.filter(({ type }) => type === 'preview:shown').length;

/** Sends the blocks and waits for their positions. */
async function show(page: Preview, hidden?: number): Promise<void> {
  const before = shownCount(page);
  await page.draft(documentOf(hidden));
  await waitUntil(async () => shownCount(page) > before);
}

const marks = async (page: Preview) => {
  await page.eval(
    'new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))',
  );
  return page.eval<unknown>(MARKS);
};

describe('a field of a block that its switch hides', () => {
  describe.each([
    ['first', 0],
    ['between', 1],
    ['last', 2],
  ])('the %s block', (_, index) => {
    it('has its tag alone, and nothing to scroll to: the switch, the title and the anchor', async () => {
      preview = await openPreview('/fixtures/blocks');
      const page = preview;
      await show(page, index);
      const top = await page.eval<number>('window.scrollY');
      for (const field of ['hidden', 'title', 'anchor']) {
        page.highlight(KEY, ['sections', index, field], `Tag of ${field}`);
        await waitUntil(
          async () =>
            (await page.eval<{ alone: string | null }>(MARKS)).alone ===
            `Tag of ${field}`,
        );
        expect(await marks(page)).toEqual({
          round: null,
          tag: null,
          alone: `Tag of ${field}`,
        });
        expect(await page.scrollTo(KEY, ['sections', index, field])).toEqual(
          expect.objectContaining({ found: 'no' }),
        );
        expect(await page.eval('window.scrollY')).toBe(top);
      }
    });

    it.each([
      ['hidden', 'block'],
      ['title', 'text'],
      ['anchor', 'block'],
    ])(
      'loses its outline as the block goes, and has it again as the block is back: %s',
      async (field, own) => {
        preview = await openPreview('/fixtures/blocks');
        const page = preview;
        await show(page);
        page.highlight(KEY, ['sections', index, field], 'Tag');
        const outlined =
          own === 'text'
            ? { round: `text ${TITLES[index]}`, tag: null, alone: null }
            : { round: TITLES[index], tag: 'Tag', alone: null };
        await expect.poll(() => marks(page)).toEqual(outlined);
        await show(page, index);
        await expect
          .poll(() => marks(page))
          .toEqual({ round: null, tag: null, alone: 'Tag' });
        await show(page);
        await expect.poll(() => marks(page)).toEqual(outlined);
      },
    );
  });
});
