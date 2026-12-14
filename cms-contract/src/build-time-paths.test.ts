import { describe, expect, it, vi } from 'vitest';
import {
  buildTimePathChanged,
  buildTimeReadPath,
  buildTimeValueAt,
} from './build-time-paths.ts';

/** The same value: the server's comparator is the canonical JSON, which this stand-in is for. */
const same = (left: unknown, right: unknown): boolean =>
  JSON.stringify(left) === JSON.stringify(right);

describe('buildTimeValueAt', () => {
  it('gives the whole value for `*`', () => {
    const value = { site: { base_url: '/a' } };
    expect(buildTimeValueAt(value, '*')).toBe(value);
  });

  it('walks the keys of plain objects, the last one included', () => {
    const value = { site: { base_url: '/a', base_path: '/b' } };
    expect(buildTimeValueAt(value, 'site.base_url')).toBe('/a');
    expect(buildTimeValueAt(value, 'site')).toStrictEqual({
      base_url: '/a',
      base_path: '/b',
    });
  });

  it('reads a map key that looks like an index', () => {
    const value = { settings: { '0': { title: 'x' } } };
    expect(buildTimeValueAt(value, 'settings.0.title')).toBe('x');
  });

  it('reads a literal key that holds brackets', () => {
    const value = { 'settings[prod]': { title: 'x' } };
    expect(buildTimeValueAt(value, 'settings[prod].title')).toBe('x');
  });

  it('splits on dots, so a literal dotted key is not what the path finds', () => {
    const value = { 'settings.title': 'x' };
    expect(buildTimeValueAt(value, 'settings.title')).toBeUndefined();
  });

  it('finds nothing past an array, so an item path has no value', () => {
    const value = { blocks: [], items: [{ title: 'x' }] };
    expect(buildTimeValueAt(value, 'blocks.length')).toBeUndefined();
    // An item path reads its list, so the list itself is the value.
    expect(buildTimeValueAt(value, 'blocks[]')).toBe(value.blocks);
    expect(buildTimeValueAt(value, 'items[].title')).toBe(value.items);
    // A numeric step is a plain-object walk, which an array stops: the documented limit.
    expect(buildTimeValueAt(value, 'items.0.title')).toBeUndefined();
  });

  it('reads the value of an empty segment and of a trailing dot', () => {
    const value = { a: { '': 'x' }, '': { b: 'y' } };
    expect(buildTimeValueAt(value, 'a.')).toBe('x');
    expect(buildTimeValueAt(value, '.b')).toBe('y');
    // The empty path is the own key '', not the whole value; a leading `[]` is the whole value.
    expect(buildTimeValueAt(value, '')).toBe(value['']);
    expect(buildTimeValueAt(value, '[].b')).toBe(value);
  });

  it('reads nothing past a scalar, a null or a missing key', () => {
    const value = { title: 'abc', site: null };
    expect(buildTimeValueAt(value, 'title.length')).toBeUndefined();
    expect(buildTimeValueAt(value, 'site.base_url')).toBeUndefined();
    expect(buildTimeValueAt(value, 'missing.deeper')).toBeUndefined();
  });

  it('reads an own key named constructor, and never an inherited one', () => {
    const value: unknown = JSON.parse('{"constructor": {"x": 1}}');
    expect(buildTimeValueAt(value, 'constructor.x')).toBe(1);
    expect(buildTimeValueAt({}, 'constructor')).toBeUndefined();
    expect(buildTimeValueAt({}, 'toString')).toBeUndefined();
  });

  it('gives nothing for a value that is not there', () => {
    expect(buildTimeValueAt(undefined, 'title')).toBeUndefined();
    expect(buildTimeValueAt('text', 'title')).toBeUndefined();
  });
});

describe('buildTimeReadPath', () => {
  it('reads a path inside a list at the value before the list, and any other path as it is', () => {
    expect(buildTimeReadPath('blocks[].title')).toStrictEqual({
      path: 'blocks',
      whole: false,
    });
    expect(buildTimeReadPath('blocks[]')).toStrictEqual({
      path: 'blocks',
      whole: false,
    });
    expect(buildTimeReadPath('a.b[].c.d')).toStrictEqual({
      path: 'a.b',
      whole: false,
    });
    expect(buildTimeReadPath('site.base_url')).toStrictEqual({
      path: 'site.base_url',
      whole: false,
    });
    expect(buildTimeReadPath('*')).toStrictEqual({ path: '*', whole: false });
  });

  it('tells a leading item path, which reads the whole value, from the empty key', () => {
    expect(buildTimeReadPath('[].title')).toStrictEqual({
      path: '',
      whole: true,
    });
    expect(buildTimeReadPath('[]')).toStrictEqual({ path: '', whole: true });
    // The empty path is an own key named '', not the whole value.
    expect(buildTimeReadPath('')).toStrictEqual({ path: '', whole: false });
  });
});

describe('buildTimePathChanged', () => {
  it('is false when the values at the path are equal, and true when they differ', () => {
    const before = { site: { base_url: '/a' } };
    expect(
      buildTimePathChanged(
        before,
        { site: { base_url: '/a' } },
        'site.base_url',
        same,
      ),
    ).toBe(false);
    expect(
      buildTimePathChanged(
        before,
        { site: { base_url: '/b' } },
        'site.base_url',
        same,
      ),
    ).toBe(true);
  });

  it('asks the comparator for two values that both exist', () => {
    const equal = vi.fn(() => true);
    const before = { site: { a: 1, b: 2 } };
    expect(
      buildTimePathChanged(before, { site: { b: 2, a: 1 } }, 'site', equal),
    ).toBe(false);
    expect(equal).toHaveBeenCalledExactlyOnceWith(
      { a: 1, b: 2 },
      {
        b: 2,
        a: 1,
      },
    );
  });

  it('is true when the value at the path is added or removed', () => {
    expect(
      buildTimePathChanged(
        {},
        { site: { base_url: '/a' } },
        'site.base_url',
        same,
      ),
    ).toBe(true);
    expect(
      buildTimePathChanged(
        { site: { base_url: '/a' } },
        {},
        'site.base_url',
        same,
      ),
    ).toBe(true);
  });

  it('is false when the path has no value on either side', () => {
    expect(
      buildTimePathChanged({ site: {} }, { site: {} }, 'site.base_url', same),
    ).toBe(false);
    expect(buildTimePathChanged(undefined, undefined, 'site', same)).toBe(
      false,
    );
  });

  it('sees a map key that looks like an index and a literal key that holds brackets', () => {
    expect(
      buildTimePathChanged(
        { settings: { '0': { title: 'a' } } },
        { settings: { '0': { title: 'b' } } },
        'settings.0.title',
        same,
      ),
    ).toBe(true);
    expect(
      buildTimePathChanged(
        { 'settings[prod]': { title: 'a' } },
        { 'settings[prod]': { title: 'b' } },
        'settings[prod].title',
        same,
      ),
    ).toBe(true);
  });

  it('sees no change at a path that only matches a literal dotted key', () => {
    expect(
      buildTimePathChanged(
        { 'settings.title': 'a' },
        { 'settings.title': 'b' },
        'settings.title',
        same,
      ),
    ).toBe(false);
  });

  it('sees a change at a path through a list, at the list before it', () => {
    // `blocks[].title` and `a.b[].c.d` read the list: any change to it counts (3.10d).
    expect(
      buildTimePathChanged(
        { items: [{ title: 'a' }] },
        { items: [{ title: 'b' }] },
        'items[].title',
        same,
      ),
    ).toBe(true);
    expect(
      buildTimePathChanged(
        { a: { b: [] } },
        { a: { b: [{ c: { d: 1 } }] } },
        'a.b[].c.d',
        same,
      ),
    ).toBe(true);
    // A leading `[]` reads the whole value.
    expect(buildTimePathChanged([1], [1, 2], '[].title', same)).toBe(true);
    // A numeric step stays a plain-object walk, which an array stops: the documented dotted-key/array limit.
    expect(
      buildTimePathChanged(
        { items: [{ title: 'a' }] },
        { items: [{ title: 'b' }] },
        'items.0.title',
        same,
      ),
    ).toBe(false);
  });

  it('sees a row added, edited or removed at a listed item path, and not an unrelated change', () => {
    const before = { blocks: [{ title: 'a' }], other: 'x' };
    // A row added.
    expect(
      buildTimePathChanged(
        before,
        { blocks: [{ title: 'a' }, { title: 'b' }], other: 'x' },
        'blocks[].title',
        same,
      ),
    ).toBe(true);
    // A row edited.
    expect(
      buildTimePathChanged(
        before,
        { blocks: [{ title: 'b' }], other: 'x' },
        'blocks[].title',
        same,
      ),
    ).toBe(true);
    // A row removed.
    expect(
      buildTimePathChanged(
        before,
        { blocks: [], other: 'x' },
        'blocks[].title',
        same,
      ),
    ).toBe(true);
    // Another field changed: the list is the same, so nothing for this path.
    expect(
      buildTimePathChanged(
        before,
        { blocks: [{ title: 'a' }], other: 'y' },
        'blocks[].title',
        same,
      ),
    ).toBe(false);
  });

  it('sees a change at an empty segment and at a trailing dot', () => {
    expect(
      buildTimePathChanged({ a: { '': 'x' } }, { a: { '': 'y' } }, 'a.', same),
    ).toBe(true);
    // The empty path is the own key '', not the whole value.
    expect(buildTimePathChanged({ '': 'x' }, { '': 'y' }, '', same)).toBe(true);
    expect(
      buildTimePathChanged({ '': { b: 'x' } }, { '': { b: 'y' } }, '.b', same),
    ).toBe(true);
  });

  it('compares the whole value for `*`', () => {
    expect(buildTimePathChanged({ a: 1 }, { a: 1 }, '*', same)).toBe(false);
    expect(buildTimePathChanged({ a: 1 }, { a: 2 }, '*', same)).toBe(true);
  });
});
