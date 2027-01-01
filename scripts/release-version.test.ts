import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const ROOT = new URL('../', import.meta.url);

function textOf(path: string): string {
  return readFileSync(new URL(path, ROOT), 'utf8');
}

const { version } = JSON.parse(textOf('package.json')) as { version: string };

describe('the version the documents name', () => {
  // The quick start clones a tag, so a file left behind sends people to an older release.
  it.each(['README.md', 'docs/getting-started.md', 'docs/roadmap.md'])(
    'is the one of package.json in %s',
    (path) => {
      const named = textOf(path).match(/\bv\d+\.\d+\.\d+(-[a-z]+(\.\d+)?)?/g);
      expect(new Set(named)).toStrictEqual(new Set([`v${version}`]));
    },
  );

  it('has its release note', () => {
    expect(existsSync(new URL(`docs/releases/v${version}.md`, ROOT))).toBe(
      true,
    );
  });

  it('is the one of the lock file', () => {
    const lock = JSON.parse(textOf('package-lock.json')) as {
      version: string;
      packages: Record<string, { version?: string }>;
    };
    expect([lock.version, lock.packages['']?.version]).toStrictEqual([
      version,
      version,
    ]);
  });
});
