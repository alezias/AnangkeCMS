import { describe, expect, it } from 'vitest';
import { mergeValues } from './merge.ts';

describe('mergeValues', () => {
  it('takes a staging address and the saved path of its file as equal', () => {
    const hash = '0123456789abcdef'.repeat(4);
    const staged = `https://cms.test/media/staging/${hash}.png`;
    const saved = `/uploads/${hash.slice(0, 16)}.png`;
    expect(
      mergeValues({ image: 'a' }, { image: staged }, { image: saved }),
    ).toStrictEqual({ value: { image: saved }, asked: [] });
  });

  it('passes on the preferred side and the keys that name a type', () => {
    expect(
      mergeValues(
        [{ type: 'hero', title: 'T' }],
        [{ type: 'faq', title: 'T' }],
        [{ type: 'hero', title: 'U' }],
        'theirs',
        ['type'],
      ),
    ).toStrictEqual({ value: [{ type: 'hero', title: 'U' }], asked: [[0]] });
  });
});
