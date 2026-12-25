import { describe, expect, it } from 'vitest';
import { createProbe, type ProbeState } from '../overlay/probe.ts';
import { fieldNamedBy, keptMarkers } from './marker-error.ts';

const field = (name: string) => ({
  document: 'blog/a',
  path: [name],
  kind: 'string' as const,
});

/** A probe that holds these markers, each for a field named after it. */
function probeWith(...tokens: string[]): ProbeState {
  const probe = createProbe();
  for (const token of tokens) probe.entries.set(token, field(token));
  return probe;
}

describe('fieldNamedBy', () => {
  it.each([
    ['the message', new Error('Invalid currency code : EUR xcms1x')],
    ['upper-cased by the site', new Error('Invalid unit "EUR XCMS1X"')],
    ['run into the text around it', new Error('no file xcms1xindex')],
    ['a thrown string', 'bad value xcms1x'],
    ['a cause', new Error('Render failed', { cause: new Error('bad xcms1x') })],
    ['a plain object', { message: 'bad xcms1x' }],
  ])('reads the marker in %s', (_name, error) => {
    expect(fieldNamedBy(error, probeWith('xcms1x'))).toEqual(field('xcms1x'));
  });

  it('takes the longest marker the text holds, not one that only starts it', () => {
    const probe = probeWith('xcms1x', 'xcms1xx', 'xcms2x');
    expect(fieldNamedBy(new Error('bad xcms1xx'), probe)).toEqual(
      field('xcms1xx'),
    );
  });

  it.each([
    ['an error with no marker', new Error('Invalid time value')],
    ['a marker of another render', new Error('bad xcms9x')],
    ['a marker cut short', new Error('bad xcms1')],
    ['an error with no message', {}],
    ['nothing thrown', undefined],
    ['null thrown', null],
  ])('names no field for %s', (_name, error) => {
    expect(fieldNamedBy(error, probeWith('xcms1x'))).toBeUndefined();
  });

  it('reads five errors of a cause chain and no more', () => {
    const chain = (deep: number): Error =>
      deep === 0
        ? new Error('bad xcms1x')
        : new Error('wrapped', { cause: chain(deep - 1) });
    expect(fieldNamedBy(chain(4), probeWith('xcms1x'))).toEqual(
      field('xcms1x'),
    );
    expect(fieldNamedBy(chain(5), probeWith('xcms1x'))).toBeUndefined();
  });
});

describe('keptMarkers', () => {
  const earlier = new Map([
    ['xcms1x', field('one')],
    ['xcms1xx', field('long')],
    ['xcms2x', field('two')],
  ]);

  it.each([
    ['nothing', '<p>Hello</p>', {}],
    ['a marker', '<p>a xcms2x</p>', { xcms2x: field('two') }],
    ['one in capitals', '<p>A XCMS2X</p>', { xcms2x: field('two') }],
    ['one in an address', '<a href="/a#xcms1x">', { xcms1x: field('one') }],
    ['the longer of two', '<p>xcms1xx</p>', { xcms1xx: field('long') }],
    ['a marker of no earlier render', '<p>xcms9x</p>', {}],
  ])('finds in a page with %s', (_name, html, kept) => {
    expect(keptMarkers(earlier, html)).toEqual(kept);
  });
});
