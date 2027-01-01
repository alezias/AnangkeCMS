// End-to-end: a site on its own packages, with an Astro newer than the workspace's, neither the Node adapter nor the
// Markdown renderer among them, an old Zod and an old `debug`, and a package.json that says "commonjs". A draft of a Markdown body is rendered, and the
// site's schemas and refusals are the same as when it is built on the workspace's packages.
// The fixture's packages come from its own lock file: `npm run fixture:deps` installs them.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type BuiltSite,
  startWithOwnPackages,
  startWithWorkspacePackages,
} from '../support/own-packages.ts';
import type { Rendered } from './client.ts';

let own: BuiltSite;
let shared: BuiltSite;

beforeAll(async () => {
  own = await startWithOwnPackages('field-notes-site');
  shared = await startWithWorkspacePackages('field-notes-site');
});

afterAll(async () => {
  await own?.stop();
  await shared?.stop();
});

const HERON = 'notes/heron';
const DATA = { title: 'Grey heron', seen: '2026-05-04', kind: 'bird' };

async function post(
  site: BuiltSite,
  route: string,
  documents: Record<string, unknown>,
): Promise<{ status: number; json: unknown }> {
  const response = await fetch(`${site.baseUrl}/__preview/${route}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ documents }),
  });
  return { status: response.status, json: await response.json() };
}

const manifest = (site: BuiltSite, name: string): unknown =>
  JSON.parse(fs.readFileSync(path.join(site.bundle, 'manifest', name), 'utf8'));

const serverFiles = (site: BuiltSite): string[] =>
  fs
    .readdirSync(path.join(site.bundle, 'server'), {
      recursive: true,
      withFileTypes: true,
    })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name));

describe('a site with neither the Node adapter nor the Markdown renderer', () => {
  it('has neither among its packages, so the CMS brings both', () => {
    const packages = path.join(own.root, 'node_modules', '@astrojs');
    expect(fs.existsSync(path.join(packages, 'node'))).toBe(false);
    expect(fs.existsSync(path.join(packages, 'markdown-remark'))).toBe(false);
  });

  it("has a Zod and a debug that the CMS's code cannot use, and the CMS's code gets its own", () => {
    const versionOf = (name: string): unknown =>
      JSON.parse(
        fs.readFileSync(
          path.join(own.root, 'node_modules', name, 'package.json'),
          'utf8',
        ),
      ).version;
    expect(versionOf('zod')).toMatch(/^3\./);
    expect(versionOf('debug')).toMatch(/^2\./);
    const text = serverFiles(own)
      .map((file) => fs.readFileSync(file, 'utf8'))
      .join('\n');
    // By address, so that each finds its own dependencies beside it: `send` is the adapter's, and it imports debug.
    for (const name of ['zod', 'send'])
      expect(text).toMatch(
        new RegExp(`"file:///[^"]*/node_modules/${name}/index\\.js"`),
      );
    expect(text).not.toMatch(/from ?"(?:zod|send|debug|parse5)"/);
  });

  it("is built with the site's Astro, and with no warning", () => {
    expect(manifest(own, 'bundle.json')).toMatchObject({
      astroVersion: '7.5.2',
    });
    expect(own.log).not.toContain('Warning:');
  });

  it("holds no reference to the CMS's Astro in the built server files", () => {
    const astro = path.dirname(
      createRequire(import.meta.url).resolve('astro/package.json'),
    );
    const forms = [
      astro,
      astro.replaceAll('\\', '/'),
      astro.replaceAll('\\', '\\\\'),
    ];
    const files = serverFiles(own);
    expect(files.length).toBeGreaterThan(0);
    expect(
      files.filter((file) => {
        const text = fs.readFileSync(file, 'utf8');
        return forms.some((form) => text.includes(form));
      }),
    ).toEqual([]);
  });

  it('serves the saved note', async () => {
    const response = await fetch(`${own.baseUrl}/notes/heron`);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain(
      '<p>Stood at the weir for an hour.</p>',
    );
  });

  it('renders a draft of the Markdown body, with no limit', async () => {
    const body = [
      '## At the weir',
      '',
      'It caught *two* fish.',
      '',
      '| Hour | Fish |',
      '| --- | --- |',
      '| 9 | 2 |',
      '',
      '```json',
      '{ "fish": 2 }',
      '```',
      '',
    ].join('\n');
    const { status, json } = await post(own, 'render?path=%2Fnotes%2Fheron', {
      [HERON]: { data: { ...DATA, title: 'A grey heron' }, body },
    });
    expect(status).toBe(200);
    const { html, limits } = json as Rendered;
    expect(html).toContain('<h1>A grey heron</h1>');
    expect(html).toContain('<h2 id="at-the-weir">At the weir</h2>');
    expect(html).toContain('<p>It caught <em>two</em> fish.</p>');
    expect(html).toContain('<td>9</td>');
    expect(html).toContain('<pre class="astro-code');
    expect(html).not.toContain('Stood at the weir');
    expect(limits).toEqual([]);
  });
});

describe("the site's schemas, on its own packages and on the workspace's", () => {
  it('give the same JSON schemas', () => {
    expect(manifest(shared, 'bundle.json')).not.toMatchObject({
      astroVersion: '7.5.2',
    });
    const schema = manifest(own, 'schema.json');
    expect(Object.keys(schema as object)).toEqual(['notes']);
    expect(schema).toEqual(manifest(shared, 'schema.json'));
  });

  it('refuse the same values with the same answer', async () => {
    const documents = {
      [HERON]: {
        data: { title: 'A', seen: 'no date', kind: 'fish' },
        body: '',
      },
    };
    const refused = await post(own, 'validate', documents);
    expect(refused.status).toBe(422);
    const { errors } = refused.json as {
      errors: Array<{ key: string; path: string[] }>;
    };
    expect(errors.map(({ key, path: at }) => [key, ...at])).toEqual([
      [HERON, 'title'],
      [HERON, 'seen'],
      [HERON, 'kind'],
    ]);
    expect(refused).toEqual(await post(shared, 'validate', documents));
  });

  it('accept the same value', async () => {
    const documents = { [HERON]: { data: DATA, body: 'Text.' } };
    const accepted = await post(own, 'validate', documents);
    expect(accepted).toMatchObject({ status: 200, json: { valid: true } });
    expect(accepted).toEqual(await post(shared, 'validate', documents));
  });
});
