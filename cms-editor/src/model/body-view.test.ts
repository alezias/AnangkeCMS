import { describe, expect, it } from 'vitest';
import { type BodyHint, type BodyView, bodyViewOf } from './body-view.ts';

describe('bodyViewOf', () => {
  it.each<[BodyHint | undefined, unknown, BodyView]>([
    [undefined, 'Some text', 'field'],
    [undefined, '', 'add'],
    [undefined, undefined, 'add'],
    [undefined, null, 'add'],
    ['shown', 'Some text', 'field'],
    ['shown', '', 'field'],
    ['shown', undefined, 'field'],
    ['hidden', 'Some text', 'collapsed'],
    ['hidden', '', 'none'],
    ['hidden', undefined, 'none'],
    ['hidden', null, 'none'],
  ])('with the hint %s and the body %j gives %s', (hint, body, view) => {
    expect(bodyViewOf(hint, body)).toBe(view);
  });

  it.each([undefined, 'shown', 'hidden'] as const)(
    'counts a body of one line break as text, with the hint %s',
    (hint) => {
      expect(bodyViewOf(hint, '\n')).toBe(
        hint === 'hidden' ? 'collapsed' : 'field',
      );
    },
  );
});
