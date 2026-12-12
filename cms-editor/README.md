# cms-editor

The browser editor of AnangkeCMS, built with Preact and signals. It shows the list of documents on the page, a form for the open document, the site preview in a frame, and the Save and Publish controls. It talks to `cms-server` over the API described in `cms-contract` and drives the preview with the `preview-protocol` messages.

Build it with `npm run build -w cms-editor`; `cms-server` serves the bundle from `cms-editor/dist/`. Part of the [AnangkeCMS](../README.md) workspace.
