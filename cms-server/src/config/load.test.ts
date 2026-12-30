import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import { loadConfig } from './load.ts';

const TMP_ROOT = fileURLToPath(new URL('../../.test-tmp/', import.meta.url));

// A fresh temp folder inside the workspace (gitignored), one per test.
async function tempFolder(): Promise<string> {
  await mkdir(TMP_ROOT, { recursive: true });
  return mkdtemp(join(TMP_ROOT, 'load-'));
}

describe('loadConfig', () => {
  it('imports the default export of a .ts file and parses it', async () => {
    const dir = await tempFolder();
    try {
      const path = join(dir, 'cms.config.ts');
      await writeFile(
        path,
        `export default ${JSON.stringify({
          site: 'sample-site',
          remote: 'git@github.com:owner/site.git',
          previewSiteConfig:
            'preview-render-server/sites/sample-site.config.ts',
          origins: {
            cms: 'http://cms.localhost:4400',
            preview: 'http://preview.localhost:4401',
          },
        })};\n`,
      );
      expect(await loadConfig(path)).toEqual({
        site: 'sample-site',
        remote: 'git@github.com:owner/site.git',
        branch: 'main',
        siteDir: '.',
        previewSiteConfig: 'preview-render-server/sites/sample-site.config.ts',
        origins: {
          cms: 'http://cms.localhost:4400',
          preview: 'http://preview.localhost:4401',
        },
        publish: { buildCheck: 'auto' },
        media: { folder: 'src/assets/uploads', publicFolder: 'images' },
        syncIntervalSeconds: 60,
        collections: {},
        git: { author: 'AnangkeCMS <cms@localhost>' },
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('puts the overrides over the file before the check, so the file may leave those keys out', async () => {
    const dir = await tempFolder();
    try {
      const path = join(dir, 'cms.config.ts');
      await writeFile(
        path,
        `export default ${JSON.stringify({
          site: 'file-site',
          branch: 'file-branch',
          previewSiteConfig: 'site.config.ts',
        })};\n`,
      );
      const config = await loadConfig(path, {
        site: 'env-site',
        remote: 'git@github.com:owner/site.git',
        origins: {
          cms: 'https://cms.example.com',
          preview: 'https://cms-preview.example.com',
        },
      });
      expect(config).toMatchObject({
        site: 'env-site',
        branch: 'file-branch',
        remote: 'git@github.com:owner/site.git',
        origins: {
          cms: 'https://cms.example.com',
          preview: 'https://cms-preview.example.com',
        },
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('says that there is no file, and that an image of a site adds it', async () => {
    const dir = await tempFolder();
    try {
      const path = join(dir, 'cms.config.ts');
      await expect(loadConfig(path)).rejects.toThrow(
        new Error(
          `There is no config file at ${path}. A container image of a site adds it: see the site's cms/Dockerfile`,
        ),
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('rejects a file whose default export is not a valid config', async () => {
    const dir = await tempFolder();
    try {
      const path = join(dir, 'cms.config.ts');
      await writeFile(path, 'export const config = { site: "sample-site" };\n');
      const error = await loadConfig(path).then(
        () => undefined,
        (caught: unknown) => caught,
      );
      if (!(error instanceof ZodError)) throw new Error('expected a ZodError');
      expect(error.issues).toEqual([
        expect.objectContaining({
          path: [],
          message: 'Invalid input: expected object, received undefined',
        }),
      ]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
