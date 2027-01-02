import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { makeTestRoot, removeTestRoot } from '../test/helpers/git.ts';
import { openAuthStore } from './auth/store.ts';

const COMMAND = fileURLToPath(new URL('./sign-in-link.ts', import.meta.url));
const CMS = 'https://cms.example.com';
const PREVIEW = 'https://cms-preview.example.com';
const CONFIG = {
  site: 'demo',
  remote: 'https://example.com/a.git',
  previewSiteConfig: 'site.config.ts',
  origins: { cms: CMS, preview: PREVIEW },
};

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => removeTestRoot(root)));
});

/** Runs the command as a process of its own, on a data folder with accounts and maybe an owner. */
async function runCommand(
  owner?: string,
): Promise<{ code: unknown; out: string; err: string }> {
  const root = await makeTestRoot();
  roots.push(root);
  const config = join(root, 'cms.config.ts');
  await writeFile(config, `export default ${JSON.stringify(CONFIG)};\n`);
  const store = await openAuthStore(join(root, '.cms', CONFIG.site));
  if (owner !== undefined)
    store.createUser({
      email: 'olive@example.org',
      name: owner,
      role: 'owner',
    });
  store.close();
  const env = {
    ...process.env,
    CMS_PUBLIC_URL: CMS,
    PREVIEW_PUBLIC_URL: PREVIEW,
    AUTH_MODE: 'link',
    DATA_DIR: root,
  };
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [COMMAND, config],
      { env },
      (error, out, err) => {
        resolve({ code: error === null ? 0 : error.code, out, err });
      },
    );
  });
}

describe('the sign-in link command', () => {
  it('prints the link and ends with exit code 0', async () => {
    const { code, out, err } = await runCommand('Olive');
    expect({ code, err }).toEqual({ code: 0, err: '' });
    expect(out).toMatch(
      /^This link signs Olive in.*\nhttps:\/\/cms\.example\.com\/sign-in#[\w-]{43}\n$/,
    );
  }, 30_000);

  it('prints why there is no link on stderr and ends with exit code 1', async () => {
    const { code, out, err } = await runCommand();
    expect({ code, out }).toEqual({ code: 1, out: '' });
    expect(err).toMatch(/^This site has no owner yet: .*\n$/);
  }, 30_000);
});
