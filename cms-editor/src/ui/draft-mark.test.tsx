// @vitest-environment happy-dom
import { type Signal, signal } from '@preact/signals';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { en } from '../strings/en.ts';
import { es } from '../strings/es.ts';
import { DraftDot, type MarkSource, useChangedMark } from './draft-mark.tsx';

const mounted: HTMLElement[] = [];

async function show(node: preact.ComponentChildren): Promise<HTMLElement> {
  const root = document.createElement('div');
  mounted.push(root);
  document.body.append(root);
  await act(() => {
    render(node, root);
  });
  return root;
}

afterEach(async () => {
  for (const root of mounted.splice(0)) {
    await act(() => {
      render(null, root);
    });
    root.remove();
  }
});

describe('DraftDot', () => {
  it('is one empty image-like span named by the word for changed, in the language of the strings', async () => {
    const root = await show(<DraftDot strings={en} />);
    expect(root.innerHTML).toBe(
      '<span class="draft-dot" role="img" aria-label="unsaved changes"></span>',
    );
    const spanish = await show(<DraftDot strings={es} />);
    expect(
      spanish.querySelector('.draft-dot')?.getAttribute('aria-label'),
    ).toBe('cambios sin guardar');
  });
});

describe('useChangedMark', () => {
  /** A host that holds the hook's element, drawn again with the arguments the test gives. */
  function Host(props: {
    readonly source: MarkSource;
    readonly path: readonly (string | number)[];
    readonly pathKey: string;
    readonly strings: typeof en;
  }) {
    return (
      <>
        {useChangedMark(props.source, props.path, props.pathKey, props.strings)}
      </>
    );
  }

  function sourceOf(
    changed: Signal<boolean>,
    documentKey = 'a',
    generation = 1,
  ) {
    const changedAt = vi.fn(() => changed);
    const source: MarkSource = { changedAt, documentKey, generation };
    return { source, changedAt };
  }

  it('draws the dot while the signal of the path is true, and nothing while it is false', async () => {
    const changed = signal(false);
    const { source } = sourceOf(changed);
    const root = await show(
      <Host
        source={source}
        path={['title']}
        pathKey='["title"]'
        strings={en}
      />,
    );
    expect(root.querySelectorAll('.draft-dot')).toHaveLength(0);
    await act(() => {
      changed.value = true;
    });
    expect(root.querySelectorAll('.draft-dot')).toHaveLength(1);
    await act(() => {
      changed.value = false;
    });
    expect(root.querySelectorAll('.draft-dot')).toHaveLength(0);
  });

  it('asks the source for the signal of its path once, however often it is drawn again', async () => {
    const { source, changedAt } = sourceOf(signal(false));
    const root = document.createElement('div');
    mounted.push(root);
    const draw = async () => {
      await act(() => {
        render(
          <Host
            source={{ ...source }}
            path={['title']}
            pathKey='["title"]'
            strings={en}
          />,
          root,
        );
      });
    };
    await draw();
    await draw();
    await draw();
    expect(changedAt).toHaveBeenCalledExactlyOnceWith(['title']);
  });

  it.each([
    ['its document', { documentKey: 'b' }, {}],
    ['its open', { generation: 2 }, {}],
    ['its path', {}, { pathKey: '["other"]', path: ['other'] }],
    ['the language', {}, { strings: es }],
  ])('asks again when %s changes', async (_label, sourcePatch, hostPatch) => {
    const { source, changedAt } = sourceOf(signal(false));
    const root = document.createElement('div');
    mounted.push(root);
    const draw = async (
      patchedSource: Partial<MarkSource>,
      patchedHost: Partial<Parameters<typeof Host>[0]>,
    ) => {
      await act(() => {
        render(
          <Host
            source={{ ...source, ...patchedSource }}
            path={['title']}
            pathKey='["title"]'
            strings={en}
            {...patchedHost}
          />,
          root,
        );
      });
    };
    await draw({}, {});
    expect(changedAt).toHaveBeenCalledTimes(1);
    await draw(sourcePatch, hostPatch);
    expect(changedAt).toHaveBeenCalledTimes(2);
  });
});
