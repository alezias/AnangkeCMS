// Browser. Signing in with a link, in a real browser: the script reads the token from the address, the forms pass the
// Origin check under the pages' own policies, the cookie holds, and the previewed page on the other host shows a picture
// that is not published yet only to who is signed in. It needs no site: the editor and the preview node are stand-ins.
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { join } from 'node:path';
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Page,
} from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { type AuthStore, openAuthStore } from '../../src/auth/store.ts';
import { startServer } from '../../src/server.ts';
import { fakeAppDeps } from '../helpers/app-deps.ts';
import { makeTestRoot, removeTestRoot } from '../helpers/git.ts';
import { fetchLocal } from '../helpers/local-fetch.ts';
import { closeHard, listenOn, serve } from '../helpers/raw-http.ts';

const PICTURE = `${'a'.repeat(64)}.png`;
// A 1x1 PNG.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch({
    headless: true,
    executablePath:
      process.env.CHROME_PATH ??
      'C:/Program Files/Google/Chrome/Application/chrome.exe',
  });
}, 120_000);
afterAll(() => browser?.close());

let root: string;
let store: AuthStore;
let servers: Server[];
let context: BrowserContext;
let cms: string;
let preview: string;
beforeEach(async () => {
  root = await makeTestRoot();
  store = await openAuthStore(join(root, 'accounts'));
  const probe = createServer();
  const port = await listenOn(probe);
  await closeHard(probe);
  // Two hosts of one site, as an install has them.
  cms = `http://cms.demo.localhost:${port}`;
  preview = `http://preview.demo.localhost:${port}`;
  await mkdir(join(root, 'staging'));
  await writeFile(join(root, 'staging', PICTURE), PNG);
  const node = serve((_req, res) => {
    res.setHeader('content-type', 'text/html');
    res.end(`<img alt="new" src="${cms}/media/staging/${PICTURE}">`);
  });
  const nodePort = await listenOn(node);
  const deps = fakeAppDeps();
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const server = await startServer(
    {
      ...deps,
      cmsOrigin: cms,
      editor: { ...deps.editor, previewOrigin: preview },
      media: {
        stagingDir: join(root, 'staging'),
        mediaFile: join(root, 'media.json'),
        cmsOrigin: cms,
      },
      signIn: { store, log, siteName: 'Example site' },
    },
    port,
    { origin: preview, nodePort },
  );
  servers = [node, server];
  context = await browser.newContext({ locale: 'en-US' });
});
afterEach(async () => {
  await context.close();
  await Promise.all(servers.map(closeHard));
  store.close();
  await removeTestRoot(root);
});

const button = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true });

/** The width of the picture in the previewed page: 0 when it did not load. */
async function pictureWidth(): Promise<number> {
  const page = await context.newPage();
  await page.goto(`${preview}/`);
  const width = await page
    .getByAltText('new')
    .evaluate((image: HTMLImageElement) => image.naturalWidth);
  await page.close();
  return width;
}

describe('signing in with a link', () => {
  it('creates the account, signs in, shows the new picture, signs out', async () => {
    expect(await pictureWidth()).toBe(0);
    const page = await context.newPage();
    await page.goto(`${cms}/setup#${store.createSetupLink()}`);
    await browserExpect(
      page.getByRole('heading', { name: "Create the owner's account" }),
    ).toBeVisible();
    // The token is out of the address, so the history does not keep it.
    expect(page.url()).toBe(`${cms}/setup`);
    await page.getByLabel('Name').fill('María Pérez');
    await page
      .getByLabel('Email of your Google account')
      .fill('maria@example.org');
    await button(page, 'Create account').click();
    await page.waitForURL(`${cms}/`);
    await browserExpect(page).toHaveTitle('Editor');
    expect(store.owners().map(({ name }) => name)).toEqual(['María Pérez']);
    const cookies = await context.cookies(cms);
    const [session] = cookies;
    expect(cookies).toEqual([
      expect.objectContaining({
        name: '__Host-cms_session',
        httpOnly: true,
        secure: true,
        sameSite: 'Lax',
        path: '/',
      }),
    ]);
    expect(await pictureWidth()).toBe(1);

    const status = await page.evaluate(
      async () =>
        (await fetch('/sign-out', { method: 'POST', redirect: 'manual' })).type,
    );
    expect(status).toBe('opaqueredirect');
    await page.goto(`${cms}/`);
    await page.waitForURL(`${cms}/sign-in`);
    await browserExpect(
      page.getByText('You need a link to sign in.'),
    ).toBeVisible();
    // The browser may still show the picture from its own cache, so the server itself is asked, with the old cookie.
    const answer = await fetchLocal(
      `http://127.0.0.1:${new URL(cms).port}/media/staging/${PICTURE}`,
      {
        headers: {
          host: new URL(cms).host,
          cookie: `__Host-cms_session=${session?.value}`,
        },
      },
    );
    expect(answer.status).toBe(401);
  });

  it('signs an owner in with an emergency link at the press, and the link is then used', async () => {
    const owner = store.createUser({
      email: 'maria@example.org',
      name: 'María Pérez',
      role: 'owner',
    });
    const link = `${cms}/sign-in#${store.createEmergencyLink(owner.id)}`;
    const page = await context.newPage();
    await page.goto(link);
    await browserExpect(
      page.getByRole('heading', { name: 'Sign in as María Pérez' }),
    ).toBeVisible();
    await button(page, 'Sign in').click();
    await page.waitForURL(`${cms}/`);
    await page.goto('about:blank');
    await page.goto(link);
    await browserExpect(
      page.getByRole('heading', { name: 'This link no longer works' }),
    ).toBeVisible();
    await page.getByRole('link', { name: 'Sign in' }).click();
    await page.waitForURL(`${cms}/sign-in`);
  });

  it('says that a setup address without a token does not work', async () => {
    const page = await context.newPage();
    await page.goto(`${cms}/setup`);
    await browserExpect(
      page.getByRole('heading', { name: 'This link no longer works' }),
    ).toBeVisible();
  });
});
