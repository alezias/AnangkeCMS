// The settings of signing in with an OpenID Connect provider, from the environment. They count only with
// `AUTH_MODE=oidc`. No message here holds a value: one of them is a secret.
import type { Env } from './secrets.ts';

export const GOOGLE_ISSUER = 'https://accounts.google.com';
/** What the variables are called, for the list of the deployment variables. */
export const OIDC_VARIABLES = [
  'OIDC_ISSUER',
  'OIDC_CLIENT_ID',
  'OIDC_CLIENT_SECRET',
  'OIDC_ALLOWED_DOMAINS',
] as const;

export interface OidcSettings {
  readonly issuer: string;
  readonly clientId: string;
  /** A secret: it goes to the provider only. */
  readonly clientSecret: string;
  /** In lower case. Empty when an email of any domain may sign in. */
  readonly allowedDomains: readonly string[];
  /** Whether the provider is Google, which has a button and a claim of its own. */
  readonly google: boolean;
}

// Labels of letters, digits and inner hyphens, two or more. An IDN is given in its ASCII form, as an email has it.
const DOMAIN =
  /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;

/** Reads the variables, or reports what is wrong with them and returns undefined. An empty variable counts as unset. */
export function readOidc(
  env: Env,
  report: (variable: string, text: string) => void,
): OidcSettings | undefined {
  let usable = true;
  const refuse = (variable: string, text: string): void => {
    usable = false;
    report(variable, text);
  };
  const required = (name: string): string => {
    const value = env[name] ?? '';
    if (value === '') refuse(name, 'is not set: AUTH_MODE oidc needs it');
    else if (/[\s"']/.test(value))
      refuse(name, 'must have no space and no quotes');
    return value;
  };
  const issuer = env.OIDC_ISSUER || GOOGLE_ISSUER;
  if (!isIssuer(issuer))
    refuse(
      'OIDC_ISSUER',
      'must be an https address with no query and no sign-in: http is only for localhost names',
    );
  const clientId = required('OIDC_CLIENT_ID');
  const clientSecret = required('OIDC_CLIENT_SECRET');
  const allowedDomains = domainsOf(env.OIDC_ALLOWED_DOMAINS ?? '');
  // Refused rather than read as no domains, which would let every domain in.
  if (!allowedDomains.every((domain) => DOMAIN.test(domain)))
    refuse(
      'OIDC_ALLOWED_DOMAINS',
      'must be domains with a comma between them, such as example.com,example.org',
    );
  if (!usable) return undefined;
  const google = new URL(issuer).href === new URL(GOOGLE_ISSUER).href;
  return { issuer, clientId, clientSecret, allowedDomains, google };
}

function domainsOf(text: string): string[] {
  if (text === '') return [];
  return text.split(',').map((domain) => domain.trim().toLowerCase());
}

function isIssuer(text: string): boolean {
  if (!URL.canParse(text) || /[\s?#]/.test(text)) return false;
  const { protocol, hostname, username, password } = new URL(text);
  const local = hostname === 'localhost' || hostname.endsWith('.localhost');
  return (
    (protocol === 'https:' || (protocol === 'http:' && local)) &&
    username === '' &&
    password === ''
  );
}
