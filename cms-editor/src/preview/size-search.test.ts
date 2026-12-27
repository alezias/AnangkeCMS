import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PreviewSize } from '../model/preview-width.ts';
import type { ScrollOutcome } from './controller.ts';
import { AGAIN_MS, createSizeSearch, LAYOUT_MS } from './size-search.ts';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/** A search over a preview at `start`, and the sizes it was given. */
function searchFrom(start: PreviewSize) {
  let size = start;
  const sizes: PreviewSize[] = [];
  const search = createSizeSearch({
    now: () => size,
    set: (next) => {
      size = next;
      sizes.push(next);
    },
  });
  const showsAt = (wanted?: PreviewSize) =>
    vi.fn(
      async (): Promise<ScrollOutcome> => (size === wanted ? 'yes' : 'size'),
    );
  return { search, sizes, showsAt };
}

const PER_SIZE = LAYOUT_MS + AGAIN_MS;

describe('the search for a size that shows a field', () => {
  it.each<[PreviewSize, PreviewSize[]]>([
    ['desktop', ['mobile', 'tablet', 'desktop']],
    ['mobile', ['desktop', 'tablet', 'mobile']],
    ['tablet', ['mobile', 'desktop', 'tablet']],
  ])(
    'from %s tries the others in order, and goes back when none shows it',
    async (start, expected) => {
      const { search, sizes, showsAt } = searchFrom(start);
      const ask = showsAt();
      const found = search.run(ask);
      expect(search.running()).toBe(true);
      await vi.advanceTimersByTimeAsync(2 * PER_SIZE);
      expect(search.running()).toBe(true);
      await vi.advanceTimersByTimeAsync(LAYOUT_MS);
      expect(await found).toBeNull();
      expect(sizes).toEqual(expected);
      expect(ask).toHaveBeenCalledTimes(4);
      expect(search.running()).toBe(false);
    },
  );

  it('stops at the first size that shows the field, and stays there', async () => {
    const { search, sizes, showsAt } = searchFrom('desktop');
    const ask = showsAt('mobile');
    const found = search.run(ask);
    await vi.advanceTimersByTimeAsync(LAYOUT_MS - 1);
    expect(ask).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(await found).toBe('mobile');
    expect(sizes).toEqual(['mobile']);
    expect(ask).toHaveBeenCalledOnce();
    expect(search.running()).toBe(false);
  });

  it('asks a second time at a size, for a page whose script follows the width late', async () => {
    const { search, sizes } = searchFrom('desktop');
    const ask = vi
      .fn<() => Promise<ScrollOutcome>>()
      .mockResolvedValueOnce('hidden')
      .mockResolvedValueOnce('yes');
    const found = search.run(ask);
    await vi.advanceTimersByTimeAsync(PER_SIZE);
    expect(await found).toBe('mobile');
    expect(sizes).toEqual(['mobile']);
  });

  it('tries the size it was given first, and then the others', async () => {
    const { search, sizes, showsAt } = searchFrom('desktop');
    const found = search.run(showsAt('mobile'), 'tablet');
    await vi.advanceTimersByTimeAsync(PER_SIZE + LAYOUT_MS);
    expect(await found).toBe('mobile');
    expect(sizes).toEqual(['tablet', 'mobile']);
  });

  it.each([
    ['before the page is asked', 0],
    ['between the two questions', LAYOUT_MS],
    ['as it goes back', 2 * PER_SIZE],
  ])(
    'gives no answer when it is ended %s, and changes the size no more',
    async (_name, at) => {
      const { search, sizes, showsAt } = searchFrom('desktop');
      const found = search.run(showsAt());
      await vi.advanceTimersByTimeAsync(at);
      const before = [...sizes];
      search.end();
      expect(search.running()).toBe(false);
      await vi.advanceTimersByTimeAsync(5000);
      expect(await found).toBeUndefined();
      expect(sizes).toEqual(before);
    },
  );

  it('drops an answer that comes after the end', async () => {
    const { search } = searchFrom('desktop');
    let answer: (found: ScrollOutcome) => void = () => undefined;
    const found = search.run(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    await vi.advanceTimersByTimeAsync(LAYOUT_MS);
    search.end();
    answer('yes');
    expect(await found).toBeUndefined();
  });

  it('ends the search that runs when another starts', async () => {
    const { search, showsAt } = searchFrom('desktop');
    const first = search.run(showsAt());
    const second = search.run(showsAt('desktop'));
    await vi.advanceTimersByTimeAsync(LAYOUT_MS);
    expect(await first).toBeUndefined();
    expect(await second).toBe('desktop');
  });
});
