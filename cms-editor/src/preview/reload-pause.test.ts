import { describe, expect, it } from 'vitest';
import { isMarkedPage, RELOAD_PAUSE_MS } from './reload-pause.ts';

describe('RELOAD_PAUSE_MS', () => {
  it('is the longer pause for a page marked to reload', () => {
    expect(RELOAD_PAUSE_MS).toBe(1000);
  });
});

describe('isMarkedPage', () => {
  it('matches a page under the base of the site against a path written without it', () => {
    const patterns = ['/landing/home-v2'];
    expect(isMarkedPage('/docs/landing/home-v2', patterns, '/docs')).toBe(true);
    expect(isMarkedPage('/docs/blog', patterns, '/docs')).toBe(false);
  });

  it('is true for a path in the patterns', () => {
    expect(isMarkedPage('/landing/home-v2', ['/landing/home-v2'])).toBe(true);
    expect(isMarkedPage('/landing/home-v2', ['/', '/landing/home-v2'])).toBe(
      true,
    );
  });

  it('is false for a path not in the patterns, and for no patterns', () => {
    expect(isMarkedPage('/landing/home-v2', [])).toBe(false);
    expect(isMarkedPage('/blog', ['/landing/home-v2'])).toBe(false);
    expect(isMarkedPage('/', ['/landing/home-v2'])).toBe(false);
  });

  it('is false for a near miss: a longer or shorter path', () => {
    expect(isMarkedPage('/landing/home-v2x', ['/landing/home-v2'])).toBe(false);
    expect(isMarkedPage('/landing/home-v2//', ['/landing/home-v2'])).toBe(
      false,
    );
    expect(isMarkedPage('/landing/home-v', ['/landing/home-v2'])).toBe(false);
  });

  it('ignores one trailing slash of the path', () => {
    expect(isMarkedPage('/landing/home-v2/', ['/landing/home-v2'])).toBe(true);
    expect(isMarkedPage('/landing/home-v2/?x=1', ['/landing/home-v2'])).toBe(
      true,
    );
    expect(
      isMarkedPage('/docs/landing/home-v2/', ['/landing/home-v2'], '/docs'),
    ).toBe(true);
  });

  it('ignores one trailing slash of a pattern', () => {
    expect(isMarkedPage('/landing/home-v2', ['/landing/home-v2/'])).toBe(true);
  });

  it('keeps the root as it is', () => {
    expect(isMarkedPage('/', ['/'])).toBe(true);
    expect(isMarkedPage('/blog/', ['/'])).toBe(false);
  });

  it('ignores a query string, as the render node does', () => {
    expect(isMarkedPage('/landing/home-v2?x=1', ['/landing/home-v2'])).toBe(
      true,
    );
  });
});
