import { signal } from '@preact/signals';
import type { DocumentListItem, SchemaBody } from 'cms-contract';
import { describe, expect, it } from 'vitest';
import { createDraftStore } from './draft-store.ts';
import { createHiddenTags } from './hidden-tag.ts';

type Entry = SchemaBody['collections'][number];

/** The posts collection, whose `draft` boolean hides a document when it is true. */
const POSTS: Entry = {
  name: 'posts',
  schema: {
    type: 'object',
    properties: { draft: { type: 'boolean' } },
    required: [],
  },
};

function itemOf(
  key: string,
  extra: Partial<DocumentListItem> = {},
): DocumentListItem {
  return {
    key,
    revision: 'r1',
    format: 'json',
    editable: true,
    buildTime: false,
    title: key,
    ...extra,
  };
}

function setup(items: DocumentListItem[], entries: Entry[] = [POSTS]) {
  const byKey = new Map(items.map((item) => [item.key, item]));
  const drafts = createDraftStore();
  const tagOf = createHiddenTags({
    itemOf: (key) => byKey.get(key),
    entries: signal(new Map(entries.map((entry) => [entry.name, entry]))),
    drafts,
  });
  return { drafts, tagOf };
}

describe('createHiddenTags', () => {
  it('reads the list item of a document with no draft: hidden when the server says so', () => {
    const { tagOf } = setup([
      itemOf('posts/a', { hidden: true }),
      itemOf('posts/b'),
    ]);
    expect(tagOf('posts/a').value).toBe(true);
    expect(tagOf('posts/b').value).toBe(false);
  });

  it('shows no tag for a document the list does not have', () => {
    const { tagOf } = setup([]);
    expect(tagOf('posts/missing').value).toBe(false);
  });

  it('hides a document whose unsaved draft turns its switch off, before the save', () => {
    const { drafts, tagOf } = setup([itemOf('posts/a')]);
    drafts.open('posts/a', { revision: 'r1', value: { draft: false } });
    const tag = tagOf('posts/a');
    expect(tag.value).toBe(false);
    drafts.set('posts/a', ['draft'], true);
    expect(tag.value).toBe(true);
  });

  it('shows a document that its unsaved draft shows again, even when the list says hidden', () => {
    const { drafts, tagOf } = setup([itemOf('posts/a', { hidden: true })]);
    drafts.open('posts/a', { revision: 'r1', value: { draft: true } });
    const tag = tagOf('posts/a');
    expect(tag.value).toBe(true);
    drafts.set('posts/a', ['draft'], false);
    expect(tag.value).toBe(false);
  });

  it('falls back to the list item when the draft is back at its saved value', () => {
    const { drafts, tagOf } = setup([itemOf('posts/a', { hidden: true })]);
    drafts.open('posts/a', { revision: 'r1', value: { draft: true } });
    drafts.set('posts/a', ['draft'], false);
    drafts.set('posts/a', ['draft'], true);
    expect(tagOf('posts/a').value).toBe(true);
  });

  it('reads the draft of a markdown document from its data, as the site does', () => {
    const { drafts, tagOf } = setup([itemOf('posts/a', { format: 'md' })]);
    drafts.open('posts/a', {
      revision: 'r1',
      value: { data: { draft: false }, body: 'Text' },
    });
    const tag = tagOf('posts/a');
    drafts.set('posts/a', ['data', 'draft'], true);
    expect(tag.value).toBe(true);
  });

  it('shows no tag for a collection the schema has no entry for', () => {
    const { drafts, tagOf } = setup([itemOf('faq/a')]);
    drafts.open('faq/a', { revision: 'r1', value: { draft: false } });
    drafts.set('faq/a', ['draft'], true);
    expect(tagOf('faq/a').value).toBe(false);
  });

  it('shows no tag for a key with no collection', () => {
    const { drafts, tagOf } = setup([itemOf('homepage')]);
    drafts.open('homepage', { revision: 'r1', value: { draft: false } });
    drafts.set('homepage', ['draft'], true);
    expect(tagOf('homepage').value).toBe(false);
  });

  it('reads a missing value as hidden when the schema default hides, and as shown otherwise', () => {
    const withDefault: Entry = {
      name: 'posts',
      schema: {
        type: 'object',
        properties: { draft: { type: 'boolean', default: true } },
        required: [],
      },
    };
    const { drafts, tagOf } = setup([itemOf('posts/a')], [withDefault]);
    drafts.open('posts/a', { revision: 'r1', value: { title: 'A' } });
    const tag = tagOf('posts/a');
    expect(tag.value).toBe(false);
    drafts.set('posts/a', ['title'], 'B');
    expect(tag.value).toBe(true);
  });

  it('shows no tag for an always-shown collection, even with the hiding value stored', () => {
    const always: Entry = {
      name: 'posts',
      visibility: 'always',
      schema: {
        type: 'object',
        properties: { draft: { type: 'boolean' } },
        required: [],
      },
    };
    const { drafts, tagOf } = setup([itemOf('posts/a')], [always]);
    drafts.open('posts/a', { revision: 'r1', value: { draft: true } });
    const tag = tagOf('posts/a');
    expect(tag.value).toBe(false);
    drafts.set('posts/a', ['draft'], false);
    drafts.set('posts/a', ['draft'], true);
    expect(tag.value).toBe(false);
  });

  it('gives the same signal for the same key, so a row keeps one', () => {
    const { tagOf } = setup([]);
    expect(tagOf('posts/a')).toBe(tagOf('posts/a'));
    expect(tagOf('posts/a')).not.toBe(tagOf('posts/b'));
  });
});
