import { signal } from '@preact/signals';
import { describe, expect, it, vi } from 'vitest';
import type { DraftStorage } from './persist.ts';
import { keepReturnPlace, returnTo, takeReturnPlace } from './return-place.ts';

function memory(entries: Record<string, string> = {}) {
  const items = new Map(Object.entries(entries));
  const storage: DraftStorage = {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
    key: (index) => [...items.keys()][index] ?? null,
    get length() {
      return items.size;
    },
  };
  return { storage, items };
}

const stored = (place: unknown) =>
  memory({ 'avc:return:demo': JSON.stringify(place) });

describe('takeReturnPlace', () => {
  it('gives the place once', () => {
    const { storage } = stored({ document: 'blog/one', page: '/blog/one?a=1' });
    expect(takeReturnPlace(storage, 'demo')).toEqual({
      document: 'blog/one',
      page: '/blog/one?a=1',
    });
    expect(takeReturnPlace(storage, 'demo')).toBeUndefined();
  });

  it('reads only the place of its own site', () => {
    const { storage } = stored({ page: '/a' });
    expect(takeReturnPlace(storage, 'other')).toBeUndefined();
  });

  it.each([
    'https://evil.example/',
    '//evil.example',
    '/\\evil.example',
    '/a\\b',
    '/\t/evil.example',
    '/\n',
    'javascript:alert(1)',
    'blog',
    '',
    7,
    null,
  ])('leaves out the page %j', (page) => {
    expect(takeReturnPlace(stored({ page }).storage, 'demo')).toEqual({});
  });

  it.each(['', 'a\nb', 7, null, {}])(
    'leaves out the document %j',
    (document) => {
      expect(takeReturnPlace(stored({ document }).storage, 'demo')).toEqual({});
    },
  );

  it.each(['{', 'null', '3'])('gives nothing for the text %j', (text) => {
    const { storage } = memory({ 'avc:return:demo': text });
    expect(takeReturnPlace(storage, 'demo')).toBeUndefined();
  });

  it('gives nothing without storage, or when it throws', () => {
    expect(takeReturnPlace(null, 'demo')).toBeUndefined();
    const { storage } = memory();
    storage.getItem = () => {
      throw new Error('closed');
    };
    expect(takeReturnPlace(storage, 'demo')).toBeUndefined();
  });
});

describe('keepReturnPlace', () => {
  it('keeps the place while signed out, as it changes, and forgets it after', () => {
    const { storage, items } = memory();
    const signedOut = signal(false);
    const page = signal('/a');
    const stop = keepReturnPlace(
      signedOut,
      () => ({ document: 'blog/one', page: page.value }),
      storage,
      'demo',
    );
    page.value = '/b';
    expect(items.size).toBe(0);
    signedOut.value = true;
    expect(
      takeReturnPlace(memory(Object.fromEntries(items)).storage, 'demo'),
    ).toEqual({ document: 'blog/one', page: '/b' });
    page.value = '/c';
    expect(items.get('avc:return:demo')).toContain('/c');
    signedOut.value = false;
    expect(items.size).toBe(0);
    stop();
  });

  it('leaves a kept place alone until it has been signed out', () => {
    const { storage, items } = stored({ page: '/a' });
    keepReturnPlace(signal(false), () => ({}), storage, 'demo')();
    expect(items.size).toBe(1);
  });

  it('goes on when storage refuses', () => {
    const { storage } = memory();
    storage.setItem = () => {
      throw new Error('full');
    };
    expect(() =>
      keepReturnPlace(signal(true), () => ({}), storage, 'demo')(),
    ).not.toThrow();
  });
});

describe('returnTo', () => {
  const harness = (shown?: string) => {
    const restored = signal(false);
    const page = signal(shown);
    const openPage = vi.fn();
    const openDocument = vi.fn();
    const deps = {
      restored,
      shownPage: () => page.value,
      openPage,
      openDocument,
    };
    return { restored, page, openPage, openDocument, deps };
  };

  it('opens the document when the drafts are back, and the page once one shows, each once', () => {
    const h = harness();
    returnTo({ document: 'blog/one', page: '/b' }, h.deps);
    expect(h.openDocument).not.toHaveBeenCalled();
    expect(h.openPage).not.toHaveBeenCalled();
    h.restored.value = true;
    expect(h.openDocument.mock.calls).toEqual([['blog/one']]);
    h.page.value = '/';
    expect(h.openPage.mock.calls).toEqual([['/b']]);
    h.page.value = '/c';
    h.restored.value = false;
    h.restored.value = true;
    expect(h.openPage).toHaveBeenCalledOnce();
    expect(h.openDocument).toHaveBeenCalledOnce();
  });

  it('asks for no page that is already shown, and for nothing that was not kept', () => {
    const h = harness('/b');
    h.restored.value = true;
    returnTo({ page: '/b' }, h.deps);
    returnTo({}, h.deps);
    expect(h.openPage).not.toHaveBeenCalled();
    expect(h.openDocument).not.toHaveBeenCalled();
  });
});
