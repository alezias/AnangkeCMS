# Packages and memory

The packages of this workspace, and the memory the CMS uses. For how the parts work together, see [how it works](how-it-works.md).

## Packages

An npm workspace of small packages. The editor is Preact; the servers are Node and Hono; the site preview is rendered by Astro's container API.

| Package | What it is |
| --- | --- |
| [`cms-editor`](../cms-editor) | The browser editor: the panel with its form and save bar, the preview |
| [`cms-server`](../cms-server) | Saves, git sync, publish, build check, the HTTP API |
| [`cms-contract`](../cms-contract) | The API's request and answer shapes, shared by the editor and the server |
| [`preview-render-server`](../preview-render-server) | Renders a page in memory with unsaved edits laid over it |
| [`preview-contract`](../preview-contract), [`preview-protocol`](../preview-protocol) | The wire formats between editor, server and renderer |
| [`sample-site`](../sample-site) | The Astro site the demo edits |

## Memory footprint

From about 150 MB to about 1.7 GB for one site, depending on what it is doing:

| State | Memory, about |
| --- | --- |
| Dormant: no one editing | 150 MB |
| Editing | 0.4 to 0.6 GB |
| Peak: editing a site that keeps state between renders, during a preview build | 1.7 GB |

These are estimates from Windows, December 2026, and a large site can need more. The peak adds up parts that were measured separately. Linux figures will follow. Details: [footprint](how-it-works.md#footprint).
