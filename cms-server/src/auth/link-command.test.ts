import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeTestRoot, removeTestRoot } from '../../test/helpers/git.ts';
import { parseConfig } from '../config/schema.ts';
import { signInLink } from './link-command.ts';
import { type AuthStore, openAuthStore } from './store.ts';

const ENV = {
  CMS_PUBLIC_URL: 'https://cms.example.com',
  PREVIEW_PUBLIC_URL: 'https://cms-preview.example.com',
  AUTH_MODE: 'link',
};

const roots: string[] = [];
const stores: AuthStore[] = [];
afterEach(async () => {
  for (const store of stores.splice(0)) store.close();
  await Promise.all(roots.splice(0).map((root) => removeTestRoot(root)));
});

/** A data folder with accounts, and the command on it. */
async function rig() {
  const root = await makeTestRoot();
  roots.push(root);
  const folder = join(root, '.cms', 'demo');
  const store = await openAuthStore(folder);
  stores.push(store);
  const deps = {
    loadConfig: vi.fn(async () =>
      parseConfig({
        site: 'demo',
        remote: 'https://example.com/a.git',
        previewSiteConfig: 'site.config.ts',
        origins: {
          cms: ENV.CMS_PUBLIC_URL,
          preview: ENV.PREVIEW_PUBLIC_URL,
        },
      }),
    ),
    checkDataDir: () => 'ok' as const,
  };
  const command = (...argv: string[]) =>
    signInLink(argv, { ...ENV, DATA_DIR: root }, deps);
  const addOwner = (name: string) =>
    store.createUser({
      email: `${name.toLowerCase()}@example.org`,
      name,
      role: 'owner',
    });
  return { root, store, deps, command, addOwner };
}

const tokenIn = (text: string): string => text.split('#')[1] ?? '';

const failure = (work: Promise<string>): Promise<string> =>
  work.then(
    (text) => `printed: ${text}`,
    (error: unknown) => (error as Error).message,
  );

describe('signInLink', () => {
  it('prints a link that signs the only owner in once', async () => {
    const { store, command, addOwner } = await rig();
    const olive = addOwner('Olive');
    const text = await command();
    expect(text).toBe(
      `This link signs Olive in, once, within 15 minutes. Give it to nobody else:\nhttps://cms.example.com/sign-in#${tokenIn(text)}`,
    );
    expect(store.useEmergencyLink(tokenIn(text))).toEqual(olive);
    expect(store.useEmergencyLink(tokenIn(text))).toBeUndefined();
  });

  it('names an owner without a name by their email', async () => {
    const { store, command } = await rig();
    store.createUser({ email: 'new@example.org', name: '', role: 'owner' });
    expect(await command()).toMatch(
      /^This link signs new@example\.org in, once/,
    );
  });

  it('asks for the email when there are several owners, and lists them', async () => {
    const { store, command, addOwner } = await rig();
    addOwner('Olive');
    const ana = addOwner('Ana');
    const list = '\n  ana@example.org\n  olive@example.org';
    expect(await failure(command())).toBe(
      `This site has several owners. Name one with --email:${list}`,
    );
    expect(await failure(command('--email', 'bo@example.org'))).toBe(
      `No owner has that email. The owners are:${list}`,
    );
    const text = await command('--email', ' ANA@example.org');
    expect(store.useEmergencyLink(tokenIn(text))).toEqual(ana);
  });

  it('does not name an editor', async () => {
    const { store, command, addOwner } = await rig();
    addOwner('Olive');
    store.createUser({ email: 'ed@example.org', name: 'Ed', role: 'editor' });
    expect(await failure(command('--email', 'ed@example.org'))).toBe(
      'No owner has that email. The owners are:\n  olive@example.org',
    );
  });

  it('keeps the sessions of the owner, or ends them with --end-sessions', async () => {
    const { store, command, addOwner } = await rig();
    const olive = addOwner('Olive');
    const session = store.createSession(olive.id, 'link');
    await command();
    expect(store.sessionUser(session)).toEqual(olive);
    await command('--end-sessions');
    expect(store.sessionUser(session)).toBeUndefined();
  });

  it('corrects the email with --set-email, also to the same one', async () => {
    const { store, command, addOwner } = await rig();
    addOwner('Olive');
    await command('--set-email', 'New@example.org');
    await command('--set-email', 'new@example.org');
    expect(store.owners().map(({ email }) => email)).toEqual([
      'new@example.org',
    ]);
  });

  it('drops what signed in with the earlier email: the linked accounts and the sessions', async () => {
    const { store, command, addOwner } = await rig();
    const olive = addOwner('Olive');
    const ana = addOwner('Ana');
    store.linkIdentity('https://issuer.example', 'o', olive.id);
    store.linkIdentity('https://issuer.example', 'a', ana.id);
    const [session, other] = [olive, ana].map(({ id }) =>
      store.createSession(id, 'oidc'),
    );
    const text = await command(
      '--email',
      'olive@example.org',
      '--set-email',
      'new@example.org',
    );
    expect(store.sessionUser(session ?? '')).toBeUndefined();
    expect(store.userByIdentity('https://issuer.example', 'o')).toBeUndefined();
    expect(store.sessionUser(other ?? '')).toEqual(ana);
    expect(store.userByIdentity('https://issuer.example', 'a')).toEqual(ana);
    expect(store.useEmergencyLink(tokenIn(text))).toEqual({
      ...olive,
      email: 'new@example.org',
    });
  });

  it('works beside a sign-in provider', async () => {
    const { root, store, deps, addOwner } = await rig();
    const olive = addOwner('Olive');
    const env = {
      ...ENV,
      DATA_DIR: root,
      AUTH_MODE: 'oidc',
      OIDC_CLIENT_ID: 'the-client',
      OIDC_CLIENT_SECRET: 'the-secret',
    };
    const text = await signInLink([], env, deps);
    expect(store.useEmergencyLink(tokenIn(text))).toEqual(olive);
  });

  it('refuses an email that another user has, and changes nothing', async () => {
    const { store, command, addOwner } = await rig();
    addOwner('Olive');
    store.createUser({ email: 'ed@example.org', name: 'Ed', role: 'editor' });
    expect(await failure(command('--set-email', 'ed@example.org'))).toBe(
      'Another user has the email of --set-email',
    );
    expect(store.owners()[0]?.email).toBe('olive@example.org');
  });

  it('says where the first link is while there is no owner', async () => {
    const { command } = await rig();
    expect(await failure(command())).toBe(
      'This site has no owner yet: the log of the server shows the link that creates the account, and a restart shows a new one',
    );
  });

  it('makes no accounts of its own', async () => {
    const { root, deps } = await rig();
    const empty = join(root, 'empty');
    await mkdir(empty);
    expect(
      await failure(signInLink([], { ...ENV, DATA_DIR: empty }, deps)),
    ).toBe(
      `There are no accounts in ${join(empty, '.cms', 'demo')}: start the server first`,
    );
  });

  it.each([
    [
      'outside hosted mode',
      { AUTH_MODE: 'link' },
      'This server has no sign-in: CMS_PUBLIC_URL and PREVIEW_PUBLIC_URL are not set',
    ],
    [
      'without AUTH_MODE',
      { ...ENV, AUTH_MODE: '' },
      'This server has no sign-in: AUTH_MODE is not set',
    ],
    [
      'with a problem in the variables',
      { ...ENV, AUTH_MODE: 'password' },
      'AUTH_MODE must be link or oidc, or not set',
    ],
  ])('refuses %s', async (_name, env, message) => {
    const { root, deps } = await rig();
    expect(
      await failure(signInLink([], { DATA_DIR: root, ...env }, deps)),
    ).toBe(message);
    expect(deps.loadConfig).not.toHaveBeenCalled();
  });

  it('refuses a user who cannot write in the data folder', async () => {
    const { root, deps, addOwner } = await rig();
    addOwner('Olive');
    const closed = { ...deps, checkDataDir: () => 'not-writable' as const };
    expect(
      await failure(signInLink([], { ...ENV, DATA_DIR: root }, closed)),
    ).toBe(`DATA_DIR ${root} is not writable by this user`);
  });

  it.each([
    [['a.ts', 'b.ts'], 'Unknown argument b.ts. Usage: '],
    [['--set-email', 'nobody'], '--set-email needs an email. Usage: '],
    [['--all'], "Unknown option '--all'"],
  ])('refuses %j', async (argv, message) => {
    const { command } = await rig();
    expect(await failure(command(...argv))).toContain(message);
  });
});
