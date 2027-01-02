// @vitest-environment happy-dom
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { en } from '../strings/en.ts';
import { type CollectionList, useFreeKey } from './use-free-key.ts';

const answer = {
  ok: true as const,
  body: { documents: [] },
};

function mount(list: CollectionList, opens: () => number = () => 0) {
  let check: ReturnType<typeof useFreeKey> | undefined;
  function Probe() {
    check = useFreeKey(en, list, opens);
    return null;
  }
  const root = document.createElement('div');
  void act(() => {
    render(<Probe />, root);
  });
  return {
    check: () => {
      if (check === undefined) throw new Error('not drawn');
      return check;
    },
    unmount: (): void => {
      void act(() => render(null, root));
    },
  };
}

describe('useFreeKey', () => {
  it('answers the key of a free id', async () => {
    const probe = mount(async () => answer);
    await act(async () => {
      expect(await probe.check().freeKey('walks', 'a')).toBe('walks/a');
    });
  });

  it('says that the list could not be read', async () => {
    const probe = mount(async () => ({
      ok: false as const,
      failure: { kind: 'network' as const, status: 0, text: '' },
    }));
    await act(async () => {
      expect(await probe.check().freeKey('walks', 'a')).toBeUndefined();
    });
    expect(probe.check().refusal).toBe(en.contentLoadFailed('walks'));
  });

  it.each(['unmounted', 'another document was opened'])(
    'drops the answer that comes after the form is %s',
    async (how) => {
      let resolve: () => void = () => undefined;
      const opens = vi.fn(() => 0);
      const probe = mount(
        () =>
          new Promise((done) => {
            resolve = () => done(answer);
          }),
        opens,
      );
      let asked: Promise<string | undefined> | undefined;
      await act(async () => {
        asked = probe.check().freeKey('walks', 'a');
      });
      if (how === 'unmounted') probe.unmount();
      else opens.mockReturnValue(1);
      await act(async () => resolve());
      expect(await asked).toBeUndefined();
    },
  );
});

describe('useFreeKey while signed out', () => {
  it('refuses the id with no words of its own', async () => {
    const probe = mount(async () => ({
      ok: false as const,
      failure: {
        kind: 'http',
        status: 401,
        text: 'You are signed out.',
        code: 'signed-out',
        body: { error: 'signed-out', message: 'You are signed out.' },
      },
    }));
    await act(async () => {
      expect(await probe.check().freeKey('walks', 'a')).toBeUndefined();
    });
    expect(probe.check().refusal).toBeUndefined();
  });
});
