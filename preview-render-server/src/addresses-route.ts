// POST /__preview/addresses: the addresses of the site's pages, as its own code lists them. All logic is in
// render/addresses.ts. GET is answered by the node's own process from the address book (pool/front.ts).
import type { APIRoute } from 'astro';
import { handleAddresses } from './render/addresses.ts';
import { deps } from './render/runtime.ts';
import { methodNotAllowed } from './request-guard.ts';

export const prerender = false;

export const POST: APIRoute = ({ request }) => handleAddresses(request, deps);

/** Any other method. */
export const ALL: APIRoute = () => methodNotAllowed('GET, POST');
