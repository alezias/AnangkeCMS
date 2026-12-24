// @vitest-environment happy-dom
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AlsoContext, AlsoLine, type AlsoLineValue } from './also-line.tsx';

const root = document.createElement('div');

function mount(also: AlsoLineValue | undefined, pathKey: string | undefined) {
  void act(() => {
    render(
      <AlsoContext.Provider value={also}>
        <AlsoLine pathKey={pathKey} />
      </AlsoContext.Provider>,
      root,
    );
  });
}

afterEach(() => {
  void act(() => render(null, root));
});

const link = (name: string, open = () => {}) => ({ key: name, name, open });

describe('AlsoLine', () => {
  it('lists the other fields as buttons under the field it is for, and opens one', () => {
    const open = vi.fn();
    mount(
      {
        pathKey: 'a',
        label: 'Also:',
        links: [link('Address', open), link('Text')],
      },
      'a',
    );
    const buttons = [...root.querySelectorAll('button')];
    expect(root.querySelector('.also')?.textContent).toBe('Also:Address· Text');
    expect(buttons.map((button) => button.type)).toEqual(['button', 'button']);
    expect(buttons[0]?.dataset.previewAction).toBe('also');
    void act(() => buttons[0]?.click());
    expect(open).toHaveBeenCalledOnce();
  });

  it.each<[string, AlsoLineValue | undefined, string | undefined]>([
    ['there is no click', undefined, 'a'],
    ['the click opened another field', value('b', ['Text']), 'a'],
    ['the field has no path', value('a', ['Text']), undefined],
    ['there is nothing else to offer', value('a', []), 'a'],
  ])('draws nothing when %s', (_, also, pathKey) => {
    mount(also, pathKey);
    expect(root.childElementCount).toBe(0);
  });
});

function value(pathKey: string, names: readonly string[]): AlsoLineValue {
  return { pathKey, label: 'Also:', links: names.map((name) => link(name)) };
}
