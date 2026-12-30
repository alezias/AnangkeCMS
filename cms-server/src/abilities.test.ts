import { describe, expect, it } from 'vitest';
import {
  asUser,
  canSwitchUser,
  readProcessStatus,
  withoutAbilities,
} from './abilities.ts';

const statusWith = (ambient: string) =>
  `Name:\tnode\nCapBnd:\t00000000000000e0\nCapAmb:\t${ambient}\nNoNewPrivs:\t0\n`;
const NONE = statusWith('0000000000000000');
const THREE = statusWith('00000000000000e0');
const GIT = { command: 'git', args: ['status', '--short'] };

describe('canSwitchUser', () => {
  it.each([
    ['all three abilities', THREE, true],
    ['more than the three', statusWith('000001ffffffffff'), true],
    ['no KILL', statusWith('00000000000000c0'), false],
    ['no SETUID', statusWith('0000000000000060'), false],
    ['none', NONE, false],
    ['no status to read', '', false],
  ])('with %s', (_name, status, expected) => {
    expect(canSwitchUser(status)).toBe(expected);
  });
});

describe('withoutAbilities', () => {
  it('drops the abilities of the server before the program starts', () => {
    expect(withoutAbilities(GIT, THREE)).toStrictEqual({
      command: '/usr/bin/setpriv',
      args: [
        '--inh-caps=-all',
        '--ambient-caps=-all',
        '--',
        'git',
        'status',
        '--short',
      ],
    });
  });

  it('changes nothing for a server that has none, which is every one outside the image', () => {
    expect(withoutAbilities(GIT, NONE)).toStrictEqual(GIT);
    expect(withoutAbilities(GIT)).toStrictEqual(GIT);
  });
});

describe('asUser', () => {
  it('runs the program as the user, with its groups, no abilities and no way to gain any', () => {
    expect(asUser('site', GIT)).toStrictEqual({
      command: '/usr/bin/setpriv',
      args: [
        '--reuid=site',
        '--regid=site',
        '--init-groups',
        '--inh-caps=-all',
        '--ambient-caps=-all',
        '--no-new-privs',
        '--',
        'git',
        'status',
        '--short',
      ],
    });
  });
});

describe('readProcessStatus', () => {
  it('is empty for a process that is not there', () => {
    expect(readProcessStatus(2 ** 30)).toBe('');
  });

  it.skipIf(process.platform !== 'linux')(
    'reads the status of this process',
    () => {
      expect(readProcessStatus()).toContain(`\nPid:\t${process.pid}\n`);
    },
  );
});
