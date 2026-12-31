// The address book of the preview node as cms-server keeps it. The node builds one book for the bundle it serves, while it
// has nothing else to do, so a node that has just started has none for a while. The last complete book stays here until the
// next one is complete, so a publish does not empty it. Nothing here is logged: a book is made of the site's addresses.
import { z } from 'zod';

// `rule`: how the node found the document. `pages`: the settings file only says it names that document for the address.
const ownSchema = z.object({
  document: z.string(),
  rule: z.string().optional(),
});

const sampleSchema = z.object({
  path: z.string(),
  // The documents the page read. A bundle built before the field gives none.
  read: z.array(z.string()).optional(),
  // Those of `read` that the page shows; absent when the page was not looked at.
  shows: z.array(z.string()).optional(),
  // `shows` may lack a document.
  partial: z.literal(true).optional(),
});

/** The answer of GET /__preview/addresses (preview-render-server/src/book/types.ts), as far as cms-server reads it. */
export const addressBookSchema = z.object({
  state: z.enum(['building', 'complete', 'unavailable']),
  // Each path is with the site's base.
  addresses: z.array(
    z.object({
      path: z.string(),
      route: z.string(),
      own: ownSchema.optional(),
    }),
  ),
  routes: z.array(
    z.object({
      route: z.string(),
      pages: z.number(),
      samples: z.array(sampleSchema),
    }),
  ),
  failed: z.array(z.string()),
  // Set once the search for the pages that show a document is over.
  searched: z.literal(true).optional(),
});

export type AddressBook = z.infer<typeof addressBookSchema>;

/** What is known of the site's addresses. */
export interface KnownBooks {
  /** What the node says now, and the bundle it serves. Undefined when it gave no answer. */
  readonly now:
    | { readonly bundleId: string | null; readonly book: AddressBook }
    | undefined;
  /** The last book with every address. */
  readonly complete: AddressBook | undefined;
  /** The last book that has also looked for the pages that show a document. */
  readonly searched: AddressBook | undefined;
}

export interface AddressBooks {
  /** Asks the node, unless its book is known to be final. Never rejects. */
  read(): Promise<KnownBooks>;
}

export interface AddressBooksOptions {
  /** Asks the node for its book. */
  readonly ask: () => Promise<AddressBook>;
  /** The node as it is now: another launch, or another bundle, is another book. */
  readonly node: () => {
    readonly bundleId: string | null;
    readonly launches: number;
  };
}

export function createAddressBooks({
  ask,
  node,
}: AddressBooksOptions): AddressBooks {
  let complete: AddressBook | undefined;
  let searched: AddressBook | undefined;
  // The launch whose book is final, with that book.
  let final:
    | { readonly launch: string; readonly now: KnownBooks['now'] }
    | undefined;
  let asking: Promise<KnownBooks> | undefined;

  const launchOf = ({ bundleId, launches }: ReturnType<typeof node>) =>
    `${launches} ${bundleId ?? ''}`;

  async function askNode(): Promise<KnownBooks> {
    const { bundleId, launches } = node();
    const launch = launchOf({ bundleId, launches });
    if (final?.launch === launch) return { now: final.now, complete, searched };
    // A node that does not answer is no failure here: the caller says that the page is not known yet.
    const book = await ask().catch(() => undefined);
    // An answer that a swap overtook may be of either node.
    if (book === undefined || launchOf(node()) !== launch)
      return { now: undefined, complete, searched };
    const now = { bundleId, book };
    if (book.state === 'complete') {
      complete = book;
      if (book.searched) {
        searched = book;
        final = { launch, now };
      }
    }
    return { now, complete, searched };
  }

  return {
    read() {
      // Shared, so that an older answer never comes after a newer one.
      asking ??= askNode().finally(() => {
        asking = undefined;
      });
      return asking;
    },
  };
}
