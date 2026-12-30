// The join of a draft and what was saved meanwhile, with the editor's rule of when two values are equal.

import { mergeValues as join, type Merged } from 'cms-contract';
import { sameValue } from './draft-store.ts';

export function mergeValues(
  started: unknown,
  mine: unknown,
  theirs: unknown,
  prefer?: 'mine' | 'theirs',
  discriminators?: Iterable<string>,
): Merged {
  return join(started, mine, theirs, prefer, discriminators, sameValue);
}
