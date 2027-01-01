// The cms:reveal event in a real browser, on a test-only page of blocks (/fixtures/blocks). The page's own script, added
// here, slides a panel open for the second block and keeps it closed for the others.
import type { ScrollResultMessage } from 'preview-protocol';
import { afterEach, describe, expect, it } from 'vitest';
import {
  openPreview,
  type Preview,
  sampleContent,
  waitUntil,
} from './harness.ts';

const PATH = '/fixtures/blocks';
const KEY = 'fixtures-sections/blocks';
/** The title of the second block. */
const FIELD = ['sections', 1, 'title'];

interface Blocks {
  sections: { title: string }[];
}

interface Said {
  document?: string;
  path: string;
  shows: string | null;
  at: number;
}

let preview: Preview | undefined;
afterEach(() => {
  preview?.close();
  preview = undefined;
});

const content = () => sampleContent<Blocks>('fixtures-sections/blocks.json');

/** The site's part: a panel that is the list of blocks, slid out of the window while it is closed. With `wait` the script
 *  takes that many ms and says so; with 'never' it never answers; with 'throws' it fails. */
const script = (wait: number | 'never' | 'throws' | 'none') => `(() => {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync('#blocks { transform: translateX(150vw); transition: transform 0.3s } #blocks.open { transform: none }');
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  window.said = [];
  window.warnings = [];
  const warn = console.warn;
  console.warn = (...args) => { window.warnings.push(String(args[0])); warn(...args); };
  document.addEventListener('cms:reveal', (event) => {
    const { document: key, path, element, waitUntil } = event.detail;
    window.said.push({ document: key, path, shows: element ? element.textContent.trim() : null, at: performance.now() });
    const panel = document.getElementById('blocks');
    panel.classList.toggle('open', path.startsWith('sections[1]'));
    if (${JSON.stringify(wait)} === 'throws') throw new Error('the site script failed');
    if (${JSON.stringify(wait)} === 'never') waitUntil(new Promise(() => {}));
    else if (typeof ${JSON.stringify(wait)} === 'number') waitUntil(new Promise((resolve) => setTimeout(resolve, ${JSON.stringify(wait)})));
  });
})()`;

const said = (page: Preview) => page.eval<Said[]>('window.said');

/** Where the panel is, and how many of its animations run. */
const panel = (page: Preview) =>
  page.eval<{ left: number; running: number }>(
    `(() => { const panel = document.getElementById('blocks'); return { left: Math.round(panel.getBoundingClientRect().left), running: panel.getAnimations().length }; })()`,
  );

/** The page with its script, in Edit, once its fields have positions. */
async function open(wait: Parameters<typeof script>[0]): Promise<Preview> {
  const page = await openPreview(PATH);
  preview = page;
  page.editClicks(true);
  await page.draft({ [KEY]: await content() });
  await waitUntil(async () =>
    page.messages.some(
      (message) => message.type === 'preview:shown' && KEY in message.documents,
    ),
  );
  await page.eval(script(wait));
  return page;
}

const timed = async (ask: () => Promise<ScrollResultMessage>) => {
  const start = performance.now();
  const { found } = await ask();
  return { found, ms: performance.now() - start };
};

describe('cms:reveal with a panel that slides', () => {
  it('says the field as a mark writes it, with its element, and answers once the panel is open', async () => {
    const page = await open(400);
    const { sections } = await content();

    const answer = await timed(() => page.scrollTo(KEY, FIELD));

    expect(answer.found).toBe('yes');
    expect(answer.ms).toBeGreaterThanOrEqual(390);
    expect(await said(page)).toMatchObject([
      {
        document: KEY,
        path: 'sections[1].title',
        shows: sections[1]?.title,
      },
    ]);
    expect(await panel(page)).toEqual({ left: expect.any(Number), running: 0 });
    expect((await panel(page)).left).toBeLessThan(100);
  });

  it('keeps the panel open through a patch, with no slide of its own', async () => {
    const page = await open('none');
    page.highlight(KEY, FIELD);
    await waitUntil(async () => (await panel(page)).running === 0);
    const opened = await panel(page);
    const blocks = await content();
    const before = (await said(page)).length;
    // Seen at the end of the patch, after the bridge has said the field again and before any frame.
    await page.eval(`document.addEventListener('cms:updated', () => queueMicrotask(() => {
      const panel = document.getElementById('blocks');
      window.afterPatch = { left: Math.round(panel.getBoundingClientRect().left), running: panel.getAnimations().length };
    }))`);

    (blocks.sections[1] as { title: string }).title = 'A longer title';
    await page.draft({ [KEY]: blocks });

    expect(await page.eval('window.afterPatch')).toEqual({
      left: opened.left,
      running: 0,
    });
    expect((await said(page)).slice(before)).toMatchObject([
      { path: 'sections[1].title' },
    ]);
  });

  it('waits 1 s for a script that never answers, says so once, and not again for the same field', async () => {
    const page = await open('never');

    const first = await timed(() => page.scrollTo(KEY, FIELD));
    const second = await timed(() => page.scrollTo(KEY, FIELD));

    expect(first.found).toBe('yes');
    expect(first.ms).toBeGreaterThanOrEqual(990);
    expect(second.ms).toBeLessThan(900);
    expect(await page.eval('window.warnings')).toEqual([
      '[preview] a cms:reveal promise took more than 1000 ms: no wait for this field while it stays marked',
    ]);
  });

  it('goes on as without it when the script throws', async () => {
    const page = await open('throws');

    const answer = await timed(() => page.scrollTo(KEY, FIELD));

    expect(answer.found).toBe('yes');
    expect(answer.ms).toBeLessThan(900);
  });

  it('says no field as Browse comes on, and nothing of a field asked for there', async () => {
    const page = await open('none');
    page.highlight(KEY, FIELD);
    await waitUntil(async () => (await said(page)).length === 1);

    page.editClicks(false);
    await page.scrollTo(KEY, ['sections', 0, 'title']);

    expect(
      (await said(page)).map(({ document, path }) => ({ document, path })),
    ).toEqual([
      { document: KEY, path: 'sections[1].title' },
      { document: undefined, path: '' },
    ]);
  });
});
