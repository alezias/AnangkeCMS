// The place to come back to after signing in again. The sign-in page leads to `/`, so while the editor is signed out it
// keeps the open document and the page of the preview in the browser, and the next start of the editor goes back to them,
// once. No address carries them.
import { effect, type ReadonlySignal, untracked } from '@preact/signals';
import type { DraftStorage } from './persist.ts';

export interface ReturnPlace {
  /** The key of the open document. */
  readonly document?: string | undefined;
  /** The path of the page the preview is on. */
  readonly page?: string | undefined;
}

const storageKey = (site: string): string => `avc:return:${site}`;

/** A path of this site alone: one slash, then no second slash or backslash that a browser would read as another host. */
const isPage = (value: unknown): value is string =>
  typeof value === 'string' && /^\/(?![/\\])[^\\\p{Cc}]*$/u.test(value);

const isDocument = (value: unknown): value is string =>
  typeof value === 'string' && /^[^\p{Cc}]+$/u.test(value);

/** The place kept for a site, which is then forgotten. What is not a document key or a path of the site is left out. */
export function takeReturnPlace(
  storage: DraftStorage | null,
  site: string,
): ReturnPlace | undefined {
  let stored: unknown;
  try {
    const text = storage?.getItem(storageKey(site));
    if (typeof text !== 'string') return undefined;
    storage?.removeItem(storageKey(site));
    stored = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof stored !== 'object' || stored === null) return undefined;
  const { document, page } = stored as Record<string, unknown>;
  return {
    ...(isDocument(document) ? { document } : {}),
    ...(isPage(page) ? { page } : {}),
  };
}

/** Keeps `place()` while signed out, and forgets it when the editor is signed in again. Returns the function that stops. */
export function keepReturnPlace(
  signedOut: ReadonlySignal<boolean>,
  place: () => ReturnPlace,
  storage: DraftStorage | null,
  site: string,
): () => void {
  let kept = false;
  return effect(() => {
    if (!signedOut.value && !kept) return;
    kept = signedOut.value;
    const now = kept ? JSON.stringify(place()) : undefined;
    try {
      if (now === undefined) storage?.removeItem(storageKey(site));
      else storage?.setItem(storageKey(site), now);
    } catch {
      // Without storage the editor starts on the home page.
    }
  });
}

export interface ReturnDeps {
  /** The unsaved changes are back: a document can be opened. */
  readonly restored: ReadonlySignal<boolean>;
  /** The path of the page the preview shows, once it shows one. */
  readonly shownPage: () => string | undefined;
  readonly openPage: (path: string) => void;
  readonly openDocument: (key: string) => void;
}

/** Goes back to a kept place: the document when the drafts are restored, the page when the preview shows its first one. */
export function returnTo(
  { document, page }: ReturnPlace,
  deps: ReturnDeps,
): () => void {
  let documentDue = document;
  let pageDue = page;
  return effect(() => {
    if (documentDue !== undefined && deps.restored.value) {
      const key = documentDue;
      documentDue = undefined;
      untracked(() => deps.openDocument(key));
    }
    const shown = deps.shownPage();
    if (pageDue !== undefined && shown !== undefined) {
      const path = pageDue;
      pageDue = undefined;
      if (path !== shown) untracked(() => deps.openPage(path));
    }
  });
}
