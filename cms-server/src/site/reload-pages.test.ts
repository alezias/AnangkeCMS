import { describe, expect, it } from 'vitest';
import { readReloadPages } from './reload-pages.ts';

const FILE = '/sites/demo.config.ts';
const loaderOf = (module: unknown) => async () => module;

describe('readReloadPages', () => {
  it.each([
    [{ default: { root: '.' } }, []],
    [{ default: { reload: [] } }, []],
    [{ default: { reload: ['/landing/home-v2'] } }, ['/landing/home-v2']],
    [
      { default: { reload: ['/', '/landing/home-v2'] } },
      ['/', '/landing/home-v2'],
    ],
    [{}, []],
    [{ default: null }, []],
    [{ default: 'text' }, []],
  ])('reads %j as %j', async (module, expected) => {
    expect(await readReloadPages(FILE, loaderOf(module))).toEqual(expected);
  });

  it('asks the loader for the file it was given', async () => {
    const asked: string[] = [];
    await readReloadPages(FILE, async (file) => {
      asked.push(file);
      return {};
    });
    expect(asked).toEqual([FILE]);
  });

  it('names the file when a path in the setting is not a path', async () => {
    await expect(
      readReloadPages(
        FILE,
        loaderOf({ default: { reload: ['landing/home-v2'] } }),
      ),
    ).rejects.toThrow(
      `${FILE}: reload must be a list of paths that start with "/", not ["landing/home-v2"]`,
    );
  });

  it('names the file when the setting is not a list', async () => {
    await expect(
      readReloadPages(FILE, loaderOf({ default: { reload: '/' } })),
    ).rejects.toThrow(
      `${FILE}: reload must be a list of paths that start with "/", not "/"`,
    );
  });

  it('names the file when the loader fails', async () => {
    await expect(
      readReloadPages(FILE, async () => {
        throw new Error('no such module');
      }),
    ).rejects.toThrow(`Cannot read the site config ${FILE}: no such module`);
  });

  it('names the file when the loader fails with something that is not an error', async () => {
    await expect(
      readReloadPages(FILE, async () => {
        throw 'text';
      }),
    ).rejects.toThrow(`Cannot read the site config ${FILE}: text`);
  });
});
