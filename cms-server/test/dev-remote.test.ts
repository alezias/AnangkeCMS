// The pure parts of scripts/dev-remote.ts: the config it writes and the remote it seeds. The script's
// main() runs only when the file is run directly, so importing it here has no side effects.
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { renderConfig, seedRemote } from '../scripts/dev-remote.ts';
import { git, makeTestRoot, removeTestRoot } from './helpers/git.ts';

const EXAMPLE = [
  'export default {',
  "  site: 'sample-site',",
  "  remote: 'https://github.com/OWNER/REPO.git',",
  '};',
  '',
].join('\n');

describe('renderConfig', () => {
  it('replaces the remote line, keeping its indent, and nothing else', () => {
    expect(renderConfig(EXAMPLE, '/work/.dev/remote.git')).toBe(
      [
        'export default {',
        "  site: 'sample-site',",
        '  remote: "/work/.dev/remote.git",',
        '};',
        '',
      ].join('\n'),
    );
  });

  it('also replaces the site line when a site is given', () => {
    expect(renderConfig(EXAMPLE, '/work/x.git', 'demo')).toBe(
      [
        'export default {',
        '  site: "demo",',
        '  remote: "/work/x.git",',
        '};',
        '',
      ].join('\n'),
    );
  });

  it.each([
    ['no site line', "  remote: 'a',\n", 0],
    ['two site lines', "  site: 'a',\n  site: 'b',\n  remote: 'c',\n", 2],
  ])(
    'refuses an example with %s when a site is given',
    (_case, example, found) => {
      expect(() => renderConfig(example, '/x.git', 'demo')).toThrow(
        new Error(
          `cms.config.example.ts must have one site line, found ${found}`,
        ),
      );
    },
  );

  it.each([
    ['no remote line', 'export default {};\n', 0],
    ['two remote lines', "  remote: 'a',\n  remote: 'b',\n", 2],
  ])('refuses an example with %s', (_case, example, found) => {
    expect(() => renderConfig(example, '/x.git')).toThrow(
      new Error(
        `cms.config.example.ts must have one remote line, found ${found}`,
      ),
    );
  });
});

describe('seedRemote', () => {
  it('seeds a bare repo with one commit of the site, and leaves an existing remote alone', async () => {
    const root = await makeTestRoot();
    try {
      const site = join(root, 'site');
      await mkdir(join(site, 'src'), { recursive: true });
      await mkdir(join(site, 'node_modules'), { recursive: true });
      await writeFile(join(site, 'src', 'page.txt'), 'hello\n');
      await writeFile(join(site, 'node_modules', 'skipped.txt'), 'no\n');
      const remote = join(root, 'remote.git');

      seedRemote(remote, site);
      expect(await git(remote, ['show', 'main:src/page.txt'])).toBe('hello\n');
      await expect(
        git(remote, ['cat-file', '-e', 'main:node_modules/skipped.txt']),
      ).rejects.toThrow(
        'git cat-file -e main:node_modules/skipped.txt failed: ',
      );

      seedRemote(remote, site);
      expect((await git(remote, ['rev-list', '--count', 'main'])).trim()).toBe(
        '1',
      );
    } finally {
      await removeTestRoot(root);
    }
  });

  it('leaves no half-made remote when seeding fails, so the next run seeds', async () => {
    const root = await makeTestRoot();
    try {
      const site = join(root, 'site');
      const remote = join(root, 'remote.git');

      expect(() => seedRemote(remote, site)).toThrow('ENOENT');
      expect(existsSync(remote)).toBe(false);

      await mkdir(site, { recursive: true });
      await writeFile(join(site, 'page.txt'), 'hello\n');
      seedRemote(remote, site);
      expect(await git(remote, ['show', 'main:page.txt'])).toBe('hello\n');
    } finally {
      await removeTestRoot(root);
    }
  });

  it('seeds its own repository when the shell points git at another one', async () => {
    const root = await makeTestRoot();
    try {
      const site = join(root, 'site');
      await mkdir(site, { recursive: true });
      await writeFile(join(site, 'page.txt'), 'hello\n');
      const other = join(root, 'other');
      await mkdir(other, { recursive: true });
      await git(other, ['init']);
      const remote = join(root, 'remote.git');
      vi.stubEnv('GIT_DIR', join(other, '.git'));
      vi.stubEnv('GIT_WORK_TREE', other);
      try {
        seedRemote(remote, site);
      } finally {
        vi.unstubAllEnvs();
      }
      expect(await git(remote, ['show', 'main:page.txt'])).toBe('hello\n');
      expect(await git(other, ['rev-list', '--all'])).toBe('');
    } finally {
      await removeTestRoot(root);
    }
  });
});
