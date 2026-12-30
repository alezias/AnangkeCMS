import { describe, expect, it } from 'vitest';
import { SVG_HEAD_BYTES, svgSizeOf } from './svg-size.ts';

const size = (text: string) => svgSizeOf(Buffer.from(text));

describe('svgSizeOf', () => {
  it.each([
    ['<svg width="20" height="10"/>', 20, 10],
    ["<svg width='20px' height='10.4px'></svg>", 20, 10],
    ['<svg width="12pt" height="1in">', 16, 96],
    ['<svg viewBox="0 0 30 15">', 30, 15],
    ['<svg viewBox="0,0,30,15">', 30, 15],
    ['<svg width="100%" height="100%" viewBox="0 0 30 15">', 30, 15],
    ['<svg width="60" viewBox="0 0 30 15">', 60, 30],
    ['<svg height="60" viewBox="0 0 30 15">', 120, 60],
    ['<svg width="0.2" height="0.2">', 1, 1],
    [
      '﻿<?xml version="1.0"?>\n<!-- <svg width="1" height="1"> -->\n<!DOCTYPE svg [<!ENTITY a "]>">]>\n<svg\n  data-note="a > b" width="8" height="9">',
      8,
      9,
    ],
  ])('reads %j', (text, width, height) => {
    expect(size(text)).toStrictEqual({ width, height });
  });

  it.each([
    '',
    'plain text',
    '<html><svg width="1" height="1"/></html>',
    '<svgx width="1" height="1"/>',
    '<svg/>',
    '<svg width="10"/>',
    '<svg width="50%" height="50%"/>',
    '<svg width="&w;" height="10"/>',
    '<svg viewBox="0 0 0 15"/>',
    '<svg viewBox="0 0 30"/>',
    '<svg width="10" height="10"',
    '<!-- never closed <svg width="1" height="1">',
  ])('gives no size for %j', (text) => {
    expect(size(text)).toBeUndefined();
  });

  it.each([
    [
      'a quoted > and < in a declaration',
      '<!DOCTYPE svg SYSTEM "a><x>"><svg width="8" height="9">',
    ],
    [
      'a single-quoted > and < in a declaration',
      '<!DOCTYPE svg SYSTEM \'a><x>\'><svg width="8" height="9">',
    ],
    [
      'the subset of a declaration',
      '<!DOCTYPE svg [<!ELEMENT x ANY> <y> ]><svg width="8" height="9">',
    ],
    ['an empty subset mark', '<!DOCTYPE svg <><svg width="8" height="9">'],
    ['a < at the end of a comment', '<!-- a <--><svg width="8" height="9">'],
    ['a tag inside a comment', '<!-- a > <x> --><svg width="8" height="9">'],
    [
      'an empty comment before another',
      '<!----><!-- a --><svg width="8" height="9">',
    ],
    ['one instruction after another', '<?a?><?b?><svg width="8" height="9">'],
    ['a tag inside an instruction', '<?a <x> ?><svg width="8" height="9">'],
    ['a < at the end of an instruction', '<?a <?><svg width="8" height="9">'],
    ['spaces around the =', '<svg width = "8" height\n=\n\'9\'>'],
    ['a space before the >', '<svg width="8" height="9" >'],
    ['a space before the />', '<svg width="8" height="9" />'],
    ['spaces around a length', '<svg width=" 8 " height="\n9\t">'],
    ['spaces and commas in a viewBox', '<svg viewBox=" 0, 0,  8 9 ">'],
  ])('reads past %s', (_, text) => {
    expect(size(text)).toStrictEqual({ width: 8, height: 9 });
  });

  it.each([
    ['.5in', 48],
    ['.25in', 24],
    ['10.75', 11],
    ['2e1', 20],
    ['200e-1', 20],
    ['1e+01', 10],
  ])('reads the length %j as %i pixels', (length, pixels) => {
    expect(size(`<svg width="${length}" height="5">`)).toStrictEqual({
      width: pixels,
      height: 5,
    });
  });

  it.each([
    ['only a comment', '<!-- a -->'],
    ['only an instruction', '<?a?>'],
    ['a declaration that never ends', '<!DOCTYPE [<svg width="1" height="1">'],
    ['a viewBox of five numbers', '<svg viewBox="0 0 30 15 7">'],
    ['a viewBox with no height', '<svg viewBox="0 0 30 0">'],
    ['a viewBox with a negative height', '<svg viewBox="0 0 30 -15">'],
    ['a viewBox negative both ways', '<svg width="60" viewBox="0 0 -30 -15">'],
  ])('gives no size for %s', (_, text) => {
    expect(size(text)).toBeUndefined();
  });

  it('looks no further than the start of the file', () => {
    const late = `<!--${' '.repeat(SVG_HEAD_BYTES)}--><svg width="1" height="1">`;
    expect(size(late)).toBeUndefined();
  });

  // A pattern that backtracks takes seconds on these; a linear one, milliseconds.
  it.each([
    ['digits', `${'1'.repeat(60_000)}!`],
    ['spaces', `1${' '.repeat(60_000)}!`],
  ])('reads a length of many %s in linear time', (_, width) => {
    const started = performance.now();
    expect(size(`<svg width="${width}" height="10">`)).toBeUndefined();
    expect(performance.now() - started).toBeLessThan(500);
  });
});
