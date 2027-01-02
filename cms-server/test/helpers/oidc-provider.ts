// An OpenID Connect provider on loopback for the tests: discovery, an authorize endpoint that signs the person in at
// once, a token endpoint that checks the code, the PKCE verifier and the client, and ID tokens with a real signature.
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { closeHard, listenOn, serve } from './raw-http.ts';

export const CLIENT_ID = 'cms-client';
export const CLIENT_SECRET = 'client-secret-of-the-test';

type Claims = Record<string, unknown>;

export interface FakeProvider {
  readonly issuer: string;
  /** The claims of who signs in next. */
  person: Claims;
  /** Laid over the claims of the protocol in the next ID tokens, such as a wrong `nonce`. */
  forged: Claims;
  /** Signs with a key that the provider does not publish. */
  wrongKey: boolean;
  /** Gives out no ID token. */
  noIdToken: boolean;
  /** `error`: answers 500 to everything. `silent`: never answers. */
  state: 'up' | 'error' | 'silent';
  /** The one path that `state` is about. All of them when it is not set. */
  only: string | undefined;
  /** What the authorize endpoint answers instead of a code. */
  refusal: string | undefined;
  /** The path of every request it got. */
  readonly requests: string[];
  /** Every code and token it gave out. */
  readonly secrets: string[];
  /** Goes to the address of a sign-in as a browser would, and returns where the provider sends the browser. */
  visit(address: string): Promise<URL>;
  /** Cuts every open connection. */
  dropAll(): void;
  close(): Promise<void>;
}

interface Grant {
  readonly challenge: string;
  readonly redirectUri: string;
  readonly nonce: string;
  readonly person: Claims;
}

const json = (res: ServerResponse, status: number, body: unknown): void => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};

async function bodyOf(req: IncomingMessage): Promise<URLSearchParams> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}

const encoded = (value: unknown): string =>
  Buffer.from(JSON.stringify(value)).toString('base64url');

export async function startOidcProvider(): Promise<FakeProvider> {
  const key = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const otherKey = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const grants = new Map<string, Grant>();

  const tokenOf = ({ nonce, person }: Grant): string => {
    const now = Math.floor(Date.now() / 1000);
    const claims = {
      iss: fake.issuer,
      aud: CLIENT_ID,
      iat: now,
      exp: now + 300,
      nonce,
      ...person,
      ...fake.forged,
    };
    const head = `${encoded({ alg: 'RS256', kid: 'one' })}.${encoded(claims)}`;
    const { privateKey } = fake.wrongKey ? otherKey : key;
    const signature = sign('sha256', Buffer.from(head), privateKey);
    return `${head}.${signature.toString('base64url')}`;
  };

  const authorize = (query: URLSearchParams, res: ServerResponse): void => {
    const back = new URL(query.get('redirect_uri') ?? '');
    back.searchParams.set('state', query.get('state') ?? '');
    if (fake.refusal === undefined) {
      const code = randomUUID();
      fake.secrets.push(code);
      grants.set(code, {
        challenge: query.get('code_challenge') ?? '',
        redirectUri: query.get('redirect_uri') ?? '',
        nonce: query.get('nonce') ?? '',
        person: fake.person,
      });
      back.searchParams.set('code', code);
    } else back.searchParams.set('error', fake.refusal);
    res.writeHead(302, { location: back.href });
    res.end();
  };

  const token = async (
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> => {
    const form = await bodyOf(req);
    if (
      form.get('client_id') !== CLIENT_ID ||
      form.get('client_secret') !== CLIENT_SECRET
    )
      return json(res, 401, { error: 'invalid_client' });
    // A code stays good here, so a replay that is refused was refused by the CMS.
    const grant = grants.get(form.get('code') ?? '');
    const challenge = createHash('sha256')
      .update(form.get('code_verifier') ?? '')
      .digest('base64url');
    if (
      grant === undefined ||
      grant.challenge !== challenge ||
      grant.redirectUri !== form.get('redirect_uri')
    )
      return json(res, 400, { error: 'invalid_grant' });
    const accessToken = randomUUID();
    const idToken = tokenOf(grant);
    fake.secrets.push(accessToken, idToken);
    json(res, 200, {
      access_token: accessToken,
      token_type: 'Bearer',
      ...(fake.noIdToken ? {} : { id_token: idToken }),
    });
  };

  const server: Server = serve((req, res) => {
    const { pathname, searchParams } = new URL(req.url ?? '/', fake.issuer);
    fake.requests.push(pathname);
    const state = [undefined, pathname].includes(fake.only) ? fake.state : 'up';
    if (state === 'silent') return;
    if (state === 'error') json(res, 500, { error: 'server_error' });
    else if (pathname === '/.well-known/openid-configuration')
      json(res, 200, {
        issuer: fake.issuer,
        authorization_endpoint: `${fake.issuer}/authorize`,
        token_endpoint: `${fake.issuer}/token`,
        jwks_uri: `${fake.issuer}/keys`,
        id_token_signing_alg_values_supported: ['RS256'],
      });
    else if (pathname === '/keys')
      json(res, 200, {
        keys: [
          {
            ...key.publicKey.export({ format: 'jwk' }),
            kid: 'one',
            alg: 'RS256',
            use: 'sig',
          },
        ],
      });
    else if (pathname === '/authorize') authorize(searchParams, res);
    else if (pathname === '/token') void token(req, res);
    else json(res, 404, {});
  });
  const port = await listenOn(server);
  const fake: FakeProvider = {
    issuer: `http://localhost:${port}`,
    person: {},
    forged: {},
    wrongKey: false,
    noIdToken: false,
    state: 'up',
    only: undefined,
    refusal: undefined,
    requests: [],
    secrets: [],
    async visit(address) {
      const answer = await fetch(address, { redirect: 'manual' });
      return new URL(answer.headers.get('location') ?? '');
    },
    dropAll: () => server.closeAllConnections(),
    close: () => closeHard(server),
  };
  return fake;
}
