import { symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  removeWorkingCopies,
  tempWorkingCopy,
} from '../../test/helpers/working-copy.ts';
import { linkedPartOf } from './linked.ts';

afterEach(removeWorkingCopies);

// A junction is a Windows folder link that needs no privilege, so this check runs on every account.
async function siteWithLink(): Promise<string> {
  const root = await tempWorkingCopy({
    'public/images/a.png': 'a',
    'elsewhere/b.png': 'b',
  });
  await symlink(
    join(root, 'elsewhere'),
    join(root, 'public/linked'),
    'junction',
  );
  return root;
}

describe('linkedPartOf', () => {
  it.each([
    ['public/images/a.png'],
    ['public/images/new.png'],
    ['public/new/deeper/x.png'],
    ['elsewhere/b.png'],
    // A part below a file cannot exist, so it has no link.
    ['public/images/a.png/x.png'],
  ])('finds no link in %s', async (path) => {
    expect(await linkedPartOf(await siteWithLink(), path)).toBeUndefined();
  });

  it.each([
    ['public/linked'],
    ['public/linked/b.png'],
    ['public/linked/new/c.png'],
  ])('names the link that %s goes through', async (path) => {
    expect(await linkedPartOf(await siteWithLink(), path)).toBe(
      'public/linked',
    );
  });

  it('does not look at the root itself', async () => {
    const root = await siteWithLink();
    expect(
      await linkedPartOf(join(root, 'public/linked'), 'b.png'),
    ).toBeUndefined();
  });

  it('rethrows an error that is not a missing part', async () => {
    await expect(
      linkedPartOf(await siteWithLink(), 'public/a\0b'),
    ).rejects.toThrow('null bytes');
  });
});
