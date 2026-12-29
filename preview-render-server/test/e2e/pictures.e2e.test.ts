// End-to-end: a site whose image() fields hold SVG and TIFF files, with a sprite under src/ that Astro cannot measure. The
// build goes through, the bundle holds the TIFF and the SVGs that content names, a save is accepted and the page shows
// them.
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BUILD_LOG,
  type PreviewServer,
  startPreviewServer,
} from '../support/preview-server.ts';

const SITE = path.resolve(import.meta.dirname, '../fixtures/picture-site');
const KEY = 'gardens/rose-walk';

const entry = (changes: Record<string, string>) => ({
  ...(JSON.parse(
    fs.readFileSync(
      path.join(SITE, 'src/content/gardens/rose-walk.json'),
      'utf8',
    ),
  ) as Record<string, string>),
  ...changes,
});

let preview: PreviewServer;

beforeAll(async () => {
  preview = await startPreviewServer(
    'test/fixtures/picture-site/site.config.ts',
  );
});

afterAll(async () => {
  await preview?.stop();
});

async function post(route: string, body: unknown) {
  const response = await fetch(`${preview.baseUrl}${route}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: response.status, json: (await response.json()) as unknown };
}

const built = (file: string) =>
  fs.readFileSync(path.join(preview.buildDir, 'picture-site', file), 'utf8');

describe('pictures that are not photos in image()', () => {
  it('holds the SVGs that content names, and leaves the sprite out with one line that names it', () => {
    const images = JSON.parse(built('manifest/images.json')) as Array<{
      path: string;
    }>;
    expect(images.map((image) => image.path)).toStrictEqual([
      'src/assets/crest.svg',
      'src/assets/emblem.svg',
      'src/assets/herb.svg',
      'src/assets/mark.svg',
      'src/assets/old sign.svg',
      'src/assets/survey.tiff',
    ]);
    const log = fs.readFileSync(path.join(preview.buildDir, BUILD_LOG), 'utf8');
    expect(
      log.split('\n').filter((line) => line.includes('sprite.svg')),
    ).toStrictEqual([
      expect.stringContaining(
        '"src/assets/sprite.svg" is left out of the preview: Astro cannot read it as a picture',
      ),
    ]);
  });

  it('accepts a save of another field of the entry', async () => {
    const { status, json } = await post('/__preview/validate', {
      documents: { [KEY]: entry({ title: 'Rose walk, in June' }) },
    });
    expect(status).toBe(200);
    expect(json).toMatchObject({ valid: true });
  });

  it.each([
    ['an entry in a subfolder', '../../assets/herb.svg'],
    ['a data file, with its space escaped', '../../assets/old sign.svg'],
  ])('accepts an SVG that %s names', async (_by, emblem) => {
    const { status } = await post('/__preview/validate', {
      documents: { [KEY]: entry({ emblem }) },
    });
    expect(status).toBe(200);
  });

  it.each([
    ['the sprite', '../../assets/sprite.svg'],
    ['an SVG that no content names', '../../assets/spare.svg'],
  ])('refuses a save of an entry that takes %s', async (_what, emblem) => {
    const { status, json } = await post('/__preview/validate', {
      documents: { [KEY]: entry({ emblem }) },
    });
    expect(status).toBe(422);
    expect(json).toMatchObject({
      errors: [
        { key: KEY, path: ['emblem'], message: `image not found: ${emblem}` },
      ],
    });
  });

  it('renders a draft with each picture and no placeholder', async () => {
    const { status, json } = await post('/__preview/render?path=%2F', {
      documents: { [KEY]: entry({ title: 'Rose walk, in June' }) },
    });
    expect(status).toBe(200);
    const { html, limits } = json as { html: string; limits: string[] };
    expect(limits).toStrictEqual([]);
    expect(html).toContain('Rose walk, in June');
    // <img src>, <Image> of an SVG, the SVG as a component and <Image> of the TIFF.
    expect(html).toMatch(
      /<img id="emblem" src="\/_astro\/emblem\.[\w-]+\.svg"/,
    );
    expect(html).toMatch(
      /<img [^>]*src="[^"]*crest\.[^"]*"[^>]*id="crest"|<img [^>]*id="crest"[^>]*src="[^"]*crest\./,
    );
    expect(html).toMatch(/<svg [^>]*id="mark"[^>]*>\s*<path d="M30 2/);
    expect(html).toMatch(/<img [^>]*survey\./);
  });
});
