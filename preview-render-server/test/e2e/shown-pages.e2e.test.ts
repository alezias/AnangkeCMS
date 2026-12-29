// End-to-end: the address book of a built site says, for the pages it samples, which of the documents they read they
// show, for a document that no address is about.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressBook } from '../../src/book/types.ts';
import {
  type PreviewServer,
  startPreviewServer,
} from '../support/preview-server.ts';

let preview: PreviewServer;

beforeAll(async () => {
  preview = await startPreviewServer(
    'test/fixtures/shown-pages-site/site.config.ts',
  );
});

afterAll(async () => {
  await preview?.stop();
});

async function searchedBook(): Promise<AddressBook> {
  // A call starts the editing session the book is built in.
  await fetch(`${preview.baseUrl}/__preview/warm`, { method: 'POST' });
  const end = Date.now() + 90_000;
  for (;;) {
    const response = await fetch(`${preview.baseUrl}/__preview/addresses`);
    const book = (await response.json()) as AddressBook;
    if (book.searched || book.state === 'unavailable' || Date.now() > end)
      return book;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

describe('the address book of a site with documents that no address is about', () => {
  it('says which sampled page shows each, under the base', async () => {
    const book = await searchedBook();
    expect(book.state).toBe('complete');
    expect(book.searched).toBe(true);
    expect(book.failed).toStrictEqual([]);
    const samples = new Map(
      book.routes.flatMap(({ samples }) =>
        samples.map((sample) => [sample.path, sample]),
      ),
    );
    // The page rendered on demand lists no address, so it has no sample.
    expect([...samples.keys()].sort()).toStrictEqual([
      '/club',
      '/club/board',
      '/club/crew',
      '/club/notes/note-1',
      '/club/notes/note-3',
      '/club/notes/note-5',
      '/club/partners',
    ]);
    // A fixed page's index entry, a quote and a text in a closed container show; a value only in the head does not.
    expect(samples.get('/club')?.shows?.sort()).toStrictEqual([
      'data:src/data/club.json',
      'home/-index',
      'quotes/first',
    ]);
    expect(samples.get('/club')?.read).toContain('data:src/data/look.json');
    // The hidden partner is read and not drawn.
    expect(samples.get('/club/partners')?.read).toContain('partners/quiet');
    expect(samples.get('/club/partners')?.shows).toStrictEqual([
      'partners/boathouse',
      'partners/lifeboat',
    ]);
    // The island that only the browser draws has the event in its props alone.
    expect(samples.get('/club/board')?.shows).toStrictEqual(['events/regatta']);
    // The marker render of this page fails, so the values are compared.
    expect(samples.get('/club/crew')?.shows).toStrictEqual(['people/ada']);
    // The other author writes a note that is not sampled, and nothing reads the spare blade.
    const shown = new Set(
      [...samples.values()].flatMap(({ shows = [] }) => shows),
    );
    expect(shown.has('people/bo')).toBe(false);
    const read = new Set(
      [...samples.values()].flatMap(({ read = [] }) => read),
    );
    expect(read.has('spare/oar')).toBe(false);
    // A route that passes only params gives its pages their documents.
    expect(
      book.addresses.find(({ path }) => path === '/club/notes/note-2')?.own,
    ).toStrictEqual({ document: 'notes/note-2', rule: 'read' });
  }, 120_000);
});
