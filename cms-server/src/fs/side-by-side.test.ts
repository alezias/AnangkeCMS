import { describe, expect, it } from 'vitest';
import { AT_ONCE, sideBySide } from './side-by-side.ts';

// Lets every promise that can settle do so.
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

// Work that waits until the test ends it, and notes what started.
function held() {
  const started: number[] = [];
  const ends = new Map<
    number,
    { resolve: (answer: string) => void; reject: (error: Error) => void }
  >();
  const work = (item: number): Promise<string> =>
    new Promise((resolve, reject) => {
      started.push(item);
      ends.set(item, { resolve, reject });
    });
  return { started, ends, work };
}

describe('sideBySide', () => {
  it('answers in the order of the items, whatever order they end in', async () => {
    const { ends, work } = held();
    const answers = sideBySide([0, 1, 2], work);
    for (const item of [2, 0, 1]) ends.get(item)?.resolve(`item ${item}`);
    expect(await answers).toStrictEqual(['item 0', 'item 1', 'item 2']);
  });

  it('starts the cap of items at once, and one more as one ends', async () => {
    const { started, ends, work } = held();
    const items = Array.from({ length: AT_ONCE + 2 }, (_, at) => at);
    const answers = sideBySide(items, work);
    await settle();
    expect(started).toStrictEqual(items.slice(0, AT_ONCE));
    ends.get(3)?.resolve('done');
    await settle();
    expect(started).toStrictEqual(items.slice(0, AT_ONCE + 1));
    for (const item of items) {
      ends.get(item)?.resolve('done');
      await settle();
    }
    expect(await answers).toStrictEqual(items.map(() => 'done'));
  });

  it('answers an empty list with no work', async () => {
    const { started, work } = held();
    expect(await sideBySide([], work)).toStrictEqual([]);
    expect(started).toStrictEqual([]);
  });

  it('rejects with the first failure and starts no more items', async () => {
    const { started, ends, work } = held();
    const items = Array.from({ length: AT_ONCE + 2 }, (_, at) => at);
    const answers = sideBySide(items, work);
    const failure = expect(answers).rejects.toThrow('broken');
    await settle();
    ends.get(1)?.reject(new Error('broken'));
    await failure;
    ends.get(0)?.resolve('done');
    await settle();
    expect(started).toStrictEqual(items.slice(0, AT_ONCE));
  });
});
