import { describe, expect, it } from 'vitest';
import { askedLine, fieldInWords, parseAsked } from './asked.ts';

const withoutName = (line: string) => line.replace('CMS-Asked: ', '');

describe('askedLine', () => {
  it('writes the key and the paths as JSON on one line', () => {
    expect(
      askedLine('trails/a: b\nc', [
        ['data', 'x.y'],
        ['stops', 0],
      ]),
    ).toBe(
      'CMS-Asked: {"key":"trails/a: b\\nc","fields":[["data","x.y"],["stops",0]]}',
    );
  });
});

describe('parseAsked', () => {
  it('reads back a key with spaces and colons, and a later line for a key wins', () => {
    const lines = [
      askedLine('trails/a: b c', [['old']]),
      askedLine('trails/z', [[]]),
      askedLine('trails/a: b c', [['stops', 0]]),
    ];
    expect(parseAsked(`${lines.map(withoutName).join('\n')}\n`)).toStrictEqual(
      new Map([
        ['trails/a: b c', [['stops', 0]]],
        ['trails/z', [[]]],
      ]),
    );
  });

  it.each([
    '',
    'not json',
    'null',
    '3',
    '{"key":"a"}',
    '{"fields":[["x"]]}',
    '{"key":1,"fields":[["x"]]}',
    '{"key":"a","fields":"x"}',
    '{"key":"a","fields":[]}',
    '{"key":"a","fields":["x"]}',
    '{"key":"a","fields":[["x"],[null]]}',
    '{"key":"a","fields":[["x",-1]]}',
    '{"key":"a","fields":[["x",1.5]]}',
  ])('ignores the line %j', (line) => {
    expect(parseAsked(line)).toStrictEqual(new Map());
  });
});

describe('fieldInWords', () => {
  it.each([
    [['title'], 'json', 'title'],
    [['season', 'from'], 'yaml', 'season › from'],
    [['stops', 2, 'name'], 'json', 'stops › item 3 › name'],
    [['data', 'title'], 'md', 'title'],
    [['data', 'title'], 'mdx', 'title'],
    [['data', 'title'], 'json', 'data › title'],
    [['body'], 'md', 'body'],
    [[], 'json', ''],
    [['a\n\nCMS-Overwrote: b\u0000 '], undefined, 'a CMS-Overwrote: b'],
  ] as const)('puts %j of %s as %j', (path, format, words) => {
    expect(fieldInWords(path, format)).toBe(words);
  });
});
