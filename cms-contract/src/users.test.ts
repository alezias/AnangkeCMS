import { describe, expect, it } from 'vitest';
import {
  addUserRequestSchema,
  changeRoleRequestSchema,
  usersAnswerSchema,
} from './users.ts';

const messageOf = (result: {
  error?: { issues: { path: PropertyKey[]; message: string }[] } | undefined;
}) => result.error?.issues.map((issue) => [issue.path, issue.message]);

describe('the users of a site', () => {
  it('reads an answer', () => {
    const user = { id: 'u', email: 'a@example.org', name: 'A', role: 'owner' };
    expect(usersAnswerSchema.parse({ users: [user] })).toEqual({
      users: [user],
    });
    expect(
      usersAnswerSchema.safeParse({ users: [{ ...user, role: 'x' }] }).success,
    ).toBe(false);
  });

  it('trims the name of a new user', () => {
    expect(
      addUserRequestSchema.parse({ email: 'a', name: ' A ', role: 'editor' }),
    ).toEqual({ email: 'a', name: 'A', role: 'editor' });
  });

  it.each([
    ['an empty name', '', 'must not be empty'],
    ['a blank name', '   ', 'must not be empty'],
    [
      'a name of 101 characters',
      'a'.repeat(101),
      'must have at most 100 characters',
    ],
  ])('refuses %s', (_what, name, message) => {
    expect(
      messageOf(
        addUserRequestSchema.safeParse({ email: 'a', name, role: 'editor' }),
      ),
    ).toEqual([[['name'], message]]);
  });

  it('takes a name of 100 characters', () => {
    const user = { email: 'a', name: 'a'.repeat(100), role: 'editor' };
    expect(addUserRequestSchema.parse(user)).toEqual(user);
  });

  it('names the field that is wrong', () => {
    expect(messageOf(addUserRequestSchema.safeParse({}))).toEqual([
      [['email'], 'must be a string'],
      [['name'], 'must be a string'],
      [['role'], 'must be "owner" or "editor"'],
    ]);
    expect(messageOf(addUserRequestSchema.safeParse(null))).toEqual([
      [[], 'Body must be a JSON object with "email", "name" and "role"'],
    ]);
    expect(messageOf(changeRoleRequestSchema.safeParse({ role: 1 }))).toEqual([
      [['role'], 'must be "owner" or "editor"'],
    ]);
    expect(messageOf(changeRoleRequestSchema.safeParse(1))).toEqual([
      [[], 'Body must be a JSON object with "role"'],
    ]);
  });
});
