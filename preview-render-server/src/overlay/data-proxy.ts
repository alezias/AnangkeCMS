// JSON data modules (`src/config/menu.json` and the like) as the preview build
// serves them: the default export, and each object-valued
// named export, is a Proxy that reads the request's overlay document
// `data:<path>` when there is one, else the built value. Every read goes into
// the read log. A probe render reads the same value with tokens in it.
import type { OverlayContext } from './context.ts';
import { currentOverlay, hasDocument } from './context.ts';
import { type ProbeState, replaceData } from './probe.ts';

/** The files that module code read, in any request or before the first. It keeps what it read, so a probe cannot say that
 *  a field of theirs is not on the page. Only keys are kept, never a value. */
const readByModules = new Set<string>();

/** Every proxy made here. */
const proxies = new WeakSet<object>();

/** Whether a value is a data module's proxy, told without reading it. */
export const isDataProxy = (value: object): boolean => proxies.has(value);

const isObject = (value: unknown): value is object =>
  typeof value === 'object' && value !== null;

/** The value a request reads: its draft, or the built file when it has none. */
function shownValue(context: OverlayContext, key: string, file: object) {
  const draft = hasDocument(context, key) ? context.documents[key] : file;
  return isObject(draft) ? draft : file;
}

/** The file as a probe serves it, replaced once per request so every read of a field finds the same token. */
function probedFile(
  context: OverlayContext,
  probe: ProbeState,
  key: string,
  file: object,
): unknown {
  if (!context.probed.has(key)) {
    if (readByModules.has(key)) probe.unsure.add(key);
    const shown = shownValue(context, key, file);
    const replaced = replaceData(probe, { document: key, built: file, shown });
    context.probed.set(key, probe.values === undefined ? replaced : shown);
  }
  return context.probed.get(key);
}

/** `file` is the whole built file. With `pick` the proxy is one top-level value of it (a named export). */
export function proxyData<T extends object>(key: string, file: T): T;
export function proxyData<T extends object, K extends keyof T & string>(
  key: string,
  file: T,
  pick: K,
): T[K];
export function proxyData(key: string, file: object, pick?: string): object {
  const picked = (value: unknown): unknown =>
    pick === undefined ? value : (value as Record<string, unknown>)[pick];
  const built = picked(file) as object;
  const current = (): object => {
    const context = currentOverlay();
    if (context === undefined || context.loading) {
      readByModules.add(key);
      context?.probeState?.unsure.add(key);
    }
    if (!context) return built;
    context.reads.add(key);
    // A value read while modules load may stay in the process, so it never holds a token.
    const probe = context.loading ? undefined : context.probeState;
    const value = picked(
      probe === undefined
        ? shownValue(context, key, file)
        : probedFile(context, probe, key, file),
    );
    return isObject(value) ? value : built;
  };
  const proxy = new Proxy(built, {
    get: (_, property) => Reflect.get(current(), property),
    has: (_, property) => Reflect.has(current(), property),
    ownKeys: () => Reflect.ownKeys(current()),
    getOwnPropertyDescriptor: (_, property) => {
      const descriptor = Reflect.getOwnPropertyDescriptor(current(), property);
      // The proxy's target is the built value: report everything as
      // configurable so keys that only the draft has are allowed.
      return descriptor && { ...descriptor, configurable: true };
    },
  });
  proxies.add(proxy);
  return proxy;
}
