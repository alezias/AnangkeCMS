// @vitest-environment happy-dom
import { render } from 'preact';
import { describe, expect, it } from 'vitest';
import { Icon, type IconName } from './icons.tsx';

/** What each icon draws: the number of rectangles and of paths, and the first path's start. */
const DRAWN: Record<IconName, { rects: number; paths: number; start: string }> =
  {
    page: { rects: 0, paths: 1, start: 'M6 3' },
    panel: { rects: 1, paths: 1, start: 'M9 4' },
    fit: { rects: 0, paths: 1, start: 'M4 9' },
    reload: { rects: 0, paths: 1, start: 'M20 11' },
    back: { rects: 0, paths: 1, start: 'M19 12H5' },
    monitor: { rects: 1, paths: 1, start: 'M8 20' },
    target: { rects: 0, paths: 1, start: 'M19 12' },
    caret: { rects: 0, paths: 1, start: 'M6 9' },
    chevron: { rects: 0, paths: 1, start: 'M8 5' },
    up: { rects: 0, paths: 1, start: 'M12 19' },
    down: { rects: 0, paths: 1, start: 'M12 5' },
    trash: { rects: 0, paths: 1, start: 'M4 7' },
    copy: { rects: 0, paths: 1, start: 'M9 9' },
    plus: { rects: 0, paths: 1, start: 'M12 5' },
    pencil: { rects: 0, paths: 1, start: 'M4 20' },
    swap: { rects: 0, paths: 1, start: 'M4 8' },
    undo: { rects: 0, paths: 1, start: 'M9 14' },
    redo: { rects: 0, paths: 1, start: 'M15 14' },
    lock: { rects: 0, paths: 1, start: 'M5 11' },
    moon: { rects: 0, paths: 1, start: 'M20 14' },
    sun: { rects: 0, paths: 1, start: 'M12 8' },
  };

function svgOf(name: IconName, className?: string): SVGSVGElement {
  const root = document.createElement('div');
  render(
    className === undefined ? (
      <Icon name={name} />
    ) : (
      <Icon name={name} class={className} />
    ),
    root,
  );
  const svg = root.querySelector('svg');
  if (svg === null) throw new Error('no svg');
  return svg;
}

describe('Icon', () => {
  it.each(Object.keys(DRAWN) as IconName[])(
    'draws %s as an inline icon on a 24 grid, in the text colour, hidden from assistive technology',
    (name) => {
      const svg = svgOf(name);
      expect(svg.getAttribute('viewBox')).toBe('0 0 24 24');
      expect(svg.getAttribute('fill')).toBe('none');
      expect(svg.getAttribute('stroke')).toBe('currentColor');
      expect(svg.getAttribute('stroke-width')).toBe('2');
      expect(svg.getAttribute('stroke-linecap')).toBe('round');
      expect(svg.getAttribute('stroke-linejoin')).toBe('round');
      expect(svg.getAttribute('aria-hidden')).toBe('true');
      expect(svg.getAttribute('class')).toBeNull();
    },
  );

  it.each(Object.entries(DRAWN))(
    'draws the shapes of %s',
    (name, { rects, paths, start }) => {
      const svg = svgOf(name as IconName);
      expect(svg.querySelectorAll('rect')).toHaveLength(rects);
      expect(svg.querySelectorAll('path')).toHaveLength(paths);
      expect(svg.children).toHaveLength(rects + paths);
      const path = svg.querySelector('path');
      expect(path?.getAttribute('d')?.startsWith(start)).toBe(true);
      for (const rect of svg.querySelectorAll('rect'))
        expect(rect.getAttribute('rx')).toBe('2');
    },
  );

  it('has the rectangles of the panel and the monitor at their size', () => {
    const panel = svgOf('panel').querySelector('rect');
    expect(
      ['x', 'y', 'width', 'height'].map((name) => panel?.getAttribute(name)),
    ).toStrictEqual(['3', '4', '18', '16']);
    const monitor = svgOf('monitor').querySelector('rect');
    expect(
      ['x', 'y', 'width', 'height'].map((name) => monitor?.getAttribute(name)),
    ).toStrictEqual(['3', '4', '18', '12']);
  });

  it('gives each icon its own path data', () => {
    const data = (Object.keys(DRAWN) as IconName[]).map(
      (name) => svgOf(name).querySelector('path')?.getAttribute('d') ?? '',
    );
    expect(new Set(data).size).toBe(data.length);
    for (const item of data) expect(item).toMatch(/^M[\d. ]+[A-Za-z]/);
  });

  it('takes a class for the stylesheet, and has none otherwise', () => {
    expect(svgOf('caret', 'width-caret').getAttribute('class')).toBe(
      'width-caret',
    );
  });
});
