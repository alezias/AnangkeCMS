// @vitest-environment happy-dom
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PageKind } from '../model/new-page.ts';
import { en } from '../strings/en.ts';
import { NewPageForm, type NewPageFormProps } from './new-page-form.tsx';

afterEach(() => document.body.replaceChildren());

const walk: PageKind = {
  collection: 'walks',
  name: 'Walk',
  permalink: '/walks/{id}',
  types: [],
};
const event: PageKind = {
  collection: 'events',
  name: 'Event',
  permalink: '/events/{id}/',
  types: ['talk', 'meal'],
};

function mount(props: Partial<NewPageFormProps> = {}) {
  const onCreate = vi.fn();
  const onCancel = vi.fn();
  const listCollection = vi.fn<NewPageFormProps['listCollection']>(
    async (collection) => ({
      ok: true,
      body: {
        documents: [
          {
            key: `${collection}/taken`,
            revision: 'r1',
            format: 'md',
            editable: true,
            buildTime: false,
            title: 'Old one',
          },
        ],
      },
    }),
  );
  const root = document.createElement('div');
  document.body.append(root);
  void act(() => {
    render(
      <NewPageForm
        strings={en}
        kinds={[walk]}
        base="/club"
        isTaken={() => false}
        listCollection={listCollection}
        onCreate={onCreate}
        onCancel={onCancel}
        {...props}
      />,
      root,
    );
  });
  const find = <T extends Element>(selector: string): T => {
    const element = root.querySelector<T>(selector);
    if (element === null) throw new Error(`no ${selector}`);
    return element;
  };
  const write = (selector: string, value: string): void => {
    void act(() => {
      const box = find<HTMLInputElement>(selector);
      box.value = value;
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  const select = (at: number, value: string): void => {
    void act(() => {
      const box = root.querySelectorAll('select')[at];
      if (box === undefined) throw new Error('no select');
      box.value = value;
      box.dispatchEvent(new Event('change', { bubbles: true }));
    });
  };
  const submit = () =>
    act(async () => {
      find<HTMLButtonElement>('button[type="submit"]').click();
    });
  const titleBox = 'input:not([aria-label])';
  const addressBox = `input[aria-label="${en.addressName}"]`;
  const address = () =>
    root.querySelector('.new-page-address > span')?.textContent;
  const change = (): void => {
    void act(() => find<HTMLButtonElement>('.btn-text').click());
  };
  return {
    root,
    find,
    write,
    select,
    submit,
    titleBox,
    addressBox,
    address,
    change,
    onCreate,
    onCancel,
    listCollection,
  };
}

describe('NewPageForm', () => {
  it('asks no kind when there is one, and focuses the title', () => {
    const form = mount();
    expect(form.root.querySelector('select')).toBeNull();
    expect(document.activeElement).toBe(form.find(form.titleBox));
    expect(form.address()).toBeUndefined();
  });

  it('shows the address the title gives, under the base, and creates with it', async () => {
    const form = mount();
    form.write(form.titleBox, ' Long way ');
    expect(form.address()).toBe(en.newPageAddress('/club/walks/long-way'));
    await form.submit();
    expect(form.onCreate).toHaveBeenCalledWith({
      key: 'walks/long-way',
      title: 'Long way',
      type: undefined,
      path: '/club/walks/long-way',
    });
  });

  it('asks the kind among several, and the type of a kind that has types', async () => {
    const form = mount({ kinds: [walk, event] });
    expect(
      [...form.root.querySelectorAll('option')].map((item) => item.textContent),
    ).toEqual(['Walk', 'Event']);
    form.select(0, 'events');
    form.write(form.titleBox, 'Supper');
    form.select(1, 'meal');
    await form.submit();
    expect(form.onCreate).toHaveBeenCalledWith({
      key: 'events/supper',
      title: 'Supper',
      type: 'meal',
      path: '/club/events/supper/',
    });
    expect(form.listCollection).toHaveBeenCalledWith('events');
  });

  it('edits the id with Change, and gives it back to the title when emptied', async () => {
    const form = mount();
    form.write(form.titleBox, 'Long way');
    form.change();
    const box = form.find<HTMLInputElement>(form.addressBox);
    expect(box.value).toBe('long-way');
    expect(document.activeElement).toBe(box);
    expect(form.root.querySelector('.btn-text')).toBeNull();
    form.write(form.addressBox, 'Short Cut');
    expect(form.address()).toBe(en.newPageAddress('/club/walks/short-cut'));
    form.write(form.titleBox, 'Longer way');
    expect(form.address()).toBe(en.newPageAddress('/club/walks/short-cut'));
    form.write(form.addressBox, '');
    expect(form.address()).toBe(en.newPageAddress('/club/walks/longer-way'));
    await form.submit();
    expect(form.onCreate).toHaveBeenCalledWith(
      expect.objectContaining({ key: 'walks/longer-way', title: 'Longer way' }),
    );
  });

  it('refuses the address of a page the site already has', async () => {
    const form = mount({
      kinds: [{ ...walk, permalink: '/{id}/' }],
      isTaken: (address) => address === '/club/about/',
    });
    form.write(form.titleBox, 'About');
    await form.submit();
    // The refusal comes a turn after the list's answer.
    await act(async () => {});
    expect(form.find('[role="alert"]').textContent).toBe(
      en.documentExists('/club/about/'),
    );
    expect(form.onCreate).not.toHaveBeenCalled();
    form.write(form.titleBox, 'About us');
    await form.submit();
    expect(form.onCreate).toHaveBeenCalledTimes(1);
  });

  it('refuses a taken id', async () => {
    const form = mount();
    form.write(form.titleBox, 'Taken');
    await form.submit();
    expect(form.find('[role="alert"]').textContent).toContain('Old one');
    expect(form.onCreate).not.toHaveBeenCalled();
    form.write(form.titleBox, 'Free');
    expect(form.root.querySelector('[role="alert"]')).toBeNull();
  });

  it('refuses a title that gives no id', async () => {
    const form = mount();
    form.write(form.titleBox, '¿?');
    await form.submit();
    expect(form.find('[role="alert"]').textContent).toBe(en.newDocumentNoId);
    expect(form.listCollection).not.toHaveBeenCalled();
  });

  it('cancels', () => {
    const form = mount();
    void act(() =>
      form.find<HTMLButtonElement>('.new-page-actions [type="button"]').click(),
    );
    expect(form.onCancel).toHaveBeenCalledOnce();
  });

  it('draws nothing with no kind', () => {
    expect(mount({ kinds: [] }).root.innerHTML).toBe('');
  });
});
