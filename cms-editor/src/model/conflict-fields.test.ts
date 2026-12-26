import { fieldTree } from 'cms-contract';
import { describe, expect, it } from 'vitest';
import { conflictCrumbsOf } from './conflict-fields.ts';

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

describe('conflictCrumbsOf', () => {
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
    expect(conflictCrumbsOf(treeOf('json'), 'json', value, path)).toStrictEqual(
      crumbs,
    );
  });

  it('gives the front matter of a Markdown document no step of its own, and names its body', () => {
    const tree = treeOf('md');
    const whole = { data: value, body: '' };
    expect(
      conflictCrumbsOf(tree, 'md', whole, ['data', 'sections', 0, 'eyebrow']),
    ).toStrictEqual(['Sections', 0, 'Small heading']);
    expect(conflictCrumbsOf(tree, 'md', whole, ['body'])).toStrictEqual([
      'Body',
    ]);
  });
});
