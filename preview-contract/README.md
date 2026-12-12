# preview-contract

The contract between the preview renderer (`preview-render-server`) and `cms-server`: the build manifests, `schema.json`, the render request body, the render isolation modes and the preview token. Everything is parsed with Zod at the trust boundary, not cast. A leaf package that depends only on `zod`, `node:crypto` and `preview-protocol`.

Part of the [AnangkeCMS](../README.md) workspace. Run its tests with `npx vitest run preview-contract` from the repository root.
