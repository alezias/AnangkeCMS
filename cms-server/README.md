# cms-server

The AnangkeCMS server. It keeps its own clone of your site, syncs it with the remote, saves edited documents, publishes saved changes as one git commit, checks that the result still builds, and serves the editor and its API. It starts the preview renderer as a child process, so site code never runs in the CMS process.

Start it with `npm start` from the repository root (it builds the editor first) after writing `cms.config.ts`. Starting with `npm start -w cms-server` needs `npm run build -w cms-editor` first. Or use `npm run demo` from the repository root for a ready-made setup. The walk-through is in the [run guide](../docs/own-site.md); the config fields and git access are in the [configuration reference](../docs/configuration.md), and the server is in the [server reference](../docs/cms-server.md). Part of the [AnangkeCMS](../README.md) workspace.
