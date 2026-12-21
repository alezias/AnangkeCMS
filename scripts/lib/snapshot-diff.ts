// Compares two snapshots of the main checkout (scripts/stryker-run.mjs takes one before a run and one after).
// A field in SOFT_FIELDS may change without invalidating the run: other work in the checkout (a pull, a deleted
// branch) moves refs, while the run itself is isolated from them. Every other change is fatal. Each change is
// described, so the message says what moved and not only which field.

export type Snapshot = Readonly<Record<string, string>>;

export interface Changes {
  /** Changes that stop the run and keep its results from being copied back. */
  readonly fatal: readonly string[];
  /** Changes worth a note that leave the results valid. */
  readonly notes: readonly string[];
}

/** Fields that other work in the checkout can change without touching the run. */
const SOFT_FIELDS: ReadonlySet<string> = new Set(['refs']);

const SHOWN = 3;

function lines(value: string): string[] {
  return value === '' ? [] : value.split('\n');
}

function shown(items: readonly string[]): string {
  const head = items.slice(0, SHOWN).join('; ');
  return items.length > SHOWN
    ? `${head}; and ${items.length - SHOWN} more`
    : head;
}

/** Says what differs in one field: old to new for a single value, added and removed lines for a list. */
export function describeChange(
  field: string,
  before: string,
  after: string,
): string {
  if (!before.includes('\n') && !after.includes('\n'))
    return `${field}: ${before || '(empty)'} -> ${after || '(empty)'}`;
  const previous = new Set(lines(before));
  const current = new Set(lines(after));
  const added = [...current].filter((line) => !previous.has(line));
  const removed = [...previous].filter((line) => !current.has(line));
  const parts = [
    ...(added.length > 0 ? [`added ${shown(added)}`] : []),
    ...(removed.length > 0 ? [`removed ${shown(removed)}`] : []),
  ];
  // The same lines in another order: the field still has to be named, so the message says it moved.
  if (parts.length === 0) return `${field}: reordered`;
  return `${field}: ${parts.join(', ')}`;
}

export function compareSnapshots(before: Snapshot, after: Snapshot): Changes {
  const fatal: string[] = [];
  const notes: string[] = [];
  for (const field of Object.keys(before)) {
    const oldValue = before[field] ?? '';
    const newValue = after[field] ?? '';
    if (oldValue === newValue) continue;
    (SOFT_FIELDS.has(field) ? notes : fatal).push(
      describeChange(field, oldValue, newValue),
    );
  }
  return { fatal, notes };
}
