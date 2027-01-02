// The status bar, one line: the build with its first error line, the sync, "Builds are off" while the site has builds off,
// the line of an address with no page, and an error message. Each part is a text from the status view or
// the editor, and a part with no text is left out. The link that downloads the diagnostics sits in a "?" disclosure, after
// the notice that says what the file holds, so the notice is read before the download. It also holds the product and its
// version, the select of the editor's language and the button for light or dark.
import type { ReadonlySignal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import type { Theme } from '../model/theme.ts';
import type { ShellView } from '../shell/shell.ts';
import {
  isLocale,
  LOCALES,
  type Locale,
  localeNames,
} from '../strings/locales.ts';
import { Icon } from './icons.tsx';

/** The route that answers the diagnostics file (cms-server) and the name the browser saves it under. */
const DIAGNOSTICS_PATH = '/api/diagnostics';
const DIAGNOSTICS_FILE = 'anangkecms-diagnostics.json';

export interface StatusBarProps {
  readonly view: ShellView;
  /** The link's text and the notice before it (strings.reportProblem, strings.reportProblemHint). */
  readonly reportProblem: string;
  readonly reportProblemHint: string;
  /** The accessible name of the "?" disclosure that holds them. */
  readonly reportDisclosureLabel: string;
  /** The line for an address with no page (strings.noPageAt), given while the preview's address shows none. */
  readonly noPageLine?: string | undefined;
  /** Given while a save runs: empty, then strings.saveWaitsForPreview once it waits for the preview. */
  readonly saveWaitLine?: string | undefined;
  /** The product and its version (strings.productVersion). */
  readonly product?: string | undefined;
  /** The light or dark button. Without it the bar shows none. */
  readonly theme?: ThemeChoice | undefined;
  /** The language select. Without it the bar shows none. */
  readonly language?: LanguageChoice;
  /** Who is signed in, and signing out. Without it (a server with no sign-in) the bar shows none. */
  readonly account?: Account | undefined;
}

interface Account {
  readonly name: string;
  /** strings.signOut. */
  readonly signOutLabel: string;
  readonly signOut: () => void;
}

/** The light or dark button: the theme shown, the action that changes it, and its two names (strings.darkMode and
 *  strings.lightMode), each the name of the theme a press changes to. */
interface ThemeChoice {
  readonly current: ReadonlySignal<Theme>;
  readonly toggle: () => void;
  readonly darkLabel: string;
  readonly lightLabel: string;
}

function ThemeButton({ current, toggle, darkLabel, lightLabel }: ThemeChoice) {
  const dark = current.value === 'dark';
  const label = dark ? lightLabel : darkLabel;
  return (
    <button
      type="button"
      class="theme-toggle"
      aria-label={label}
      title={label}
      onClick={toggle}
    >
      <Icon name={dark ? 'sun' : 'moon'} />
    </button>
  );
}

/** The language select: its label (strings.languageLabel), the language shown, and the action that changes it. */
export interface LanguageChoice {
  readonly label: string;
  readonly current: Locale;
  readonly choose: (locale: Locale) => void;
}

function LanguageSelect({ label, current, choose }: LanguageChoice) {
  return (
    <label class="language">
      {label}{' '}
      <select
        value={current}
        onChange={(event) => {
          const value = event.currentTarget.value;
          if (isLocale(value)) choose(value);
        }}
      >
        {LOCALES.map((locale) => (
          <option key={locale} value={locale} lang={locale}>
            {localeNames[locale]}
          </option>
        ))}
      </select>
    </label>
  );
}

interface DisclosureProps {
  readonly className: string;
  readonly summary: string;
  /** The accessible name of the summary, when its text ("?") does not say what it opens. */
  readonly label?: string;
  readonly children: ComponentChildren;
}

/** A `<details>` whose body floats above the bar. Escape closes it and returns the focus to its summary. */
function Disclosure({ className, summary, label, children }: DisclosureProps) {
  return (
    <details
      class={className}
      onKeyDown={(event) => {
        const details = event.currentTarget;
        if (event.key !== 'Escape' || !details.open) return;
        event.preventDefault();
        details.open = false;
        details.querySelector('summary')?.focus();
      }}
    >
      <summary {...(label === undefined ? {} : { 'aria-label': label })}>
        {summary}
      </summary>
      <div class="disclosure-body">{children}</div>
    </details>
  );
}

export function StatusBar({
  view,
  reportProblem,
  reportProblemHint,
  reportDisclosureLabel,
  noPageLine,
  saveWaitLine,
  language,
  product,
  theme,
  account,
}: StatusBarProps) {
  const { status, message } = view;
  return (
    <footer>
      <ul>
        {status?.build !== undefined && <li>{status.build}</li>}
        {status?.sync !== undefined && (
          <li title={status.syncDetail}>{status.sync}</li>
        )}
        {status?.buildsOff !== undefined && <li>{status.buildsOff}</li>}
        {noPageLine !== undefined && <li>{noPageLine}</li>}
        {view.placeholder !== undefined && <li>{view.placeholder}</li>}
        {view.markdownPlugins !== undefined && <li>{view.markdownPlugins}</li>}
      </ul>
      {/* There, empty, before its line, so a screen reader hears the line appear; not while nothing is saved. */}
      {saveWaitLine !== undefined && (
        <p role="status" class="save-wait">
          {saveWaitLine}
        </p>
      )}
      {message !== undefined && (
        <p data-level={message.level}>{message.text}</p>
      )}
      {product !== undefined && (
        <span class="product-line">
          <span>{product}</span>
        </span>
      )}
      {language !== undefined && <LanguageSelect {...language} />}
      {theme !== undefined && <ThemeButton {...theme} />}
      <Disclosure
        className="report-problem"
        summary="?"
        label={reportDisclosureLabel}
      >
        <span>{reportProblemHint}</span>{' '}
        <a href={DIAGNOSTICS_PATH} download={DIAGNOSTICS_FILE}>
          {reportProblem}
        </a>
      </Disclosure>
      {account !== undefined && (
        <span class="account">
          {account.name} ·{' '}
          <button type="button" class="btn-text" onClick={account.signOut}>
            {account.signOutLabel}
          </button>
        </span>
      )}
    </footer>
  );
}
