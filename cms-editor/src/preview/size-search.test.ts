import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createPreviewControl,
  type PreviewSettings,
  type PreviewSize,
} from '../model/preview-width.ts';
import type { ScrollOutcome } from './controller.ts';
import { AGAIN_MS, createSizeSearch, LAYOUT_MS } from './size-search.ts';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/** A search over a preview at `start`, the sizes the preview had after that, and the settings that were saved. */
function searchFrom(start: PreviewSize) {
  const saved: PreviewSettings[] = [];
  const preview = createPreviewControl({ size: start, fit: true }, (settings) =>
    saved.push(settings),
  );
  const sizes: PreviewSize[] = [];
  let last = start;
  preview.settings.subscribe(({ size }) => {
    if (size !== last) sizes.push(size);
    last = size;
  });
  const search = createSizeSearch(preview);
  const showsAt = (wanted?: PreviewSize) =>
    vi.fn(
      async (): Promise<ScrollOutcome> => (last === wanted ? 'yes' : 'size'),
    );
  return { search, sizes, showsAt, saved, preview };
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
      const { search, sizes, showsAt, saved } = searchFrom(start);
      const ask = showsAt();
      const found = search.run(ask);
      expect(search.running()).toBe(true);
      await vi.advanceTimersByTimeAsync(2 * PER_SIZE);
      expect(search.running()).toBe(true);
      await vi.advanceTimersByTimeAsync(LAYOUT_MS);
      expect(await found).toBeNull();
      expect(sizes).toEqual(expected);
      expect(ask).toHaveBeenCalledTimes(4);
      expect(saved).toEqual([]);
      expect(search.running()).toBe(false);
    },
  );

  it('stops at the first size that shows the field, stays there and saves it', async () => {
    const { search, sizes, showsAt, saved } = searchFrom('desktop');
    const ask = showsAt('mobile');
    const found = search.run(ask);
    await vi.advanceTimersByTimeAsync(LAYOUT_MS - 1);
    expect(ask).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(await found).toBe('mobile');
    expect(sizes).toEqual(['mobile']);
    expect(saved).toEqual([{ size: 'mobile', fit: true }]);
    expect(ask).toHaveBeenCalledOnce();
    expect(search.running()).toBe(false);
    search.end();
    expect(sizes).toEqual(['mobile']);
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
    ['before the page is asked', 0, ['mobile', 'desktop']],
    ['between the two questions', LAYOUT_MS, ['mobile', 'desktop']],
    ['at the second size', PER_SIZE, ['mobile', 'tablet', 'desktop']],
    ['as it goes back', 2 * PER_SIZE, ['mobile', 'tablet', 'desktop']],
  ])(
    'gives no answer when it is ended %s, goes back to the size it had and saves none',
    async (_name, at, expected) => {
      const { search, sizes, showsAt, saved } = searchFrom('desktop');
      const found = search.run(showsAt());
      await vi.advanceTimersByTimeAsync(at);
      search.end();
      expect(sizes).toEqual(expected);
      expect(search.running()).toBe(false);
      await vi.advanceTimersByTimeAsync(5000);
      expect(await found).toBeUndefined();
      expect(sizes).toEqual(expected);
      expect(saved).toEqual([]);
    },
  );

  it('ends at a size that is chosen by hand meanwhile, and leaves the preview there', async () => {
    const { search, sizes, showsAt, saved, preview } = searchFrom('desktop');
    const found = search.run(showsAt());
    await vi.advanceTimersByTimeAsync(LAYOUT_MS);
    preview.change({ size: 'tablet', fit: true });
    await vi.advanceTimersByTimeAsync(5000);
    expect(await found).toBeUndefined();
    expect(search.running()).toBe(false);
    expect(sizes).toEqual(['mobile', 'tablet']);
    expect(saved).toEqual([{ size: 'tablet', fit: true }]);
  });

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

  it('keeps a wanted search until the person goes on, also while another one runs', () => {
    const { search } = searchFrom('desktop');
    const first = search.want();
    expect(first()).toBe(true);
    const second = search.want();
    expect(first()).toBe(false);
    expect(second()).toBe(true);
    // A new answer of the page ends a search that runs, and not one that is still to start.
    search.end();
    expect(second()).toBe(true);
    search.drop();
    expect(second()).toBe(false);
  });

  it('ends the search that runs when the person goes on', async () => {
    const { search, sizes, showsAt, saved } = searchFrom('desktop');
    const found = search.run(showsAt());
    search.drop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(await found).toBeUndefined();
    expect(sizes).toEqual(['mobile', 'desktop']);
    expect(saved).toEqual([]);
  });

  it('ends the search that runs when another starts', async () => {
    const { search, sizes, showsAt } = searchFrom('desktop');
    const first = search.run(showsAt());
    const second = search.run(showsAt('mobile'));
    await vi.advanceTimersByTimeAsync(LAYOUT_MS);
    expect(await first).toBeUndefined();
    expect(await second).toBe('mobile');
    expect(sizes).toEqual(['mobile', 'desktop', 'mobile']);
  });
});
