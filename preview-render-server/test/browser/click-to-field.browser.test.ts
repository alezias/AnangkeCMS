// Click-to-field: the bridge probes the page it is on, locates the fields the
// page shows, and reports them with preview:shown. A field the page reads but
// does not render (or renders past the token) is simply not listed.
import type { FieldPath, ShownMessage } from 'preview-protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { openPreview, type Preview, waitUntil } from './harness.ts';

let preview: Preview | undefined;
afterEach(() => {
  preview?.close();
  preview = undefined;
});

const shownOf = (p: Preview): ShownMessage[] =>
  p.messages.filter((m) => m.type === 'preview:shown') as ShownMessage[];

async function firstShown(p: Preview): Promise<ShownMessage> {
  await waitUntil(async () => shownOf(p).length > 0);
  return shownOf(p)[0]!;
}

/** The body paths of a document in a preview:shown answer, or undefined. */
const bodyPaths = (
  shown: ShownMessage,
  document: string,
): FieldPath[] | undefined => shown.documents[document]?.body;

describe('click-to-field', () => {
  it('locates a title, a body paragraph, an image and a link on a post page', async () => {
    preview = await openPreview('/blog/blog-1');
    preview.post({});
    const shown = await firstShown(preview);

    expect(shown.complete).toBe(true);
    const body = bodyPaths(shown, 'blog/blog-1');
    expect(body).toBeDefined();
    // The title renders in the h1; the body renders through the markdown
    // pipeline; the cover (an image() field) renders as an <img>; the tags
    // render as links.
    expect(body).toEqual(
      expect.arrayContaining([['title'], ['body'], ['cover'], ['tags', 0]]),
    );
    // The author entry is read and rendered: its name is a located string.
    expect(bodyPaths(shown, 'authors/ana-torres')).toEqual(
      expect.arrayContaining([['name']]),
    );
  });

  it('reports a post the listing page does not render with no locator, complete', async () => {
    preview = await openPreview('/blog');
    preview.post({});
    const shown = await firstShown(preview);

    expect(shown.complete).toBe(true);
    // blog-1 is the oldest of five posts; the listing page paginates to four,
    // so it is read but never rendered: it has no body locator at all.
    expect(bodyPaths(shown, 'blog/blog-1')).toBeUndefined();
    // The newest post is the featured one: its title is located.
    expect(bodyPaths(shown, 'blog/blog-5')).toEqual(
      expect.arrayContaining([['title']]),
    );
  });
});
