// Publish against a real bare remote and a second clone, the repo harness of
// the other git tests. The preview node is a fake that accepts every value; everything else is real: the repo, the lock, the
// sync, the changeset, the squash and the push.
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  changesAnswerSchema,
  mergeValues,
  type PublishAnswer,
} from 'cms-contract';
import { revisionOf } from 'preview-contract';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestApp, fakeAppDeps } from '../../test/helpers/app-deps.ts';
import {
  bundleFolder,
  FIXTURE_BUNDLE,
  removeBundleFolders,
} from '../../test/helpers/bundle.ts';
import {
  cloneRemote,
  git,
  makeTestRoot,
  removeTestRoot,
} from '../../test/helpers/git.ts';
import { saveRepoIn, silentLog } from '../../test/helpers/repo.ts';
import { AUTHOR } from '../../test/helpers/save-context.ts';
import { type AuthStore, openAuthStore } from '../auth/store.ts';
import { directoryBundleSource } from '../bundle/source.ts';
import { createBundleStore } from '../bundle/store.ts';
import { type Backup, createBackup } from '../git/backup.ts';
import { type ExecFn, realExec } from '../git/exec.ts';
import { openRepo, type Repo } from '../git/ops.ts';
import type {
  Candidate,
  CandidateOutcome,
} from '../preview/bundle-lifecycle.ts';
import { createStatus } from '../preview/status.ts';
import type { PreviewClient } from '../save/context.ts';
import { createDeleteGuard } from '../save/delete-guard.ts';
import { undoChanges } from '../save/undo.ts';
import { createPublish } from './publish.ts';
import { createPublishGate } from './publish-gate.ts';
import { createSync } from './sync.ts';

// Each test makes a remote, a clone and a second clone, and runs a few saves and pushes.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const ANA = 'src/content/authors/ana-torres.json';
const KOFI = 'src/content/authors/kofi-mensah.json';
const LEE = 'src/content/authors/lee.json';

const roots: string[] = [];
const backups: Backup[] = [];
const stores: AuthStore[] = [];
afterEach(async () => {
  for (const store of stores.splice(0)) store.close();
  await Promise.all(backups.splice(0).map((backup) => backup.stop()));
  await removeBundleFolders();
  await Promise.all(roots.splice(0).map((root) => removeTestRoot(root)));
});

interface Rig {
  readonly root: string;
  readonly remote: string;
  readonly repo: Repo;
  readonly siteFolder: string;
  readonly repoDir: string;
  readonly seed: string;
  readonly publish: (author?: {
    readonly name: string;
    readonly email: string;
  }) => Promise<PublishAnswer>;
  readonly put: (body: unknown) => Promise<Response>;
  readonly app: ReturnType<typeof createTestApp>;
  /** One tick of the poll loop's sync. */
  readonly syncNow: () => Promise<unknown>;
  /** Undoes the saved change of Ana. */
  readonly undoAna: () => Promise<Response>;
  /** The id of the editor of `signedInAs`. */
  readonly userId: string | undefined;
  readonly pushes: () => number;
  readonly trigger: ReturnType<typeof vi.fn>;
  readonly status: ReturnType<typeof createStatus>;
  readonly guard: ReturnType<typeof createDeleteGuard>;
  /** Pushes `files` (site-relative) from the second clone, as a developer would, on top of the remote's tip. */
  readonly dev: (
    files: Record<string, string>,
    message: string,
  ) => Promise<string>;
  readonly devClone: string;
  readonly remoteHead: () => Promise<string>;
  readonly remoteText: (path: string) => Promise<string>;
  readonly remoteLog: () => Promise<string[]>;
  /** The rebuilds the saves asked for, in order, and whether each was asked for while its save still held the repo lock. */
  readonly rebuilds: { readonly insideLock: boolean }[];
  /** The candidates the publish built, adopted and discarded, by commit. */
  readonly candidate: {
    readonly built: string[];
    readonly adopted: string[];
    readonly discarded: string[];
  };
}

interface RigOptions {
  /** The build check of the config. The default is `never`: the tests of the path build nothing. */
  readonly buildCheck?: 'always' | 'never' | 'auto';
  /** The answer of a candidate build, by commit. The default builds it into a bundle named after the commit. */
  readonly build?: (commit: string) => CandidateOutcome;
  /** Runs before each push of the CMS reaches git (a developer who pushes just then). */
  readonly beforePush?: (attempt: number, rig: () => Rig) => Promise<void>;
  /** A hook the remote runs on each push. */
  readonly remoteHook?: string;
  /** What the wait for the preview's builds does, with the repo lock released. */
  readonly onWait?: (repo: Repo) => Promise<void>;
  /** The answer of the preview node to a save's validate (valid by default). */
  readonly validate?: PreviewClient['validate'];
  /** Backs the saved work up to the remote, as a hosted install does. */
  readonly backup?: boolean;
  /** The name of an editor: the server has a sign-in, and every request of the app is theirs. */
  readonly signedInAs?: string;
}

async function rigOf(options: RigOptions = {}): Promise<Rig> {
  const root = await makeTestRoot();
  roots.push(root);
  const base = await saveRepoIn(root);
  const { state, config } = base;
  const remote = config.remote;
  if (options.remoteHook !== undefined)
    await writeFile(join(remote, 'hooks', 'pre-receive'), options.remoteHook, {
      mode: 0o755,
    });
  let pushCount = 0;
  let current: Rig | undefined;
  const exec: ExecFn = async (file, args, execOptions) => {
    if (args.includes('push')) {
      pushCount += 1;
      await options.beforePush?.(pushCount, () => current as Rig);
    }
    return realExec(file, args, execOptions);
  };
  const repo = openRepo({
    config,
    cmsDir: join(root, '.cms'),
    state,
    exec,
  });
  const backup = options.backup
    ? createBackup({
        repoDir: state.repoDir,
        site: config.site,
        remote,
        found: { tip: null, keep: null },
        log: silentLog(),
      })
    : undefined;
  if (backup !== undefined) backups.push(backup);
  // The bundle was built on the seed commit, so a developer's push is classified against it: an edit of a document
  // file is content-only, anything else (a new file) is code.
  const seedTip = (await git(remote, ['rev-parse', 'main'])).trim();
  const identity = JSON.parse(
    await readFile(join(FIXTURE_BUNDLE, 'bundle.json'), 'utf8'),
  );
  const source = directoryBundleSource(
    await bundleFolder({
      'bundle.json': JSON.stringify({ ...identity, siteCommit: seedTip }),
    }),
  );
  const bundles = createBundleStore(source);
  const guard = createDeleteGuard();
  const status = createStatus({
    overwrittenSince: async () => new Map(),
    builder: 'on',
    renderMode: () => 'shared',
    renderSpares: () => null,
    node: () => ({
      state: 'ready',
      port: 4401,
      bundleId: null,
      launches: 1,
      failures: 0,
      error: null,
    }),
    changedPaths: () => repo.changedPaths(),
  });
  // Every call of the repo goes through here, which counts the calls whose work is under way: that is the lock held.
  let underLock = 0;
  const counted: Repo = {
    ...repo,
    locked: (holder, work) =>
      repo.locked(holder, async (tx) => {
        underLock += 1;
        try {
          return await work(tx);
        } finally {
          underLock -= 1;
        }
      }),
  };
  const observed = backup?.over(counted) ?? counted;
  backup?.start();
  // A rebuild that a save asks for counts as under way for the publish, as the lifecycle's trigger does (it counts at once).
  const rebuilds: { insideLock: boolean }[] = [];
  const candidate: {
    built: string[];
    adopted: string[];
    discarded: string[];
  } = { built: [], adopted: [], discarded: [] };
  const trigger = vi.fn();
  const gate = createPublishGate({ status });
  const sync = createSync({
    repo: observed,
    bundles,
    guard,
    status,
    trigger,
    gate,
  });
  const media = {
    stagingDir: join(root, 'staging'),
    mediaFile: join(root, 'media.json'),
    cmsOrigin: 'http://cms.localhost:4400',
  };
  const preview: PreviewClient = {
    validate: options.validate ?? (async () => []),
  };
  const publish = createPublish({
    repo: observed,
    bundles,
    siteFolder: state.siteFolder,
    config: {
      ...config,
      publish: { buildCheck: options.buildCheck ?? 'never' },
    },
    preview,
    media,
    guard,
    syncLocked: sync.syncLocked,
    status,
    builds: {
      busy: () => rebuilds.length > 0,
      stopped: () => false,
      waitForIdle: async () => {
        await options.onWait?.(repo);
        return true;
      },
      buildCandidate: async (commit: string) => {
        candidate.built.push(commit);
        return (options.build ?? builtOf)(commit);
      },
      // The node is not swapped here: a test of the bundle is not a test of the push.
      adopt: async (adopted: Candidate) => {
        candidate.adopted.push(adopted.commit);
        return true;
      },
      afterAdopt: async () => undefined,
      discard: async (discarded: Candidate) => {
        candidate.discarded.push(discarded.commit);
      },
    },
    builderOn: true,
    trigger,
    gate,
    log: silentLog(),
  });
  const accounts =
    options.signedInAs === undefined
      ? undefined
      : await openAuthStore(join(root, 'accounts'));
  if (accounts !== undefined) stores.push(accounts);
  const user = accounts?.createUser({
    email: 'private@example.org',
    name: options.signedInAs ?? '',
    role: 'editor',
  });
  const app = createTestApp({
    ...fakeAppDeps(),
    media,
    bundle: bundles,
    workingCopy: state.siteFolder,
    repo: observed,
    publish: { publish },
    signIn: accounts && {
      store: accounts,
      log: silentLog(),
      siteName: 'Test site',
    },
    save: {
      config,
      preview,
      guard,
      gate,
      onRebuild: () => {
        rebuilds.push({ insideLock: underLock > 0 });
      },
    },
  });
  if (accounts !== undefined && user !== undefined) {
    const cookie = `__Host-cms_session=${accounts.createSession(user.id, 'link')}`;
    const request = app.request;
    app.request = (input, init) =>
      request(input, {
        ...init,
        headers: { ...Object.fromEntries(new Headers(init?.headers)), cookie },
      });
  }
  const devClone = await cloneRemote(remote, join(root, 'dev'));
  const seed = (await git(remote, ['rev-parse', 'main'])).trim();
  const built: Rig = {
    root,
    remote,
    repo,
    siteFolder: state.siteFolder,
    repoDir: state.repoDir,
    seed,
    userId: user?.id,
    publish: (author = AUTHOR) => publish(author),
    syncNow: () => sync.syncNow(),
    undoAna: async () =>
      app.request('/api/changes/undo', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          documents: [
            {
              document: 'authors/ana-torres',
              revision: revisionOf(
                await readFile(join(state.siteFolder, ANA), 'utf8'),
              ),
            },
          ],
        }),
      }),
    put: async (body) =>
      app.request('/api/changes', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    app,
    pushes: () => pushCount,
    trigger,
    status,
    guard,
    devClone,
    rebuilds,
    candidate,
    async dev(files, message) {
      await git(devClone, ['fetch', 'origin']);
      await git(devClone, ['reset', '--hard', 'origin/main']);
      for (const [path, text] of Object.entries(files))
        await writeFile(join(devClone, 'site', path), text);
      await git(devClone, ['add', '--all']);
      await git(devClone, ['commit', '--message', message]);
      await git(devClone, ['push', 'origin', 'HEAD:main']);
      return (await git(devClone, ['rev-parse', 'HEAD'])).trim();
    },
    remoteHead: async () => (await git(remote, ['rev-parse', 'main'])).trim(),
    remoteText: (path) => git(remote, ['show', `main:site/${path}`]),
    remoteLog: async () =>
      (await git(remote, ['log', '--format=%s', 'main']))
        .split('\n')
        .filter((line) => line !== ''),
  };
  current = built;
  return built;
}

// A save of one update of the author Ana, with a new name, over the file as the clone has it.
async function saveAna(rig: Rig, name: string): Promise<void> {
  const before = await readFile(join(rig.siteFolder, ANA), 'utf8');
  const res = await rig.put({
    changes: [
      {
        document: 'authors/ana-torres',
        baseRevision: revisionOf(before),
        data: { ...JSON.parse(before), name },
      },
    ],
  });
  expect(res.status).toBe(200);
}

// The text of Ana's file as the developer's clone has it, with a new name (a developer's edit of the same document).
async function anaWithName(
  rig: Rig,
  name: string,
  path = ANA,
): Promise<string> {
  const text = await readFile(join(rig.devClone, 'site', path), 'utf8');
  return `${JSON.stringify({ ...JSON.parse(text), name }, null, 2)}\n`;
}

const nameOf = (text: string): unknown => JSON.parse(text).name;

// The candidate of a build that passes: a bundle named after its commit, as the lifecycle names it.
const builtOf = (commit: string): CandidateOutcome => ({
  kind: 'built',
  candidate: {
    commit,
    bundleId: `bundle-${commit}`,
    dir: `/bundles/bundle-${commit}`,
  },
});

describe('publish against a bare remote', () => {
  it('makes the commit on the remote with the author the publish is given, and the clone identity as committer', async () => {
    const rig = await rigOf();
    await saveAna(rig, 'Ana T.');
    const answer = await rig.publish({
      name: 'Ada Lovelace',
      email: 'ada@example.test',
    });
    expect(answer.status).toBe(200);
    await git(rig.devClone, ['fetch', 'origin']);
    expect(
      (
        await git(rig.devClone, [
          'log',
          '-1',
          '--format=%an <%ae>|%cn <%ce>',
          'origin/main',
        ])
      ).trim(),
    ).toBe('Ada Lovelace <ada@example.test>|AnangkeCMS <cms@localhost>');
  });

  it('makes one commit on the remote for two saves of two documents, and cms/work moves to it', async () => {
    const rig = await rigOf();
    await saveAna(rig, 'Ana T.');
    const lee = await rig.put({
      changes: [
        { document: 'authors/lee', baseRevision: null, data: { name: 'Lee' } },
      ],
    });
    expect(lee.status).toBe(200);
    const answer = await rig.publish();
    const head = await rig.remoteHead();
    expect(answer).toStrictEqual({
      status: 200,
      body: { commit: head, overwritten: [], renamed: [] },
    });
    expect(await rig.remoteLog()).toStrictEqual([
      'cms: publish 2 documents',
      'seed: site',
    ]);
    expect(
      (
        await git(rig.remote, ['rev-list', '--parents', '-n', '1', 'main'])
      ).trim(),
    ).toBe(`${head} ${rig.seed}`);
    expect(nameOf(await rig.remoteText(ANA))).toBe('Ana T.');
    expect(nameOf(await rig.remoteText(LEE))).toBe('Lee');
    // cms/work is the pushed commit, so the changeset is empty, and the CMS asked for the publish build.
    expect((await git(rig.repoDir, ['rev-parse', 'cms/work'])).trim()).toBe(
      head,
    );
    await expect(rig.repo.changedPaths()).resolves.toStrictEqual([]);
    expect(rig.trigger).toHaveBeenCalledWith('publish');
    expect((await rig.status.snapshot()).publish).toStrictEqual({
      state: 'idle',
      error: null,
    });
    expect((await git(rig.repoDir, ['status', '--porcelain'])).trim()).toBe('');
  });

  it('publishes a new document in the file it names, which every check of it is told', async () => {
    const validate = vi.fn<PreviewClient['validate']>(async () => []);
    const rig = await rigOf({ validate });
    const file = 'src/content/authors/night/index.json';
    const saved = await rig.put({
      changes: [
        {
          document: 'authors/night',
          baseRevision: null,
          data: { name: 'Night' },
          file,
        },
      ],
    });
    expect(saved.status).toBe(200);
    expect((await rig.publish()).status).toBe(200);
    expect(nameOf(await rig.remoteText(file))).toBe('Night');
    expect(validate.mock.calls.map(([, , files]) => files)).toStrictEqual([
      { 'authors/night': file },
      { 'authors/night': file },
    ]);
    await expect(rig.repo.changedPaths()).resolves.toStrictEqual([]);
  });

  it('publishes one commit of what is left after an undo and a new save', async () => {
    const rig = await rigOf();
    const published = await readFile(join(rig.siteFolder, ANA), 'utf8');
    await saveAna(rig, 'Ana T.');
    const lee = await rig.put({
      changes: [
        { document: 'authors/lee', baseRevision: null, data: { name: 'Lee' } },
      ],
    });
    expect(lee.status).toBe(200);
    const revision = async (path: string) =>
      revisionOf(await readFile(join(rig.siteFolder, path), 'utf8'));
    const undone = await undoChanges(
      {
        author: AUTHOR,
        bundles: createBundleStore(directoryBundleSource(FIXTURE_BUNDLE)),
        siteFolder: rig.siteFolder,
        config: {
          collections: {},
          media: { folder: 'src/assets/uploads', publicFolder: 'images' },
        },
        log: silentLog(),
        guard: rig.guard,
        gate: { saveStop: () => undefined, clearFailed: () => undefined },
        request: {
          documents: [
            { document: 'authors/ana-torres', revision: await revision(ANA) },
            { document: 'authors/lee', revision: await revision(LEE) },
          ],
        },
      },
      rig.repo,
    );
    expect(undone.status).toBe(200);
    expect(await readFile(join(rig.siteFolder, ANA), 'utf8')).toBe(published);
    await saveAna(rig, 'Ana again');
    const answer = await rig.publish();
    const head = await rig.remoteHead();
    expect(answer).toStrictEqual({
      status: 200,
      body: { commit: head, overwritten: [], renamed: [] },
    });
    expect(
      await git(rig.remote, ['diff', '--name-status', rig.seed, 'main']),
    ).toBe(`M\tsite/${ANA}\n`);
    expect(await rig.remoteLog()).toStrictEqual([
      'cms: publish 1 documents',
      'seed: site',
    ]);
    expect(nameOf(await rig.remoteText(ANA))).toBe('Ana again');
  });

  it('the commit is by the configured author', async () => {
    const rig = await rigOf();
    await saveAna(rig, 'Ana T.');
    await rig.publish();
    expect(
      (
        await git(rig.remote, ['log', '-1', '--format=%an <%ae>', 'main'])
      ).trim(),
    ).toBe('AnangkeCMS <cms@localhost>');
  });

  it('keeps a developer’s change to another document: the publish sits on top of it', async () => {
    const rig = await rigOf();
    await saveAna(rig, 'Ana T.');
    const pushed = await rig.dev(
      { 'src/content/authors/extra.json': '{"name":"Extra"}\n' },
      'dev: add an author',
    );
    const answer = await rig.publish();
    expect(answer).toMatchObject({ status: 200, body: { overwritten: [] } });
    expect(await rig.remoteLog()).toStrictEqual([
      'cms: publish 1 documents',
      'dev: add an author',
      'seed: site',
    ]);
    expect((await git(rig.remote, ['rev-parse', 'main^'])).trim()).toBe(pushed);
    expect(nameOf(await rig.remoteText(ANA))).toBe('Ana T.');
    expect(nameOf(await rig.remoteText('src/content/authors/extra.json'))).toBe(
      'Extra',
    );
  });

  it('answers 200 with commit null, pushes nothing and builds nothing when nothing is saved', async () => {
    const rig = await rigOf();
    const answer = await rig.publish();
    expect(answer).toStrictEqual({
      status: 200,
      body: { commit: null, overwritten: [], renamed: [] },
    });
    expect(await rig.remoteHead()).toBe(rig.seed);
    expect(rig.pushes()).toBe(0);
    expect(rig.trigger).not.toHaveBeenCalledWith('publish');
  });

  it('syncs first when nothing is saved: cms/work follows the developer and nothing is pushed', async () => {
    const rig = await rigOf();
    const pushed = await rig.dev(
      { 'src/content/authors/extra.json': '{"name":"Extra"}\n' },
      'dev: add an author',
    );
    await rig.publish();
    expect(rig.pushes()).toBe(0);
    expect(await rig.remoteHead()).toBe(pushed);
    expect((await git(rig.repoDir, ['rev-parse', 'cms/work'])).trim()).toBe(
      pushed,
    );
  });

  it('counts saves that were put back to the upstream values as empty', async () => {
    const rig = await rigOf();
    const original = JSON.parse(
      await readFile(join(rig.siteFolder, ANA), 'utf8'),
    ).name;
    await saveAna(rig, 'Ana T.');
    await saveAna(rig, original);
    const answer = await rig.publish();
    expect(answer).toStrictEqual({
      status: 200,
      body: { commit: null, overwritten: [], renamed: [] },
    });
    expect(rig.pushes()).toBe(0);
    await expect(rig.repo.changedPaths()).resolves.toStrictEqual([]);
  });

  it('releases the repo lock for the wait: the lock can be taken inside it', async () => {
    let probed = false;
    const rig = await rigOf({
      onWait: async (repo) => {
        // Granted at once only when the publish does not hold the lock.
        await repo.locked('probe', async () => {
          probed = true;
        });
      },
    });
    await saveAna(rig, 'Ana T.');
    expect((await rig.publish()).status).toBe(200);
    expect(probed).toBe(true);
  });
});

describe('publish after the developer changed a saved document', () => {
  it('the CMS version reaches the remote, and the message names the overwritten document and the commit', async () => {
    const rig = await rigOf();
    await saveAna(rig, 'Ana by the CMS');
    const devCommit = await rig.dev(
      { [ANA]: await anaWithName(rig, 'Ana by a developer') },
      'dev: rename Ana',
    );
    const answer = await rig.publish();
    expect(answer).toMatchObject({
      status: 200,
      body: {
        overwritten: [{ key: 'authors/ana-torres', commit: devCommit }],
      },
    });
    expect(nameOf(await rig.remoteText(ANA))).toBe('Ana by the CMS');
    expect(await rig.remoteLog()).toStrictEqual([
      `cms: publish 1 documents (overwrote name of authors/ana-torres from ${devCommit})`,
      'dev: rename Ana',
      'seed: site',
    ]);
  });

  it('the overwrite is recorded when an earlier sync did the re-apply, not only the publish’s own', async () => {
    const rig = await rigOf();
    await saveAna(rig, 'Ana by the CMS');
    const devCommit = await rig.dev(
      { [ANA]: await anaWithName(rig, 'Ana by a developer') },
      'dev: rename Ana',
    );
    // A poll of the sync re-applies first; the publish then finds nothing new to re-apply.
    const sync = createSync({
      repo: rig.repo,
      bundles: createBundleStore(directoryBundleSource(await bundleFolder())),
      guard: rig.guard,
      status: rig.status,
      trigger: () => {},
      gate: createPublishGate({ status: rig.status }),
    });
    await expect(sync.syncNow()).resolves.toMatchObject({ kind: 'synced' });
    const answer = await rig.publish();
    expect(answer).toMatchObject({
      status: 200,
      body: { overwritten: [{ key: 'authors/ana-torres', commit: devCommit }] },
    });
    expect((await rig.remoteLog())[0]).toBe(
      `cms: publish 1 documents (overwrote name of authors/ana-torres from ${devCommit})`,
    );
  });

  it('answers the renamed documents when the developer renamed a saved document’s file', async () => {
    const rig = await rigOf();
    await saveAna(rig, 'Ana by the CMS');
    await git(rig.devClone, ['fetch', 'origin']);
    await git(rig.devClone, ['reset', '--hard', 'origin/main']);
    await git(rig.devClone, [
      'mv',
      join('site', ANA),
      join('site', 'src/content/authors/ana-t.json'),
    ]);
    await git(rig.devClone, ['commit', '--message', 'dev: move Ana']);
    await git(rig.devClone, ['push', 'origin', 'HEAD:main']);
    const answer = await rig.publish();
    expect(answer).toMatchObject({
      status: 200,
      body: {
        renamed: [
          {
            key: 'authors/ana-torres',
            from: ANA,
            to: 'src/content/authors/ana-t.json',
          },
        ],
      },
    });
    // The status is cleared once the publish has gone out.
    expect((await rig.status.snapshot()).renamed).toStrictEqual([]);
  });
});

describe('publish after both sides changed other fields of a document', () => {
  // The developer's edit of Ana, over what their clone has.
  async function devEdit(rig: Rig, fields: object): Promise<string> {
    const text = await readFile(join(rig.devClone, 'site', ANA), 'utf8');
    return rig.dev(
      {
        [ANA]: `${JSON.stringify({ ...JSON.parse(text), ...fields }, null, 2)}\n`,
      },
      'dev: edit Ana',
    );
  }

  it('publishes both changes, and no trailer reaches the published commit', async () => {
    const rig = await rigOf();
    await saveAna(rig, 'Ana by the CMS');
    await devEdit(rig, { role: 'Guide' });
    expect(await rig.publish()).toMatchObject({
      status: 200,
      body: { overwritten: [] },
    });
    expect(JSON.parse(await rig.remoteText(ANA))).toMatchObject({
      name: 'Ana by the CMS',
      role: 'Guide',
    });
    await saveAna(rig, 'Ana again');
    await devEdit(rig, { name: 'Ana by a developer' });
    await rig.publish();
    expect(await git(rig.remote, ['log', '--format=%B', 'main'])).not.toContain(
      'CMS-',
    );
  });

  it('does not publish a joined value that the schema refuses, though each side was valid, and says why', async () => {
    const error = {
      key: 'authors/ana-torres',
      path: ['role'],
      message: 'A guide has a short name',
    };
    const refuses = (value: unknown): boolean => {
      const { name, role } = value as { name: string; role: string };
      return name === 'Ana by the CMS' && role === 'Guide';
    };
    const rig = await rigOf({
      validate: async (documents) =>
        Object.values(documents).some(refuses) ? [error] : [],
    });
    await saveAna(rig, 'Ana by the CMS');
    const devCommit = await devEdit(rig, { role: 'Guide' });
    expect(await rig.publish()).toStrictEqual({
      status: 422,
      body: { error: 'invalid', errors: [error] },
    });
    expect(rig.pushes()).toBe(0);
    expect(await rig.remoteHead()).toBe(devCommit);
    // The save stays, so the person can correct it and publish again.
    await saveAna(rig, 'Ana');
    expect((await rig.publish()).status).toBe(200);
  });

  it('answers an editor that was open on the document 409 with the joined value, which its unsaved changes join', async () => {
    const rig = await rigOf();
    await saveAna(rig, 'Ana by the CMS');
    const opened = await readFile(join(rig.siteFolder, ANA), 'utf8');
    const started = JSON.parse(opened);
    const draft = { ...started, bio: 'Unsaved' };
    await devEdit(rig, { role: 'Guide' });
    const sync = createSync({
      repo: rig.repo,
      bundles: createBundleStore(directoryBundleSource(await bundleFolder())),
      guard: rig.guard,
      status: rig.status,
      trigger: () => {},
      gate: createPublishGate({ status: rig.status }),
    });
    await expect(sync.syncNow()).resolves.toMatchObject({ kind: 'synced' });
    const put = (baseRevision: string, data: unknown) =>
      rig.put({
        changes: [{ document: 'authors/ana-torres', baseRevision, data }],
      });
    const refused = await put(revisionOf(opened), draft);
    expect(refused.status).toBe(409);
    const revision = revisionOf(
      await readFile(join(rig.siteFolder, ANA), 'utf8'),
    );
    const saved = { ...started, role: 'Guide' };
    expect(await refused.json()).toStrictEqual({
      error: 'conflict',
      documents: [{ key: 'authors/ana-torres', revision, value: saved }],
    });
    const joined = mergeValues(started, draft, saved);
    expect(joined.asked).toStrictEqual([]);
    expect((await put(revision, joined.value)).status).toBe(200);
    expect(
      JSON.parse(await readFile(join(rig.siteFolder, ANA), 'utf8')),
    ).toStrictEqual({ ...saved, bio: 'Unsaved' });
  });
});

// A person's answer for a field both sides changed: GET /api/changes names it with both values, and
// POST /api/changes/settle records which one stays.
describe('answering an open field', () => {
  const KEY = 'authors/ana-torres';

  const post = async (
    rig: Rig,
    body: unknown,
    headers: Record<string, string> = {},
  ): Promise<Response> =>
    rig.app.request('/api/changes/settle', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });

  const changeOf = async (rig: Rig, key = KEY) => {
    const res = await rig.app.request('/api/changes');
    const { documents } = changesAnswerSchema.parse(await res.json());
    return documents.find((document) => document.key === key);
  };

  // The request a client would send from what the changes answer shows now.
  const answerFrom = async (
    rig: Rig,
    keep: 'saved' | 'other',
    paths: (string | number)[][],
    key = KEY,
  ) => {
    const shown = await changeOf(rig, key);
    return {
      document: key,
      revision: shown?.revision,
      baseRevision: shown?.baseRevision,
      keep,
      paths,
    };
  };

  const workHead = async (rig: Rig): Promise<string> =>
    (await git(rig.repoDir, ['rev-parse', 'cms/work'])).trim();

  const anaNow = async (rig: Rig): Promise<string> =>
    readFile(join(rig.siteFolder, ANA), 'utf8');

  async function devFields(rig: Rig, fields: object): Promise<void> {
    await rig.dev(
      {
        [ANA]: `${JSON.stringify({ ...JSON.parse(await rig.remoteText(ANA)), ...fields }, null, 2)}\n`,
      },
      'dev: edit Ana',
    );
    await rig.syncNow();
  }

  // Both sides changed the name and the role, and the sync joined them.
  async function twoOpen(options: RigOptions = {}): Promise<Rig> {
    const rig = await rigOf(options);
    const before = JSON.parse(await anaNow(rig));
    const res = await rig.put({
      changes: [
        {
          document: KEY,
          baseRevision: revisionOf(await anaNow(rig)),
          data: { ...before, name: 'Saved name', role: 'Saved role' },
        },
      ],
    });
    expect(res.status).toBe(200);
    await devFields(rig, { name: 'Other name', role: 'Other role' });
    return rig;
  }

  it('names each open field with its saved and its other value', async () => {
    const rig = await twoOpen();
    expect(await changeOf(rig)).toMatchObject({
      overwritten: expect.any(String),
      open: [
        { path: ['name'], saved: 'Saved name', other: 'Other name' },
        { path: ['role'], saved: 'Saved role', other: 'Other role' },
      ],
    });
  });

  it('keeping the saved value is one commit that changes no file, and the field is named no more', async () => {
    const rig = await twoOpen();
    const before = await workHead(rig);
    const text = await anaNow(rig);
    const first = await post(rig, await answerFrom(rig, 'saved', [['name']]));
    expect(first.status).toBe(200);
    expect(await first.json()).toStrictEqual({
      revisions: { [KEY]: revisionOf(text) },
      warnings: [],
      rebuild: false,
    });
    expect((await git(rig.repoDir, ['rev-parse', 'cms/work^'])).trim()).toBe(
      before,
    );
    expect(await anaNow(rig)).toBe(text);
    expect((await changeOf(rig))?.open).toStrictEqual([
      { path: ['role'], saved: 'Saved role', other: 'Other role' },
    ]);
    // A later push to another field of the document, and the sync after it, keep the answer.
    await devFields(rig, { bio: 'Other bio' });
    expect((await changeOf(rig))?.open).toStrictEqual([
      { path: ['role'], saved: 'Saved role', other: 'Other role' },
    ]);
    await post(rig, await answerFrom(rig, 'saved', [['role']]));
    const answered = await changeOf(rig);
    expect(answered?.open).toBeUndefined();
    expect(answered?.overwritten).toBeUndefined();
    await expect(rig.repo.overwrittenSince()).resolves.toStrictEqual(new Map());
    expect(await rig.publish()).toMatchObject({
      status: 200,
      body: { overwritten: [] },
    });
    expect(await git(rig.remote, ['log', '-1', '--format=%B', 'main'])).toBe(
      'cms: publish 1 documents\n\n',
    );
    expect(JSON.parse(await rig.remoteText(ANA))).toMatchObject({
      name: 'Saved name',
      role: 'Saved role',
    });
  });

  it('taking the other value writes it, and the publish names only the field left unanswered', async () => {
    const rig = await twoOpen();
    const before = await workHead(rig);
    const res = await post(rig, await answerFrom(rig, 'other', [['name']]));
    expect(res.status).toBe(200);
    expect(await res.json()).toStrictEqual({
      revisions: { [KEY]: revisionOf(await anaNow(rig)) },
      warnings: [],
      rebuild: false,
    });
    expect((await git(rig.repoDir, ['rev-parse', 'cms/work^'])).trim()).toBe(
      before,
    );
    expect(JSON.parse(await anaNow(rig))).toMatchObject({
      name: 'Other name',
      role: 'Saved role',
    });
    expect((await changeOf(rig))?.open).toStrictEqual([
      { path: ['role'], saved: 'Saved role', other: 'Other role' },
    ]);
    // Publish is not held by the open field: the saved value replaces the other one.
    expect((await rig.publish()).status).toBe(200);
    expect(
      await git(rig.remote, ['log', '-1', '--format=%s', 'main']),
    ).toContain('(overwrote role of authors/ana-torres from ');
    expect(JSON.parse(await rig.remoteText(ANA))).toMatchObject({
      name: 'Other name',
      role: 'Saved role',
    });
  });

  it('taking every other value leaves nothing to publish and nothing named', async () => {
    const rig = await twoOpen();
    await post(rig, await answerFrom(rig, 'other', [['name'], ['role']]));
    await expect(rig.repo.overwrittenSince()).resolves.toStrictEqual(new Map());
    expect(await anaNow(rig)).toBe(await rig.remoteText(ANA));
    expect(await rig.publish()).toMatchObject({
      status: 200,
      body: { commit: null },
    });
  });

  it('signs each commit of a signed-in user with their name and no address of theirs', async () => {
    const rig = await twoOpen({
      signedInAs: 'Eve\nauthor Mallory <mallory@example.org> 1 +0000',
    });
    const head = async (folder: string, ref: string) =>
      (
        await git(folder, ['log', '-1', '--format=%s|%an <%ae>|%cn <%ce>', ref])
      ).trim();
    const people = `Eve author Mallory mallory@example.org 1 +0000 <${rig.userId}@users.noreply.cms.localhost>|AnangkeCMS <cms@localhost>`;
    // The sync has made one commit of the save and the other side's push: nobody asked for that one.
    expect(await head(rig.repoDir, 'cms/work')).toMatch(
      /\|AnangkeCMS <cms@localhost>\|AnangkeCMS <cms@localhost>$/,
    );
    await post(rig, await answerFrom(rig, 'saved', [['name']]));
    expect(await head(rig.repoDir, 'cms/work')).toBe(
      `CMS settle: 1 document(s)|${people}`,
    );
    expect((await rig.undoAna()).status).toBe(200);
    expect(await head(rig.repoDir, 'cms/work')).toBe(
      `CMS undo: 1 document(s)|${people}`,
    );
    await saveAna(rig, 'Ana T.');
    expect(await head(rig.repoDir, 'cms/work')).toBe(
      `CMS save: 1 document(s)|${people}`,
    );
    const published = await rig.app.request('/api/publish', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    expect(published.status).toBe(200);
    expect(await head(rig.remote, 'main')).toBe(
      `cms: publish 1 documents|${people}`,
    );
    expect(await git(rig.remote, ['log', '--format=raw', 'main'])).not.toMatch(
      /private@|<mallory/,
    );
  });

  it('signs the commit of a user without a name as the CMS, with no email of theirs', async () => {
    const rig = await rigOf({ signedInAs: '' });
    await saveAna(rig, 'Ana T.');
    expect(
      (
        await git(rig.repoDir, ['log', '-1', '--format=%an <%ae>', 'cms/work'])
      ).trim(),
    ).toBe(`AnangkeCMS <${rig.userId}@users.noreply.cms.localhost>`);
  });

  it('gives an empty list once a save has put every open field back', async () => {
    const rig = await twoOpen();
    const before = JSON.parse(await anaNow(rig));
    await rig.put({
      changes: [
        {
          document: KEY,
          baseRevision: revisionOf(await anaNow(rig)),
          // One more field, so that the document still differs from upstream's.
          data: {
            ...before,
            name: 'Other name',
            role: 'Other role',
            bio: 'Saved bio',
          },
        },
      ],
    });
    expect((await changeOf(rig))?.open).toStrictEqual([]);
    // The refusal of a late answer says the same as the changes.
    const res = await post(rig, await answerFrom(rig, 'saved', [['name']]));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ documents: [{ open: [] }] });
  });

  it('takes one field of a list item and leaves its neighbours', async () => {
    const rig = await rigOf();
    const first = { label: 'First', url: '/first' };
    const second = (label: string) => ({ label, url: '/second' });
    await devFields(rig, { links: [first, second('Second')] });
    const before = JSON.parse(await anaNow(rig));
    await rig.put({
      changes: [
        {
          document: KEY,
          baseRevision: revisionOf(await anaNow(rig)),
          data: { ...before, links: [first, second('Saved second')] },
        },
      ],
    });
    await devFields(rig, { links: [first, second('Other second')] });
    // A list item is one field: both sides changed the second one.
    const path = ['links', 1];
    expect((await changeOf(rig))?.open).toStrictEqual([
      { path, saved: second('Saved second'), other: second('Other second') },
    ]);
    const res = await post(rig, await answerFrom(rig, 'other', [path]));
    expect(res.status).toBe(200);
    expect(JSON.parse(await anaNow(rig)).links).toStrictEqual([
      first,
      second('Other second'),
    ]);
  });

  it('records each answer in its commit, with the fields still open or the cancelled mark', async () => {
    const rig = await twoOpen();
    const lastMessage = async () =>
      (await git(rig.repoDir, ['log', '-1', '--format=%B', 'cms/work'])).trim();
    await post(rig, await answerFrom(rig, 'saved', [['name']]));
    await expect(lastMessage()).resolves.toBe(
      `CMS settle: 1 document(s)\n\nkept saved ${KEY}\n\nCMS-Asked: {"key":"${KEY}","fields":[["role"]]}`,
    );
    await post(rig, await answerFrom(rig, 'other', [['role']]));
    const message = await lastMessage();
    expect(message).toContain(
      `CMS settle: 1 document(s)\n\ntook other ${KEY}\n\n`,
    );
    expect(message).not.toContain('CMS-Asked');
  });

  it('answers only the key for a document that has no saved change', async () => {
    const rig = await twoOpen();
    const res = await post(rig, {
      document: 'authors/nobody',
      revision: 'none',
      baseRevision: 'none',
      keep: 'saved',
      paths: [['name']],
    });
    expect(res.status).toBe(409);
    expect(await res.json()).toStrictEqual({
      error: 'conflict',
      documents: [{ key: 'authors/nobody', revision: null }],
    });
  });

  it('answers save-failed when the answer cannot be committed, and keeps the question', async () => {
    const rig = await twoOpen();
    const answer = await answerFrom(rig, 'saved', [['name']]);
    await writeFile(join(rig.repoDir, '.git', 'index.lock'), '');
    const res = await post(rig, answer);
    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toMatchObject({
      error: 'save-failed',
      message: expect.stringMatching(/^Nothing was saved: ./),
    });
    await rm(join(rig.repoDir, '.git', 'index.lock'));
    expect((await changeOf(rig))?.open).toHaveLength(2);
  });

  it('takes a field the other side removed by removing it', async () => {
    const rig = await rigOf();
    const before = JSON.parse(await anaNow(rig));
    await rig.put({
      changes: [
        {
          document: KEY,
          baseRevision: revisionOf(await anaNow(rig)),
          data: { ...before, bio: 'Saved bio' },
        },
      ],
    });
    await devFields(rig, { bio: undefined });
    expect((await changeOf(rig))?.open).toStrictEqual([
      { path: ['bio'], saved: 'Saved bio' },
    ]);
    const res = await post(rig, await answerFrom(rig, 'other', [['bio']]));
    expect(res.status).toBe(200);
    expect(await anaNow(rig)).toBe(await rig.remoteText(ANA));
  });

  it('refuses a value the schema refuses with the errors of a save, and changes nothing', async () => {
    const error = { key: KEY, path: ['name'], message: 'Too long' };
    const rig = await twoOpen({
      validate: async (documents) =>
        Object.values(documents).some(
          (value) => (value as { name: string }).name === 'Other name',
        )
          ? [error]
          : [],
    });
    const before = await workHead(rig);
    const text = await anaNow(rig);
    const res = await post(rig, await answerFrom(rig, 'other', [['name']]));
    expect(res.status).toBe(422);
    expect(await res.json()).toStrictEqual({
      error: 'invalid',
      errors: [error],
    });
    expect(await workHead(rig)).toBe(before);
    expect(await anaNow(rig)).toBe(text);
    expect((await changeOf(rig))?.open).toHaveLength(2);
  });

  it('refuses an answer to values a later sync replaced, with the ones there are now', async () => {
    const rig = await twoOpen();
    const stale = await answerFrom(rig, 'other', [['name']]);
    // Only the other side of an open field changes: the saved file stays byte for byte.
    await devFields(rig, { name: 'Newer name' });
    const before = await workHead(rig);
    const res = await post(rig, stale);
    expect(res.status).toBe(409);
    const shown = await changeOf(rig);
    expect(shown?.revision).toBe(stale.revision);
    expect(await res.json()).toStrictEqual({
      error: 'conflict',
      documents: [
        {
          key: KEY,
          revision: shown?.revision,
          value: shown?.value,
          baseRevision: shown?.baseRevision,
          open: shown?.open,
        },
      ],
    });
    expect(shown?.open?.[0]).toMatchObject({ other: 'Newer name' });
    expect(await workHead(rig)).toBe(before);
  });

  it('refuses an answer after a save of the document, and one for a path that is not open', async () => {
    const rig = await twoOpen();
    const stale = await answerFrom(rig, 'saved', [['name']]);
    await saveAna(rig, 'Typed since');
    const before = await workHead(rig);
    expect((await post(rig, stale)).status).toBe(409);
    for (const path of [['bio'], ['__proto__', 'x'], []]) {
      const res = await post(rig, await answerFrom(rig, 'other', [path]));
      expect(res.status).toBe(409);
    }
    expect(await workHead(rig)).toBe(before);
  });

  it('asks nothing about a document one side deleted', async () => {
    const rig = await rigOf();
    await saveAna(rig, 'Saved name');
    await git(rig.devClone, ['rm', `site/${ANA}`]);
    await git(rig.devClone, ['commit', '--message', 'dev: delete Ana']);
    await git(rig.devClone, ['push', 'origin', 'HEAD:main']);
    await rig.syncNow();
    const shown = await changeOf(rig);
    expect(shown?.overwritten).toEqual(expect.any(String));
    expect(shown?.open).toBeUndefined();
  });

  it('takes the other values of a Markdown file and of file() entries, a date among them', async () => {
    const rig = await rigOf();
    const BLOG = 'src/content/blog/blog-1.md';
    const STATS = 'src/content/stats.yaml';
    const QUOTES = 'src/content/testimonials.json';
    const read = (path: string) => readFile(join(rig.siteFolder, path), 'utf8');
    const get = async (key: string) =>
      (await (await rig.app.request(`/api/documents?key=${key}`)).json()) as {
        value: Record<string, unknown>;
        revision: string;
      };
    const blog = await get('blog/blog-1');
    const stat = await get('stats/sites');
    const quote = await get('testimonials/t-marco');
    const put = await rig.put({
      changes: [
        {
          document: 'blog/blog-1',
          baseRevision: blog.revision,
          data: {
            data: { ...(blog.value.data as object), title: 'Saved title' },
            body: 'Saved body.\n',
          },
        },
        {
          document: 'stats/sites',
          baseRevision: stat.revision,
          data: { ...stat.value, updated: '2026-09-20T00:00:00.000Z' },
        },
        {
          document: 'testimonials/t-marco',
          baseRevision: quote.revision,
          data: { ...quote.value, quote: 'Saved quote' },
        },
      ],
    });
    expect(put.status).toBe(200);
    const blogText = await rig.remoteText(BLOG);
    await rig.dev(
      {
        [BLOG]: `${blogText
          .split('---\n')
          .slice(0, 2)
          .join('---\n')
          .replace(/^title: .*$/m, 'title: "Other title"')}---\nOther body.\n`,
        [STATS]: (await rig.remoteText(STATS)).replace(
          '2026-09-01',
          '2026-09-05',
        ),
        [QUOTES]: (await rig.remoteText(QUOTES)).replace(
          'Fast pages, clean markup and a support team that actually answers.',
          'Other quote',
        ),
      },
      'dev: edit',
    );
    await rig.syncNow();
    for (const [key, paths] of [
      ['blog/blog-1', [['data', 'title'], ['body']]],
      ['stats/sites', [['updated']]],
      ['testimonials/t-marco', [['quote']]],
    ] as const) {
      const res = await post(
        rig,
        await answerFrom(
          rig,
          'other',
          paths.map((path) => [...path]),
          key,
        ),
      );
      expect(res.status).toBe(200);
    }
    for (const path of [BLOG, STATS, QUOTES])
      expect(await read(path)).toBe(await rig.remoteText(path));
    await expect(rig.repo.overwrittenSince()).resolves.toStrictEqual(new Map());
  });

  it('refuses another origin, a body that is not JSON, a bad shape and an answer while a publish runs', async () => {
    let during: Response | undefined;
    let answer: unknown;
    const rig = await twoOpen({
      onWait: async () => {
        during = await post(rig, answer);
      },
    });
    answer = await answerFrom(rig, 'saved', [['name']]);
    const foreign = await post(rig, answer, {
      origin: 'https://elsewhere.example.test',
    });
    expect(foreign.status).toBe(403);
    const plain = await post(rig, answer, { 'content-type': 'text/plain' });
    expect(plain.status).toBe(404);
    const empty = await post(rig, { ...(answer as object), paths: [] });
    expect(empty.status).toBe(400);
    expect((await rig.publish()).status).toBe(200);
    expect(during?.status).toBe(409);
    await expect(during?.json()).resolves.toMatchObject({
      error: 'publish-in-progress',
    });
  });
});

describe('publish when the remote moves during the push', () => {
  it('a push race whose retry brings a content-only change ends in a retry that succeeds, with the developer’s commit under the publish and nothing lost', async () => {
    let devCommit = '';
    const rig = await rigOf({
      beforePush: async (attempt, get) => {
        if (attempt === 1)
          devCommit = await get().dev(
            { [KOFI]: await anaWithName(get(), 'Kofi by a developer', KOFI) },
            'dev: edit Kofi',
          );
      },
    });
    await saveAna(rig, 'Ana T.');
    const answer = await rig.publish();
    expect(answer).toMatchObject({ status: 200 });
    expect(rig.pushes()).toBe(2);
    expect(await rig.remoteLog()).toStrictEqual([
      'cms: publish 1 documents',
      'dev: edit Kofi',
      'seed: site',
    ]);
    expect((await git(rig.remote, ['rev-parse', 'main^'])).trim()).toBe(
      devCommit,
    );
    expect(nameOf(await rig.remoteText(ANA))).toBe('Ana T.');
    expect(nameOf(await rig.remoteText(KOFI))).toBe('Kofi by a developer');
    await expect(rig.repo.changedPaths()).resolves.toStrictEqual([]);
  });

  it('a push race whose retry brings a code change answers 503 build-in-progress: no second push, the saves stay saved, and the status is idle', async () => {
    let devCommit = '';
    const rig = await rigOf({
      beforePush: async (attempt, get) => {
        if (attempt === 1)
          devCommit = await get().dev(
            { 'src/content/authors/extra.json': '{"name":"Extra"}\n' },
            'dev: add an author',
          );
      },
    });
    await saveAna(rig, 'Ana T.');
    const answer = await rig.publish();
    expect(answer).toMatchObject({
      status: 503,
      body: { error: 'build-in-progress' },
    });
    expect(rig.pushes()).toBe(1);
    // The remote is the developer's, and the sync of the retry asked for the rebuild of the new code.
    expect(await rig.remoteHead()).toBe(devCommit);
    expect(rig.trigger).toHaveBeenCalledWith('sync-code', devCommit);
    expect(rig.trigger).not.toHaveBeenCalledWith('publish');
    // Nothing is lost: the save is still on cms/work, re-applied on the developer's commit.
    await expect(rig.repo.changedPaths()).resolves.toStrictEqual([
      { path: ANA, status: 'modified' },
    ]);
    expect(nameOf(await readFile(join(rig.siteFolder, ANA), 'utf8'))).toBe(
      'Ana T.',
    );
    expect((await rig.status.snapshot()).publish).toStrictEqual({
      state: 'idle',
      error: null,
    });
  });

  it('a race on the very document that was saved names the overwrite in the retried commit', async () => {
    let devCommit = '';
    const rig = await rigOf({
      beforePush: async (attempt, get) => {
        if (attempt === 1)
          devCommit = await get().dev(
            { [ANA]: await anaWithName(get(), 'Ana by a developer') },
            'dev: rename Ana',
          );
      },
    });
    await saveAna(rig, 'Ana by the CMS');
    const answer = await rig.publish();
    expect(answer).toMatchObject({
      status: 200,
      body: { overwritten: [{ key: 'authors/ana-torres', commit: devCommit }] },
    });
    expect(nameOf(await rig.remoteText(ANA))).toBe('Ana by the CMS');
    expect((await rig.remoteLog())[0]).toBe(
      `cms: publish 1 documents (overwrote name of authors/ana-torres from ${devCommit})`,
    );
  });

  it('a permanent race ends in 502 after 4 pushes, the developer’s commit stays on the remote, and every save is still saved', async () => {
    let last = '';
    const rig = await rigOf({
      beforePush: async (attempt, get) => {
        last = await get().dev(
          { [KOFI]: await anaWithName(get(), `Kofi ${attempt}`, KOFI) },
          `dev: push ${attempt}`,
        );
      },
    });
    await saveAna(rig, 'Ana T.');
    const answer = await rig.publish();
    expect(answer).toMatchObject({
      status: 502,
      body: { error: 'push-rejected' },
    });
    expect(rig.pushes()).toBe(4);
    expect(await rig.remoteHead()).toBe(last);
    expect(nameOf(await rig.remoteText(ANA))).not.toBe('Ana T.');
    // Nothing is lost: the save is still on cms/work, re-applied on the latest tip, and in the working copy.
    await expect(rig.repo.changedPaths()).resolves.toStrictEqual([
      { path: ANA, status: 'modified' },
    ]);
    expect(nameOf(await readFile(join(rig.siteFolder, ANA), 'utf8'))).toBe(
      'Ana T.',
    );
    expect(rig.trigger).not.toHaveBeenCalledWith('publish');
    const snapshot = await rig.status.snapshot();
    expect(snapshot.publish.state).toBe('failed');
    expect(snapshot.publish.error).toContain('4 pushes');
  });

  it('can be published again once the race is over', async () => {
    const rig = await rigOf({
      beforePush: async (attempt, get) => {
        if (attempt <= 4)
          await get().dev(
            { [KOFI]: await anaWithName(get(), `Kofi ${attempt}`, KOFI) },
            `dev: push ${attempt}`,
          );
      },
    });
    await saveAna(rig, 'Ana T.');
    expect((await rig.publish()).status).toBe(502);
    const second = await rig.publish();
    expect(second).toMatchObject({ status: 200 });
    expect(nameOf(await rig.remoteText(ANA))).toBe('Ana T.');
    expect((await rig.status.snapshot()).publish).toStrictEqual({
      state: 'idle',
      error: null,
    });
  });
});

describe('publish queued behind a save that asks for a rebuild', () => {
  const CONFIG = 'src/config/config.json';

  // A promise the test settles by hand.
  function deferred(): { promise: Promise<void>; resolve: () => void } {
    let resolve: () => void = () => {};
    const promise = new Promise<void>((done) => {
      resolve = done;
    });
    return { promise, resolve };
  }

  it('refuses a save that arrives while the publish waits for a build: 409 publish-in-progress, nothing written, no rebuild', async () => {
    const reachedWait = deferred();
    const releaseWait = deferred();
    const rig = await rigOf({
      onWait: async () => {
        reachedWait.resolve();
        await releaseWait.promise;
      },
    });
    await saveAna(rig, 'Ana T.');
    const publishing = rig.publish();
    // The publish has synced, released the lock, and waits for the builds: the gate is closed.
    await reachedWait.promise;
    const before = await readFile(join(rig.siteFolder, CONFIG), 'utf8');
    const config = JSON.parse(before);
    const saving = await rig.put({
      changes: [
        {
          document: 'data:src/config/config.json',
          baseRevision: revisionOf(before),
          data: {
            ...config,
            site: { ...config.site, base_url: 'https://elsewhere.example' },
          },
        },
      ],
    });
    expect(saving.status).toBe(409);
    expect(await saving.json()).toStrictEqual({
      error: 'publish-in-progress',
      message:
        'A publish is running, so nothing was saved or published by this request. Try again once it is done.',
    });
    releaseWait.resolve();
    const answer = await publishing;
    expect(answer.status).toBe(200);
    // The refused save wrote nothing and asked for no rebuild; the publish pushed the save made before it.
    expect(rig.pushes()).toBe(1);
    expect(rig.rebuilds).toStrictEqual([]);
    expect(await readFile(join(rig.siteFolder, CONFIG), 'utf8')).toBe(before);
    expect((await rig.status.snapshot()).publish).toStrictEqual({
      state: 'idle',
      error: null,
    });
  });

  it('a save that changes no build-time field asks for no rebuild', async () => {
    const rig = await rigOf();
    await saveAna(rig, 'Ana T.');
    expect(rig.rebuilds).toStrictEqual([]);
  });
});

describe('publish when the remote refuses for another reason', () => {
  it('a hook that declines is an immediate 502 with one push, and the saves stay saved', async () => {
    const rig = await rigOf({
      remoteHook: '#!/bin/sh\necho "no thanks" >&2\nexit 1\n',
    });
    await saveAna(rig, 'Ana T.');
    const answer = await rig.publish();
    expect(answer).toMatchObject({
      status: 502,
      body: { error: 'push-failed' },
    });
    expect(JSON.stringify(answer)).toContain('no thanks');
    expect(rig.pushes()).toBe(1);
    expect(await rig.remoteHead()).toBe(rig.seed);
    await expect(rig.repo.changedPaths()).resolves.toStrictEqual([
      { path: ANA, status: 'modified' },
    ]);
    expect((await rig.status.snapshot()).publish.state).toBe('failed');
  });
});

describe('publish with a candidate build against a bare remote', () => {
  it('a candidate that builds is pushed, adopted, and cms/work moves to the pushed commit', async () => {
    const rig = await rigOf({ buildCheck: 'always' });
    await saveAna(rig, 'Ana T.');
    const answer = await rig.publish();
    const head = await rig.remoteHead();
    expect(answer).toStrictEqual({
      status: 200,
      body: { commit: head, overwritten: [], renamed: [] },
    });
    expect(rig.candidate.built).toStrictEqual([head]);
    expect(rig.candidate.adopted).toStrictEqual([head]);
    expect(rig.candidate.discarded).toStrictEqual([]);
    expect(rig.trigger).not.toHaveBeenCalled();
    expect(nameOf(await rig.remoteText(ANA))).toBe('Ana T.');
    expect((await git(rig.repoDir, ['rev-parse', 'cms/work'])).trim()).toBe(
      head,
    );
    expect((await rig.status.snapshot()).publish).toStrictEqual({
      state: 'idle',
      error: null,
    });
  });

  it('a failed build answers 424 with its first error, pushes nothing, and leaves the saves on cms/work', async () => {
    const rig = await rigOf({
      buildCheck: 'always',
      build: () => ({
        kind: 'failed',
        error: 'src/pages/a.astro: boom',
        page: null,
      }),
    });
    await saveAna(rig, 'Ana T.');
    const saved = (await git(rig.repoDir, ['rev-parse', 'cms/work'])).trim();
    const message = 'The candidate did not build, so nothing was published.';
    expect(await rig.publish()).toStrictEqual({
      status: 424,
      body: {
        error: 'build-failed',
        message,
        firstError: 'src/pages/a.astro: boom',
      },
    });
    expect(rig.pushes()).toBe(0);
    expect(await rig.remoteHead()).toBe(rig.seed);
    expect((await git(rig.repoDir, ['rev-parse', 'cms/work'])).trim()).toBe(
      saved,
    );
    await expect(rig.repo.changedPaths()).resolves.toStrictEqual([
      { path: ANA, status: 'modified' },
    ]);
    expect(rig.candidate.discarded).toStrictEqual([]);
    expect((await rig.status.snapshot()).publish).toStrictEqual({
      state: 'failed',
      error: `${message} src/pages/a.astro: boom`,
    });
  });

  it('a push race after the build answers 409 remote-moved, pushes once, and discards the candidate', async () => {
    const rig = await rigOf({
      buildCheck: 'always',
      beforePush: async (attempt, get) => {
        if (attempt === 1)
          await get().dev(
            { [KOFI]: await anaWithName(get(), 'Kofi by a developer', KOFI) },
            'dev: edit Kofi',
          );
      },
    });
    await saveAna(rig, 'Ana T.');
    const saved = (await git(rig.repoDir, ['rev-parse', 'cms/work'])).trim();
    expect(await rig.publish()).toStrictEqual({
      status: 409,
      body: {
        error: 'remote-moved',
        message:
          'The remote branch moved while the candidate was built, so nothing was published. Publish again.',
      },
    });
    expect(rig.pushes()).toBe(1);
    expect(await rig.remoteLog()).toStrictEqual([
      'dev: edit Kofi',
      'seed: site',
    ]);
    expect((await git(rig.repoDir, ['rev-parse', 'cms/work'])).trim()).toBe(
      saved,
    );
    expect(rig.candidate.built).toHaveLength(1);
    expect(rig.candidate.discarded).toStrictEqual(rig.candidate.built);
    expect(rig.candidate.adopted).toStrictEqual([]);
    expect((await rig.status.snapshot()).publish).toStrictEqual({
      state: 'idle',
      error: null,
    });
  });
});

describe('publish under auto with a document created or deleted', () => {
  const KEY = 'authors/nia';
  const FILE = 'src/content/authors/nia.json';

  async function saveNia(
    rig: Rig,
    baseRevision: string | null,
    name: string,
  ): Promise<void> {
    const res = await rig.put({
      changes: [{ document: KEY, baseRevision, data: { name } }],
    });
    expect(res.status).toBe(200);
  }

  it('pushes nothing when the build of a new document fails, which can then be opened, corrected and published', async () => {
    let fails = true;
    const rig = await rigOf({
      buildCheck: 'auto',
      build: (commit) =>
        fails
          ? {
              kind: 'failed',
              error: 'src/pages/authors.astro: boom',
              page: null,
            }
          : builtOf(commit),
    });
    await saveNia(rig, null, 'Nia');
    const saved = (await git(rig.repoDir, ['rev-parse', 'cms/work'])).trim();

    expect((await rig.publish()).status).toBe(424);
    expect(rig.candidate.built).toHaveLength(1);
    expect(rig.pushes()).toBe(0);
    expect(await rig.remoteHead()).toBe(rig.seed);
    expect((await git(rig.repoDir, ['rev-parse', 'cms/work'])).trim()).toBe(
      saved,
    );

    const opened = await rig.app.request(`/api/documents?key=${KEY}`);
    expect(opened.status).toBe(200);
    const document = (await opened.json()) as {
      value: unknown;
      revision: string;
    };
    expect(document.value).toStrictEqual({ name: 'Nia' });

    await saveNia(rig, document.revision, 'Nia Okafor');
    fails = false;
    expect((await rig.publish()).status).toBe(200);
    expect(nameOf(await rig.remoteText(FILE))).toBe('Nia Okafor');
    expect(rig.candidate.built).toHaveLength(2);
  });

  it('builds for a deleted document', async () => {
    const rig = await rigOf({ buildCheck: 'auto' });
    const res = await rig.put({
      changes: [
        {
          document: 'blog/blog-5',
          baseRevision: revisionOf(
            await readFile(
              join(rig.siteFolder, 'src/content/blog/blog-5.md'),
              'utf8',
            ),
          ),
          deleted: true,
        },
      ],
    });
    expect(res.status).toBe(200);
    expect((await rig.publish()).status).toBe(200);
    expect(rig.candidate.built).toStrictEqual([await rig.remoteHead()]);
  });

  it('builds nothing for an edit alone', async () => {
    const rig = await rigOf({ buildCheck: 'auto' });
    await saveAna(rig, 'Ana T.');
    expect((await rig.publish()).status).toBe(200);
    expect(rig.candidate.built).toStrictEqual([]);
  });
});

describe('the backup of the saved work', () => {
  it('follows a save, an undo, a sync and a publish', async () => {
    const rig = await rigOf({ backup: true });
    // The remote's backup, once it is at the tip of cms/work.
    const followed = async (): Promise<string> => {
      const tip = (await git(rig.repoDir, ['rev-parse', 'cms/work'])).trim();
      await vi.waitFor(
        async () =>
          expect(
            (await git(rig.remote, ['rev-parse', 'refs/cms/demo/work'])).trim(),
          ).toBe(tip),
        { timeout: 30_000, interval: 50 },
      );
      return tip;
    };
    const tips = [await followed()];

    await saveAna(rig, 'Saved');
    tips.push(await followed());

    expect((await rig.undoAna()).status).toBe(200);
    tips.push(await followed());

    await saveAna(rig, 'Saved again');
    tips.push(await followed());

    await rig.dev(
      { [KOFI]: await anaWithName(rig, 'Developer', KOFI) },
      'dev: edit',
    );
    await rig.syncNow();
    tips.push(await followed());

    expect((await rig.publish()).status).toBe(200);
    tips.push(await followed());

    // Each call moved cms/work, so the backup moved each time.
    for (const [index, tip] of tips.slice(1).entries())
      expect(tip).not.toBe(tips[index]);
  });
});
