import { fieldTree } from 'cms-contract';
import { describe, expect, it, vi } from 'vitest';
import { en } from '../strings/en.ts';
import { conflictFieldOf } from './conflict-fields.ts';
import type { DocumentNames } from './document-names.ts';

const treeOf = (format: 'json' | 'md') =>
  fieldTree({
    document: { format },
    entry: {
      schema: {
        type: 'object',
        properties: {
          seo: {
            type: 'object',
            title: 'SEO',
            properties: { title: { type: 'string', title: 'SEO title' } },
          },
          sections: {
            type: 'array',
            title: 'Sections',
            items: {
              cmsDiscriminator: 'type',
              oneOf: [
                {
                  type: 'object',
                  properties: {
                    type: { type: 'string', const: 'hero' },
                    eyebrow: { type: 'string', title: 'Eyebrow' },
                  },
                  required: ['type'],
                },
                {
                  type: 'object',
                  properties: {
                    type: { type: 'string', const: 'faq' },
                    eyebrow: { type: 'string', title: 'Small heading' },
                  },
                  required: ['type'],
                },
              ],
            },
          },
        },
      },
    },
    value: {},
  });

describe('conflictFieldOf: the labels', () => {
  const value = { sections: [{ type: 'faq' }] };

  it.each([
    [
      ['seo', 'title'],
      ['SEO', 'SEO title'],
    ],
    [['sections'], ['Sections']],
    [
      ['sections', 0, 'eyebrow'],
      ['Sections', 0, 'Small heading'],
    ],
    [
      ['sections', 3, 'eyebrow'],
      ['Sections', 3, 'eyebrow'],
    ],
    [
      ['unknown', 'deeper'],
      ['unknown', 'deeper'],
    ],
  ])('names %j by its labels', (path, crumbs) => {
    expect(
      conflictFieldOf(treeOf('json'), 'json', value, path).crumbs,
    ).toStrictEqual(crumbs);
  });

  it('gives the front matter of a Markdown document no step of its own, and names its body', () => {
    const tree = treeOf('md');
    const whole = { data: value, body: 'Saved text' };
    expect(
      conflictFieldOf(tree, 'md', whole, ['data', 'sections', 0, 'eyebrow'])
        .crumbs,
    ).toStrictEqual(['Sections', 0, 'Small heading']);
    expect(conflictFieldOf(tree, 'md', whole, ['body'])).toStrictEqual({
      path: ['body'],
      crumbs: ['Body'],
      other: expect.any(Function),
    });
  });
});

describe('conflictFieldOf: the other version', () => {
  const tree = fieldTree({
    document: { format: 'json' },
    entry: {
      schema: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          color: { type: 'string', enum: ['red', 'blue'] },
          count: { type: 'number' },
          draft: { type: 'boolean' },
          day: { type: 'string', format: 'date' },
          photo: { type: 'string', cms: 'image' },
          author: { type: 'string', cms: 'reference', collection: 'authors' },
          extra: {},
          tags: { type: 'array', items: { type: 'string' } },
          seo: { type: 'object', properties: { title: { type: 'string' } } },
        },
      },
    },
    value: {},
  });
  const names = {
    nameOf: (key: string) => (key === 'authors/ada' ? 'Ada Byron' : undefined),
    ensure: vi.fn(),
  } as unknown as DocumentNames;
  const other = (key: string, held: unknown) =>
    conflictFieldOf(tree, 'json', { [key]: held }, [key]).other?.(en, names);

  it.each([
    ['title', 'A text', 'A text'],
    ['color', 'blue', 'blue'],
    ['count', 0, '0'],
    ['draft', false, en.no],
    ['draft', true, en.yes],
    ['day', '2026-03-05', '2026-03-05'],
    ['day', 'soon', 'soon'],
    ['photo', '../../assets/hero.jpg', 'hero.jpg'],
    ['photo', 'hero.jpg', 'hero.jpg'],
    ['author', 'ada', 'Ada Byron'],
    ['author', { id: 'gone' }, 'gone'],
    ['extra', { a: 1 }, '{"a":1}'],
    ['unknown', 'kept', 'kept'],
  ])('reads %s holding %j as the form shows it', (key, held, shown) => {
    expect(other(key, held)).toBe(shown);
  });

  it.each([undefined, null, ''])('says a field holding %j is empty', (held) => {
    expect(other('title', held)).toBe(en.emptyValue);
  });

  it.each([
    ['tags', ['a']],
    ['tags', undefined],
    ['seo', { title: 'x' }],
    ['author', 7],
    ['unknown', { a: 1 }],
  ])('gives no line for %s holding %j', (key, held) => {
    expect(other(key, held)).toBeUndefined();
  });

  it('reads an item of a list by the kind of the list', () => {
    expect(
      conflictFieldOf(tree, 'json', { tags: ['a', 'b'] }, ['tags', 1]).other?.(
        en,
      ),
    ).toBe('b');
  });
});
