import { describe, expect, it } from 'vitest';
import { caretInBody, hasWords } from './body-caret.ts';

/** The source from the caret on, so that an expected place reads as text. */
function from(source: string, text: string, offset?: number) {
  const caret = caretInBody(source, text, offset);
  return caret === undefined ? undefined : source.slice(caret);
}

describe('the caret for a clicked block', () => {
  it('finds a paragraph with a link, bold text and curly quotes', () => {
    const source =
      'First.\n\nIt\'s "the **best** [guide](https://a.example/x_(y) "T") to _Astro_".';
    const rendered = 'It’s “the best guide to Astro”.';
    expect(from(source, rendered)).toBe(source.slice('First.\n\n'.length));
    expect(from(source, rendered, rendered.indexOf('guide'))).toBe(
      'guide](https://a.example/x_(y) "T") to _Astro_".',
    );
    expect(from(source, rendered, rendered.indexOf('guide') + 2)).toBe(
      'ide](https://a.example/x_(y) "T") to _Astro_".',
    );
    // After a word the caret follows it; before the next word it stands at that word.
    expect(from(source, rendered, rendered.indexOf(' guide'))).toBe(
      '** [guide](https://a.example/x_(y) "T") to _Astro_".',
    );
    expect(from(source, rendered, rendered.length)).toBe('_".');
  });

  it.each([
    ['a reference link', 'Read [the docs][d] now.\n\n[d]: https://a.example'],
    ['an image', 'Read the ![hidden words](a.jpg) docs now.'],
    ['a reference image', 'Read the ![hidden words][i] docs now.'],
    ['a tag', 'Read <span class="big">the docs</span> now.'],
    ['an HTML comment', 'Read the <!-- hidden --> docs now.'],
    ['an MDX comment', 'Read the {/* hidden */} docs now.'],
    ['a character reference', 'Read the&nbsp;docs&#160;now.'],
    ['a shortcut link', 'Read [the docs] now.'],
    ['a soft line break', 'Read the\ndocs now.'],
    ['CRLF line breaks', 'Read the\r\ndocs now.'],
  ])('looks past %s', (_, source) => {
    expect(caretInBody(source, 'Read the docs now.')).toBe(0);
  });

  it('keeps an address in angle brackets and what stands in code', () => {
    expect(caretInBody('<https://a.example>', 'https://a.example')).toBe(1);
    expect(caretInBody('See `<b>x</b>` here.', 'See <b>x</b> here.')).toBe(0);
    const fenced = 'Intro.\n\n```html title="hidden"\n<p>[a](b)</p>\n```\n';
    expect(from(fenced, '<p>[a](b)</p>')).toBe('p>[a](b)</p>\n```\n');
    expect(caretInBody(fenced, 'hidden')).toBeUndefined();
    expect(from('```\nopen to the end', 'open to the end')).toBe(
      'open to the end',
    );
  });

  it('reads list items and table cells without their markers', () => {
    const list = '1. one\n2. two\n   1. deeper';
    expect(from(list, 'two deeper')).toBe('two\n   1. deeper');
    expect(from('| a | cell |\n| - | - |', 'cell')).toBe('cell |\n| - | - |');
  });

  it('counts a line break of the source as one character', () => {
    expect(caretInBody('One.\r\n\r\nTwo.', 'Two.')).toBe(6);
  });

  it('takes the paragraph that is the text before a longer line that ends with it', () => {
    const source = 'We like namut rutrum.\n\nNam ut rutrum.';
    expect(from(source, 'Nam ut rutrum.')).toBe('Nam ut rutrum.');
    const list = 'All about tea here.\n\n- about tea';
    expect(from(list, 'about tea')).toBe('about tea');
  });

  it('takes the first of two equal matches, and a match inside a line when no line holds only the text', () => {
    expect(caretInBody('Same.\n\nSame.', 'Same.')).toBe(0);
    expect(from('A line with the word in it.', 'the word')).toBe(
      'the word in it.',
    );
  });

  it('matches whole words only', () => {
    expect(caretInBody('Our shareholders.', 'Share')).toBeUndefined();
    expect(caretInBody('A timeshare.', 'Share')).toBeUndefined();
  });

  it('lets a text of the cut length end inside a word', () => {
    const word = 'a'.repeat(199);
    expect(caretInBody(`${word}bc`, `${word}b`)).toBe(0);
    expect(caretInBody(`${word}bc`, word)).toBeUndefined();
  });

  it('keeps the places of letters outside the basic plane and of ones that grow in lower case', () => {
    expect(from('x 𝔸 end', '𝔸 end', 3)).toBe('end');
    expect(from('x İz end', 'İz end', 1)).toBe('z end');
  });

  it('finds nothing for a text with no letter or digit, or one the source does not hold', () => {
    expect(hasWords('→ …')).toBe(false);
    expect(hasWords('a')).toBe(true);
    expect(caretInBody('→', '→')).toBeUndefined();
    expect(caretInBody('Body text.', 'Share this')).toBeUndefined();
  });
});
