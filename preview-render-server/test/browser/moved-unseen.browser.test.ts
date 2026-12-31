// A list of blocks of which one is hidden, so that the page renders nothing for it. Moving that block marks and scrolls to
// nothing, and a block moved past it, or past another one, is the only one marked. /fixtures/blocks is a test-only page.
import { afterEach, describe, expect, it } from 'vitest';
import { openPreview, type Preview, waitUntil } from './harness.ts';

const KEY = 'fixtures-sections/blocks';
const HIDDEN = 'Hidden walk';

let preview: Preview | undefined;
afterEach(() => {
  preview?.close();
  preview = undefined;
});

const documentOf = (titles: readonly string[]) => ({
  [KEY]: {
    title: 'Blocks fixture',
    sections: titles.map((title) => ({
      title,
      note: `About the ${title.toLowerCase()}.`,
      anchor: 'walk',
      hidden: title === HIDDEN,
      tone: 'light',
    })),
  },
});

const moved = (titles: readonly string[], from: number, to: number) => {
  const next = [...titles];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
};

/** Notes every tint of the page: the block it is on, and the way of its arrow. */
const WATCH = `(() => {
  window.tints = [];
  const read = (tint) => {
    const box = tint.getBoundingClientRect();
    if (!tint.isConnected) return;
    if (!box.height) return requestAnimationFrame(() => read(tint));
    const middle = box.top + box.height / 2;
    const block = [...document.querySelectorAll('#blocks > section')].find((one) => {
      const at = one.getBoundingClientRect();
      return at.top <= middle && at.bottom >= middle;
    });
    const down = tint.querySelector('svg').style.transform.includes('180deg');
    window.tints.push((block ? block.querySelector('h2').textContent : 'none') + (down ? ' down' : ' up'));
  };
  new MutationObserver((records) => {
    for (const { addedNodes } of records)
      for (const node of addedNodes)
        if (node.localName === 'avc-moved') requestAnimationFrame(() => read(node));
  }).observe(document.documentElement, { childList: true });
})()`;

const shownCount = (page: Preview): number =>
  page.messages.filter(({ type }) => type === 'preview:shown').length;

/** The page with these blocks, once their positions are known. */
async function opened(titles: readonly string[]): Promise<Preview> {
  preview = await openPreview('/fixtures/blocks');
  const page = preview;
  await page.draft(documentOf(titles));
  await waitUntil(async () => shownCount(page) > 0);
  await page.eval(WATCH);
  return page;
}

/** Sends the moves in one draft, and waits for the positions after it. */
async function move(
  page: Preview,
  titles: readonly string[],
  ...moves: (readonly [from: number, to: number])[]
): Promise<{ titles: string[]; tints: string[] }> {
  const next = moves.reduce<string[]>(
    (list, [from, to]) => moved(list, from, to),
    [...titles],
  );
  const before = shownCount(page);
  await page.eval('void (window.tints = [])');
  page.move(
    documentOf(next),
    KEY,
    moves.map(([from, to]) => ({
      from: ['sections', from],
      path: ['sections', to],
    })),
  );
  await waitUntil(async () => shownCount(page) > before);
  // A tint of the new positions would come in the next frames.
  await page.eval(
    'new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))',
  );
  return { titles: next, tints: await page.eval<string[]>('window.tints') };
}

describe('a block moved in a list with a hidden one', () => {
  it.each([
    [
      'first',
      [HIDDEN, 'Harbour walk', 'Forest walk'],
      [
        [0, 1, []],
        [0, 1, ['Harbour walk down']],
        [1, 0, ['Harbour walk up']],
        [2, 1, ['Forest walk up']],
      ],
    ],
    [
      'between',
      ['Harbour walk', HIDDEN, 'Forest walk'],
      [
        [1, 0, []],
        [0, 1, []],
        [1, 2, []],
        [0, 1, ['Harbour walk down']],
      ],
    ],
    [
      'last',
      ['Harbour walk', 'Forest walk', HIDDEN],
      [
        [2, 1, []],
        [2, 1, ['Forest walk up']],
        [1, 2, ['Forest walk down']],
      ],
    ],
  ] as const)(
    'marks only the block that moved, and nothing for the hidden one: %s',
    async (_, start, steps) => {
      const page = await opened(start);
      let titles: string[] = [...start];
      for (const [from, to, expected] of steps) {
        const top = await page.eval<number>('window.scrollY');
        const result = await move(page, titles, [from, to]);
        titles = result.titles;
        expect(result.tints).toEqual(expected);
        if (expected.length === 0)
          expect(await page.eval('window.scrollY')).toBe(top);
      }
    },
  );

  it('marks the block that two quick moves took past a hidden one and another', async () => {
    const start = ['Harbour walk', HIDDEN, 'Forest walk'];
    const page = await opened(start);
    const { tints } = await move(page, start, [0, 1], [1, 2]);
    expect(tints).toEqual(['Harbour walk down']);
  });
});
