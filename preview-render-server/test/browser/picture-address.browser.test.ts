// A picture named by its path in a data file gets no marker, so the page finds its field by the picture's address: a
// click opens the field, plain or through the image endpoint, and the field scrolls the page to it. The site is the
// fixture trailing-slash-base-site, served under `/docs`, so every address has the base in front of the value.
import type { ClickMessage, FieldPath } from 'preview-protocol';
import { afterEach, describe, expect, inject, it } from 'vitest';
import { openPreview, type Preview, waitUntil } from './harness.ts';

const KEY = 'data:src/data/place.json';
const PLACE = {
  name: 'Walled garden',
  emblem: '/leaf sign.svg',
  backdrop: '/tile.svg',
  gate: { note: 'Open at dawn', seal: '/seal.svg' },
  wall: { note: 'Built of river stone', seal: '/seal.svg' },
};

let preview: Preview | undefined;
afterEach(() => {
  preview?.close();
  preview = undefined;
});

async function opened(): Promise<Preview> {
  const p = await openPreview('/docs/', inject('baseSiteUrl'));
  preview = p;
  p.editClicks(true);
  expect((await p.draft({})).type).toBe('preview:rendered');
  await waitUntil(async () =>
    p.messages.some((message) => message.type === 'preview:shown'),
  );
  return p;
}

async function clicked(p: Preview, id: string): Promise<ClickMessage> {
  const before = p.messages.length;
  await p.eval(
    `document.querySelector('#${id}').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))`,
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

/** Clicks until the page answers with this field: the positions come after the draft. */
async function opens(p: Preview, id: string, path: FieldPath): Promise<void> {
  let message: ClickMessage | undefined;
  await waitUntil(async () => {
    message = await clicked(p, id);
    return String(message.path) === String(path);
  });
  expect(message).toMatchObject({ document: KEY, path, target: 'image' });
}

describe('a picture named by its path in a data file', () => {
  it('opens its field in the header and the footer, and scrolls to it', async () => {
    const p = await opened();
    await opens(p, 'top', ['emblem']);
    await opens(p, 'bottom', ['emblem']);
    expect((await p.scrollTo(KEY, ['emblem'])).found).toBe('yes');
  }, 60_000);

  it('takes the field of the part that holds it, of two with one path', async () => {
    const p = await opened();
    await opens(p, 'gate-seal', ['gate', 'seal']);
    await opens(p, 'wall-seal', ['wall', 'seal']);
  }, 60_000);

  it('leaves a background picture as it was', async () => {
    const p = await opened();
    await opens(p, 'top', ['emblem']);
    expect((await clicked(p, 'backdrop')).path).not.toEqual(['backdrop']);
  }, 60_000);

  it('follows a path that is changed and not saved', async () => {
    const p = await opened();
    await opens(p, 'top', ['emblem']);
    expect(
      (await p.draft({ [KEY]: { ...PLACE, emblem: '/fern.svg' } })).type,
    ).toBe('preview:rendered');
    await waitUntil(async () =>
      p.eval<boolean>(
        "document.querySelector('#top').getAttribute('src').endsWith('/fern.svg')",
      ),
    );
    await opens(p, 'top', ['emblem']);
    await opens(p, 'bottom', ['emblem']);
  }, 60_000);
});
