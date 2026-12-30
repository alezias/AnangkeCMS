// The address book: every address of the site's page routes with its own document and the rule that found it, and what
// up to three pages of each route asked for by name.
import type { OwnDocument } from 'preview-protocol';

export interface Address {
  /** The URL path, with the site's base. */
  path: string;
  own?: OwnDocument;
}

/** One address of one route, as POST /__preview/addresses?route= lists it. */
export interface ListedAddress extends Address {
  /** A render of the address may still find its own document. */
  render: boolean;
}

/** What the book holds for the address of a render, with the route that listed it. */
export interface BookedOwn extends OwnDocument {
  route: string;
}

export interface RouteSample {
  route: string;
  /** How many addresses the route has. */
  pages: number;
  /** The pages rendered for it, at most three. */
  samples: PageSample[];
}

export interface PageSample {
  path: string;
  /** The entries the page asked for by name. */
  named: string[];
  /** The documents the page read. */
  read?: string[];
  /** Those of `read` that the page shows. Absent: not looked at, as every document it read had a page already, or its
   *  renders failed. */
  shows?: string[];
  /** `shows` may lack a document: the marker render left values out, and the render that compares them failed. */
  partial?: true;
}

/** The answer of GET /__preview/addresses. */
export interface AddressBook {
  /** `unavailable`: no book is built. The machine has no memory for its worker, or the bundle has no route that lists
   *  addresses, so it was built before the book. */
  state: 'building' | 'complete' | 'unavailable';
  addresses: (Address & { route: string })[];
  routes: RouteSample[];
  /** The routes that could not be listed, by pattern: their addresses are missing. */
  failed: string[];
  /** Set once the pages have been looked at for every document that no address is about. Until then a document may
   *  still get its page. */
  searched?: true;
}
