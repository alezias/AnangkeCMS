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
  detailsLabel: 'Details',
};

const EMPTY: ShellView = {
  originOnly: false,
  frameSrc: undefined,
  frameLoads: 0,
  frameText: undefined,
  unanswered: false,
  loading: false,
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

describe('StatusBar', () => {
  it('shows the placeholder part after the status parts', () => {
    const root = document.createElement('div');
    render(
      <StatusBar
        view={{
          ...EMPTY,
          status: {
            build: undefined,
            sync: undefined,
            syncDetail: undefined,
            buildsOff: undefined,
            isolation: undefined,
            building: false,
          },
          placeholder: 'image missing, placeholder shown',
        }}
        {...REPORT}
      />,
      root,
    );
    expect(
      [...root.querySelectorAll('li')].map((item) => item.textContent),
    ).toStrictEqual(['image missing, placeholder shown']);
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
    expect(
      [...root.querySelectorAll('li')].map((item) => item.textContent),
    ).toStrictEqual([
      'image missing, placeholder shown',
      "Markdown shown without the site's plugins and highlighting",
    ]);
  });

  it('lists the parts the status reports, and leaves out the others', () => {
    const root = document.createElement('div');
    render(
      <StatusBar
        view={{
          ...EMPTY,
          status: {
            build: undefined,
            sync: 'Synced 10:05',
            syncDetail: undefined,
            buildsOff: undefined,
            isolation: 'Preview mode: shared',
            building: false,
          },
        }}
        {...REPORT}
      />,
      root,
    );
    expect(
      [...root.querySelectorAll('li')].map((item) => item.textContent),
    ).toStrictEqual(['Synced 10:05', 'Preview mode: shared']);
  });

  it('shows only the sync while nothing runs, and draws no live region, so an idle poll announces nothing', () => {
    const root = document.createElement('div');
    render(
      <StatusBar
        view={{
          ...EMPTY,
          status: {
            build: undefined,
            sync: 'Synced 10:05',
            syncDetail: 'Synced 10:05:09',
            buildsOff: undefined,
            isolation: undefined,
            building: false,
          },
        }}
        {...REPORT}
      />,
      root,
    );
    expect(
      [...root.querySelectorAll('footer > ul > li')].map(
        (item) => item.textContent,
      ),
    ).toStrictEqual(['Synced 10:05']);
    expect(root.querySelector('li')?.getAttribute('title')).toBe(
      'Synced 10:05:09',
    );
    expect(root.querySelector('[aria-live], [role="status"]')).toBeNull();
  });

  it('puts the full sync time and the builds turned off in Details, and leaves the bar to the hours and minutes', () => {
    const root = document.createElement('div');
    render(
      <StatusBar
        view={{
          ...EMPTY,
          status: {
            build: undefined,
            sync: 'Synced 10:05',
            syncDetail: 'Synced 10:05:09',
            buildsOff: 'Builds are off',
            isolation: undefined,
            building: false,
          },
        }}
        {...REPORT}
      />,
      root,
    );
    expect(
      [...root.querySelectorAll('footer > ul li')].map(
        (item) => item.textContent,
      ),
    ).toStrictEqual(['Synced 10:05']);
    expect(
      [...root.querySelectorAll('.status-details li')].map(
        (item) => item.textContent,
      ),
    ).toStrictEqual(['Synced 10:05:09', 'Builds are off']);
    expect(root.querySelector('.status-details')).not.toBeNull();
  });

  it('shows no Details when builds are on and the sync has no time', () => {
    const root = document.createElement('div');
    render(
      <StatusBar
        view={{
          ...EMPTY,
          status: {
            build: undefined,
            sync: 'Not synced yet',
            syncDetail: undefined,
            buildsOff: undefined,
            isolation: undefined,
            building: false,
          },
        }}
        {...REPORT}
      />,
      root,
    );
    expect(root.querySelector('.status-details')).toBeNull();
  });

  it('shows the last message with its level, and nothing when there is none', () => {
    const root = document.createElement('div');
    render(<StatusBar view={EMPTY} {...REPORT} />, root);
    expect(root.querySelector('li')).toBeNull();
    expect(root.querySelector('p')).toBeNull();
    expect(root.querySelector('.status-details')).toBeNull();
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
    const message = root.querySelector('p');
    expect(message?.textContent).toBe('Could not render /x');
    expect(message?.dataset.level).toBe('error');
    expect(message?.closest('details')).toBeNull();
    expect(root.querySelector('.status-details')).toBeNull();
  });

  it('puts the preview mode and an ok message in a Details disclosure that starts closed', () => {
    const root = document.createElement('div');
    render(
      <StatusBar
        view={{
          ...EMPTY,
          status: {
            build: undefined,
            sync: undefined,
            syncDetail: undefined,
            buildsOff: undefined,
            isolation: 'Preview mode: shared',
            building: false,
          },
          message: { level: 'ok', text: 'Page ready: /blog' },
        }}
        {...REPORT}
      />,
      root,
    );
    const details = root.querySelector<HTMLDetailsElement>('.status-details');
    expect(details?.open).toBe(false);
    expect(details?.querySelector('summary')?.textContent).toBe('Details');
    expect(details?.querySelector('li')?.textContent).toBe(
      'Preview mode: shared',
    );
    const message = details?.querySelector('p');
    expect(message?.textContent).toBe('Page ready: /blog');
    expect(message?.dataset.level).toBe('ok');
    expect(
      [...root.querySelectorAll('footer > ul > li')].map(
        (item) => item.textContent,
      ),
    ).toStrictEqual([]);
  });

  it('shows Details for the preview mode alone, and for an ok message alone', () => {
    const root = document.createElement('div');
    render(
      <StatusBar
        view={{
          ...EMPTY,
          status: {
            build: undefined,
            sync: undefined,
            syncDetail: undefined,
            buildsOff: undefined,
            isolation: 'Preview mode: fresh',
            building: false,
          },
        }}
        {...REPORT}
      />,
      root,
    );
    const details = root.querySelector('.status-details');
    expect(details?.querySelector('li')?.textContent).toBe(
      'Preview mode: fresh',
    );
    expect(details?.querySelector('p')).toBeNull();
    render(
      <StatusBar
        view={{ ...EMPTY, message: { level: 'ok', text: 'Page ready: /' } }}
        {...REPORT}
      />,
      root,
    );
    const only = root.querySelector('.status-details');
    expect(only?.querySelector('ul')).toBeNull();
    expect(only?.querySelector('p')?.textContent).toBe('Page ready: /');
  });

  it('writes the render line as a sentence with the path in a chip', () => {
    const root = document.createElement('div');
    render(
      <StatusBar
        view={{
          ...EMPTY,
          message: {
            level: 'ok',
            text: 'Page /blog rendered in 5 ms',
            chip: '/blog',
          },
        }}
        {...REPORT}
      />,
      root,
    );
    const line = root.querySelector('.status-details p');
    expect(line?.textContent).toBe('Page /blog rendered in 5 ms');
    const chip = line?.querySelector('span.crumb-page');
    expect(chip?.textContent).toBe('/blog');
    expect(line?.firstChild?.textContent).toBe('Page ');
    expect(line?.lastChild?.textContent).toBe(' rendered in 5 ms');
  });

  it('shows the whole text plain when it does not hold its chip, or has none', () => {
    const root = document.createElement('div');
    render(
      <StatusBar
        view={{
          ...EMPTY,
          message: { level: 'ok', text: 'Page ready', chip: '/missing' },
        }}
        {...REPORT}
      />,
      root,
    );
    expect(root.querySelector('.status-details p')?.textContent).toBe(
      'Page ready',
    );
    expect(root.querySelector('.crumb-page')).toBeNull();
    render(
      <StatusBar
        view={{ ...EMPTY, message: { level: 'ok', text: 'Page ready' } }}
        {...REPORT}
      />,
      root,
    );
    expect(root.querySelector('.crumb-page')).toBeNull();
  });

  it('keeps the chip split at the first occurrence, with text after it intact', () => {
    const root = document.createElement('div');
    render(
      <StatusBar
        view={{
          ...EMPTY,
          message: { level: 'ok', text: '/ rendered /', chip: '/' },
        }}
        {...REPORT}
      />,
      root,
    );
    const line = root.querySelector('.status-details p');
    expect(line?.childNodes).toHaveLength(3);
    expect(line?.childNodes[0]?.textContent).toBe('');
    expect(line?.childNodes[2]?.textContent).toBe(' rendered /');
  });

  it('closes a disclosure with Escape and returns the focus to its summary', () => {
    const root = document.createElement('div');
    document.body.append(root);
    render(
      <StatusBar
        view={{ ...EMPTY, message: { level: 'ok', text: 'Page ready: /' } }}
        {...REPORT}
      />,
      root,
    );
    const details = root.querySelector<HTMLDetailsElement>('.status-details');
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

  it('gives the Details summary its own text and no accessible name override', () => {
    const root = document.createElement('div');
    render(
      <StatusBar
        view={{ ...EMPTY, message: { level: 'ok', text: 'Page ready: /' } }}
        {...REPORT}
      />,
      root,
    );
    expect(
      root.querySelector('.status-details summary')?.hasAttribute('aria-label'),
    ).toBe(false);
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
});
