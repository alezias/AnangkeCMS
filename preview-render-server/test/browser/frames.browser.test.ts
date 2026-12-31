// Embedded pages and plugins in Edit, with the real mouse: the page gets the click that the frame would keep, what the
// site lays over a frame keeps its own, and Browse gives the frames their pointer back.
import type { ClickMessage, PageMessage } from 'preview-protocol';
import { afterEach, describe, expect, inject, it } from 'vitest';
import { commands } from 'vitest/browser';
import { openPreview, type Preview, waitUntil } from './harness.ts';

const KEY = 'data:src/data/plan.json';
const DRAFT = {
  [KEY]: {
    view: '/views/rose.html',
    waiting: 'The plan is loading',
    larger: 'See it larger',
    note: 'Gates close at dusk',
    directions: 'Enter by the north gate',
  },
};

let preview: Preview | undefined;
afterEach(() => {
  preview?.close();
  preview = undefined;
});

async function opened(): Promise<Preview> {
  const p = await openPreview('/plan', inject('pictureSiteUrl'));
  preview = p;
  p.editClicks(true);
  expect((await p.draft(DRAFT)).type).toBe('preview:rendered');
  await waitUntil(async () =>
    p.messages.some((message) => message.type === 'preview:shown'),
  );
  return p;
}

async function next<Type extends PageMessage['type']>(
  p: Preview,
  type: Type,
  act: () => Promise<void>,
): Promise<Extract<PageMessage, { type: Type }>> {
  const before = p.messages.length;
  await act();
  let found: PageMessage | undefined;
  await waitUntil(async () => {
    found = p.messages.slice(before).find((message) => message.type === type);
    return found !== undefined;
  });
  return found as Extract<PageMessage, { type: Type }>;
}

const click = (p: Preview, selector: string): Promise<ClickMessage> =>
  next(p, 'preview:click', () => commands.previewMouse(selector, 'click'));

/** Counts the clicks that reach the document inside a frame. */
const listenIn = (p: Preview, id: string) =>
  p.eval(`(() => {
    window.clicksInside = 0;
    document.getElementById('${id}').contentDocument.addEventListener('click', () => window.clicksInside++);
  })()`);

describe('an embedded frame in Edit', () => {
  it('gives a click the field of its address, and opens nothing of the text behind it', async () => {
    const p = await opened();
    const addressed = await click(p, '#addressed');
    expect(addressed).toMatchObject({
      tag: 'IFRAME',
      text: '',
      target: 'image',
      document: KEY,
      path: ['view'],
    });
    const covering = await click(p, '#covering');
    expect(covering).toMatchObject({
      tag: 'IFRAME',
      text: '',
      target: 'image',
    });
    expect(covering.path).not.toEqual(['waiting']);
  }, 120_000);

  it('leaves what the site lays over it its own clicks', async () => {
    const p = await opened();
    expect(await click(p, '#over')).toMatchObject({
      tag: 'BUTTON',
      text: 'See it larger',
      document: KEY,
      path: ['larger'],
    });
  }, 120_000);

  it('takes the mark on it or around it, and reads no fallback text of an object', async () => {
    const p = await opened();
    expect(await click(p, '#marked')).toMatchObject({
      tag: 'IFRAME',
      mark: 'data/plan#note',
    });
    expect(await click(p, '#within')).toMatchObject({
      tag: 'IFRAME',
      mark: 'data/plan#directions',
    });
    expect(await click(p, '#leaflet')).toMatchObject({
      tag: 'OBJECT',
      text: '',
      target: 'image',
    });
  }, 120_000);

  it('draws the box under a resting pointer round the frame', async () => {
    const p = await opened();
    const hover = await next(p, 'preview:hover', () =>
      commands.previewMouse('#addressed', 'move'),
    );
    expect(hover).toMatchObject({ tag: 'IFRAME', path: ['view'] });
    document
      .querySelector<HTMLIFrameElement>('iframe[name="preview"]')
      ?.contentWindow?.postMessage(
        {
          type: 'preview:hover-name',
          document: hover.document,
          path: hover.path,
          name: 'View',
        },
        p.origin,
      );
    await waitUntil(() =>
      p.eval<boolean>(`(() => {
        const box = document.querySelector('avc-hover');
        if (!box || box.style.display !== 'block') return false;
        const drawn = box.getBoundingClientRect();
        const frame = document.getElementById('addressed').getBoundingClientRect();
        return drawn.left <= frame.left && drawn.bottom >= frame.bottom && drawn.height < frame.height + 30;
      })()`),
    );
  }, 120_000);

  it('lets the wheel scroll the page, and gets its own clicks back in Browse', async () => {
    const p = await opened();
    await listenIn(p, 'covering');
    await commands.previewMouse('#covering', 'wheel');
    await waitUntil(() => p.eval<boolean>('window.scrollY > 0'));
    await p.eval('scrollTo(0, 0)');
    await click(p, '#covering');
    expect(await p.eval('window.clicksInside')).toBe(0);

    p.editClicks(false);
    await waitUntil(() =>
      p.eval<boolean>('document.adoptedStyleSheets.length === 0'),
    );
    await commands.previewMouse('#covering', 'click');
    await waitUntil(() => p.eval<boolean>('window.clicksInside === 1'));
  }, 120_000);
});
