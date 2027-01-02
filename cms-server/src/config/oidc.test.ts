import { describe, expect, it } from 'vitest';
import { type OidcSettings, readOidc } from './oidc.ts';
import type { Env } from './secrets.ts';

const ENV = { OIDC_CLIENT_ID: 'the-client', OIDC_CLIENT_SECRET: 'the-secret' };

function read(env: Env): {
  settings: OidcSettings | undefined;
  problems: string[];
} {
  const problems: string[] = [];
  const settings = readOidc(env, (variable, text) => {
    problems.push(`${variable} ${text}`);
  });
  return { settings, problems };
}

const ISSUER =
  'OIDC_ISSUER must be an https address with no query and no sign-in: http is only for localhost names';
const DOMAINS =
  'OIDC_ALLOWED_DOMAINS must be domains with a comma between them, such as example.com,example.org';

describe('readOidc', () => {
  it('takes Google when no issuer is set', () => {
    expect(read({ ...ENV, OIDC_ISSUER: '', OIDC_ALLOWED_DOMAINS: '' })).toEqual(
      {
        settings: {
          issuer: 'https://accounts.google.com',
          clientId: 'the-client',
          clientSecret: 'the-secret',
          allowedDomains: [],
          google: true,
        },
        problems: [],
      },
    );
  });

  it.each([
    ['https://accounts.google.com', true],
    ['https://accounts.google.com/', true],
    ['https://accounts.google.com/other', false],
    ['https://login.example.com/tenant', false],
    ['http://localhost:4520', false],
    ['http://login.localhost', false],
  ])('takes the issuer %s, Google: %s', (issuer, google) => {
    const { settings, problems } = read({ ...ENV, OIDC_ISSUER: issuer });
    expect(problems).toEqual([]);
    expect(settings).toMatchObject({ issuer, google });
  });

  it.each([
    'accounts.google.com',
    'http://login.example.com',
    'http://notlocalhost',
    'http://localhost.example.com',
    'ftp://localhost',
    'https://login.example.com?a=b',
    'https://login.example.com#a',
    ' https://login.example.com',
    'https://user@login.example.com',
    'https://:word@login.example.com',
  ])('refuses the issuer %s', (issuer) => {
    expect(read({ ...ENV, OIDC_ISSUER: issuer })).toEqual({
      settings: undefined,
      problems: [ISSUER],
    });
  });

  it('needs the client and its secret, and names all that is wrong without a value', () => {
    expect(read({ OIDC_CLIENT_SECRET: '' })).toEqual({
      settings: undefined,
      problems: [
        'OIDC_CLIENT_ID is not set: AUTH_MODE oidc needs it',
        'OIDC_CLIENT_SECRET is not set: AUTH_MODE oidc needs it',
      ],
    });
    expect(
      read({ OIDC_CLIENT_ID: '"quoted"', OIDC_CLIENT_SECRET: 'a secret' }),
    ).toEqual({
      settings: undefined,
      problems: [
        'OIDC_CLIENT_ID must have no space and no quotes',
        'OIDC_CLIENT_SECRET must have no space and no quotes',
      ],
    });
  });

  it('reads the domains in lower case', () => {
    const { settings } = read({
      ...ENV,
      OIDC_ALLOWED_DOMAINS: 'Example.com, a-b.example.org,xn--4ca.example',
    });
    expect(settings?.allowedDomains).toEqual([
      'example.com',
      'a-b.example.org',
      'xn--4ca.example',
    ]);
  });

  it.each([
    ',',
    'example.com,',
    'example',
    '@example.com',
    'a@example.com',
    '*.example.com',
    'example.com;example.org',
    '-a.example.com',
    'example.com-',
    'https://example.com',
  ])('refuses the domains %j, which would else let others in', (domains) => {
    expect(read({ ...ENV, OIDC_ALLOWED_DOMAINS: domains })).toEqual({
      settings: undefined,
      problems: [DOMAINS],
    });
  });
});
