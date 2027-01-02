// The copy of the drafts that the preview is sent. What is new in a draft has samples in its empty fields, and what the site
// still refuses is held back: a field keeps its last good value, and an element with none is left out, until the refused
// value changes. The drafts themselves are never written.
import type { FieldNode, FieldSegment, FieldTree } from 'cms-contract';
import type { FieldError } from 'preview-protocol';
import { type AddedRow, addedRowsOf } from './added-rows.ts';
import { stepNodesOf } from './breadcrumbs.ts';
import { type DraftEntry, sameValue } from './draft-store.ts';
import { sameFieldPath } from './field-map.ts';
import { isMarkdown, refusesEmptyText } from './field-values.ts';
import { type FieldPath, getPath, setPath } from './paths.ts';
import { withSamples } from './samples.ts';

type Drafts = ReadonlyMap<string, Pick<DraftEntry, 'value' | 'dirty' | 'file'>>;

/** Something the site refused: while the draft has `value` at `at`, the copy has `old` at `put`, or nothing (`out`). */
interface Hold {
  /** The newest draft it was held for. */
  readonly from: unknown;
  readonly at: FieldPath;
  readonly value: unknown;
  readonly put: FieldPath;
  readonly old?: unknown;
  readonly out?: true;
  /** What the form says of the field: absent when the site refused a sample. */
  readonly error?: FieldError;
}

/** A draft with samples in what is new (`full`), and what it was made from. */
interface Filled {
  readonly draft: unknown;
  readonly saved: unknown;
  readonly tree: FieldTree;
  /** The path of the fields in the value: a Markdown document has them under `data`. */
  readonly root: FieldPath;
  readonly full: unknown;
}

/** One draft and its copy. */
interface Copy extends Filled {
  readonly sent: unknown;
  readonly holds: readonly Hold[];
}

/** A row added since the last save, as the newest copies have it. */
interface PageRow extends AddedRow {
  readonly document: string;
  /** Its path in the copy; for one that is left out, the path it would take. */
  readonly path: FieldPath;
  readonly out: boolean;
}

export interface PreviewCopies {
  /** The drafts as the preview is to be sent them; undefined when a later call has begun. A draft whose copy cannot be made
   *  is in it as it is. */
  make(drafts: Drafts): Promise<Drafts | undefined>;
  /** The newest copies went out: the page's answers are about them. */
  posted(): void;
  /** The site refused the copies. `again`: something more is held back, so new copies are worth a render. `errors` are
   *  the refusals of what the person wrote, by their paths in the drafts. */
  refused(errors: readonly FieldError[]): {
    readonly again: boolean;
    readonly errors: readonly FieldError[];
  };
  /** The site took the copies of these documents: their values are the last good ones. */
  accepted(documents: readonly string[]): void;
  /** Whether anything is held back. */
  holding(): boolean;
  /** Holds nothing back in the next copies, to learn whether the site still refuses it: another field may have been put
   *  right. What was held is forgotten once the site takes them. */
  lift(): void;
  /** Holds back again what `lift` let go, when the site has not taken the copies without it. False when there is none. */
  restore(): boolean;
  /** What the person wrote that is held back. */
  marks(): readonly FieldError[];
  /** Where the page has a field of a draft: undefined for one that is left out. `next`: in the copies not yet sent. */
  toPage(
    document: string,
    path: FieldPath,
    next?: boolean,
  ): FieldPath | undefined;
  /** The rows added since the last save in the newest copies. One inside a row that is left out is not among them. */
  added(): readonly PageRow[];
  /** The field of the draft that a path of the page names. */
  toDraft(document: string, path: FieldPath): FieldPath;
}

const startsWith = (path: FieldPath, start: FieldPath): boolean =>
  sameFieldPath(path.slice(0, start.length), start);

/** The rows that are left out, each list's from its first to its last. */
function rowsOut(copy: Copy | undefined): FieldPath[] {
  return (copy?.holds ?? [])
    .filter((hold) => hold.out)
    .map((hold) => hold.put)
    .sort((a, b) => a.length - b.length || Number(a.at(-1)) - Number(b.at(-1)));
}

/** The path in the draft of a path in the copy. */
function draftPathOf(copy: Copy | undefined, path: FieldPath): FieldPath {
  const out = rowsOut(copy);
  const found: FieldSegment[] = [];
  for (const segment of path) {
    let at = segment;
    for (const row of out)
      if (
        typeof at === 'number' &&
        Number(row.at(-1)) <= at &&
        row.length === found.length + 1 &&
        startsWith(row, found)
      )
        at += 1;
    found.push(at);
  }
  return found;
}

/** The path in the copy of a path in the draft. */
function pagePathOf(
  copy: Copy | undefined,
  path: FieldPath,
): FieldPath | undefined {
  const out = rowsOut(copy);
  if (out.some((row) => startsWith(path, row))) return undefined;
  return path.map((segment, depth) =>
    typeof segment === 'number'
      ? segment -
        out.filter(
          (row) =>
            row.length === depth + 1 &&
            startsWith(path, row.slice(0, -1)) &&
            Number(row.at(-1)) < segment,
        ).length
      : segment,
  );
}

/** Where the page has, or would have, the rows added to this copy. */
function pageRowsOf(document: string, copy: Copy): PageRow[] {
  const { draft, saved, tree, root } = copy;
  return addedRowsOf(
    tree.fields,
    getPath(draft, root),
    getPath(saved, root),
    root,
  ).flatMap((row) => {
    const path = pagePathOf(copy, row.at);
    if (path) return { ...row, document, path, out: false };
    // The place it would take: where the page would have it if it alone were not left out.
    const holds = copy.holds.filter((hold) => !sameFieldPath(hold.put, row.at));
    const back = pagePathOf({ ...copy, holds }, row.at);
    return back ? { ...row, document, path: back, out: true } : [];
  });
}

/** The place that the row at `index` had in the rows before, or undefined when it had none or that cannot be told. */
function rowBefore(
  before: unknown,
  rows: readonly unknown[],
  index: number,
): number | undefined {
  if (!Array.isArray(before)) return undefined;
  const oneEdited =
    rows.length === before.length &&
    rows.filter((row, at) => row !== before[at]).length === 1;
  if (oneEdited) return index;
  const at = before.indexOf(rows[index]);
  // Two rows of the same text are not told apart once the list has changed.
  if (at !== before.lastIndexOf(rows[index])) return undefined;
  if (at !== -1) return at;
  const equal = before.findIndex((row) => sameValue(row, rows[index]));
  if (equal !== -1) return equal;
  // Each row takes one of the rows before, itself first: a changed row is the one that is left, when no other is.
  const left: unknown[] = [...before];
  const unmatched = (from: readonly unknown[], same: typeof sameValue) =>
    from.filter((row) => {
      const found = left.findIndex((old) => same(old, row));
      if (found !== -1) left.splice(found, 1);
      return found === -1;
    });
  unmatched(unmatched(rows, Object.is), sameValue);
  const [gone] = left;
  return rows.length === before.length &&
    left.length === 1 &&
    before.indexOf(gone) === before.lastIndexOf(gone)
    ? before.indexOf(gone)
    : undefined;
}

/** The path that a field of the draft `to` had in the draft `from`; undefined when a row on it was not there. */
function pathBefore(
  from: unknown,
  to: unknown,
  path: FieldPath,
): FieldPath | undefined {
  const found: FieldSegment[] = [];
  for (const [depth, segment] of path.entries()) {
    const before = getPath(from, found);
    const rows = getPath(to, path.slice(0, depth));
    const at =
      typeof segment === 'number' && Array.isArray(rows) && rows !== before
        ? rowBefore(before, rows, segment)
        : segment;
    if (at === undefined) return undefined;
    found.push(at);
  }
  return found;
}

/** Whether the check named an empty image, which it does beside any other refusal and which a render draws. The check names
 *  the fields that `refusesEmptyText` says; an optional public image that is empty is not one of them. */
function isDrawnImage(
  node: FieldNode | undefined,
  value: unknown,
): boolean | undefined {
  return (
    value === '' &&
    node !== undefined &&
    refusesEmptyText(node) &&
    !(node.kind === 'string' && node.minLength)
  );
}

/** What to hold back for a refusal at `path` of the copy: the field, or the nearest thing around it that has another good
 *  value or can be left out. Undefined when there is none. */
function holdOf(
  { draft, sent, tree, root }: Copy,
  good: Copy | undefined,
  path: FieldPath,
  toDraft: (path: FieldPath) => FieldPath,
): Hold | undefined {
  const nodes = stepNodesOf(
    tree.fields,
    path.slice(root.length),
    getPath(sent, root),
  );
  const nodeAt = (depth: number) => nodes[depth - root.length - 1];
  if (
    path.length > root.length &&
    isDrawnImage(nodeAt(path.length), getPath(sent, path))
  )
    return undefined;
  // The good value of each step of the path; a row that the good value lacks, and all in it, has none.
  const steps = [{ now: sent, old: good?.sent, known: good !== undefined }];
  for (const [index, segment] of path.entries()) {
    const step = steps[index] as (typeof steps)[number];
    const now = getPath(step.now, [segment]);
    const before =
      step.known &&
      pathBefore(good?.draft, draft, toDraft(path.slice(0, index + 1)));
    const place = before ? pagePathOf(good, before) : undefined;
    const old = place && getPath(good?.sent, place);
    const item = nodeAt(index + 1);
    // A block of another type is another block.
    const known =
      place !== undefined &&
      (typeof segment !== 'number' ||
        item?.kind !== 'union' ||
        getPath(old, [item.discriminator]) ===
          getPath(now, [item.discriminator]));
    steps.push({ now, old, known });
  }
  for (let depth = path.length; depth >= root.length; depth--) {
    const { now, old, known } = steps[depth] as (typeof steps)[number];
    const put = toDraft(path.slice(0, depth));
    if (known) {
      if (!sameValue(now, old))
        return { from: draft, at: put, value: getPath(draft, put), put, old };
      continue;
    }
    const list = nodeAt(depth - 1);
    const rows = steps[depth - 1]?.now;
    const whole = depth === root.length;
    if (
      whole ||
      (typeof path[depth - 1] === 'number' &&
        Array.isArray(rows) &&
        rows.length > ((list?.kind === 'list' && list.minItems) || 0))
    ) {
      const at = toDraft(path);
      return {
        from: draft,
        at,
        value: getPath(draft, at),
        put: whole ? [] : put,
        out: true,
      };
    }
  }
  return undefined;
}

/** The value with what is held back out of it. Undefined when all of it is. */
function without(value: unknown, holds: readonly Hold[]): unknown {
  let copy = value;
  for (const { put, old, out } of holds)
    if (!out) copy = setPath(copy, put, old);
  // The last row first, so that the place of each one still holds.
  for (const row of rowsOut({ holds } as Copy).reverse()) {
    if (row.length === 0) return undefined;
    const list = row.slice(0, -1);
    const rows = getPath(copy, list);
    if (Array.isArray(rows))
      copy = setPath(
        copy,
        list,
        rows.filter((_, index) => index !== row.at(-1)),
      );
  }
  return copy;
}

export function createPreviewCopies(deps: {
  /** The field tree and the format of a draft; undefined when they cannot be read, and the draft is sent as it is. */
  readonly treeOf: (
    key: string,
    value: unknown,
  ) => Promise<
    | {
        readonly tree: FieldTree;
        readonly format: string;
        readonly unreadable: boolean;
      }
    | undefined
  >;
  /** The saved value of a document; undefined for one that was never saved. */
  readonly savedOf: (key: string) => unknown;
  /** The id of the first document of a collection; undefined when it has none. Asked for each copy that needs it. */
  readonly firstOf: (collection: string) => Promise<string | undefined>;
}): PreviewCopies {
  let held = new Map<string, readonly Hold[]>();
  /** What was held before `lift`, until the site takes copies made after it. */
  let lifted: typeof held | undefined;
  const filled = new Map<string, Filled>();
  /** The last copy of each draft that the site took. */
  const good = new Map<string, Copy>();
  let made: ReadonlyMap<string, Copy> = new Map();
  let sent = made;
  /** The newest copies made since `lift`. */
  let trial: typeof made | undefined;
  let turn = 0;

  /** The draft with samples: the one made before while the draft and the saved value are the same. Undefined when it cannot be
   *  made. */
  async function filledOf(
    key: string,
    draft: unknown,
  ): Promise<Filled | undefined> {
    const saved = deps.savedOf(key);
    const before = filled.get(key);
    if (before?.draft === draft && before?.saved === saved) return before;
    try {
      const described = await deps.treeOf(key, draft);
      if (!described || described.unreadable) return undefined;
      const { tree, format } = described;
      const root = isMarkdown(format) ? ['data'] : [];
      const firsts = new Map<string, string | undefined>();
      for (;;) {
        const asked = new Set<string>();
        const data = withSamples(
          tree,
          getPath(draft, root),
          getPath(saved, root),
          (collection) => {
            if (!firsts.has(collection)) asked.add(collection);
            return firsts.get(collection) ?? '';
          },
        );
        for (const collection of asked)
          firsts.set(collection, await deps.firstOf(collection));
        if (asked.size > 0) continue;
        const full = setPath(draft, root, data);
        const made = { draft, saved, tree, root, full };
        // A collection with no document can have one the next time.
        if (![...firsts.values()].includes(undefined)) filled.set(key, made);
        return made;
      }
    } catch {
      return undefined;
    }
  }

  const holding = () => [...held.values()].flat().length > 0;

  return {
    async make(drafts) {
      const mine = ++turn;
      const copies = new Map<string, Copy>();
      const next = new Map(drafts);
      // A document that was forgotten or is clean again leaves nothing: a new one can get its key.
      for (const kept of [held, good, filled])
        for (const key of kept.keys())
          if (!drafts.get(key)?.dirty) kept.delete(key);
      for (const [key, draft] of drafts) {
        const { value, dirty } = draft;
        if (!dirty) continue;
        const found = await filledOf(key, value);
        // A later call has begun: what is held is its to say.
        if (mine !== turn) return undefined;
        if (!found) continue;
        // A hold of a row that changed place goes: a refusal of the row where it is now makes it again.
        const holds = (held.get(key) ?? [])
          .filter(
            ({ from, at, value: refused }) =>
              sameFieldPath(pathBefore(from, value, at) ?? [], at) &&
              sameValue(getPath(value, at), refused),
          )
          .map((hold) => ({ ...hold, from: value }));
        held.set(key, holds);
        const copy = without(found.full, holds);
        copies.set(key, { ...found, sent: copy, holds });
        if (copy === undefined) next.delete(key);
        else next.set(key, { ...draft, value: copy });
      }
      made = copies;
      if (lifted !== undefined) trial = copies;
      return next;
    },
    posted() {
      sent = made;
    },
    refused(errors) {
      let again = false;
      const own: FieldError[] = [];
      for (const error of errors) {
        const { key } = error;
        const copy = sent.get(key);
        if (!copy) {
          own.push(error);
          continue;
        }
        const path = [...copy.root, ...error.path];
        const at = draftPathOf(copy, path);
        const wrote = sameValue(
          getPath(copy.draft, at),
          getPath(copy.sent, path),
        );
        const mark = { ...error, path: at.slice(copy.root.length) };
        if (wrote) own.push(mark);
        const { saved } = copy;
        const last =
          good.get(key) ??
          (saved === undefined
            ? undefined
            : { ...copy, draft: saved, sent: saved, holds: [] });
        // A refusal of a saved document that names no field says nothing of what to hold back.
        if (error.path.length === 0 && last) continue;
        const hold = holdOf(copy, last, path, (from) =>
          draftPathOf(copy, from),
        );
        if (!hold) continue;
        again = true;
        held.set(key, [
          ...(held.get(key) ?? []).filter(
            (other) => !startsWith(other.put, hold.put),
          ),
          wrote ? { ...hold, error: mark } : hold,
        ]);
      }
      return { again, errors: own };
    },
    accepted(documents) {
      if (sent === trial) lifted = undefined;
      for (const key of documents) {
        const copy = sent.get(key);
        if (copy?.sent !== undefined && made.has(key)) good.set(key, copy);
      }
    },
    holding,
    lift() {
      lifted = held;
      held = new Map();
    },
    restore() {
      const back = lifted;
      held = back ?? held;
      lifted = undefined;
      return back !== undefined;
    },
    marks: () =>
      [...sent.values()]
        .flatMap(({ holds }) => holds)
        .flatMap(({ error }) => error ?? []),
    toPage: (document, path, next) =>
      pagePathOf((next ? made : sent).get(document), path),
    added: () => [...made].flatMap(([key, copy]) => pageRowsOf(key, copy)),
    toDraft: (document, path) => draftPathOf(sent.get(document), path),
  };
}
