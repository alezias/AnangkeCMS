// The helper a site copies to write its `data-cms` marks: nothing of a mark may reach a live page.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cmsMark } from '../sample-site/src/lib/utils/cmsMark.ts';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('cmsMark', () => {
  it('writes the mark in a preview build', () => {
    vi.stubEnv('CMS_PREVIEW', 'true');
    expect(cmsMark('blog/a#title')).toStrictEqual({
      'data-cms': 'blog/a#title',
    });
  });

  it('writes nothing in a live build', () => {
    vi.stubEnv('CMS_PREVIEW', '');
    expect(cmsMark('blog/a#title')).toStrictEqual({});
  });
});
