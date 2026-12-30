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
