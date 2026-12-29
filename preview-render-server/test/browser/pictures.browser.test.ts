// Pictures that are not photos in image(): the preview shows an SVG and a TIFF, a click on one opens its field and the
// field scrolls the page to it. An SVG drawn into the page as code has no address, so no field is asked of it here.
import type { ClickMessage, FieldPath } from 'preview-protocol';
import { afterEach, describe, expect, inject, it } from 'vitest';
import { openPreview, type Preview, waitUntil } from './harness.ts';

const KEY = 'gardens/rose-walk';
const DRAFT = {
  [KEY]: {
    title: 'Rose walk, in June',
    emblem: '../../assets/emblem.svg',
    crest: '../../assets/crest.svg',
    mark: '../../assets/mark.svg',
    survey: '../../assets/survey.tiff',
  },
};

let preview: Preview | undefined;
afterEach(() => {
  preview?.close();
  preview = undefined;
});

/** The preview of the garden's page, after a draft of another field than the pictures. */
async function opened(): Promise<Preview> {
  const p = await openPreview('/', inject('pictureSiteUrl'));
  preview = p;
  p.editClicks(true);
  expect((await p.draft(DRAFT)).type).toBe('preview:rendered');
  // The fields are located once the draft is on the page.
  await waitUntil(async () =>
    p.messages.some((message) => message.type === 'preview:shown'),
  );
  return p;
}

/** The width the browser has for a picture of the page: 0 until it has loaded one it can show. */
const loaded = (p: Preview, id: string) =>
  p.eval<number>(`document.querySelector('#${id}').naturalWidth`);

async function clicked(p: Preview, selector: string): Promise<ClickMessage> {
  const before = p.messages.length;
  await p.eval(
    `document.querySelector('${selector}').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))`,
  );
  let found: ClickMessage | undefined;
  await waitUntil(async () => {
    found = p.messages
      .slice(before)
      .find(
        (message): message is ClickMessage => message.type === 'preview:click',
      );
    return found !== undefined;
  });
  return found as ClickMessage;
}

describe('pictures in image() that are not photos', () => {
  it('shows each by <img src>, by <Image> and as a component', async () => {
    const p = await opened();
    for (const id of ['emblem', 'crest', 'survey'])
      await waitUntil(async () => (await loaded(p, id)) > 0);
    expect(
      await p.eval<number>(
        `document.querySelector('svg#mark path').getBoundingClientRect().width`,
      ),
    ).toBeGreaterThan(0);
  });

  it.each([
    ['<img src>', 'emblem'],
    ['<Image>', 'crest'],
  ])(
    'opens the field of a picture shown by %s, and scrolls to it',
    async (_way, field) => {
      const p = await opened();
      const path: FieldPath = [field];
      let message: ClickMessage | undefined;
      // The fields are located after the draft is on the page.
      await waitUntil(async () => {
        message = await clicked(p, `#${field}`);
        return message.document !== undefined;
      });
      expect(message).toMatchObject({ document: KEY, path, target: 'image' });
      expect((await p.scrollTo(KEY, path)).found).toBe('yes');
    },
  );
});
