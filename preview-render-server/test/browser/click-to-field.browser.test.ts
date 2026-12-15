// Click-to-field: the bridge probes the page it is on, locates the fields the
// page shows, and reports them with preview:shown. A field the page reads but
// does not render (or renders past the token) is simply not listed.
import type { FieldPath, ShownMessage } from 'preview-protocol';
import { afterEach, describe, expect, it } from 'vitest';
import {
  openPreview,
  type Preview,
  sampleContent,
  waitUntil,
} from './harness.ts';

interface SortedFixture {
  entries: { id: string; title: string; rank: number; image: string }[];
}

interface ProbeAnalysis {
  probeCards: Record<string, string[]>;
  liveCards: Record<string, string[]>;
  probeStructure: string[][];
  liveStructure: string[][];
  imageLocators: {
    path: (string | number)[];
    probeTag: string;
    probeCard: string | null;
    liveTag: string | null;
    liveCard: string | null;
  }[];
}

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

  it('keeps the fixture page order and each image locator with its card when sorted by title and rank', async () => {
    const path = '/fixtures/sorted';
    preview = await openPreview(path);
    preview.post({});
    await firstShown(preview);
    const analysis = JSON.parse(
      await preview.eval<string>(`(async () => {
        const path = ${JSON.stringify(path)};
        const frame = window.name.replace(/^avc-frame:/, '');
        const response = await fetch('/__preview/render?path=' + encodeURIComponent(path), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Preview-Frame': frame,
          },
          body: JSON.stringify({ documents: {}, media: {}, probe: true }),
          cache: 'no-store',
          credentials: 'same-origin',
        });
        const probe = await response.json();
        const probeDoc = new DOMParser().parseFromString(probe.html, 'text/html');
        const cardId = (card) =>
          (card?.getAttribute('data-card') ?? '').replace(/ xcms[0-9a-z]+x$/i, '');
        const cardsOf = (root) => [...root.querySelectorAll('[data-card]')];
        const cardsBySort = (root) =>
          Object.fromEntries(['title', 'rank'].map((sort) => [
            sort,
            [...root.querySelectorAll('[data-sort="' + sort + '"] [data-card]')].map(cardId),
          ]));
        const structureOf = (root) => cardsOf(root).map((card) => [
          cardId(card),
          [...card.querySelectorAll('*')].map((element) => element.tagName),
        ]);
        const imageLocators = [];
        for (const [token, entry] of Object.entries(probe.probe.tokens)) {
          if (entry.document !== 'fixtures/define-vars' || entry.path.at(-1) !== 'image')
            continue;
          const probeElements = [...probeDoc.body.querySelectorAll('*')].filter((element) =>
            [...element.attributes].some((attribute) => attribute.value.includes(token)),
          );
          for (const probeElement of probeElements) {
            const indexes = [];
            let node = probeElement;
            while (node && node !== probeDoc.body) {
              const parent = node.parentElement;
              if (!parent) break;
              indexes.push(Array.prototype.indexOf.call(parent.children, node));
              node = parent;
            }
            indexes.reverse();
            let live = document.body;
            for (const index of indexes) live = live?.children[index] ?? null;
            imageLocators.push({
              path: entry.path,
              probeTag: probeElement.tagName,
              probeCard: probeElement.closest('[data-card]') ? cardId(probeElement.closest('[data-card]')) : null,
              liveTag: live?.tagName ?? null,
              liveCard: live?.closest('[data-card]') ? cardId(live.closest('[data-card]')) : null,
            });
          }
        }
        return JSON.stringify({
          probeCards: cardsBySort(probeDoc),
          liveCards: cardsBySort(document),
          probeStructure: structureOf(probeDoc),
          liveStructure: structureOf(document),
          imageLocators,
        });
      })()`),
    ) as ProbeAnalysis;
    const fixture = await sampleContent<SortedFixture>(
      'fixtures/define-vars.json',
    );
    const byTitle = [...fixture.entries]
      .sort((a, b) => (a.title < b.title ? -1 : a.title > b.title ? 1 : 0))
      .map((entry) => entry.id);
    const byRank = [...fixture.entries]
      .sort((a, b) => a.rank - b.rank)
      .map((entry) => entry.id);
    expect(analysis.probeCards).toEqual({ title: byTitle, rank: byRank });
    expect(analysis.liveCards).toEqual({ title: byTitle, rank: byRank });
    expect(analysis.probeStructure).toEqual(analysis.liveStructure);
    expect(analysis.imageLocators).toHaveLength(fixture.entries.length * 2);
    for (const locator of analysis.imageLocators) {
      const index = locator.path[1] as number;
      const entry = fixture.entries[index];
      expect(entry).toBeDefined();
      expect(locator.probeTag).toBe('IMG');
      expect(locator.liveTag).toBe('IMG');
      expect(locator.probeCard).toBe(entry?.id);
      expect(locator.liveCard).toBe(entry?.id);
    }
  });
});
