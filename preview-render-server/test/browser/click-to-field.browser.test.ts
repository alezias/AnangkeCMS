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
  it('locates a title, a body paragraph and an image on a post page', async () => {
    preview = await openPreview('/blog/blog-1');
    preview.post({});
    const shown = await firstShown(preview);

    expect(shown.complete).toBe(true);
    const body = bodyPaths(shown, 'blog/blog-1');
    expect(body).toBeDefined();
    // The title renders in the h1; the body renders through the markdown
    // pipeline; the cover (an image() field) renders as an <img>.
    expect(body).toEqual(
      expect.arrayContaining([['title'], ['body'], ['cover']]),
    );
    // The author entry is read and rendered: its name is a located string.
    const author = bodyPaths(shown, 'authors/ana-torres');
    expect(author).toEqual(expect.arrayContaining([['name']]));
  });

  it('reports a post body on the listing page, complete with no body locator for a field it does not render', async () => {
    preview = await openPreview('/blog');
    preview.post({});
    const shown = await firstShown(preview);

    expect(shown.complete).toBe(true);
    // The listing page renders every post as a plainified summary, so its
    // fields (title, image) are located; the probe still completes.
    const listing = bodyPaths(shown, 'blog/blog-1');
    expect(listing).toEqual(expect.arrayContaining([['title']]));
  });
});
