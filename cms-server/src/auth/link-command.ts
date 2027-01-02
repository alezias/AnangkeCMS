// What the command sign-in-link.ts does: it makes an emergency link for one owner and returns the text to print. The
// link and the owners' emails go to that text only, never to the log.
import { access } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { checkDataDir } from '../config/data-dir.ts';
import {
  type CheckDataDir,
  type ConfigOverrides,
  readDeployment,
} from '../config/deployment.ts';
import { loadConfig } from '../config/load.ts';
import type { CmsConfig } from '../config/schema.ts';
import type { Env } from '../config/secrets.ts';
import { emailOf } from './email.ts';
import {
  AUTH_FILE,
  type AuthStore,
  openAuthStore,
  type User,
} from './store.ts';

const USAGE =
  'Usage: node src/sign-in-link.ts [config-file] [--email <owner>] [--set-email <new email>] [--end-sessions]';

export interface LinkCommandDeps {
  readonly loadConfig: (
    path: string,
    overrides?: ConfigOverrides,
  ) => Promise<CmsConfig>;
  readonly checkDataDir: CheckDataDir;
}

const realDeps: LinkCommandDeps = {
  loadConfig,
  checkDataDir: (path) => checkDataDir(path),
};

/**
 * Makes a link that signs an owner in, and returns the text that says so. `--email` names the owner when there are
 * several, `--set-email` corrects that owner's email, and `--end-sessions` ends their sessions. Rejects with a message
 * for whoever runs the command.
 */
export async function signInLink(
  argv: readonly string[],
  env: Env,
  deps: LinkCommandDeps = realDeps,
): Promise<string> {
  const { configPath, email, newEmail, endSessions } = readArgs(argv);
  const deployment = readDeployment(env, deps.checkDataDir);
  if (!deployment.hosted)
    throw new Error(
      'This server has no sign-in: CMS_PUBLIC_URL and PREVIEW_PUBLIC_URL are not set',
    );
  const { problems, authMode, dataDir, overrides } = deployment;
  if (problems.length > 0 || dataDir === undefined)
    throw new Error(problems.map(({ message }) => message).join('\n'));
  if (authMode === undefined)
    throw new Error('This server has no sign-in: AUTH_MODE is not set');
  const config = await deps.loadConfig(configPath, overrides);
  const folder = join(dataDir, '.cms', config.site);
  // The server makes the file. Made here, it would be one that the server does not read, or cannot.
  await access(join(folder, AUTH_FILE)).catch(() => {
    throw new Error(
      `There are no accounts in ${folder}: start the server first`,
    );
  });
  const store = await openAuthStore(folder);
  try {
    const owner = ownerOf(store, email);
    if (newEmail !== undefined) {
      const holder = store.userByEmail(newEmail);
      if (holder !== undefined && holder.id !== owner.id)
        throw new Error('Another user has the email of --set-email');
      store.changeEmail(owner.id, newEmail);
    }
    if (endSessions) store.endSessionsOf(owner.id);
    const token = store.createEmergencyLink(owner.id);
    if (token === undefined)
      throw new Error('This user is no longer an owner. Run the command again');
    return [
      `This link signs ${owner.name || owner.email} in, once, within 15 minutes. Give it to nobody else:`,
      `${config.origins.cms}/sign-in#${token}`,
    ].join('\n');
  } finally {
    store.close();
  }
}

interface Args {
  readonly configPath: string;
  readonly email: string | undefined;
  readonly newEmail: string | undefined;
  readonly endSessions: boolean;
}

function readArgs(argv: readonly string[]): Args {
  const { values, positionals } = parsed(argv);
  if (positionals.length > 1)
    throw new Error(`Unknown argument ${positionals[1]}. ${USAGE}`);
  const given = values['set-email'];
  const newEmail = given === undefined ? undefined : emailOf(given);
  if (given !== undefined && newEmail === undefined)
    throw new Error(`--set-email needs an email. ${USAGE}`);
  return {
    configPath: resolve(positionals[0] ?? 'cms.config.ts'),
    email: values.email,
    newEmail,
    endSessions: values['end-sessions'] ?? false,
  };
}

function parsed(argv: readonly string[]) {
  try {
    return parseArgs({
      args: [...argv],
      allowPositionals: true,
      options: {
        email: { type: 'string' },
        'set-email': { type: 'string' },
        'end-sessions': { type: 'boolean' },
      },
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`${reason}. ${USAGE}`);
  }
}

/** The owner that `email` names, or the only one. */
function ownerOf(store: AuthStore, email: string | undefined): User {
  const owners = store.owners();
  const [only] = owners;
  if (only === undefined)
    throw new Error(
      'This site has no owner yet: the log of the server shows the link that creates the account, and a restart shows a new one',
    );
  const list = owners.map((owner) => `  ${owner.email}`).join('\n');
  if (email === undefined) {
    if (owners.length === 1) return only;
    throw new Error(
      `This site has several owners. Name one with --email:\n${list}`,
    );
  }
  const named = owners.find(
    (owner) => owner.email === email.trim().toLowerCase(),
  );
  if (named === undefined)
    throw new Error(`No owner has that email. The owners are:\n${list}`);
  return named;
}
