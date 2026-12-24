import { describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import { describeError } from './describe-error.ts';

describe('describeError', () => {
  it('prints each config problem on its own line, with its path', () => {
    const error = new ZodError([
      {
        code: 'custom',
        path: ['origins', 'cms'],
        message: 'bad origin',
        input: '',
      },
      { code: 'custom', path: [], message: 'root problem', input: undefined },
    ]);
    expect(describeError(error)).toBe('origins.cms: bad origin\nroot problem');
  });

  it('prints the message of an error, and the text of anything else', () => {
    expect(describeError(new Error('clone failed'))).toBe('clone failed');
    expect(describeError('plain text')).toBe('plain text');
  });
});
