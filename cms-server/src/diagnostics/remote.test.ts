import { describe, expect, it } from 'vitest';
import {
  echoesOf,
  SIGN_IN,
  UNCLEAR_REMOTES,
} from '../../test/helpers/remote-forms.ts';
import {
  credentialsOf,
  HIDDEN,
  hideLocalPath,
  queryAndFragmentTextOf,
  queryValuesOf,
  remoteWithoutSignIn,
  signInValuesOf,
  withoutSignIn,
} from './remote.ts';

describe('remoteWithoutSignIn', () => {
  it.each([
    ['https://ghp_token@host/r.git', 'https://host/r.git'],
    ['https://host/r.git?token=abc', 'https://host/r.git'],
    ['https://u:hunter2@host/r.git?x=1#y', 'https://host/r.git'],
    ['ssh://git@host:2222/org/r.git', 'ssh://host:2222/org/r.git'],
    ['https://host/org/r.git', 'https://host/org/r.git'],
    ['git@host:org/r.git', 'host:org/r.git'],
    ['host:org/r.git', 'host:org/r.git'],
    ['work:/srv/r.git', 'work:/srv/r.git'],
    ['/srv/my remotes/r.git', '/srv/my remotes/r.git'],
    ['C:\\remotes\\r.git', 'C:\\remotes\\r.git'],
    ['../r.git', '../r.git'],
    ['git@host:owner/repo.git', 'host:owner/repo.git'],
    ['work-alias:~alice/repo.git', 'work-alias:~alice/repo.git'],
    ['https://[::1]:8443/org/r.git', 'https://[::1]:8443/org/r.git'],
    [
      'https://org@dev.azure.com/org/a%20project/_git/repo',
      'https://dev.azure.com/org/a%20project/_git/repo',
    ],
    ['https://bücher.example/r.git', 'https://bücher.example/r.git'],
    ['file:///C:/remotes/r.git', 'file:///C:/remotes/r.git'],
  ])('shows %s as %s', (remote, shown) => {
    expect(remoteWithoutSignIn(remote)).toBe(shown);
  });

  it.each(UNCLEAR_REMOTES)('shows nothing of %j', (remote) => {
    expect(remoteWithoutSignIn(remote)).toBeUndefined();
  });
});

describe('signInValuesOf', () => {
  it.each([
    ['https://user:token@host/r.git?k=abcd1234', ['user', 'token', 'abcd1234']],
    ['https://a%40b:p%21@host/r.git', ['a%40b', 'a@b', 'p%21', 'p!']],
    ['https://a%zz@host/r.git', ['a%zz']],
    ['ssh://git:pw@host/r.git', ['pw']],
    ['https://alice:git@host/r.git', ['alice', 'git']],
    ['deploy@host:org/r.git', ['deploy']],
    ['git@host:org/r.git', []],
    ['/srv/r.git', []],
    ['u:pw@host:org/r.git', []],
  ])('gives what must not show of %s', (remote, values) => {
    expect(signInValuesOf(remote)).toEqual(values);
  });
});

describe('withoutSignIn', () => {
  it.each(UNCLEAR_REMOTES)('hides every text about %j', (remote) => {
    expect(withoutSignIn(echoesOf(remote), remote)).toBe(HIDDEN);
    expect(echoesOf(remote)).toContain(SIGN_IN);
  });

  it.each([
    [
      'https://alice:hunter2@host/r.git?k=abcd1234',
      "fatal: unable to access 'https://***@host/r.git?k=abcd1234': 403",
      "fatal: unable to access 'https://host/r.git': 403",
    ],
    [
      'ssh://git:hunter2@host/r.git',
      'git:hunter2@host: Permission denied (publickey).',
      'host: Permission denied (publickey).',
    ],
    [
      'deploy@host:org/r.git',
      'deploy@host: Permission denied (publickey).',
      'host: Permission denied (publickey).',
    ],
    [
      'git@host:org/r.git',
      'git@host: git fetch failed',
      'git@host: git fetch failed',
    ],
    [
      'C:/remotes/r.git',
      "fatal: 'C:/remotes/r.git' is not a repository",
      "fatal: 'C:/remotes/r.git' is not a repository",
    ],
  ])('keeps the error of %s readable', (remote, text, shown) => {
    expect(withoutSignIn(text, remote)).toBe(shown);
  });

  it('removes the other secrets too', () => {
    expect(
      withoutSignIn('seen token-value', 'https://host/r.git', ['token-value']),
    ).toBe('seen ***');
  });
});

describe('credentialsOf', () => {
  it('gives the user name and the password of a URL', () => {
    expect(credentialsOf('https://user:token@host/repo.git?x=1')).toEqual([
      'user',
      'token',
    ]);
  });

  it('gives a user name alone, such as a token used as the user', () => {
    expect(credentialsOf('https://ghp_token@host/repo.git')).toEqual([
      'ghp_token',
    ]);
  });

  it('gives a password alone, with an empty user name', () => {
    expect(credentialsOf('https://:secret@host/repo.git')).toEqual(['secret']);
  });

  it('splits at the first colon, so a password may hold colons', () => {
    expect(credentialsOf('https://user:a:b@host/repo.git')).toEqual([
      'user',
      'a:b',
    ]);
  });

  it('takes the user info up to the last at sign before the path', () => {
    expect(credentialsOf('https://user:p@ss@host/repo.git')).toEqual([
      'user',
      'p@ss',
    ]);
  });

  it('gives nothing for a URL with no user info', () => {
    expect(credentialsOf('https://host/repo.git')).toEqual([]);
  });

  it('gives nothing for an empty user info', () => {
    expect(credentialsOf('https://@host/repo.git')).toEqual([]);
  });

  it('gives nothing for an scp-like or a local remote', () => {
    expect(credentialsOf('git@host:org/repo.git')).toEqual([]);
    expect(credentialsOf('/srv/remotes/repo.git')).toEqual([]);
  });
});

describe('queryValuesOf', () => {
  it('gives the values of the query string that are long enough to be a secret', () => {
    expect(
      queryValuesOf('https://host/repo.git?token=abcd1234&x=1&sig=wxyz'),
    ).toEqual(['abcd1234', 'wxyz']);
  });

  it('gives a value of four characters and not one of three', () => {
    expect(queryValuesOf('https://host/r.git?a=abcd&b=abc')).toEqual(['abcd']);
  });

  it('stops at the fragment', () => {
    expect(queryValuesOf('https://host/r.git?a=abcdef#frag-ment')).toEqual([
      'abcdef',
    ]);
  });

  it('does not read a question mark after the first hash as a query', () => {
    expect(
      queryValuesOf('https://example.org/demo.git#section?detail=abcdef'),
    ).toEqual([]);
  });

  it('gives nothing without a query, and nothing for a remote with no scheme', () => {
    expect(queryValuesOf('https://host/r.git')).toEqual([]);
    expect(queryValuesOf('git@host:org/r.git?x=abcdef')).toEqual([]);
  });
});

describe('queryAndFragmentTextOf', () => {
  it('gives the query with its question mark, and the fragment with its hash', () => {
    expect(queryAndFragmentTextOf('https://host/repo?t=.,;#frag')).toEqual([
      '?t=.,;',
      '#frag',
    ]);
  });

  it('reads a question mark after the first hash as part of the fragment', () => {
    expect(
      queryAndFragmentTextOf('https://example.org/demo.git#section?detail'),
    ).toEqual(['#section?detail']);
  });

  it('gives nothing for a remote with no query or fragment, empty ones, or no scheme', () => {
    expect(queryAndFragmentTextOf('https://host/repo.git')).toEqual([]);
    expect(queryAndFragmentTextOf('https://host/repo.git?#')).toEqual([]);
    expect(queryAndFragmentTextOf('git@host:org/r.git?x=1#y')).toEqual([]);
  });
});

describe('hideLocalPath', () => {
  it.each([
    ['/srv/remotes/site.git', '<local path>/site.git'],
    ['C:\\remotes\\site.git', '<local path>/site.git'],
    ['c:/remotes/site.git', '<local path>/site.git'],
    ['\\\\server\\share\\site.git', '<local path>/site.git'],
  ])('shows only the last name of the absolute path %s', (path, shown) => {
    expect(hideLocalPath(path)).toBe(shown);
  });

  it.each([
    'https://host/repo.git',
    'git@host:org/repo.git',
    '.\\remote.git',
    './remote.git',
    '~/remote.git',
  ])('keeps %s as it is', (remote) => {
    expect(hideLocalPath(remote)).toBe(remote);
  });
});
