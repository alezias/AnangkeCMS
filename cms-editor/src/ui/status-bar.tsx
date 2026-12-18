// The status bar: the saved changes, the build with its first error line, the sync, the render mode, and
// the last message. Each part is a text from the status view, and a part the server did not report is left out. It also holds
// the select of the editor's language.
import type { ShellMessage, ShellView } from '../shell/shell.ts';
import {
  isLocale,
  LOCALES,
  type Locale,
  localeNames,
} from '../strings/locales.ts';

/** The route that answers the diagnostics file (cms-server) and the name the browser saves it under. */
const DIAGNOSTICS_PATH = '/api/diagnostics';
const DIAGNOSTICS_FILE = 'avc-diagnostics.json';

export interface StatusBarProps {
  readonly view: ShellView;
  /** The link's text and the line under it (strings.reportProblem, strings.reportProblemHint). */
  readonly reportProblem: string;
  readonly reportProblemHint: string;
  /** The language select. Without it the bar shows none. */
  readonly language?: LanguageChoice;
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

function shownMessage(message: ShellMessage) {
  return <p data-level={message.level}>{message.text}</p>;
}

export function StatusBar({
  view,
  reportProblem,
  reportProblemHint,
  language,
}: StatusBarProps) {
  const { status, message } = view;
  const parts = [
    status?.saved,
    status?.build,
    status?.sync,
    status?.isolation,
    view.placeholder,
    view.markdownPlugins,
  ].filter((text): text is string => text !== undefined);
  return (
    <footer>
      <ul>
        {parts.map((text) => (
          <li key={text}>{text}</li>
        ))}
      </ul>
      {message !== undefined && shownMessage(message)}
      <div>
        <a href={DIAGNOSTICS_PATH} download={DIAGNOSTICS_FILE}>
          {reportProblem}
        </a>{' '}
        <span>{reportProblemHint}</span>
      </div>
      {language !== undefined && <LanguageSelect {...language} />}
    </footer>
  );
}
