import { describe, expect, it } from 'vitest';
import {
  parseReloadPaths,
  reloadPathsEnvironment,
  reloadPathsOf,
} from './reload-pages.ts';

describe('reloadPathsOf', () => {
  it('has no marked pages when the setting is missing', () => {
    expect(reloadPathsOf(undefined)).toEqual([]);
  });

  it('keeps a list of paths, and copies it', () => {
    const list = ['/', '/landing/home-v2'];
    const result = reloadPathsOf(list);
    expect(result).toEqual(['/', '/landing/home-v2']);
    expect(result).not.toBe(list);
  });

  it('accepts an empty list', () => {
    expect(reloadPathsOf([])).toEqual([]);
  });

  it.each([
    ['a string', 'landing/home-v2'],
    ['a path without its slash', 'landing'],
    ['a protocol-relative path', '//example.com/x'],
    ['a number', 3],
    ['a list with an item that is not a path', ['/ok', 'no']],
    ['an object', { path: '/x' }],
    ['null', null],
  ])('refuses %s, naming the setting', (_label, value) => {
    expect(() => reloadPathsOf(value)).toThrow(
      `reload must be a list of paths that start with "/", not ${JSON.stringify(value)}`,
    );
  });

  it('names the setting it is given', () => {
    expect(() => reloadPathsOf('x', 'reload of site.config')).toThrow(
      'reload of site.config must be a list of paths that start with "/", not "x"',
    );
  });
});

describe('reloadPathsEnvironment', () => {
  it('writes the list as JSON', () => {
    expect(reloadPathsEnvironment(['/', '/landing/home-v2'])).toBe(
      '["/","/landing/home-v2"]',
    );
  });

  it('refuses a list that is not paths, so the variable is never bad JSON for the node', () => {
    expect(() => reloadPathsEnvironment(['x'])).toThrow(
      'reload must be a list of paths',
    );
  });
});

describe('parseReloadPaths', () => {
  it('has no marked pages when the variable is unset or empty', () => {
    expect(parseReloadPaths(undefined)).toEqual([]);
    expect(parseReloadPaths('')).toEqual([]);
  });

  it('reads the JSON list the environment holds', () => {
    expect(parseReloadPaths('["/landing/home-v2"]')).toEqual([
      '/landing/home-v2',
    ]);
  });

  it('refuses text that is not JSON', () => {
    expect(() => parseReloadPaths('/landing/home-v2')).toThrow(
      'PREVIEW_RELOAD_PATHS must be a JSON list of paths',
    );
  });

  it('refuses JSON that is not a list of paths, naming the variable', () => {
    expect(() => parseReloadPaths('{"a":1}')).toThrow(
      'PREVIEW_RELOAD_PATHS must be a list of paths that start with "/", not {"a":1}',
    );
  });

  it('round-trips the output of reloadPathsEnvironment', () => {
    const paths = ['/', '/landing/home-v2'];
    expect(parseReloadPaths(reloadPathsEnvironment(paths))).toEqual(paths);
  });
});
