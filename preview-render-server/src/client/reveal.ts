// The `cms:reveal` event on the page's document: which field is being edited, so that a script of the site can open what
// holds it, such as a panel or a tab. A site that needs time says so with `waitUntil`, and only one wait runs at a time.
import type { FieldPath, ProbeToken } from 'preview-protocol';

/** The editor's messages for one act arrive within this, and one field follows another within it. */
export const MOMENT_MS = 100;
/** How long the editor may take, after a click in the page, to mark the field that it opened. */
export const AFTER_CLICK_MS = 1000;
/** The longest wait for a promise of the site. */
export const WAIT_MS = 1000;

export interface RevealField {
  document: string;
  path: FieldPath;
}

/** The field's path as a `data-cms` mark writes it after the `#`. */
export function markPath(
  { document, path }: RevealField,
  tokens: Record<string, ProbeToken> | undefined,
): string {
  const mine = Object.values(tokens ?? {}).filter(
    (token) => token.document === document,
  );
  // The `data` of a Markdown frontmatter is no group of it. The probe's tokens say which documents are Markdown; for one
  // with no token on the page, a longer path that starts with `data` is taken to be a frontmatter field.
  const frontmatter =
    path[0] === 'data' &&
    (mine.length
      ? // A data document can have a string field named body of its own.
        mine.some(
          (token) =>
            token.frontmatter ||
            (token.kind === 'markdown' && String(token.path) === 'body'),
        )
      : path.length > 1);
  return path
    .slice(frontmatter ? 1 : 0)
    .reduce<string>(
      (text, step) =>
        typeof step === 'number'
          ? `${text}[${step}]`
          : text
            ? `${text}.${step}`
            : step,
      '',
    );
}

export interface Revealer {
  /** The editor marks this field, or none. `afterClick`: the mark was cleared by a click, and another is on its way. */
  mark(field: RevealField | undefined, afterClick?: boolean): void;
  /** The editor asks to see the field: `go` runs once the site is ready, or not at all when the wait is dropped. */
  ask(field: RevealField, go: () => void): void;
  /** The page was patched while the field was marked: says it again, with no wait, and finishes what the site's script
   *  then started to animate on `shows` and on what holds it, so that a panel does not slide open at each key. */
  again(field: RevealField, shows: Element | undefined): void;
  /** Ends the wait: the person went on. */
  drop(): void;
  /** No field is being edited from now on. */
  end(): void;
  /** Another page: forgets everything, and says nothing. */
  reset(): void;
}

export function createRevealer({
  win,
  detailOf,
  ready,
}: {
  win: Window & typeof globalThis;
  /** What the event says of a field. */
  detailOf: (field: RevealField) => {
    document: string;
    path: string;
    element?: Element;
  };
  /** Runs when a wait is over, before what waited for it. */
  ready: () => void;
}): Revealer {
  /** The field the last event named; empty for none. */
  let said = '';
  /** The field whose promise took too long. */
  let slow = '';
  /** The last event came with a change of the mark a moment ago, and a request of the same act may follow. */
  let fresh = false;
  let freshTimer: number | undefined;
  let emptyTimer: number | undefined;
  let waiting: { go?: () => void } | undefined;

  const keyOf = (field: RevealField | undefined): string =>
    field ? JSON.stringify([field.document, field.path]) : '';

  const failed = (error: unknown): void =>
    console.warn('[preview] a cms:reveal promise failed', error);

  /** Sends the event and returns the promises that its listeners gave. One that throws is the browser's to report. */
  const send = (field: RevealField | undefined): Promise<unknown>[] => {
    const promises: Promise<unknown>[] = [];
    win.document.dispatchEvent(
      new win.CustomEvent('cms:reveal', {
        detail: {
          ...(field ? detailOf(field) : { path: '' }),
          waitUntil: (promise: unknown) => {
            promises.push(Promise.resolve(promise).catch(failed));
          },
        },
      }),
    );
    return promises;
  };

  const drop = (): void => {
    waiting = undefined;
  };

  const tell = (field: RevealField | undefined): void => {
    const key = keyOf(field);
    said = key;
    drop();
    const promises = send(field);
    if (!field || !promises.length || slow === key) return;
    const mine: { go?: () => void } = {};
    waiting = mine;
    const over = (): void => {
      if (waiting !== mine) return;
      waiting = undefined;
      win.clearTimeout(timer);
      ready();
      mine.go?.();
    };
    const timer = win.setTimeout(() => {
      if (waiting !== mine) return;
      slow = key;
      console.warn(
        `[preview] a cms:reveal promise took more than ${WAIT_MS} ms: no wait for this field while it stays marked`,
      );
      over();
    }, WAIT_MS);
    void Promise.all(promises).then(over);
  };

  const forget = (): void => {
    win.clearTimeout(emptyTimer);
    win.clearTimeout(freshTimer);
    fresh = false;
    slow = '';
    drop();
  };

  return {
    mark(field, afterClick) {
      win.clearTimeout(emptyTimer);
      const key = keyOf(field);
      if (key === said) return;
      if (!field) {
        // What waited for the field is over at once: the person went on. The same field, marked or asked for again, is
        // then said again and waited for.
        if (waiting) said = 'dropped';
        drop();
        // The next field can be on its way, and no empty event goes between the two.
        emptyTimer = win.setTimeout(
          () => {
            slow = '';
            tell(undefined);
          },
          afterClick ? AFTER_CLICK_MS : MOMENT_MS,
        );
        return;
      }
      slow = '';
      tell(field);
      fresh = true;
      win.clearTimeout(freshTimer);
      freshTimer = win.setTimeout(() => {
        fresh = false;
      }, MOMENT_MS);
    },
    ask(field, go) {
      win.clearTimeout(emptyTimer);
      // A focus marks its field and asks for it at once: the site is told once.
      if (!fresh || keyOf(field) !== said) tell(field);
      fresh = false;
      if (waiting) waiting.go = go;
      else go();
    },
    again(field, shows) {
      const holders: Element[] = [];
      for (
        let element = shows;
        element;
        element = element.parentElement as Element
      )
        holders.push(element);
      const running = (): Animation[] =>
        holders.flatMap((element) => element.getAnimations?.() ?? []);
      const before = new Set(running());
      void Promise.all(send(field));
      for (const animation of running())
        if (
          !before.has(animation) &&
          animation.effect?.getComputedTiming().endTime !== Infinity
        )
          animation.finish();
    },
    drop,
    end() {
      forget();
      if (said) tell(undefined);
    },
    reset() {
      forget();
      said = '';
    },
  };
}
