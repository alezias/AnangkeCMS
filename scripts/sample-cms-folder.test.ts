// The sample site's cms/ folder is what its image adds. It must stay a config the server accepts, and its
// preview config must say what the preview config of the sample site says.
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../cms-server/src/config/load.ts';
import sampleSite from '../preview-render-server/sites/sample-site.config.ts';
import imageSite from '../sample-site/cms/site.config.ts';

const CONFIG = fileURLToPath(
  new URL('../sample-site/cms/cms.config.ts', import.meta.url),
);

describe('the cms folder of the sample site', () => {
  it('is a valid config with the repo and the addresses from the deployment variables', async () => {
    const config = await loadConfig(CONFIG, {
      remote: 'git@example.com:owner/site.git',
      origins: {
        cms: 'https://cms.example.com',
        preview: 'https://cms-preview.example.com',
      },
    });
    expect(config).toMatchObject({
      site: 'sample-site',
      siteDir: '.',
      previewSiteConfig: 'site.config.ts',
    });
  });

  it('has the preview config of the sample site, apart from where it is and its port', () => {
    const { root, port, readOnlyCollections, ...shared } = sampleSite;
    expect(readOnlyCollections).toStrictEqual([]);
    expect(imageSite).toStrictEqual({ ...shared, root: '.' });
  });
});
