import { describe, expect, it, vi } from 'vitest';
import { ZodError } from 'zod';
import {
  areSameSite,
  type CheckDataDir,
  type DataDirState,
  type HostedDeployment,
  mergeDeployment,
  readDeployment,
  unreportedError,
} from './deployment.ts';
import { parseConfig } from './schema.ts';
import type { Env } from './secrets.ts';

const CMS = 'https://cms.example.com';
const PREVIEW = 'https://cms-preview.example.com';
const URLS = { CMS_PUBLIC_URL: CMS, PREVIEW_PUBLIC_URL: PREVIEW };
const ORIGIN_RULE =
  'must be an http or https origin: scheme, host and port only';
const HTTPS_RULE = 'must use https: http is only for localhost names';
const DOMAIN_PROBLEM =
  'PREVIEW_PUBLIC_URL must be on the same registrable domain as CMS_PUBLIC_URL, such as cms.example.com and cms-preview.example.com: otherwise the browser drops the preview cookie';

const writable: CheckDataDir = () => 'ok';

function hosted(env: Env, check: CheckDataDir = writable): HostedDeployment {
  const deployment = readDeployment(env, check);
  if (!deployment.hosted) throw new Error('expected hosted mode');
  return deployment;
}

/** The problem lines of a hosted start with the two good URLs and `env` over them. */
function problems(env: Env, check?: CheckDataDir): string[] {
  return hosted({ ...URLS, ...env }, check).problems.map(
    (problem) => problem.message,
  );
}

const pair = (cms: string, preview: string): string[] =>
  problems({ CMS_PUBLIC_URL: cms, PREVIEW_PUBLIC_URL: preview });

describe('AUTH_MODE', () => {
  it.each([
    [undefined, undefined],
    ['', undefined],
    ['link', 'link'],
  ])('reads %j', (value, mode) => {
    const deployment = hosted({ ...URLS, AUTH_MODE: value });
    expect(deployment.authMode).toBe(mode);
    expect(deployment.problems).toEqual([]);
  });

  it.each([
    ['none', 'AUTH_MODE must be link or oidc, or not set'],
    ['Link', 'AUTH_MODE must be link or oidc, or not set'],
    [' link', 'AUTH_MODE must be link or oidc, or not set'],
    ['OIDC', 'AUTH_MODE must be link or oidc, or not set'],
    ['constructor', 'AUTH_MODE must be link or oidc, or not set'],
  ])('refuses %j, so the server does not start open', (value, message) => {
    expect(problems({ AUTH_MODE: value })).toEqual([message]);
    expect(hosted({ ...URLS, AUTH_MODE: value }).authMode).toBeUndefined();
  });

  it('reads the provider with oidc, and only then', () => {
    const OIDC = {
      OIDC_CLIENT_ID: 'the-client',
      OIDC_CLIENT_SECRET: 'the-secret',
    };
    const deployment = hosted({ ...URLS, ...OIDC, AUTH_MODE: 'oidc' });
    expect(deployment).toMatchObject({
      authMode: 'oidc',
      oidc: {
        issuer: 'https://accounts.google.com',
        clientId: 'the-client',
        clientSecret: 'the-secret',
      },
      problems: [],
      set: [
        'CMS_PUBLIC_URL',
        'PREVIEW_PUBLIC_URL',
        'AUTH_MODE',
        'OIDC_CLIENT_ID',
        'OIDC_CLIENT_SECRET',
      ],
    });
    for (const mode of [undefined, 'link']) {
      const other = hosted({ ...URLS, AUTH_MODE: mode, OIDC_ISSUER: 'x' });
      expect(other.oidc).toBeUndefined();
      expect(other.problems).toEqual([]);
    }
  });

  it('refuses oidc without its client', () => {
    expect(problems({ AUTH_MODE: 'oidc', OIDC_CLIENT_ID: 'a' })).toEqual([
      'OIDC_CLIENT_SECRET is not set: AUTH_MODE oidc needs it',
    ]);
  });

  it('counts only in hosted mode', () => {
    expect(readDeployment({ AUTH_MODE: 'link' }, writable)).toEqual({
      hosted: false,
      ignored: ['AUTH_MODE'],
    });
  });
});

describe('areSameSite', () => {
  it.each([
    [CMS, PREVIEW, true],
    ['http://a.cms.localhost:1', 'http://b.cms.localhost:2', true],
    ['http://cms.localhost:4400', 'http://preview.localhost:4400', false],
    ['http://localhost:4400', 'http://preview.localhost:4400', false],
    ['https://a.fly.dev', 'https://b.fly.dev', false],
    ['https://a.cms.localhost', 'http://b.cms.localhost', false],
  ])('%s and %s: %s', (cms, preview, same) => {
    expect(areSameSite(cms, preview)).toBe(same);
  });
});

describe('the switch to hosted mode', () => {
  it('is off without a public URL, and names the variables that are ignored', () => {
    const check = vi.fn(writable);
    expect(
      readDeployment(
        {
          PORT: 'nonsense',
          SITE_REPO: 'https://user:hunter2@example.com/site.git',
          SITE_BRANCH: '-x',
          SITE_ID: 'Not A Name',
          DATA_DIR: 'relative',
          PREVIEW_TOKEN_SECRET: 'x',
          CMS_PUBLIC_URL: '',
        },
        check,
      ),
    ).toEqual({
      hosted: false,
      ignored: ['SITE_REPO', 'SITE_BRANCH', 'SITE_ID', 'DATA_DIR', 'PORT'],
    });
    expect(check).not.toHaveBeenCalled();
  });

  it('counts an empty variable as unset', () => {
    expect(readDeployment({ PORT: '' }, writable)).toEqual({
      hosted: false,
      ignored: [],
    });
  });

  it('reads both URLs with the defaults of PORT and DATA_DIR', () => {
    const check = vi.fn(writable);
    expect(hosted(URLS, check)).toEqual({
      hosted: true,
      set: ['CMS_PUBLIC_URL', 'PREVIEW_PUBLIC_URL'],
      port: 4400,
      dataDir: '/data',
      overrides: { origins: { cms: CMS, preview: PREVIEW } },
      problems: [],
    });
    expect(check).toHaveBeenCalledWith('/data');
  });

  it.each([
    ['CMS_PUBLIC_URL', { PREVIEW_PUBLIC_URL: PREVIEW }],
    ['PREVIEW_PUBLIC_URL', { CMS_PUBLIC_URL: CMS }],
  ])('names %s when only the other URL is set', (missing, env) => {
    expect(hosted(env).problems).toEqual([
      {
        variable: missing,
        message: `${missing} is not set: hosted mode needs both CMS_PUBLIC_URL and PREVIEW_PUBLIC_URL`,
      },
    ]);
  });
});

describe('the variables that replace the config file', () => {
  it('passes them on as the settings of the config', () => {
    const deployment = hosted({
      ...URLS,
      CMS_PUBLIC_URL: `${CMS}/`,
      SITE_REPO: 'git@github.com:owner/site.git',
      SITE_BRANCH: 'release/2',
      SITE_ID: 'site-2',
    });
    expect(deployment.problems).toEqual([]);
    expect(deployment.overrides).toEqual({
      remote: 'git@github.com:owner/site.git',
      branch: 'release/2',
      site: 'site-2',
      origins: { cms: CMS, preview: PREVIEW },
    });
    expect(deployment.set).toEqual([
      'CMS_PUBLIC_URL',
      'PREVIEW_PUBLIC_URL',
      'SITE_REPO',
      'SITE_BRANCH',
      'SITE_ID',
    ]);
  });

  it.each(['Site', '-site', 'a b', 'a/b'])(
    'refuses SITE_ID %s by the rule of the site name',
    (site) => {
      expect(problems({ SITE_ID: site })).toEqual([
        'SITE_ID must be lower-case letters, digits and hyphens, starting with a letter or digit',
      ]);
    },
  );

  it.each(['-main', 'a..b', 'a b'])('refuses SITE_BRANCH %s', (branch) => {
    expect(problems({ SITE_BRANCH: branch })).toEqual([
      'SITE_BRANCH is not a branch name',
    ]);
  });

  it.each([
    '--upload-pack=hunter2',
    'ext::sh -c hunter2',
    'https://user:hunter2@[broken',
    'https://user:hunter2@example.com/a\nb',
  ])('refuses SITE_REPO %j without quoting it', (remote) => {
    const deployment = hosted({ ...URLS, SITE_REPO: remote });
    expect(deployment.problems).toEqual([
      {
        variable: 'SITE_REPO',
        message: 'SITE_REPO is not a remote URL that git can use',
      },
    ]);
    expect(deployment.overrides.remote).toBeUndefined();
  });
});

describe('SITE_REPO with a sign-in', () => {
  const problemsOf = (remote: string) => problems({ SITE_REPO: remote });

  it.each([
    '"https://u:hunter2@example.com/o/r.git"',
    "'https://u:hunter2@example.com/o/r.git'",
    ' https://u:hunter2@example.com/o/r.git',
    'https://u:hunter2@example.com/o/r.git\n',
  ])('refuses %j for its quotes or its space, without quoting it', (remote) => {
    expect(problemsOf(remote)).toEqual([
      'SITE_REPO must have no quotes and no space around it',
    ]);
  });

  // The clone keeps the address in its config, where the site's code can read it.
  it.each([
    'https://u:hunter2@example.com/o/r.git',
    'https://:hunter2@example.com/o/r.git',
    'https://hunter2:@example.com/o/r.git',
    'https:/u:hunter2@example.com/o/r.git',
    'ssh://git:hunter2@example.com/o/r.git',
  ])(
    'refuses the password of %s, without quoting it, and names GIT_TOKEN',
    (remote) => {
      expect(problemsOf(remote)).toEqual([
        'SITE_REPO must have no password in its address: set GIT_TOKEN instead',
      ]);
    },
  );

  it.each([
    'https://example.com/o/r.git',
    'https://example.com:8443/o/r@v1.git',
    'ssh://git@example.com:22/o/r.git',
    'git@example.com:o/r.git',
  ])('passes %s, which has no sign-in that can be a secret', (remote) => {
    expect(problemsOf(remote)).toEqual([]);
  });

  const NO_NAME =
    'SITE_REPO must have no user name in its address when GIT_TOKEN is not set: a user name can be a token, so set GIT_TOKEN instead';
  const NO_TOKEN =
    'SITE_REPO must have no token in its address: set GIT_TOKEN instead';

  it.each([
    'https://hunter2@example.com/o/r.git',
    'http://hunter2@127.0.0.1/r',
  ])(
    'refuses the user name of %s without GIT_TOKEN, and passes it with one',
    (SITE_REPO) => {
      expect(problems({ SITE_REPO })).toEqual([NO_NAME]);
      expect(problems({ SITE_REPO, GIT_TOKEN: '' })).toEqual([NO_NAME]);
      expect(problems({ SITE_REPO, GIT_TOKEN: 'a-token-1' })).toEqual([]);
    },
  );

  it.each([
    'ghp_',
    'gho_',
    'ghu_',
    'ghs_',
    'ghr_',
    'github_pat_',
    'glpat-',
    '%67hp_',
  ])(
    'refuses a user name that starts with %s, also with GIT_TOKEN set',
    (start) => {
      const SITE_REPO = `https://${start}hunter2@example.com/o/r.git`;
      expect(problems({ SITE_REPO })).toEqual([NO_TOKEN]);
      expect(problems({ SITE_REPO, GIT_TOKEN: 'a-token-1' })).toEqual([
        NO_TOKEN,
      ]);
    },
  );

  // Git may use these, so they pass. Nothing about them is printed.
  it.each([
    'git::https://u:hunter2@example.com/o/r.git',
    'u:hunter2@github.com:o/r.git',
    'https://u:12/hunter2@example.com/o/r.git',
  ])('passes %s with no message', (remote) => {
    expect(problemsOf(remote)).toEqual([]);
  });
});

describe('the public URLs', () => {
  it.each(['CMS_PUBLIC_URL', 'PREVIEW_PUBLIC_URL'])(
    'refuses a %s that is malformed or has a path',
    (name) => {
      for (const url of [
        'cms.example.com',
        'ftp://cms.example.com',
        'https://user:hunter2@cms.example.com',
        'https://x.example.com/cms',
        'https://x.example.com?a=1',
      ]) {
        expect(problems({ [name]: url })).toEqual([`${name} ${ORIGIN_RULE}`]);
      }
    },
  );

  it.each(['http://127.0.0.1:4400', 'https://[::1]', 'https://203.0.113.7'])(
    'refuses the IP address %s',
    (url) => {
      expect(problems({ CMS_PUBLIC_URL: url })).toEqual([
        'CMS_PUBLIC_URL must name a host, not an IP address',
      ]);
    },
  );

  it.each([
    'https://.example.com',
    'https://cms..example.com',
    'https://cms.example.com..',
  ])('refuses %s, which has an empty label', (url) => {
    expect(problems({ CMS_PUBLIC_URL: url })).toEqual([
      'CMS_PUBLIC_URL must name a host with no empty label',
    ]);
  });

  it('refuses http on a public name, and keeps the file value out of the merge', () => {
    const deployment = hosted({
      ...URLS,
      CMS_PUBLIC_URL: 'http://cms.example.com',
    });
    expect(deployment.problems.map((problem) => problem.message)).toEqual([
      `CMS_PUBLIC_URL ${HTTPS_RULE}`,
    ]);
    expect(deployment.overrides.origins).toEqual({ preview: PREVIEW });
  });

  it('refuses one host for both, whatever the port', () => {
    expect(pair(CMS, 'https://cms.example.com.:8443')).toEqual([
      'PREVIEW_PUBLIC_URL must name another host than CMS_PUBLIC_URL: one host shares its cookies',
    ]);
  });

  it.each([
    ['https://cms.example.com', 'https://preview.example.org'],
    ['https://cms-demo.fly.dev', 'https://preview-demo.fly.dev'],
    ['https://a.co.uk', 'https://b.co.uk'],
    ['http://cms.localhost', 'https://preview.example.com'],
    ['https://cms', 'https://preview'],
  ])('refuses %s with %s: two registrable domains', (cms, preview) => {
    expect(pair(cms, preview)).toEqual([DOMAIN_PROBLEM]);
  });

  it.each([
    ['https://cms.example.co.uk', 'https://preview.example.co.uk'],
    ['https://cms.demo.fly.dev', 'https://preview.demo.fly.dev'],
    ['http://cms.localhost:4400', 'http://preview.localhost:4401'],
    ['http://localhost:4400', 'http://preview.localhost:4400'],
  ])('passes %s with %s', (cms, preview) => {
    expect(pair(cms, preview)).toEqual([]);
  });

  it('reports every problem at once', () => {
    expect(
      problems(
        {
          CMS_PUBLIC_URL: 'nonsense',
          PREVIEW_PUBLIC_URL: 'http://preview.example.com',
          PORT: '0',
          SITE_ID: 'A',
          DATA_DIR: 'data',
        },
        writable,
      ),
    ).toEqual([
      `CMS_PUBLIC_URL ${ORIGIN_RULE}`,
      `PREVIEW_PUBLIC_URL ${HTTPS_RULE}`,
      'SITE_ID must be lower-case letters, digits and hyphens, starting with a letter or digit',
      'PORT must be a number from 1 to 65535',
      'DATA_DIR must be an absolute path',
    ]);
  });
});

describe('PORT', () => {
  it.each([
    ['1', 1],
    ['8080', 8080],
    ['65535', 65535],
  ])('takes %s', (text, port) => {
    expect(hosted({ ...URLS, PORT: text }).port).toBe(port);
  });

  it.each(['0', '65536', '-1', '80.5', '1e3', ' 80', 'http'])(
    'refuses %j',
    (text) => {
      expect(problems({ PORT: text })).toEqual([
        'PORT must be a number from 1 to 65535',
      ]);
      expect(hosted({ ...URLS, PORT: text }).port).toBeUndefined();
    },
  );

  it('refuses 4401, where the preview node listens', () => {
    expect(problems({ PORT: '4401' })).toEqual([
      'PORT must not be 4401: the preview node listens there',
    ]);
  });
});

describe('DATA_DIR', () => {
  it('takes a writable folder at an absolute path', () => {
    const deployment = hosted({ ...URLS, DATA_DIR: '/srv/cms' });
    expect(deployment.dataDir).toBe('/srv/cms');
    expect(deployment.problems).toEqual([]);
  });

  it('refuses a relative path without looking at it', () => {
    const check = vi.fn(writable);
    expect(problems({ DATA_DIR: './data' }, check)).toEqual([
      'DATA_DIR must be an absolute path',
    ]);
    expect(check).not.toHaveBeenCalled();
  });

  it.each<[DataDirState, string]>([
    [
      'missing',
      'does not exist. Mount the volume there: the CMS never creates DATA_DIR',
    ],
    ['not-folder', 'is not a folder'],
    ['not-writable', 'is not writable by this user'],
  ])('refuses a folder that is %s', (state, text) => {
    const env = { DATA_DIR: '/srv/cms' };
    expect(problems(env, () => state)).toEqual([`DATA_DIR /srv/cms ${text}`]);
    expect(hosted({ ...URLS, ...env }, () => state).dataDir).toBeUndefined();
  });
});

describe('mergeDeployment', () => {
  const file = {
    site: 'file-site',
    remote: 'file-remote',
    publish: { buildCheck: 'never' },
    origins: {
      cms: 'http://cms.localhost:4400',
      preview: 'http://preview.localhost:4401',
    },
  };

  it('lets each variable win over the file, and keeps the rest', () => {
    expect(
      mergeDeployment(file, { site: 'env-site', origins: { cms: CMS } }),
    ).toEqual({
      ...file,
      site: 'env-site',
      origins: { cms: CMS, preview: 'http://preview.localhost:4401' },
    });
  });

  it('gives the keys the file leaves out', () => {
    expect(
      mergeDeployment(
        { site: 'file-site' },
        {
          remote: 'env-remote',
          branch: 'live',
          origins: { cms: CMS, preview: PREVIEW },
        },
      ),
    ).toEqual({
      site: 'file-site',
      remote: 'env-remote',
      branch: 'live',
      origins: { cms: CMS, preview: PREVIEW },
    });
  });

  it('adds no origins of its own, and leaves a file that is no object to the schema', () => {
    expect(mergeDeployment({ site: 'a' }, { origins: {} })).toEqual({
      site: 'a',
    });
    for (const raw of [undefined, null, 'text', []]) {
      expect(mergeDeployment(raw, { site: 'b', origins: {} })).toBe(raw);
    }
  });
});

describe('unreportedError', () => {
  const issue = (path: string[]) => ({
    code: 'custom' as const,
    path,
    message: 'bad',
    input: '',
  });
  const error = new ZodError([
    issue(['origins', 'cms']),
    issue(['origins', 'preview']),
    issue(['remote']),
    issue(['git', 'author']),
    issue([]),
  ]);
  const problem = (variable: string) => ({ variable, message: variable });

  it('drops the settings whose variable is already a problem', () => {
    const left = unreportedError(error, [
      problem('CMS_PUBLIC_URL'),
      problem('SITE_REPO'),
      problem('PORT'),
    ]);
    expect((left as ZodError).issues.map((each) => each.path)).toEqual([
      ['origins', 'preview'],
      ['git', 'author'],
      [],
    ]);
  });

  it('drops a missing origins object that a URL problem explains', () => {
    const missing = new ZodError([
      {
        code: 'invalid_type',
        expected: 'object',
        path: ['origins'],
        message: 'expected object',
      },
    ]);
    expect(
      unreportedError(missing, [problem('PREVIEW_PUBLIC_URL')]),
    ).toBeUndefined();
    expect(unreportedError(missing, [problem('SITE_REPO')])).toBeInstanceOf(
      ZodError,
    );
  });

  it('keeps an unknown key of origins while a URL has a problem', () => {
    let error: unknown;
    try {
      parseConfig({
        site: 'demo',
        remote: 'git@example.com:o/r.git',
        previewSiteConfig: 'site.config.ts',
        origins: { previw: 'http://preview.localhost:4401' },
      });
    } catch (caught) {
      error = caught;
    }
    const left = unreportedError(error, [
      problem('CMS_PUBLIC_URL'),
      problem('PREVIEW_PUBLIC_URL'),
    ]);
    expect((left as ZodError).issues).toEqual([
      expect.objectContaining({
        code: 'unrecognized_keys',
        path: ['origins'],
      }),
    ]);
  });

  it('keeps every other error as it is', () => {
    const other = new Error('cannot import');
    expect(unreportedError(other, [problem('SITE_REPO')])).toBe(other);
  });
});
