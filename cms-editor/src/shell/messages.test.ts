import { describe, expect, it } from 'vitest';
import { en } from '../strings/en.ts';
import { errorLineOf, messageOf, renderFailureText } from './messages.ts';

describe('messageOf', () => {
  it('reads the message of a JSON answer', () => {
    expect(
      messageOf('{"error":"x","code":"x","message":"the render broke"}'),
    ).toBe('the render broke');
  });

  it('returns the body, trimmed, when it is not JSON or has no message', () => {
    expect(messageOf('  plain text \n')).toBe('plain text');
    expect(messageOf('{"error":"x"}')).toBe('{"error":"x"}');
    expect(messageOf('{"message":5}')).toBe('{"message":5}');
    expect(messageOf('null')).toBe('null');
    expect(messageOf('"text"')).toBe('"text"');
  });
});

describe('errorLineOf', () => {
  it.each([
    ['Page render failed: x is undefined\nat y', 'x is undefined'],
    ['{"message":"\\nimport failed\\nmore"}', 'import failed'],
    ['A Page render failed: x', 'A Page render failed: x'],
    ['', ''],
  ])('reads %j as %j', (body, line) => {
    expect(errorLineOf(body)).toBe(line);
  });
});

describe('renderFailureText', () => {
  it.each([
    [0, 'TypeError: Failed to fetch'],
    [502, 'Bad Gateway'],
    [503, 'The preview is not available yet. Try again.'],
    [503, ''],
  ])(
    'says the preview is not answering for a render with no answer (%i, %j)',
    (status, body) => {
      expect(renderFailureText(en, '/blog', status, body)).toBe(
        'The preview is not answering. Try Reload preview.',
      );
    },
  );

  it('says a timeout (504) in one sentence', () => {
    expect(renderFailureText(en, '/blog', 504, '{"message":"slow"}')).toBe(
      en.renderTimeout,
    );
  });

  it('gives the first line of a worker that failed to load (503)', () => {
    expect(
      renderFailureText(en, '/blog', 503, '{"message":"TypeError: x\\nat y"}'),
    ).toBe("The site's code did not load: TypeError: x");
  });

  it('shows only the first line of the error, without the opening words of the node', () => {
    expect(
      renderFailureText(en, '/blog', 500, 'Page render failed: broke\n  at x'),
    ).toBe('Could not render /blog: broke');
  });

  it('names the page and the message for any other failure', () => {
    expect(renderFailureText(en, '/blog', 500, '{"message":"bad input"}')).toBe(
      'Could not render /blog: bad input',
    );
  });
});
