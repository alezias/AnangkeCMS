// @vitest-environment happy-dom
import { render } from 'preact';
import { describe, expect, it, vi } from 'vitest';
import type { ShellView } from '../shell/shell.ts';
import { StatusBar } from './status-bar.tsx';

const REPORT = {
  reportProblem: 'Report a problem',
  reportProblemHint: 'Read the file first.',
};

const EMPTY: ShellView = {
  originOnly: false,
  frameSrc: undefined,
  frameText: undefined,
  unanswered: false,
  path: undefined,
  documents: [],
  collections: [],
  lastValid: false,
  draftErrors: [],
  placeholder: undefined,
  markdownPlugins: undefined,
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
            saved: undefined,
            build: undefined,
            sync: undefined,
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
            saved: '2 documents changed',
            build: undefined,
            sync: 'Synced at 10:05:09',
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
    ).toStrictEqual([
      '2 documents changed',
      'Synced at 10:05:09',
      'Preview mode: shared',
    ]);
  });

  it('shows the last message with its level, and nothing when there is none', () => {
    const root = document.createElement('div');
    render(<StatusBar view={EMPTY} {...REPORT} />, root);
    expect(root.querySelector('li')).toBeNull();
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
    const message = root.querySelector('p');
    expect(message?.textContent).toBe('Could not render /x');
    expect(message?.dataset.level).toBe('error');
  });

  it('offers the diagnostics file as a download under its own name', () => {
    const root = document.createElement('div');
    render(<StatusBar view={EMPTY} {...REPORT} />, root);
    const link = root.querySelector('a');
    expect(link?.getAttribute('href')).toBe('/api/diagnostics');
    expect(link?.getAttribute('download')).toBe('avc-diagnostics.json');
    expect(link?.textContent).toBe('Report a problem');
    expect(root.querySelector('span')?.textContent).toBe(
      'Read the file first.',
    );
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
