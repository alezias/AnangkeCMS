import { describe, expect, it } from 'vitest';
import { safeErrorLine } from './error-line.ts';

const line = (
  text: string,
  options: Parameters<typeof safeErrorLine>[1] = {},
) =>
  safeErrorLine(text, {
    env: {},
    folders: [],
    exists: () => false,
    ...options,
  });

describe('safeErrorLine', () => {
  it('keeps the first line that says something, trimmed', () => {
    expect(line('\n\r\n  broke here  \r\n    at x (y.ts:1)')).toBe(
      'broke here',
    );
    expect(line('a\u2028b')).toBe('a');
    expect(line('')).toBe('');
  });

  it.each([
    'PREVIEW_TOKEN_SECRET',
    'PREVIEW_INTERNAL_SECRET',
    'API_KEY',
    'DB_PASSWORD',
    'GIT_CREDENTIAL',
    'github_token',
    'GH_PAT',
    'PAT',
    'NPM_AUTH',
    'DATABASE_URL',
    'APP_DATABASE_URL',
    'DB_PASSWD',
    'MYSQL_PWD',
    'SENTRY_DSN',
    'AZURE_CONNECTION_STRING',
  ])('replaces the value of %s', (name) => {
    expect(
      line('bad s3cr3t-value and s3cr3t-value', {
        env: { [name]: 's3cr3t-value' },
      }),
    ).toBe('bad *** and ***');
  });

  it('keeps the value of a variable that names no secret, and skips empty and tiny values', () => {
    expect(
      line('a path of abc and xyz', {
        env: { LANG: 'path', A_KEY: '', B_TOKEN: 'abc', C: undefined },
      }),
    ).toBe('a path of abc and xyz');
    expect(
      line('in work and here', {
        env: { PWD: 'work', OLDPWD: 'here', PATH: 'and ', AUTHOR: 'in w' },
      }),
    ).toBe('in work and here');
  });

  it('replaces a longer secret before the shorter one inside it', () => {
    expect(
      line('token-12345678', {
        env: { A_TOKEN: 'token', B_TOKEN: 'token-12345678' },
      }),
    ).toBe('***');
  });

  it('redacts before it takes the first line, and before it cuts', () => {
    expect(line('x abcd\nefgh y', { env: { A_KEY: 'abcd\nefgh' } })).toBe(
      'x *** y',
    );
    const cut = line(`${'a'.repeat(295)} zzzzzzzzzz`, {
      env: { A_KEY: 'zzzzzzzzzz' },
    });
    expect(cut).toBe(`${'a'.repeat(295)} ***`);
  });

  it('cuts a long line at 300 characters', () => {
    expect(line('a'.repeat(300))).toBe('a'.repeat(300));
    expect(line('a'.repeat(301))).toBe(`${'a'.repeat(300)}…`);
  });

  it('removes the sign-in of a URL', () => {
    expect(line('fetch https://user:pw@example.com/x failed')).toBe(
      'fetch https://***@example.com/x failed',
    );
    expect(line('write to a@example.com')).toBe('write to a@example.com');
  });

  it.each([
    [
      'clone https://ghp_abcdef123456@github.com/o/r failed',
      'clone https://***@github.com/o/r failed',
    ],
    ['https://tok@host', 'https://***@host'],
    ['postgres://user:p@ss@host/db', 'postgres://***@host/db'],
    ['redis://:pw@cache:6379', 'redis://***@cache:6379'],
  ])('removes a sign-in of any shape: %s', (text, shown) => {
    expect(line(text)).toBe(shown);
  });

  it.each([
    'token',
    'access_token',
    'api_key',
    'key',
    'client_secret',
    'password',
    'auth',
    'sig',
    'X-Amz-Signature',
    'X-Amz-Credential',
  ])('replaces the value of the query value %s', (name) => {
    expect(line(`GET /a?${name}=abc123&page=2 and /b?x=1&${name}=zz#top`)).toBe(
      `GET /a?${name}=***&page=2 and /b?x=1&${name}=***#top`,
    );
  });

  it('replaces what follows Bearer, and keeps other query values and words', () => {
    expect(line('401 for Bearer eyJhbGci.eyJzdWIi.sig_-+/= sent')).toBe(
      '401 for Bearer *** sent',
    );
    expect(line('authorization: bearer abcdefgh12345')).toBe(
      'authorization: bearer ***',
    );
    expect(line('a Bearer token is missing at /a?page=2&sort=author')).toBe(
      'a Bearer token is missing at /a?page=2&sort=author',
    );
  });

  it('shows the known folders by their short names, with either separator', () => {
    const folders = [
      ['C:\\Users\\Ana Maria\\site', '.'],
      ['C:\\Users\\Ana Maria', '~'],
    ] as const;
    expect(line('no C:\\Users\\Ana Maria\\site\\a.ts here', { folders })).toBe(
      'no .\\a.ts here',
    );
    expect(line('no C:/Users/Ana Maria/x', { folders })).toBe('no ~/x');
    expect(
      line('no C:\\Users\\Anabel', { folders: [['C:\\Users\\Ana', '~']] }),
    ).toBe('no Anabel');
  });

  it('skips a folder that is empty or a root', () => {
    expect(
      line('a / b', {
        folders: [
          ['', 'x'],
          ['/', 'y'],
        ],
      }),
    ).toBe('a / b');
  });

  it.each([
    ['C:\\work\\repo\\src\\a.ts:3:1 broke', 'a.ts:3:1 broke'],
    ['at d:/work/repo/a.ts', 'at a.ts'],
    ['open \\\\host\\share\\a.json', 'open a.json'],
    ["open 'C:\\Program Files\\x\\a.json'", "open 'a.json'"],
    ['import "file:///C:/work/a.mjs"', 'import "a.mjs"'],
  ])('cuts a Windows path to its file: %s', (text, shown) => {
    expect(line(text)).toBe(shown);
  });

  it('cuts a path of this machine to its file, and keeps a URL path', () => {
    const exists = (folder: string) => folder === '/srv';
    expect(line("ENOENT: open '/srv/data/a b/x.json'", { exists })).toBe(
      "ENOENT: open 'x.json'",
    );
    expect(line('(/srv/data/x.ts:1:2)', { exists })).toBe('(x.ts:1:2)');
    expect(line('file:///srv/data/x.mjs', { exists })).toBe('x.mjs');
    expect(line('no page at /blog/my-post', { exists })).toBe(
      'no page at /blog/my-post',
    );
    expect(line("no page at '/blog/my-post'", { exists })).toBe(
      "no page at '/blog/my-post'",
    );
    expect(line('see https://example.com/srv/a', { exists })).toBe(
      'see https://example.com/srv/a',
    );
    expect(line('src/srv/a and ./srv/b', { exists })).toBe(
      'src/srv/a and ./srv/b',
    );
  });

  it('uses the environment and the folders of this process by default', () => {
    process.env.ERROR_LINE_TOKEN = 'from-the-environment';
    try {
      expect(safeErrorLine(`from-the-environment in ${process.cwd()}`)).toBe(
        '*** in .',
      );
    } finally {
      delete process.env.ERROR_LINE_TOKEN;
    }
  });
});
