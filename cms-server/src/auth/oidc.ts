// Who someone is, from an OpenID Connect provider: the authorization code flow with PKCE, `state` and `nonce`. The
// provider is asked at a sign-in and never at start, and its tokens are dropped once the account is read.
import {
  allowInsecureRequests,
  authorizationCodeGrant,
  buildAuthorizationUrl,
  type Configuration,
  calculatePKCECodeChallenge,
  discovery,
  enableNonRepudiationChecks,
  randomNonce,
  randomPKCECodeVerifier,
  randomState,
} from 'openid-client';
import type { OidcSettings } from '../config/oidc.ts';
import { emailOf } from './email.ts';
import type { SignInChecks } from './sign-in-checks.ts';
import type { ProviderAccount } from './store.ts';

/** How long one request to the provider may take. */
const LIMIT_SECONDS = 10;

type ProviderAnswer =
  | { readonly kind: 'account'; readonly account: ProviderAccount }
  | { readonly kind: 'unverified-email' }
  /** The email, or the organization of the account, is not of an allowed domain. */
  | { readonly kind: 'other-domain'; readonly email: string };

export interface OidcProvider {
  /** What its button says. */
  readonly name: string;
  readonly google: boolean;
  /** The address that asks the person to sign in, and what the answer is checked with. Rejects when it is down. */
  begin(): Promise<{ readonly url: URL; readonly checks: SignInChecks }>;
  /** Reads the answer that came back with `query`. Rejects when it is down, or when the answer is not good. */
  finish(query: URLSearchParams, checks: SignInChecks): Promise<ProviderAnswer>;
}

/** The provider could not be reached, or does not describe itself as one. */
export class ProviderDownError extends Error {
  override name = 'ProviderDownError';
}

export interface OidcOptions {
  readonly settings: OidcSettings;
  /** The origin of CMS_PUBLIC_URL. The address to come back to is made from it and nothing else. */
  readonly cmsOrigin: string;
  readonly limitSeconds?: number;
}

export function createOidcProvider({
  settings,
  cmsOrigin,
  limitSeconds = LIMIT_SECONDS,
}: OidcOptions): OidcProvider {
  const { issuer, clientId, clientSecret, allowedDomains, google } = settings;
  const redirectUri = new URL('/auth/callback', cmsOrigin).href;
  const server = new URL(issuer);

  let found: Promise<Configuration> | undefined;
  // One request for everyone who waits, kept once it worked and asked again after a failure.
  const configuration = (): Promise<Configuration> => {
    found ??= discovery(server, clientId, clientSecret, undefined, {
      timeout: limitSeconds,
      execute: [
        // The signature of the ID token is checked too, not only that it came over https.
        enableNonRepudiationChecks,
        // The settings take http for a localhost name only.
        ...(server.protocol === 'http:' ? [allowInsecureRequests] : []),
      ],
    }).catch((error: unknown) => {
      found = undefined;
      throw new ProviderDownError('The sign-in provider did not answer', {
        cause: error,
      });
    });
    return found;
  };

  return {
    name: google ? 'Google' : server.host,
    google,
    async begin() {
      const config = await configuration();
      const checks = {
        state: randomState(),
        nonce: randomNonce(),
        verifier: randomPKCECodeVerifier(),
      };
      const url = buildAuthorizationUrl(config, {
        redirect_uri: redirectUri,
        scope: 'openid email profile',
        state: checks.state,
        nonce: checks.nonce,
        code_challenge: await calculatePKCECodeChallenge(checks.verifier),
        code_challenge_method: 'S256',
        // Else the provider takes the account of the last time, and a refused person cannot use another one.
        prompt: 'select_account',
      });
      return { url, checks };
    },
    async finish(query, { state, nonce, verifier }) {
      const config = await configuration();
      const tokens = await authorizationCodeGrant(
        config,
        new URL(`${redirectUri}?${query}`),
        {
          expectedState: state,
          expectedNonce: nonce,
          pkceCodeVerifier: verifier,
          idTokenExpected: true,
        },
      );
      const claims = tokens.claims();
      if (claims === undefined)
        throw new Error('The provider sent no ID token');
      const email =
        typeof claims.email === 'string' ? emailOf(claims.email) : undefined;
      if (email === undefined || claims.email_verified !== true)
        return { kind: 'unverified-email' };
      const domain = email.slice(email.lastIndexOf('@') + 1).toLowerCase();
      const allowed =
        allowedDomains.length === 0 ||
        (allowedDomains.includes(domain) &&
          // Anyone can make a Google account with an address of the domain. Only `hd` says that the domain runs it.
          (!google || claims.hd === domain));
      if (!allowed) return { kind: 'other-domain', email };
      return {
        kind: 'account',
        account: { issuer: claims.iss, subject: claims.sub, email },
      };
    },
  };
}

/**
 * Why a sign-in failed, for the log: a fixed code of the client, and the error code of the provider when it has the
 * form of one. Never a message, which can quote what was sent.
 */
export function failureCode(error: unknown): string {
  const cause = error instanceof ProviderDownError ? error.cause : error;
  if (!(cause instanceof Error)) return 'unknown';
  const code = 'code' in cause ? cause.code : undefined;
  const given = 'error' in cause ? cause.error : undefined;
  const parts = [cause.name, code, given].filter(
    (part): part is string =>
      typeof part === 'string' && /^[A-Za-z_]{1,40}$/.test(part),
  );
  return parts.join(' ');
}
