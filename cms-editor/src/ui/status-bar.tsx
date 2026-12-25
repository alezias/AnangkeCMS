// The status bar, one line: the build with its first error line, the sync, and an error message.
// Each part is a text from the status view, and a part the server did not report is left out. The render mode and the last
// good message (the render line) sit in a "Details" disclosure, and the link that downloads the diagnostics sits in a "?"
// disclosure, after the notice that says what the file holds, so the notice is read before the download. It also holds the
// product and its version, the select of the editor's language and the button for light or dark.
import type { ReadonlySignal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import type { Theme } from '../model/theme.ts';
import type { ShellMessage, ShellView } from '../shell/shell.ts';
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
  /** The accessible name of the "?" disclosure that holds them, and the text of the "Details" disclosure. */
  readonly reportDisclosureLabel: string;
  readonly detailsLabel: string;
  /** The product and its version (strings.productVersion). */
  readonly product?: string | undefined;
  /** The light or dark button. Without it the bar shows none. */
  readonly theme?: ThemeChoice | undefined;
  /** The language select. Without it the bar shows none. */
  readonly language?: LanguageChoice;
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

/** The message's text, with the chip part (the page path) in its own span. A chip the text does not hold shows the text plain. */
function shownMessage(message: ShellMessage) {
  const { chip, text } = message;
  const at = chip === undefined ? -1 : text.indexOf(chip);
  return (
    <p data-level={message.level}>
      {chip === undefined || at < 0 ? (
        text
      ) : (
        <>
          {text.slice(0, at)}
          <span class="crumb-page">{chip}</span>
          {text.slice(at + chip.length)}
        </>
      )}
    </p>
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
  detailsLabel,
  language,
  product,
  theme,
}: StatusBarProps) {
  const { status, message } = view;
  // The Details hold what the bar leaves out: the full sync time, the builds turned off, and the render mode.
  const details = [
    status?.syncDetail,
    status?.buildsOff,
    status?.isolation,
  ].filter((text): text is string => text !== undefined);
  return (
    <footer>
      <ul>
        {status?.build !== undefined && <li>{status.build}</li>}
        {status?.sync !== undefined && (
          <li title={status.syncDetail}>{status.sync}</li>
        )}
        {view.placeholder !== undefined && <li>{view.placeholder}</li>}
        {view.markdownPlugins !== undefined && <li>{view.markdownPlugins}</li>}
      </ul>
      {message?.level === 'error' && shownMessage(message)}
      {(details.length > 0 || message?.level === 'ok') && (
        <Disclosure className="status-details" summary={detailsLabel}>
          {details.length > 0 && (
            <ul>
              {details.map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ul>
          )}
          {message?.level === 'ok' && shownMessage(message)}
        </Disclosure>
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
    </footer>
  );
}
