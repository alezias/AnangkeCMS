// @vitest-environment happy-dom
import { signal } from '@preact/signals';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { describe, expect, it, vi } from 'vitest';
import type { ShellView } from '../shell/shell.ts';
import { StatusBar } from './status-bar.tsx';

const REPORT = {
  reportProblem: 'Report a problem',
  reportProblemHint: 'Read the file first.',
  reportDisclosureLabel: 'Help and report a problem',
};

const EMPTY: ShellView = {
  originOnly: false,
  frameSrc: undefined,
  frameLoads: 0,
  frameText: undefined,
  frameWaits: true,
  firstBuild: false,
  unanswered: false,
  loading: false,
  opening: false,
  path: undefined,
  documents: [],
  pageReads: [],
  collections: [],
  lastValid: false,
  draftErrors: [],
  placeholder: undefined,
  markdownPlugins: undefined,
  pageMissing: false,
  status: undefined,
  updating: false,
  message: undefined,
};

const NO_STATUS = {
  build: undefined,
  sync: undefined,
  syncDetail: undefined,
  buildsOff: undefined,
  building: false,
};

function barItems(root: HTMLElement): (string | null | undefined)[] {
  return [...root.querySelectorAll('footer > ul > li')].map(
    (item) => item.textContent,
  );
}

describe('StatusBar', () => {
  it('shows the placeholder part after the status parts', () => {
    const root = document.createElement('div');
    render(
      <StatusBar
        view={{
          ...EMPTY,
          status: NO_STATUS,
          placeholder: 'image missing, placeholder shown',
        }}
        {...REPORT}
      />,
      root,
    );
    expect(barItems(root)).toStrictEqual(['image missing, placeholder shown']);
  });

  it('shows the Markdown note after the placeholder part', () => {
    const root = document.createElement('div');
    render(
      <StatusBar
        view={{
          ...EMPTY,
          placeholder: 'image missing, placeholder shown',
          markdownPlugins:
            "Markdown shown without the site's plugins and highlighting",
        }}
        {...REPORT}
      />,
      root,
    );
    expect(barItems(root)).toStrictEqual([
      'image missing, placeholder shown',
      "Markdown shown without the site's plugins and highlighting",
    ]);
  });

  it('shows the sync and "Builds are off" after it, and leaves out the parts the status does not report', () => {
    const root = document.createElement('div');
    render(
      <StatusBar
        view={{
          ...EMPTY,
          status: {
            ...NO_STATUS,
            sync: 'Synced 17:40',
            syncDetail: 'Synced 17:40:09',
            buildsOff: 'Builds are off',
          },
        }}
        {...REPORT}
      />,
      root,
    );
    expect(barItems(root)).toStrictEqual(['Synced 17:40', 'Builds are off']);
    expect(root.querySelector('li')?.getAttribute('title')).toBe(
      'Synced 17:40:09',
    );
    expect(root.querySelector('[aria-live], [role="status"]')).toBeNull();
  });

  it('shows only the sync while builds are on, and draws no live region, so an idle poll announces nothing', () => {
    const root = document.createElement('div');
    render(
      <StatusBar
        view={{
          ...EMPTY,
          status: {
            ...NO_STATUS,
            sync: 'Synced 10:05',
            syncDetail: 'Synced 10:05:09',
          },
        }}
        {...REPORT}
      />,
      root,
    );
    expect(barItems(root)).toStrictEqual(['Synced 10:05']);
    expect(root.querySelector('li')?.getAttribute('title')).toBe(
      'Synced 10:05:09',
    );
    expect(root.querySelector('[aria-live], [role="status"]')).toBeNull();
  });

  it('has no Details disclosure: the bar shows its parts, and the "?" is the only disclosure', () => {
    const root = document.createElement('div');
    render(
      <StatusBar
        view={{
          ...EMPTY,
          status: {
            ...NO_STATUS,
            sync: 'Synced 10:05',
            syncDetail: 'Synced 10:05:09',
            buildsOff: 'Builds are off',
          },
          noPage: true,
          message: { level: 'error', text: 'Could not render /x' },
        }}
        {...REPORT}
        noPageLine="There is no page at this address."
      />,
      root,
    );
    expect(root.querySelector('.status-details')).toBeNull();
    expect(root.querySelectorAll('details')).toHaveLength(1);
    expect(root.querySelector('.report-problem')).not.toBeNull();
  });

  it('shows the line of an address with no page, while it is given', () => {
    const root = document.createElement('div');
    render(
      <StatusBar
        view={{ ...EMPTY, noPage: true }}
        {...REPORT}
        noPageLine="There is no page at this address."
      />,
      root,
    );
    expect(barItems(root)).toStrictEqual(['There is no page at this address.']);
    render(<StatusBar view={EMPTY} {...REPORT} />, root);
    expect(barItems(root)).toStrictEqual([]);
  });

  it('shows an error message in the bar, and nothing when there is none', () => {
    const root = document.createElement('div');
    render(<StatusBar view={EMPTY} {...REPORT} />, root);
    expect(root.querySelector('p')).toBeNull();
    render(
      <StatusBar
        view={{
          ...EMPTY,
          message: { level: 'error', text: 'Could not render /x' },
        }}
        {...REPORT}
      />,
      root,
    );
    const message = root.querySelector<HTMLParagraphElement>('footer > p');
    expect(message?.textContent).toBe('Could not render /x');
    expect(message?.dataset.level).toBe('error');
    expect(message?.closest('details')).toBeNull();
  });

  it('closes a disclosure with Escape and returns the focus to its summary', () => {
    const root = document.createElement('div');
    document.body.append(root);
    render(<StatusBar view={EMPTY} {...REPORT} />, root);
    const details = root.querySelector<HTMLDetailsElement>('.report-problem');
    const summary = details?.querySelector('summary');
    if (details === null || summary === null || summary === undefined)
      throw new Error('no disclosure');
    details.open = true;
    const other = document.createElement('button');
    details.append(other);
    other.focus();
    const rest = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    });
    other.dispatchEvent(rest);
    expect(details.open).toBe(true);
    expect(rest.defaultPrevented).toBe(false);
    const escapeKey = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    });
    other.dispatchEvent(escapeKey);
    expect(details.open).toBe(false);
    expect(escapeKey.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(summary);
    root.remove();
  });

  it('leaves a closed disclosure alone on Escape', () => {
    const root = document.createElement('div');
    render(<StatusBar view={EMPTY} {...REPORT} />, root);
    const details = root.querySelector('details');
    const escapeKey = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    });
    details?.dispatchEvent(escapeKey);
    expect(escapeKey.defaultPrevented).toBe(false);
  });

  it('offers the diagnostics file as a download under its own name, in a closed "?" disclosure', () => {
    const root = document.createElement('div');
    render(<StatusBar view={EMPTY} {...REPORT} />, root);
    const details = root.querySelector<HTMLDetailsElement>('.report-problem');
    expect(details?.open).toBe(false);
    const summary = details?.querySelector('summary');
    expect(summary?.textContent).toBe('?');
    expect(summary?.getAttribute('aria-label')).toBe(
      'Help and report a problem',
    );
    const link = details?.querySelector('a');
    expect(link?.getAttribute('href')).toBe('/api/diagnostics');
    expect(link?.getAttribute('download')).toBe('anangkecms-diagnostics.json');
    expect(link?.textContent).toBe('Report a problem');
  });

  it('puts the privacy notice before the download link inside the disclosure', () => {
    const root = document.createElement('div');
    render(<StatusBar view={EMPTY} {...REPORT} />, root);
    const body = root.querySelector('.report-problem .disclosure-body');
    const notice = body?.querySelector('span');
    expect(notice?.textContent).toBe('Read the file first.');
    expect(notice?.nextElementSibling).toBe(body?.querySelector('a'));
    expect(body?.firstElementChild).toBe(notice);
  });

  it('shows no language select without a language choice', () => {
    const root = document.createElement('div');
    render(<StatusBar view={EMPTY} {...REPORT} />, root);
    expect(root.querySelector('select')).toBeNull();
  });

  it('lists each language in its own name, shows the current one, and chooses another on change', () => {
    const root = document.createElement('div');
    const choose = vi.fn();
    render(
      <StatusBar
        view={EMPTY}
        {...REPORT}
        language={{ label: 'Language', current: 'es', choose }}
      />,
      root,
    );
    const label = root.querySelector('label.language');
    expect(label?.firstChild?.textContent).toBe('Language');
    const select = root.querySelector('select');
    if (select === null) throw new Error('no select');
    expect(label?.contains(select)).toBe(true);
    expect(
      [...select.querySelectorAll('option')].map((option) => [
        option.value,
        option.lang,
        option.textContent,
      ]),
    ).toStrictEqual([
      ['en', 'en', 'English'],
      ['es', 'es', 'Español'],
    ]);
    expect(select.value).toBe('es');
    select.value = 'en';
    select.dispatchEvent(new Event('change'));
    expect(choose).toHaveBeenCalledExactlyOnceWith('en');
  });

  it('chooses nothing for a value that is not a language', () => {
    const root = document.createElement('div');
    const choose = vi.fn();
    render(
      <StatusBar
        view={EMPTY}
        {...REPORT}
        language={{ label: 'Language', current: 'en', choose }}
      />,
      root,
    );
    const select = root.querySelector('select');
    if (select === null) throw new Error('no select');
    const odd = document.createElement('option');
    odd.value = 'constructor';
    select.append(odd);
    select.value = 'constructor';
    select.dispatchEvent(new Event('change'));
    expect(choose).not.toHaveBeenCalled();
  });
});

describe('StatusBar: the product line and the theme button', () => {
  it('puts the product before the language select, and the theme button between it and the "?"', () => {
    const root = document.createElement('div');
    render(
      <StatusBar
        view={EMPTY}
        {...REPORT}
        product="AnangkeCMS 1.2.3"
        language={{ label: 'Language', current: 'en', choose: vi.fn() }}
        theme={{
          current: signal<'light' | 'dark'>('light'),
          toggle: vi.fn(),
          darkLabel: 'Dark mode',
          lightLabel: 'Light mode',
        }}
      />,
      root,
    );
    expect(
      [...(root.querySelector('footer')?.children ?? [])].map(
        (child) => child.className,
      ),
    ).toStrictEqual([
      '',
      'product-line',
      'language',
      'theme-toggle',
      'report-problem',
    ]);
    expect(root.querySelector('.product-line')?.textContent).toBe(
      'AnangkeCMS 1.2.3',
    );
  });

  it('names the theme a press changes to, draws its icon and switches on a press', async () => {
    const root = document.createElement('div');
    const current = signal<'light' | 'dark'>('light');
    const toggle = vi.fn(() => {
      current.value = 'dark';
    });
    await act(() =>
      render(
        <StatusBar
          view={EMPTY}
          {...REPORT}
          theme={{
            current,
            toggle,
            darkLabel: 'Dark mode',
            lightLabel: 'Light mode',
          }}
        />,
        root,
      ),
    );
    const button = root.querySelector<HTMLButtonElement>('.theme-toggle');
    const shown = () => [
      button?.getAttribute('aria-label'),
      button?.title,
      button?.querySelector('path')?.getAttribute('d')?.slice(0, 6),
    ];
    expect(shown()).toStrictEqual(['Dark mode', 'Dark mode', 'M20 14']);
    await act(() => button?.click());
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(shown()).toStrictEqual(['Light mode', 'Light mode', 'M12 8a']);
  });

  it('has an empty status line while a save runs, fills it while the save waits, and then drops it', async () => {
    const root = document.createElement('div');
    const bar = async (saveWaitLine: string | undefined) => {
      await act(() =>
        render(
          <StatusBar view={EMPTY} {...REPORT} saveWaitLine={saveWaitLine} />,
          root,
        ),
      );
      return root.querySelector('footer [role="status"]');
    };
    const line = await bar('');
    expect(line?.textContent).toBe('');
    expect(await bar('It will be saved.')).toBe(line);
    expect(line?.textContent).toBe('It will be saved.');
    expect(await bar(undefined)).toBeNull();
  });
});

describe('StatusBar account', () => {
  const bar = (account?: Parameters<typeof StatusBar>[0]['account']) => {
    const root = document.createElement('div');
    render(<StatusBar view={EMPTY} {...REPORT} account={account} />, root);
    return root;
  };

  it('names who is signed in, with a button that signs out, and nobody without a sign-in', () => {
    expect(bar().querySelector('.account')).toBeNull();
    const signOut = vi.fn();
    const root = bar({ name: 'Sam Rivers', signOutLabel: 'Sign out', signOut });
    const account = root.querySelector('footer > .account');
    expect(account?.textContent).toBe('Sam Rivers · Sign out');
    account?.querySelector('button')?.click();
    expect(signOut).toHaveBeenCalledOnce();
  });
});
