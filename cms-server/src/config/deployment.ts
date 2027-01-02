// The deployment variables: what an install sets in its environment rather than in the site's cms.config.ts.
// Either public URL turns on hosted mode. Pure: the environment and the file-system check of DATA_DIR are
// passed in. No message here holds a variable's value except the DATA_DIR path, since a URL can carry
// credentials.
import { isIP } from 'node:net';
import { isAbsolute } from 'node:path';
import { getDomain } from 'tldts';
import { ZodError } from 'zod';
import { assertRef, assertRemoteUrl } from '../git/exec.ts';
import { OIDC_VARIABLES, type OidcSettings, readOidc } from './oidc.ts';
import { ORIGIN_MESSAGE, originOf, SITE_NAME, SITE_RULE } from './schema.ts';
import type { Env } from './secrets.ts';

/** The public port when PORT is unset. */
const DEFAULT_PORT = 4400;
/** The loopback port of the preview node in hosted mode. PORT must not name it. */
export const PREVIEW_NODE_PORT = 4401;
const DEFAULT_DATA_DIR = '/data';

/** `link`: by a link that the server makes. `oidc`: with an OpenID Connect provider too. */
export type AuthMode = 'link' | 'oidc';

/** Whether DATA_DIR can hold the state. */
export type DataDirState = 'ok' | 'missing' | 'not-folder' | 'not-writable';
export type CheckDataDir = (path: string) => DataDirState;

/** The settings of the config file that a variable replaces. */
export interface ConfigOverrides {
  site?: string;
  remote?: string;
  branch?: string;
  origins: { cms?: string; preview?: string };
}

export interface DeploymentProblem {
  readonly variable: string;
  /** Names the variable and says what is wrong. */
  readonly message: string;
}

interface LocalDeployment {
  readonly hosted: false;
  /** The names of the variables that are set but count only in hosted mode. */
  readonly ignored: string[];
}

export interface HostedDeployment {
  readonly hosted: true;
  /** The names of the deployment variables that are set. */
  readonly set: string[];
  /** Undefined when PORT has a problem. */
  readonly port: number | undefined;
  /** Undefined when DATA_DIR has a problem. */
  readonly dataDir: string | undefined;
  /** How people sign in. Undefined when AUTH_MODE is not set, and the server has no sign-in, or has a problem. */
  readonly authMode: AuthMode | undefined;
  /** The provider of `oidc`. Undefined in another mode, or when a variable of it has a problem. */
  readonly oidc: OidcSettings | undefined;
  /** The values that passed their own check. */
  readonly overrides: ConfigOverrides;
  readonly problems: DeploymentProblem[];
}

export type Deployment = LocalDeployment | HostedDeployment;

const URL_VARIABLES = ['CMS_PUBLIC_URL', 'PREVIEW_PUBLIC_URL'] as const;
const HOSTED_ONLY = [
  'SITE_REPO',
  'SITE_BRANCH',
  'SITE_ID',
  'DATA_DIR',
  'PORT',
  'GIT_SSH_KEY',
  'GIT_TOKEN',
  'GIT_KNOWN_HOSTS',
  'AUTH_MODE',
  ...OIDC_VARIABLES,
] as const;

/** Every variable that can move a start away from what its config file says. */
export const DEPLOYMENT_VARIABLES: readonly string[] = [
  ...URL_VARIABLES,
  ...HOSTED_ONLY,
];

// The setting of the config that each variable replaces.
const CONFIG_KEYS = new Map([
  ['CMS_PUBLIC_URL', 'origins.cms'],
  ['PREVIEW_PUBLIC_URL', 'origins.preview'],
  ['SITE_REPO', 'remote'],
  ['SITE_BRANCH', 'branch'],
  ['SITE_ID', 'site'],
]);

/** Reads and checks the deployment variables. An empty variable counts as unset. */
export function readDeployment(
  env: Env,
  checkDataDir: CheckDataDir,
): Deployment {
  const value = (name: string): string | undefined => env[name] || undefined;
  const isSet = (name: string): boolean => value(name) !== undefined;
  if (!URL_VARIABLES.some(isSet)) {
    return { hosted: false, ignored: HOSTED_ONLY.filter(isSet) };
  }
  const problems: DeploymentProblem[] = [];
  const report = (variable: string, text: string): undefined => {
    problems.push({ variable, message: `${variable} ${text}` });
  };
  const overrides = overridesOf(value, report);
  const authMode = authModeFrom(value('AUTH_MODE'), report);
  return {
    hosted: true,
    set: [...URL_VARIABLES, ...HOSTED_ONLY].filter(isSet),
    port: portFrom(value('PORT'), report),
    dataDir: dataDirFrom(value('DATA_DIR'), checkDataDir, report),
    authMode,
    oidc: authMode === 'oidc' ? readOidc(env, report) : undefined,
    overrides,
    problems,
  };
}

type Value = (name: string) => string | undefined;
type Report = (variable: string, text: string) => undefined;

function overridesOf(value: Value, report: Report): ConfigOverrides {
  const [cms, preview] = URL_VARIABLES.map((name) =>
    publicUrl(name, value(name), report),
  );
  checkPair(cms, preview, report);
  const overrides: ConfigOverrides = { origins: {} };
  if (cms?.usable) overrides.origins.cms = cms.origin;
  if (preview?.usable) overrides.origins.preview = preview.origin;

  const site = value('SITE_ID');
  if (site !== undefined) {
    if (SITE_NAME.test(site)) overrides.site = site;
    else report('SITE_ID', SITE_RULE);
  }
  const remote = value('SITE_REPO');
  if (remote !== undefined) {
    const signIn = signInProblem(remote, value('GIT_TOKEN') !== undefined);
    // `docker --env-file` keeps the quotes of a value, and git would take them as part of the address.
    if (remote !== remote.trim() || /["']/.test(remote))
      report('SITE_REPO', 'must have no quotes and no space around it');
    else if (!isRemote(remote))
      report('SITE_REPO', 'is not a remote URL that git can use');
    else if (signIn !== undefined) report('SITE_REPO', signIn);
    else overrides.remote = remote;
  }
  const branch = value('SITE_BRANCH');
  if (branch !== undefined) {
    if (passes(() => assertRef(branch))) overrides.branch = branch;
    else report('SITE_BRANCH', 'is not a branch name');
  }
  return overrides;
}

interface PublicUrl {
  readonly origin: string;
  /** The host name, without a trailing dot. */
  readonly host: string;
  /** False when the URL is refused on its own, so it does not replace the file's origin. */
  readonly usable: boolean;
}

// Undefined for a URL that is missing, is no origin or names an IP address: there is no host to compare.
function publicUrl(
  name: string,
  text: string | undefined,
  report: Report,
): PublicUrl | undefined {
  if (text === undefined) {
    return report(
      name,
      'is not set: hosted mode needs both CMS_PUBLIC_URL and PREVIEW_PUBLIC_URL',
    );
  }
  const origin = originOf(text);
  if (origin === undefined) return report(name, ORIGIN_MESSAGE);
  const { hostname, protocol } = new URL(origin);
  if (isIP(hostname.replace(/^\[|\]$/g, '')) !== 0) {
    return report(name, 'must name a host, not an IP address');
  }
  const host = hostname.replace(/\.$/, '');
  if (host.split('.').includes('')) {
    return report(name, 'must name a host with no empty label');
  }
  const usable = protocol === 'https:' || isLocalhost(host);
  if (!usable) report(name, 'must use https: http is only for localhost names');
  return { origin, host, usable };
}

// The preview cookie needs two hosts of one site. A shared suffix such as fly.dev is on the private part of
// the Public Suffix List, so two names under it are two sites.
function checkPair(
  cms: PublicUrl | undefined,
  preview: PublicUrl | undefined,
  report: Report,
): void {
  if (cms === undefined || preview === undefined) return;
  if (cms.host === preview.host) {
    report(
      'PREVIEW_PUBLIC_URL',
      'must name another host than CMS_PUBLIC_URL: one host shares its cookies',
    );
    return;
  }
  if (isLocalhost(cms.host) && isLocalhost(preview.host)) return;
  const domain = registrableDomain(cms.host);
  if (domain === null || domain !== registrableDomain(preview.host)) {
    report(
      'PREVIEW_PUBLIC_URL',
      'must be on the same registrable domain as CMS_PUBLIC_URL, such as cms.example.com and cms-preview.example.com: otherwise the browser drops the preview cookie',
    );
  }
}

/**
 * Whether a browser takes two origins for one site, and so sends the session cookie of the one with a picture that a
 * page of the other shows. Only `localhost` names can differ here: other names are refused.
 */
export function areSameSite(cms: string, preview: string): boolean {
  const [one, other] = [new URL(cms), new URL(preview)];
  const domain = registrableDomain(one.hostname);
  return (
    one.protocol === other.protocol &&
    domain !== null &&
    domain === registrableDomain(other.hostname)
  );
}

function registrableDomain(host: string): string | null {
  return getDomain(host, { allowPrivateDomains: true });
}

function isLocalhost(host: string): boolean {
  return host === 'localhost' || host.endsWith('.localhost');
}

// The git layer's own rules. Its errors quote the value, so only the yes or no is kept.
function passes(assertion: () => void): boolean {
  try {
    assertion();
    return true;
  } catch {
    return false;
  }
}

// How the tokens of GitHub and GitLab start.
const TOKEN_START = /^(?:gh[opusr]_|github_pat_|glpat-)/;

/**
 * What is wrong with the sign-in in the address of a remote, or undefined. The clone's config keeps the address, and
 * the site's code can read it, so it must hold no secret. A user name over http(s) can be a token. It passes beside
 * GIT_TOKEN, which is sent with it, unless it looks like a token itself. The text never holds the name.
 */
export function signInProblem(
  remote: string,
  hasToken: boolean,
): string | undefined {
  const url = URL.canParse(remote) ? new URL(remote) : undefined;
  // An empty password counts: the name before it can be a token.
  if (/^[^:/@]+:\/\/[^/@:]*:[^/]*@/.test(remote) || url?.password)
    return 'must have no password in its address: set GIT_TOKEN instead';
  if (!url?.username || !/^https?:$/.test(url.protocol)) return undefined;
  if (TOKEN_START.test(decoded(url.username)))
    return 'must have no token in its address: set GIT_TOKEN instead';
  return hasToken
    ? undefined
    : 'must have no user name in its address when GIT_TOKEN is not set: a user name can be a token, so set GIT_TOKEN instead';
}

function decoded(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

function isRemote(remote: string): boolean {
  const hasControl = [...remote].some(
    (char) => char.charCodeAt(0) < 0x20 || char === '\x7f',
  );
  const isBrokenUrl =
    /^[a-z][a-z0-9+.-]*:\/\//i.test(remote) && !URL.canParse(remote);
  return !hasControl && !isBrokenUrl && passes(() => assertRemoteUrl(remote));
}

function portFrom(
  text: string | undefined,
  report: Report,
): number | undefined {
  if (text === undefined) return DEFAULT_PORT;
  const port = /^\d+$/.test(text) ? Number(text) : 0;
  if (port < 1 || port > 65535) {
    return report('PORT', 'must be a number from 1 to 65535');
  }
  if (port === PREVIEW_NODE_PORT) {
    return report(
      'PORT',
      `must not be ${PREVIEW_NODE_PORT}: the preview node listens there`,
    );
  }
  return port;
}

// A value that is refused stops the start: a mistyped one must not leave the server open.
function authModeFrom(
  text: string | undefined,
  report: Report,
): AuthMode | undefined {
  if (text === undefined || text === 'link' || text === 'oidc') return text;
  return report('AUTH_MODE', 'must be link or oidc, or not set');
}

const DATA_DIR_PROBLEMS = {
  missing:
    'does not exist. Mount the volume there: the CMS never creates DATA_DIR',
  'not-folder': 'is not a folder',
  'not-writable': 'is not writable by this user',
} as const;

function dataDirFrom(
  text: string | undefined,
  check: CheckDataDir,
  report: Report,
): string | undefined {
  const path = text ?? DEFAULT_DATA_DIR;
  if (!isAbsolute(path)) return report('DATA_DIR', 'must be an absolute path');
  const state = check(path);
  if (state === 'ok') return path;
  return report('DATA_DIR', `${path} ${DATA_DIR_PROBLEMS[state]}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The config file's value with the variables over it, for the schema to check. */
export function mergeDeployment(
  raw: unknown,
  overrides: ConfigOverrides,
): unknown {
  if (!isRecord(raw)) return raw;
  const { origins, ...settings } = overrides;
  const merged = { ...raw, ...settings };
  if (Object.keys(origins).length === 0) return merged;
  const fileOrigins = isRecord(raw.origins) ? raw.origins : {};
  return { ...merged, origins: { ...fileOrigins, ...origins } };
}

/**
 * The error of loading the merged config, without the settings whose variable is already a problem.
 * Undefined when nothing is left.
 */
export function unreportedError(
  error: unknown,
  problems: readonly DeploymentProblem[],
): unknown {
  if (!(error instanceof ZodError)) return error;
  const reported = problems.flatMap(
    ({ variable }) => CONFIG_KEYS.get(variable) ?? [],
  );
  // A missing `origins` object is also explained by a problem of either URL. Any other problem of the
  // object, such as an unknown key, stays.
  const noOrigins = reported.some((name) => name.startsWith('origins.'));
  const issues = error.issues.filter((issue) => {
    const key = issue.path.join('.');
    if (key === 'origins' && issue.code === 'invalid_type') return !noOrigins;
    return !reported.includes(key);
  });
  return issues.length === 0 ? undefined : new ZodError(issues);
}
