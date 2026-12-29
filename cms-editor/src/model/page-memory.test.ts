import { describe, expect, it } from 'vitest';
import { ownPagePathOf, type PageMemory, pageMemoryOf } from './page-memory.ts';

const news = '/news';
const open = { key: 'blog/sleep', opened: 1 };
const again = { key: 'blog/sleep', opened: 2 };

const held = (from: PageMemory['from'], opened = 1): PageMemory => ({
  key: 'blog/sleep',
  opened,
  from,
});

describe('ownPagePathOf', () => {
  const permalinks = () => new Map([['blog', '/blog/{id}']]);

  it("takes the settings file's address before the permalink", () => {
    const named = new Map([
      ['/other', 'blog/other'],
      ['/rest', 'blog/sleep'],
      ['/second', 'blog/sleep'],
    ]);
    expect(ownPagePathOf('blog/sleep', named, permalinks())).toBe('/rest');
  });

  it('takes the permalink when the settings file does not name it', () => {
    expect(ownPagePathOf('blog/sleep', new Map(), permalinks())).toBe(
      '/blog/sleep',
    );
  });

  it('is undefined for a document with no page', () => {
    expect(
      ownPagePathOf('data:footer', new Map(), permalinks()),
    ).toBeUndefined();
  });
});

describe('pageMemoryOf', () => {
  it('forgets all when the form is closed', () => {
    expect(
      pageMemoryOf(held(news), undefined, news, '/blog/sleep'),
    ).toBeUndefined();
  });

  it('takes the page the preview is on when a document opens', () => {
    expect(pageMemoryOf(undefined, open, news, '/blog/sleep')).toEqual(
      held(news),
    );
  });

  it('takes the page that was left for an open that moved the preview', () => {
    const shown = '/blog/sleep';
    expect(pageMemoryOf(undefined, open, shown, '/blog/sleep', news)).toEqual(
      held(news),
    );
  });

  it('takes it again for another document', () => {
    const other = { key: 'blog/tea', opened: 2 };
    const shown = '/blog/sleep';
    expect(pageMemoryOf(held(news), other, shown, '/blog/tea')).toEqual({
      key: 'blog/tea',
      opened: 2,
      from: shown,
    });
  });

  it.each(['/news', '/news/', '/blog/sleep', '/blog/sleep?x=1'])(
    'keeps it while the preview is at %s',
    (path) => {
      expect(pageMemoryOf(held(news), open, path, '/blog/sleep')).toEqual(
        held(news),
      );
    },
  );

  it('keeps it through another open of the same document', () => {
    expect(pageMemoryOf(held(news), again, news, '/blog/sleep')).toEqual(
      held(news, 2),
    );
  });

  it('keeps it while the preview has no page', () => {
    expect(pageMemoryOf(held(news), open, undefined, '/blog/sleep')).toEqual(
      held(news),
    );
  });

  it.each([['/blog/sleep'], [undefined]])(
    'forgets it on a third page (own page %s)',
    (ownPath) => {
      expect(pageMemoryOf(held(news), open, '/about', ownPath)).toEqual(
        held(undefined),
      );
    },
  );

  it('does not take the third page until the document is opened again', () => {
    const about = '/about';
    expect(pageMemoryOf(held(undefined), open, about, '/blog/sleep')).toEqual(
      held(undefined),
    );
    expect(pageMemoryOf(held(undefined), again, about, '/blog/sleep')).toEqual(
      held(about, 2),
    );
  });
});
