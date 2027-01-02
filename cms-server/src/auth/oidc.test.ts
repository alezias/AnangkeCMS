import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CLIENT_ID,
  CLIENT_SECRET,
  type FakeProvider,
  startOidcProvider,
} from '../../test/helpers/oidc-provider.ts';
import type { OidcSettings } from '../config/oidc.ts';
import { createOidcProvider, failureCode, ProviderDownError } from './oidc.ts';

const CMS = 'https://cms.example.com';
const PERSON = {
  sub: 'person-1',
  email: 'Ana@Example.org',
  email_verified: true,
};

let fake: FakeProvider;
beforeEach(async () => {
  fake = await startOidcProvider();
  fake.person = PERSON;
});
afterEach(() => fake.close());

const providerOf = (
  settings: Partial<OidcSettings> = {},
  limitSeconds?: number,
) =>
  createOidcProvider({
    settings: {
      issuer: fake.issuer,
      clientId: CLIENT_ID,
      clientSecret: CLIENT_SECRET,
      allowedDomains: [],
      google: false,
      ...settings,
    },
    cmsOrigin: CMS,
    ...(limitSeconds === undefined ? {} : { limitSeconds }),
  });

/** A whole sign-in of the person. */
async function signIn(provider = providerOf()) {
  const { url, checks } = await provider.begin();
  const back = await fake.visit(url.href);
  return provider.finish(back.searchParams, checks);
}

const failure = (work: Promise<unknown>): Promise<string> =>
  work.then(
    (value) => `no failure: ${JSON.stringify(value)}`,
    (error: unknown) => failureCode(error),
  );

describe('begin', () => {
  it('asks for the code flow with PKCE, state and nonce, and comes back to the public address', async () => {
    const { url, checks } = await providerOf().begin();
    expect(url.origin + url.pathname).toBe(`${fake.issuer}/authorize`);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: CLIENT_ID,
      response_type: 'code',
      redirect_uri: 'https://cms.example.com/auth/callback',
      scope: 'openid email profile',
      state: checks.state,
      nonce: checks.nonce,
      code_challenge: expect.stringMatching(/^[\w-]{43}$/),
      code_challenge_method: 'S256',
      prompt: 'select_account',
    });
    expect(url.href).not.toContain(checks.verifier);
    const values = Object.values(checks);
    for (const value of values) expect(value).toMatch(/^[\w-]{43}$/);
    const again = Object.values((await providerOf().begin()).checks);
    expect(new Set([...values, ...again]).size).toBe(6);
  });

  it('asks the provider nothing before, and for its description once', async () => {
    const provider = providerOf();
    expect(fake.requests).toEqual([]);
    await Promise.all([provider.begin(), provider.begin()]);
    await provider.begin();
    expect(fake.requests).toEqual(['/.well-known/openid-configuration']);
  });

  it('fails while the provider is down, and works once it is up', async () => {
    const provider = providerOf();
    fake.state = 'error';
    const error = await provider.begin().catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(ProviderDownError);
    expect(error).toMatchObject({
      name: 'ProviderDownError',
      message: 'The sign-in provider did not answer',
    });
    fake.state = 'up';
    await expect(signIn(provider)).resolves.toMatchObject({ kind: 'account' });
  });

  it('gives up on a provider that never answers', async () => {
    fake.state = 'silent';
    const began = Date.now();
    await expect(providerOf({}, 1).begin()).rejects.toBeInstanceOf(
      ProviderDownError,
    );
    expect(Date.now() - began).toBeLessThan(5000);
  });

  it('refuses a provider that says it is another one', async () => {
    const provider = providerOf({ issuer: `${fake.issuer}/other` });
    await expect(provider.begin()).rejects.toBeInstanceOf(ProviderDownError);
  });
});

describe('finish', () => {
  it('reads the account of a verified email', async () => {
    expect(await signIn()).toEqual({
      kind: 'account',
      account: {
        issuer: fake.issuer,
        subject: 'person-1',
        email: 'Ana@Example.org',
      },
    });
  });

  it.each([
    ['not verified', { email_verified: false }],
    ['said to be verified in a text', { email_verified: 'true' }],
    ['not said to be verified', { email_verified: undefined }],
    ['missing', { email: undefined }],
    ['a list', { email: ['ana@example.org'] }],
    ['no email', { email: 'ana' }],
  ])('refuses an email that is %s', async (_name, claims) => {
    fake.person = { ...PERSON, ...claims };
    expect(await signIn()).toEqual({ kind: 'unverified-email' });
  });

  it.each([
    ['a nonce of another sign-in', { nonce: 'x'.repeat(43) }],
    ['no nonce', { nonce: undefined }],
    ['another client', { aud: 'another' }],
    ['another issuer', { iss: 'https://other.example' }],
  ])('refuses a token with %s', async (_name, forged) => {
    fake.forged = forged;
    expect(await failure(signIn())).toMatch(/^ClientError OAUTH_/);
  });

  it('refuses a token that is too old', async () => {
    fake.forged = { exp: Math.floor(Date.now() / 1000) - 3600 };
    expect(await failure(signIn())).toBe(
      'ClientError OAUTH_JWT_TIMESTAMP_CHECK_FAILED',
    );
  });

  it('refuses a token that the provider did not sign', async () => {
    fake.wrongKey = true;
    expect(await failure(signIn())).toMatch(/^ClientError/);
  });

  it('refuses an answer with another state, and asks the provider nothing', async () => {
    const provider = providerOf();
    const { url, checks } = await provider.begin();
    const back = await fake.visit(url.href);
    const asked = fake.requests.length;
    const other = { ...checks, state: 'x'.repeat(43) };
    expect(await failure(provider.finish(back.searchParams, other))).toMatch(
      /^ClientError OAUTH_/,
    );
    expect(fake.requests).toHaveLength(asked);
  });

  it('refuses an answer with the verifier of another sign-in', async () => {
    const provider = providerOf();
    const { url, checks } = await provider.begin();
    const back = await fake.visit(url.href);
    const other = { ...checks, verifier: 'x'.repeat(43) };
    expect(await failure(provider.finish(back.searchParams, other))).toBe(
      'ResponseBodyError OAUTH_RESPONSE_BODY_ERROR invalid_grant',
    );
  });

  it('says what the provider refused', async () => {
    fake.refusal = 'access_denied';
    expect(await failure(signIn())).toBe(
      'AuthorizationResponseError OAUTH_AUTHORIZATION_RESPONSE_ERROR access_denied',
    );
    fake.refusal = undefined;
    expect(await failure(signIn(providerOf({ clientSecret: 'wrong' })))).toBe(
      'ResponseBodyError OAUTH_RESPONSE_BODY_ERROR invalid_client',
    );
  });
});

describe('the allowed domains', () => {
  const allowedDomains = ['example.com', 'example.org'];
  const account = expect.objectContaining({ kind: 'account' });
  const refused = { kind: 'other-domain', email: expect.any(String) };

  it.each([
    ['ana@example.org', account],
    ['ana@EXAMPLE.COM', account],
    ['ana@sub.example.org', refused],
    ['ana@notexample.org', refused],
    ['ana@example.net', refused],
  ])('with a provider other than Google: %s', async (email, answer) => {
    // A provider other than Google says nothing by `hd`.
    fake.person = { ...PERSON, email, hd: 'other.example' };
    expect(await signIn(providerOf({ allowedDomains }))).toEqual(answer);
  });

  it.each([
    ['example.org', 'ana@example.org', account],
    [undefined, 'ana@example.org', refused],
    ['example.com', 'ana@example.org', refused],
    ['other.example', 'ana@example.org', refused],
    ['example.org', 'ana@gmail.example', refused],
  ])('with Google and the organization %s: %s', async (hd, email, answer) => {
    fake.person = { ...PERSON, email, hd };
    const provider = providerOf({ allowedDomains, google: true });
    expect(await signIn(provider)).toEqual(answer);
  });

  it('let a Google account of no organization in when there are none', async () => {
    expect(await signIn(providerOf({ google: true }))).toEqual(account);
  });
});

it('is named Google, or by its host', () => {
  expect(providerOf({ google: true })).toMatchObject({
    name: 'Google',
    google: true,
  });
  expect(providerOf({ issuer: 'https://login.example.com/a' })).toMatchObject({
    name: 'login.example.com',
    google: false,
  });
});

describe('failureCode', () => {
  const withFields = (fields: Record<string, unknown>) =>
    Object.assign(new TypeError('a message with secrets'), fields);

  it.each([
    [undefined, 'unknown'],
    ['a text', 'unknown'],
    [withFields({}), 'TypeError'],
    [
      withFields({ code: 'A_CODE', error: 'an_error' }),
      'TypeError A_CODE an_error',
    ],
    [withFields({ code: 7, error: 'ana@example.org' }), 'TypeError'],
    [withFields({ error: 'x'.repeat(41) }), 'TypeError'],
    [new ProviderDownError('down', { cause: withFields({}) }), 'TypeError'],
  ])('of %s is %s', (error, code) => {
    expect(failureCode(error)).toBe(code);
  });
});
