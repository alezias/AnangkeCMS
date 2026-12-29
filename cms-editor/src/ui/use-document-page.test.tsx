// @vitest-environment happy-dom
import type { DocumentPageBody } from 'cms-contract';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiResult } from '../api/api.ts';
import {
  ASK_AGAIN_MS,
  type DocumentPageRequest,
  useDocumentPage,
} from './use-document-page.ts';

const ok = (body: DocumentPageBody): ApiResult<DocumentPageBody> => ({
  ok: true,
  body,
});
const failed: ApiResult<DocumentPageBody> = {
  ok: false,
  failure: { kind: 'network', status: 0, text: 'down' },
};
const PAGE: DocumentPageBody = { state: 'page', path: '/crew' };

function requestOf(...answers: ApiResult<DocumentPageBody>[]) {
  return vi.fn<DocumentPageRequest>(async () => answers.shift() ?? failed);
}

const open = (key: string, opened: number, generation = opened) => ({
  key,
  opened,
  generation,
});

function mount() {
  const onFirst = vi.fn();
  const root = document.createElement('div');
  function Probe(props: {
    request: DocumentPageRequest | undefined;
    document: ReturnType<typeof open> | undefined;
    saved: boolean;
  }) {
    const answer = useDocumentPage(
      props.request,
      props.document,
      props.saved,
      onFirst,
    );
    return <p>{JSON.stringify(answer)}</p>;
  }
  const draw = async (
    request: DocumentPageRequest | undefined,
    document: ReturnType<typeof open> | undefined,
    saved = true,
  ) => {
    await act(async () => {
      render(
        <Probe request={request} document={document} saved={saved} />,
        root,
      );
    });
    await wait(0);
  };
  const wait = async (ms: number) => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  };
  return { onFirst, draw, wait, text: () => root.textContent };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('useDocumentPage', () => {
  it('asks once for an open, and gives the answer', async () => {
    const request = requestOf(ok(PAGE));
    const probe = mount();
    await probe.draw(request, open('crew/ana', 1));
    await probe.draw(request, open('crew/ana', 1));
    await probe.wait(ASK_AGAIN_MS * 3);
    expect(request.mock.calls).toStrictEqual([['crew/ana']]);
    expect(probe.onFirst.mock.calls).toStrictEqual([[PAGE]]);
    expect(probe.text()).toBe(JSON.stringify(PAGE));
  });

  it('keeps the answer while the form of one open is drawn again, and asks for another open', async () => {
    const request = requestOf(ok(PAGE), ok({ state: 'none' }));
    const probe = mount();
    await probe.draw(request, open('crew/ana', 1, 1));
    await probe.draw(request, open('crew/ana', 1, 2));
    expect(request).toHaveBeenCalledTimes(1);
    expect(probe.text()).toBe(JSON.stringify(PAGE));
    await probe.draw(request, open('crew/ana', 2, 3));
    expect(request).toHaveBeenCalledTimes(2);
    expect(probe.text()).toBe(JSON.stringify({ state: 'none' }));
  });

  it('asks again while the answer is pending, through a failed request, and tells only the first answer', async () => {
    const pending = ok({ state: 'pending' });
    const request = requestOf(pending, failed, pending, ok(PAGE));
    const probe = mount();
    await probe.draw(request, open('crew/ana', 1));
    await probe.wait(ASK_AGAIN_MS - 1);
    expect(request).toHaveBeenCalledTimes(1);
    await probe.wait(1);
    expect(request).toHaveBeenCalledTimes(2);
    expect(probe.text()).toBe(JSON.stringify({ state: 'pending' }));
    await probe.wait(ASK_AGAIN_MS * 4);
    expect(request).toHaveBeenCalledTimes(4);
    expect(probe.text()).toBe(JSON.stringify(PAGE));
    expect(probe.onFirst.mock.calls).toStrictEqual([[{ state: 'pending' }]]);
  });

  it('tells a failed first request, and does not ask again', async () => {
    const request = requestOf(failed);
    const probe = mount();
    await probe.draw(request, open('crew/ana', 1));
    await probe.wait(ASK_AGAIN_MS * 3);
    expect(request).toHaveBeenCalledTimes(1);
    expect(probe.onFirst.mock.calls).toStrictEqual([[undefined]]);
    expect(probe.text()).toBe('');
  });

  it('tells the first answer at once when there is nothing to ask', async () => {
    const probe = mount();
    await probe.draw(undefined, open('crew/ana', 1));
    expect(probe.onFirst.mock.calls).toStrictEqual([[undefined]]);
  });

  it('asks nothing for no document and for a new one, and asks once it is saved', async () => {
    const request = requestOf(ok(PAGE));
    const probe = mount();
    await probe.draw(request, undefined);
    await probe.draw(request, open('crew/new', 1), false);
    expect(request).not.toHaveBeenCalled();
    await probe.draw(request, open('crew/new', 1), true);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('drops the answer and the waiting request of a document that was left', async () => {
    let answer: (result: ApiResult<DocumentPageBody>) => void = () => {};
    const slow = vi.fn<DocumentPageRequest>(
      () =>
        new Promise((done) => {
          answer = done;
        }),
    );
    const probe = mount();
    await probe.draw(slow, open('crew/ana', 1));
    const late = answer;
    await probe.draw(slow, open('crew/bo', 2));
    await act(async () => late(ok(PAGE)));
    expect(probe.onFirst).not.toHaveBeenCalled();
    expect(probe.text()).toBe('');
    await act(async () => answer(ok({ state: 'pending' })));
    await probe.draw(slow, undefined);
    await probe.wait(ASK_AGAIN_MS * 3);
    expect(slow).toHaveBeenCalledTimes(2);
  });
});
