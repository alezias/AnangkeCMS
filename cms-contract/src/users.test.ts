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
    const user = {
      id: 'u',
      email: 'a@example.org',
      name: 'A',
      role: 'owner',
      linked: true,
    };
    expect(usersAnswerSchema.parse({ users: [user] })).toEqual({
      users: [user],
    });
    expect(
      usersAnswerSchema.safeParse({ users: [{ ...user, role: 'x' }] }).success,
    ).toBe(false);
  });

  it('takes the email and the role of a new user, and no name', () => {
    expect(
      addUserRequestSchema.parse({ email: 'a', name: 'A', role: 'editor' }),
    ).toEqual({ email: 'a', role: 'editor' });
  });

  it('names the field that is wrong', () => {
    expect(messageOf(addUserRequestSchema.safeParse({}))).toEqual([
      [['email'], 'must be a string'],
      [['role'], 'must be "owner" or "editor"'],
    ]);
    expect(messageOf(addUserRequestSchema.safeParse(null))).toEqual([
      [[], 'Body must be a JSON object with "email" and "role"'],
    ]);
    expect(messageOf(changeRoleRequestSchema.safeParse({ role: 1 }))).toEqual([
      [['role'], 'must be "owner" or "editor"'],
    ]);
    expect(messageOf(changeRoleRequestSchema.safeParse(1))).toEqual([
      [[], 'Body must be a JSON object with "role"'],
    ]);
  });
});
