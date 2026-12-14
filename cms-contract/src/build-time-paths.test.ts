import { describe, expect, it, vi } from 'vitest';
import { buildTimePathChanged, buildTimeValueAt } from './build-time-paths.ts';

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
    expect(buildTimeValueAt(value, 'blocks[]')).toBeUndefined();
    expect(buildTimeValueAt(value, 'items[].title')).toBeUndefined();
    expect(buildTimeValueAt(value, 'items.0.title')).toBeUndefined();
  });

  it('reads the value of an empty segment and of a trailing dot', () => {
    const value = { a: { '': 'x' }, '': { b: 'y' } };
    expect(buildTimeValueAt(value, 'a.')).toBe('x');
    expect(buildTimeValueAt(value, '.b')).toBe('y');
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

  it('sees no change at a path through an array', () => {
    expect(
      buildTimePathChanged(
        { blocks: [] },
        { blocks: ['a'] },
        'blocks.length',
        same,
      ),
    ).toBe(false);
    expect(
      buildTimePathChanged(
        { items: [{ title: 'a' }] },
        { items: [{ title: 'b' }] },
        'items[].title',
        same,
      ),
    ).toBe(false);
  });

  it('sees a change at an empty segment and at a trailing dot', () => {
    expect(
      buildTimePathChanged({ a: { '': 'x' } }, { a: { '': 'y' } }, 'a.', same),
    ).toBe(true);
    expect(
      buildTimePathChanged({ '': { b: 'x' } }, { '': { b: 'y' } }, '.b', same),
    ).toBe(true);
  });

  it('compares the whole value for `*`', () => {
    expect(buildTimePathChanged({ a: 1 }, { a: 1 }, '*', same)).toBe(false);
    expect(buildTimePathChanged({ a: 1 }, { a: 2 }, '*', same)).toBe(true);
  });
});
