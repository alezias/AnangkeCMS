// A list of blocks where one block has a script right after its element. A patch leaves the scripts of the live page where
// they are, so the page and its render hold the same blocks with the script at another place among them: the mark of a new
// block, the scroll to it and a click on it must find the block all the same. /fixtures/blocks is a test-only page.
import type { ClickMessage, FieldPath } from 'preview-protocol';
import { afterEach, describe, expect, it } from 'vitest';
import {
  openPreview,
  type Preview,
  sampleContent,
  waitUntil,
} from './harness.ts';

const KEY = 'fixtures-sections/blocks';
const LIST = `[...document.getElementById('blocks').children]`;

interface Block {
  title: string;
  note: string;
  anchor: string;
  hidden: boolean;
  tone: 'light' | 'dark';
}

let preview: Preview | undefined;
afterEach(() => {
  preview?.close();
  preview = undefined;
});

/** The edges of an element in the page, `gap` further out: top, bottom. */
const edges = (page: Preview, selector: string, gap = 0) =>
  page.eval<number[]>(`(() => {
    const box = document.querySelector('${selector}').getBoundingClientRect();
    return [box.top - ${gap}, box.bottom + ${gap}].map(Math.round);
  })()`);

/** The path of the field that a click on an element is for. */
async function clicked(
  page: Preview,
  selector: string,
): Promise<FieldPath | undefined> {
  const before = page.messages.length;
  await page.eval(`document.querySelector('${selector}').click()`);
  const answer = () =>
    page.messages
      .slice(before)
      .find((one): one is ClickMessage => one.type === 'preview:click');
  await waitUntil(async () => answer() !== undefined);
  return answer()?.path;
}

describe('a block added to a list where one block has a script after its element', () => {
  // The dark block is the one with the script, which the render has after the first dark block only.
  it.each([
    [
      'last, after the script',
      2,
      'light',
      ['block-1', 'block-2', 'SCRIPT', 'block-3'],
    ],
    [
      'before the block with the script',
      1,
      'light',
      ['block-1', 'block-2', 'block-3', 'SCRIPT'],
    ],
    [
      'first, as another block with the script',
      0,
      'dark',
      ['block-1', 'SCRIPT', 'block-2', 'block-3'],
    ],
  ] as const)(
    '%s: is marked and gone to, and a click finds each block',
    async (_, row, tone, rendered) => {
      preview = await openPreview('/fixtures/blocks');
      const page = preview;
      page.editClicks(true);
      await page.draft({});
      await waitUntil(async () =>
        page.messages.some(({ type }) => type === 'preview:shown'),
      );
      const content = await sampleContent<{ title: string; sections: Block[] }>(
        'fixtures-sections/blocks.json',
      );
      // The words of a block that is there: the new one is not found by them.
      const added: Block = { ...(content.sections[0] as Block), tone };
      const documents = {
        [KEY]: {
          ...content,
          sections: content.sections.toSpliced(row, 0, added),
        },
      };
      const path = ['sections', row];
      await page.draft(documents, {}, [
        { document: KEY, path, tag: 'New', mark: 'open', go: 1 },
      ]);
      await waitUntil(() =>
        page.eval(`document.querySelector('avc-new') !== null`),
      );

      const names = 'map((one) => one.id || one.tagName)';
      expect(await page.eval(`${LIST}.${names}`)).toEqual([
        'block-1',
        'block-2',
        'block-3',
        'SCRIPT',
      ]);
      expect(
        await page.eval(`fetch('/__preview/render?path=/fixtures/blocks', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Preview-Frame': 'other' },
          body: ${JSON.stringify(JSON.stringify({ documents, media: {} }))},
        }).then((answer) => answer.json()).then(({ html }) => {
          const page = new DOMParser().parseFromString(html, 'text/html');
          return [...page.getElementById('blocks').children].${names};
        })`),
      ).toEqual(rendered);

      const block = `#block-${row + 1}`;
      expect(await edges(page, 'avc-new')).toEqual(await edges(page, block, 7));
      const [top = 0] = await edges(page, block);
      const height = await page.eval<number>('window.innerHeight');
      expect(top).toBeGreaterThanOrEqual(0);
      expect(top).toBeLessThan(height * 0.75);
      // The blocks beside it too: their places count the same script.
      const paths: (FieldPath | undefined)[] = [];
      for (const n of [1, 2, 3])
        paths.push(await clicked(page, `#block-${n} h2`));
      expect(paths).toEqual(
        [0, 1, 2].map((index) => ['sections', index, 'title']),
      );
    },
  );
});
