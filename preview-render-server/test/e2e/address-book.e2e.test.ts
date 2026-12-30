// End-to-end: the node builds the address book of the sample site after an editing session starts and goes quiet, in
// the background worker of a real build.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type PreviewServer,
  startPreviewServer,
} from '../support/preview-server.ts';

let preview: PreviewServer;

beforeAll(async () => {
  preview = await startPreviewServer('sites/sample-site.config.ts');
});

afterAll(async () => {
  await preview?.stop();
});

interface Book {
  state: string;
  searched?: true;
  addresses: { path: string; route: string; own?: unknown }[];
  routes: { route: string; samples: { path: string; named: string[] }[] }[];
}

const post = (route: string, body: unknown) =>
  fetch(`${preview.baseUrl}${route}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

async function completeBook(): Promise<Book> {
  // A call starts the editing session the book is built in.
  expect((await post('/__preview/warm', {})).status).toBeLessThan(300);
  const end = Date.now() + 90_000;
  for (;;) {
    const response = await fetch(`${preview.baseUrl}/__preview/addresses`);
    const book = (await response.json()) as Book;
    // `complete` comes before the search for the documents the pages show, which gives the samples their `shows`.
    if (
      book.searched === true ||
      book.state === 'unavailable' ||
      Date.now() > end
    )
      return book;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

describe('the address book of the built sample site', () => {
  it('lists the addresses with their documents, and samples what the pages read', async () => {
    const book = await completeBook();
    expect(book.state).toBe('complete');
    expect(book.searched).toBe(true);
    expect(
      book.addresses.filter(({ route }) => route === '/blog/[...single]'),
    ).toStrictEqual(
      [1, 2, 3, 4, 5].map((n) => ({
        path: `/blog/blog-${n}`,
        own: { document: `blog/blog-${n}`, rule: 'props' },
        route: '/blog/[...single]',
      })),
    );
    expect(book.routes.find(({ route }) => route === '/pricing')).toStrictEqual(
      {
        route: '/pricing',
        pages: 1,
        samples: [
          {
            path: '/pricing',
            named: ['pricing/-index'],
            read: [
              'data:src/config/config.json',
              'data:src/config/menu.json',
              'data:src/config/social.json',
              'data:src/config/theme.json',
              'pricing/-index',
            ],
            shows: [
              'data:src/config/config.json',
              'data:src/config/menu.json',
              'data:src/config/social.json',
              'pricing/-index',
            ],
          },
        ],
      },
    );
  }, 120_000);

  it('answers the address of a new entry', async () => {
    const response = await post('/__preview/addresses', {
      documents: {
        'blog/brand-new': {
          data: {
            title: 'Brand new',
            date: '2026-01-01T00:00:00Z',
            author: 'lena-fischer',
            tags: ['design'],
          },
          body: 'New body.\n',
        },
      },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toStrictEqual({
      addresses: [
        {
          path: '/blog/brand-new',
          own: { document: 'blog/brand-new', rule: 'props' },
        },
      ],
    });
  });
});
