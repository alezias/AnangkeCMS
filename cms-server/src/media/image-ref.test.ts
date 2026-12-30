import { describe, expect, it } from 'vitest';
import { imageRefOf } from './image-ref.ts';

const HOLDING = 'src/content/authors/ana.json';

describe('imageRefOf', () => {
  it.each([
    ['src/assets/a.png', undefined, '../../assets/a.png'],
    ['src/content/authors/a.png', undefined, './a.png'],
    ['src/content/authors/pics/a.png', '', './pics/a.png'],
    ['src/content/authors/a.png', 'old.png', 'a.png'],
    ['src/content/authors/pics/a.png', 'pics/old.png', 'pics/a.png'],
    ['src/assets/a.png', 'old.png', '../../assets/a.png'],
    ['src/content/authors/a.png', './old.png', './a.png'],
    ['src/content/authors/a.png', '../old.png', './a.png'],
    ['src/content/authors/a.png', '/images/old.png', './a.png'],
    ['src/content/authors/a.png', '~/assets/old.png', './a.png'],
    ['src/content/authors/a.png', '@/assets/old.png', './a.png'],
    ['src/content/authors/a.png', 'https://x.example/a.png', './a.png'],
    ['src/content/authors/a.png', 7, './a.png'],
    ['src/assets/a.png', '/src/assets/old.png', '/src/assets/a.png'],
    ['assets/a.png', '/src/assets/old.png', '../../../assets/a.png'],
  ])('names %s as the value %j is written', (file, current, expected) => {
    expect(imageRefOf(HOLDING, file, current)).toBe(expected);
  });
});
