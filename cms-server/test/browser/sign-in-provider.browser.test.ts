// Browser. Signing in with a provider, in a real browser: the button leads to the provider under the page's own policy,
// the cookie of the checks comes back with the provider's redirect from another site, and a refused person gets a page
// with a way back. The provider is a stand-in on loopback, which signs the person in at once.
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
import { createOidcProvider } from '../../src/auth/oidc.ts';
import { type AuthStore, openAuthStore } from '../../src/auth/store.ts';
import { startServer } from '../../src/server.ts';
import { fakeAppDeps } from '../helpers/app-deps.ts';
import { makeTestRoot, removeTestRoot } from '../helpers/git.ts';
import {
  CLIENT_ID,
  CLIENT_SECRET,
  type FakeProvider,
  startOidcProvider,
} from '../helpers/oidc-provider.ts';
import { closeHard, listenOn } from '../helpers/raw-http.ts';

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
let fake: FakeProvider;
let server: Server;
let context: BrowserContext;
let page: Page;
let cms: string;
beforeEach(async () => {
  root = await makeTestRoot();
  store = await openAuthStore(join(root, 'accounts'));
  store.createUser({
    email: 'maria@example.org',
    name: 'María Pérez',
    role: 'owner',
  });
  fake = await startOidcProvider();
  fake.person = {
    sub: 'maria',
    email: 'maria@example.org',
    email_verified: true,
    hd: 'example.org',
  };
  const probe = createServer();
  const port = await listenOn(probe);
  await closeHard(probe);
  // Another site than the provider's `localhost`, as an install is.
  cms = `http://cms.demo.localhost:${port}`;
  const settings = {
    issuer: fake.issuer,
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    allowedDomains: [],
    google: true,
  };
  server = await startServer(
    {
      ...fakeAppDeps(),
      cmsOrigin: cms,
      signIn: {
        store,
        log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
        siteName: 'Example site',
        provider: createOidcProvider({ settings, cmsOrigin: cms }),
      },
    },
    port,
  );
  context = await browser.newContext({ locale: 'en-US' });
  page = await context.newPage();
});
afterEach(async () => {
  await context.close();
  await closeHard(server);
  await fake.close();
  store.close();
  await removeTestRoot(root);
});

const cookieNames = async (): Promise<string[]> =>
  (await context.cookies(cms)).map(({ name }) => name);

describe('signing in with a provider', () => {
  it('shows its button with the picture, and leads through the provider to the editor', async () => {
    const blocked: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') blocked.push(message.text());
    });
    await page.goto(`${cms}/`);
    await page.waitForURL(`${cms}/sign-in`);
    const button = page.getByRole('link', { name: 'Continue with Google' });
    await browserExpect(button).toBeVisible();
    const width = await button
      .locator('img')
      .evaluate((image: HTMLImageElement) => image.naturalWidth);
    expect(width).toBe(200);
    // An install may have no icon for the tab, and that is the browser's own request.
    expect(blocked.filter((text) => /policy/i.test(text))).toEqual([]);
    await button.click();
    await page.waitForURL(`${cms}/`);
    await browserExpect(page).toHaveTitle('Editor');
    expect(await cookieNames()).toEqual(['__Host-cms_session']);
  });

  it('leads from a dead link to the sign-in page by the keyboard, and by a press near the words', async () => {
    const words = page.getByRole('link', { name: 'sign in here' });
    const signInPage = page.getByRole('link', { name: 'Continue with Google' });
    await page.goto(`${cms}/sign-in#${'x'.repeat(43)}`);
    await browserExpect(words).toBeVisible();
    await page.keyboard.press('Tab');
    await browserExpect(words).toBeFocused();
    await page.keyboard.press('Enter');
    await browserExpect(signInPage).toBeVisible();
    await page.goto(`${cms}/setup`);
    const box = await words.boundingBox();
    if (box === null) throw new Error('The link has no box');
    // A finger is not exact: the area to press is higher than the line.
    await page.mouse.click(box.x + box.width / 2, box.y - 9);
    await browserExpect(signInPage).toBeVisible();
  });

  it('links a Google account with another address after a link from the server, in the same browser', async () => {
    fake.person = { ...fake.person, hd: undefined };
    const google = page.getByRole('link', { name: 'Continue with Google' });
    await page.goto(`${cms}/sign-in`);
    await google.click();
    await browserExpect(
      page.getByText('You need a link to sign in the first time.'),
    ).toBeVisible();
    const [owner] = store.owners();
    await page.goto(
      `${cms}/sign-in#${store.createEmergencyLink(owner?.id ?? '')}`,
    );
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL(`${cms}/sign-in`);
    await google.click();
    await page.waitForURL(`${cms}/`);
    await browserExpect(page).toHaveTitle('Editor');
    expect(store.userByIdentity(fake.issuer, 'maria')).toEqual(owner);
  });

  it('tells a person whom nobody added so, and lets them use another account', async () => {
    const maria = fake.person;
    fake.person = {
      ...maria,
      sub: 'ana',
      email: 'ana@example.com',
      hd: 'example.com',
    };
    await page.goto(`${cms}/sign-in`);
    await page.getByRole('link', { name: 'Continue with Google' }).click();
    await browserExpect(
      page.getByText(
        "ana@example.com cannot open this site. Ask the site's owner to add it.",
      ),
    ).toBeVisible();
    expect(await cookieNames()).toEqual([]);
    fake.person = maria;
    await page.getByRole('link', { name: 'Use another account' }).click();
    await page.waitForURL(`${cms}/sign-in`);
    await page.getByRole('link', { name: 'Continue with Google' }).click();
    await page.waitForURL(`${cms}/`);
    await browserExpect(page).toHaveTitle('Editor');
  });
});
