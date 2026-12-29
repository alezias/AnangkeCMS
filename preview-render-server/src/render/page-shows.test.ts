import type { ProbeToken } from 'preview-protocol';
import { describe, expect, it } from 'vitest';
import {
  SHORTEST_VALUE,
  shownByMarkers,
  shownByValues,
  shownParts,
} from './page-shows.ts';

const token = (
  document: string,
  kind: ProbeToken['kind'] = 'string',
): ProbeToken => ({ document, path: ['title'], kind });

const page = (body: string, head = '') =>
  `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;

describe('shownParts', () => {
  it('takes the text of the body with escapes read and white space as one space', () => {
    expect(
      shownParts(page('  <h1>Fish &amp;\n  <em>tides</em></h1>')),
    ).toStrictEqual({
      text: 'Fish & tides',
      pieces: ['  ', 'Fish &\n  ', 'tides'],
      edges: new Set([0, 7, 12]),
      images: '',
    });
  });

  it('leaves out the head, scripts, styles, templates, comments and noscript', () => {
    const html = page(
      '<script>a</script><style>b</style><template><p>c</p></template><!-- d --><noscript><img src="/e.png"></noscript>f',
      '<title>g</title><meta name="x" content="h">',
    );
    expect(shownParts(html)).toStrictEqual({
      text: 'f',
      pieces: ['f'],
      edges: new Set([1]),
      images: '',
    });
  });

  it('keeps what a closed or hidden container holds', () => {
    const html = page(
      '<details><summary>one</summary> two</details><div hidden> three</div><span class="sr-only"> four</span>',
    );
    expect(shownParts(html).text).toBe('one two three four');
  });

  it('takes the addresses of the images, and no address of a link', () => {
    const html = page(
      '<a href="/link.png"></a><img src="/a.png" srcset="/b.png 2x" alt="alt"><picture><source srcset="/c.webp"></picture>' +
        '<video poster="/d.jpg" src="/film.mp4"></video><svg><image href="/e.svg"></image></svg>' +
        '<div style="color: red; background-image: url(\'/f%20g.png\')"></div><i style="color: red"></i>',
    );
    expect(shownParts(html)).toStrictEqual({
      text: '',
      pieces: [],
      edges: new Set(),
      images: "/a.png /b.png 2x /c.webp /d.jpg /e.svg url('/f g.png')",
    });
  });

  it('gives nothing for a page of frames', () => {
    expect(
      shownParts('<html><frameset><frame></frameset></html>'),
    ).toStrictEqual({ text: '', pieces: [], edges: new Set(), images: '' });
  });
});

describe('shownParts: values in attributes', () => {
  it('takes placeholders and the values of the inputs a person reads', () => {
    const html = page(
      '<textarea placeholder="one"></textarea><input placeholder="two"><input value="three"><input type="SUBMIT" value="four">' +
        '<input type="other" value="five"><a href="/six" title="seven" aria-label="eight"><img alt="nine"></a>' +
        '<button value="ten"></button><option value="eleven"></option>',
    );
    expect(shownParts(html).text).toBe('one two three four five');
  });

  it.each([
    'hidden',
    'password',
    'date',
    'month',
    'week',
    'time',
    'datetime-local',
    'range',
    'color',
    'checkbox',
    'radio',
    'file',
    'image',
  ])('leaves out the value of an input of type %s', (type) => {
    expect(shownParts(page(`<input type="${type}" value="word">`)).text).toBe(
      '',
    );
  });

  it('takes the props of an island only the browser draws, and of no other', () => {
    const island = (client: string, word: string) =>
      `<astro-island client="${client}" props="{&quot;t&quot;:&quot;${word}&quot;}"></astro-island>`;
    const html = page(
      `${island('only', 'drawn')}${island('load', 'served')}<astro-island client="only"></astro-island><div client="only" props="no"></div>`,
    );
    expect(shownParts(html)).toStrictEqual({
      text: '{"t":"drawn"}',
      pieces: ['{"t":"drawn"}'],
      edges: new Set([0, 13]),
      images: '{"t":"drawn"}',
    });
  });

  it('reads the escapes of those props, a line break as a space', () => {
    const props = JSON.stringify('a\nb\rc\td "e" \\f').replaceAll(
      '"',
      '&quot;',
    );
    expect(
      shownParts(
        page(`<astro-island client="only" props="${props}"></astro-island>`),
      ).text,
    ).toBe('"a b c d "e" \\f"');
  });
});

describe('shownByMarkers', () => {
  it('finds the markers of a placeholder, an input and the props of a browser-only island', () => {
    const html = page(
      '<input placeholder="a xcms1x" value="b xcms2x"><astro-island client="only" props="[&quot;xcms3x&quot;]"></astro-island>',
    );
    expect(
      shownByMarkers(html, {
        xcms1x: token('notes/a'),
        xcms2x: token('notes/b'),
        xcms3x: token('notes/c'),
      }),
    ).toStrictEqual(['notes/a', 'notes/b', 'notes/c']);
  });

  it('reads the markers of neighbouring elements apart', () => {
    expect(
      shownByMarkers(page('<h1>a xcms1x</h1><p>xcms2x b</p>'), {
        xcms1x: token('notes/a'),
        xcms2x: token('notes/b'),
      }),
    ).toStrictEqual(['notes/a', 'notes/b']);
  });

  it('names the documents whose markers stand in the text or an image address, once each and sorted', () => {
    const html = page(
      '<p>Hello XCMS1X and xcms2x</p><img src="/_image?href=%2Fa.png%23xcms3x"><a href="/x#xcms4x">go</a><p>xcms9x</p>',
      '<title>xcms5x</title>',
    );
    expect(
      shownByMarkers(html, {
        xcms1x: token('notes/b'),
        xcms2x: token('notes/b'),
        xcms3x: token('notes/a', 'image'),
        xcms4x: token('notes/link'),
        xcms5x: token('notes/head'),
      }),
    ).toStrictEqual(['notes/a', 'notes/b']);
  });
});

describe('shownByValues', () => {
  const shown = (
    body: string,
    value: string,
    kind: ProbeToken['kind'] = 'string',
  ) =>
    shownByValues(
      page(body),
      { xcms1x: token('notes/a', kind) },
      new Map([['xcms1x', value]]),
    );

  it.each([
    ['a text', '<p>Low  tide at\nnoon</p>', 'Low tide\n at noon', 'string'],
    [
      'a text with an escape',
      '<p>Salt &amp; sand</p>',
      'Salt & sand',
      'string',
    ],
    [
      'a Markdown heading',
      '<h2>The harbour</h2>',
      '## The harbour',
      'markdown',
    ],
    [
      'a Markdown line with a link and emphasis',
      '<li>See the old pier</li>',
      'x\n- See the **old** [pier](/pier)',
      'markdown',
    ],
    ['a numbered line', '<li>Cast off</li>', '12. Cast off', 'markdown'],
    ['a quoted line', '<p>Cast off</p>', '> Cast off', 'markdown'],
    ['an escaped character', '<p>2 * 3 boats</p>', '2 \\* 3 boats', 'markdown'],
    ['a line with HTML', '<p>Cast off</p>', '<b>Cast</b> off', 'markdown'],
    [
      'a line with a tag inside a tag',
      '<p>Cast <<b>b>off</b></p>',
      'Cast <<b>b>off</b>',
      'markdown',
    ],
    [
      'a line with a script in it',
      '<p>Cast off</p>',
      'Cast <script>haul()</script>off',
      'markdown',
    ],
    [
      'a Markdown picture the build renamed',
      '<img src="/_astro/gull.Ab1.webp">',
      '![a gull](../img/gull.png)',
      'markdown',
    ],
    ['an image', '<img src="/img/gull.png?v=2">', '/img/gull.png#top', 'image'],
    [
      'an image path in a data file',
      '<img src="/_image?href=%2F_astro%2Fgull.Ab1.png">',
      'images/gull.PNG'.replace('PNG', 'png'),
      'link',
    ],
    [
      'a file with no extension',
      '<img src="/img/gull.">',
      '/img/gull',
      'image',
    ],
  ] as const)('finds %s', (_name, body, value, kind) => {
    expect(shown(body, value, kind)).toStrictEqual(['notes/a']);
  });

  it.each([
    ['a text the page has not', '<p>High tide</p>', 'Low tide', 'string'],
    ['a text only in a link address', '<a href="/pier">x</a>', '/pier', 'link'],
    ['a short text', '<p>cod</p>', 'cod', 'string'],
    ['a short Markdown line', '<p>cod</p>', '# cod', 'markdown'],
    ['another image', '<img src="/img/tern.png">', '/img/gull.png', 'image'],
    ['a short file name', '<img src="/a.p">', '/a.p', 'image'],
    [
      'a name only in the text',
      '<p>/img/gull.png</p>',
      '/img/gull.png',
      'image',
    ],
    [
      'only the address of a Markdown link',
      '<p>nothing</p>',
      '[gull](/img/gull.png)',
      'markdown',
    ],
  ] as const)('does not find %s', (_name, body, value, kind) => {
    expect(shown(body, value, kind)).toStrictEqual([]);
  });

  it.each([
    ['a letter before', '<p>xLow tide</p>'],
    ['a letter with an accent before', '<p>éLow tide</p>'],
    ['a letter of two units before', '<p>a𐐀Low tide</p>'],
    ['a digit before', '<p>High 1Low tide</p>'],
    ['a letter after', '<p>Low tides</p>'],
    ['a letter of two units after', '<p>Low tide𐐀</p>'],
    ['a digit after', '<p>Low tide2</p>'],
    ['a letter on each side, twice', '<p>xLow tide Low tidex</p>'],
  ])('does not find a text with %s', (_name, body) => {
    expect(shown(body, 'Low tide')).toStrictEqual([]);
    expect(shown(body, '## Low tide', 'markdown')).toStrictEqual([]);
  });

  it.each([
    ['signs around it', '<p>High (Low tide), noon</p>'],
    ['neighbouring elements with no space', '<b>x</b><i>Low tide</i><b>x</b>'],
    ['a part of it in an element', '<b>x</b>Low <i>tide</i><b>x</b>'],
    ['another place where it is part of a word', '<p>Low tides, Low tide</p>'],
    ['a word before a line break in props', ''],
  ])('finds a text with %s', (_name, body) => {
    const island =
      '<astro-island client="only" props="{&quot;t&quot;:&quot;High\\nLow tide&quot;}"></astro-island>';
    expect(shown(body || island, 'Low tide')).toStrictEqual(['notes/a']);
  });

  it.each([
    ['Han', '船'],
    ['Han, of two units', '𠀀'],
    ['Hiragana', 'の'],
    ['Katakana', 'カ'],
    ['the long vowel mark', 'ー'],
    ['Thai', 'ก'],
    ['Lao', 'ກ'],
    ['Khmer', 'ក'],
    ['Myanmar', 'က'],
  ])(
    'finds a word right beside a letter of a script with no spaces between words: %s',
    (_name, letter) => {
      expect(shown(`<p>${letter}Tide</p>`, 'Tide')).toStrictEqual(['notes/a']);
      expect(shown(`<p>Tide${letter}</p>`, 'Tide')).toStrictEqual(['notes/a']);
      // A letter of a script with spaces on the other side still makes it a part of a word.
      expect(shown(`<p>${letter}Tides</p>`, 'Tide')).toStrictEqual([]);
      expect(shown(`<p>xTide${letter}</p>`, 'Tide')).toStrictEqual([]);
    },
  );

  it('finds a value inside a sentence without spaces, but not beside a digit of its script', () => {
    expect(shown('<p>今日は満潮時刻を見る。</p>', '満潮時刻')).toStrictEqual([
      'notes/a',
    ]);
    expect(shown('<p>๓Tide</p>', 'Tide')).toStrictEqual([]);
    expect(shown('<p>Tide๓</p>', 'Tide')).toStrictEqual([]);
  });

  it('does not find a word inside a longer one', () => {
    expect(shown('<p>The leftover rope</p>', 'left')).toStrictEqual([]);
  });

  it('counts only the fields it is given, when it is given any', () => {
    const tokens = {
      xcms1x: { ...token('notes/a'), path: ['title'] },
      xcms2x: { ...token('notes/a'), path: ['list', 0] },
      xcms3x: { ...token('notes/b'), path: ['title'] },
      xcms4x: { ...token('constructor'), path: ['title'] },
    };
    const values = new Map([
      ['xcms1x', 'first'],
      ['xcms2x', 'second'],
      ['xcms3x', 'third'],
      ['xcms4x', 'fourth'],
    ]);
    const found = (body: string, only: Record<string, (string | number)[][]>) =>
      shownByValues(page(body), tokens, values, only);
    const all = '<p>first second third fourth</p>';
    expect(found(all, { 'notes/a': [['list', 0]] })).toStrictEqual(['notes/a']);
    expect(
      found('<p>first third</p>', { 'notes/a': [['list', 0]] }),
    ).toStrictEqual([]);
    // The step of a list is a number, not its text.
    expect(found(all, { 'notes/a': [['list', '0']] })).toStrictEqual([]);
    expect(
      found(all, { 'notes/a': [['x'], ['title']], 'notes/b': [['title']] }),
    ).toStrictEqual(['notes/a', 'notes/b']);
    expect(found(all, {})).toStrictEqual([]);
  });

  it('is short under four characters', () => {
    expect(SHORTEST_VALUE).toBe(4);
    expect(shown('<p>cods</p>', 'cods')).toStrictEqual(['notes/a']);
  });

  it('names each document once, sorted, and no value of another', () => {
    expect(
      shownByValues(
        page('<p>first second</p>'),
        { xcms1x: token('notes/b'), xcms2x: token('notes/a') },
        new Map([
          ['xcms1x', 'first'],
          ['xcms2x', 'second'],
        ]),
      ),
    ).toStrictEqual(['notes/a', 'notes/b']);
    expect(
      shownByValues(
        page('<p>first second</p>'),
        { xcms1x: token('notes/a'), xcms2x: token('notes/a') },
        new Map([
          ['xcms1x', 'first'],
          ['xcms2x', 'second'],
        ]),
      ),
    ).toStrictEqual(['notes/a']);
  });
});
