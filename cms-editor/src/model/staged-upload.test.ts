import { describe, expect, it } from 'vitest';
import { holdsUpload, namesUpload, savedNameOf } from './staged-upload.ts';

const HASH = '0123456789abcdef'.repeat(4);
const STAGED = `http://cms.localhost:4400/media/staging/${HASH}.png`;

describe('savedNameOf', () => {
  it('is the first 16 characters of the hash, a dot and the format, for a staging address', () => {
    expect(savedNameOf(STAGED)).toBe('0123456789abcdef.png');
    expect(savedNameOf(`https://site.example/media/staging/${HASH}.webp`)).toBe(
      '0123456789abcdef.webp',
    );
  });

  it.each([
    ['a path of the site', `/images/${HASH}.png`],
    [
      'a name that is not a hash',
      'http://cms.localhost:4400/media/staging/abc.png',
    ],
    [
      'a hash one character short',
      `http://cms.localhost:4400/media/staging/${HASH.slice(1)}.png`,
    ],
    [
      'a hash with an upper-case letter',
      `http://cms.localhost:4400/media/staging/${HASH.slice(0, 63)}A.png`,
    ],
    ['a query after the name', `${STAGED}?v=1`],
    ['a fragment after the name', `${STAGED}#x`],
    ['another folder', `http://cms.localhost:4400/media/saved/${HASH}.png`],
    ['no name after the folder', 'http://cms.localhost:4400/media/staging/'],
    [
      'a scheme that is not http',
      `ftp://cms.localhost:4400/media/staging/${HASH}.png`,
    ],
    ['an empty text', ''],
  ])('is undefined for %s', (_name, address) => {
    expect(savedNameOf(address)).toBeUndefined();
  });
});

describe('namesUpload', () => {
  it.each([
    ['a relative path', `../assets/0123456789abcdef.png`],
    ['a path in the same folder', './0123456789abcdef.png'],
    ['the bare file name', '0123456789abcdef.png'],
    ['a deeper path', 'media/images/0123456789abcdef.png'],
  ])('names the upload when the value is %s', (_name, value) => {
    expect(namesUpload(STAGED, value)).toBe(true);
  });

  it.each([
    ['another id', '../assets/fedcba9876543210.png'],
    ['another format', '../assets/0123456789abcdef.jpg'],
    ['a name one character short', '../assets/0123456789abcde.png'],
    ['the whole hash', `../assets/${HASH}.png`],
    ['a suffix after the format', '../assets/0123456789abcdef.png.bak'],
    ['the name with a folder after it', '0123456789abcdef.png/x'],
    ['an empty text', ''],
  ])('does not name the upload when the value is %s', (_name, value) => {
    expect(namesUpload(STAGED, value)).toBe(false);
  });

  it('does not name anything for a value that is not a text', () => {
    expect(
      [undefined, null, 1, ['0123456789abcdef.png']].map((value) =>
        namesUpload(STAGED, value),
      ),
    ).toStrictEqual([false, false, false, false]);
  });

  it('does not name anything for an address that is not a staging address', () => {
    expect(
      namesUpload('/images/0123456789abcdef.png', '../0123456789abcdef.png'),
    ).toBe(false);
  });
});

describe('holdsUpload', () => {
  it('holds an upload by its address, or by a path that names its file', () => {
    expect(holdsUpload(STAGED, STAGED)).toBe(true);
    expect(holdsUpload('../assets/0123456789abcdef.png', STAGED)).toBe(true);
  });

  it('holds an upload anywhere in a list or an object', () => {
    const saved = {
      title: 'A',
      hero: { art: ['../b.png', '../assets/0123456789abcdef.png'] },
    };
    expect(holdsUpload(saved, STAGED)).toBe(true);
    expect(holdsUpload([{ cover: STAGED }], STAGED)).toBe(true);
  });

  it.each([
    ['another upload', { cover: '../assets/fedcba9876543210.png' }],
    ['no value at all', undefined],
    ['null', null],
    ['a number', 7],
    ['an object of other values', { cover: '../b.png', list: [1, null] }],
    ['an empty list', []],
  ])('does not hold the upload when the saved value is %s', (_name, saved) => {
    expect(holdsUpload(saved, STAGED)).toBe(false);
  });
});
