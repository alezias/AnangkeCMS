# The CMS image. It is the same for every site: a site adds its extra packages and its config in an image of
# its own, built FROM this one (see sample-site/cms/Dockerfile). docs/docker.md says how to run it.
#
# The Node major is the one .node-version pins. Debian, not Alpine: the native packages are built for glibc.
ARG NODE_IMAGE=node:26-trixie-slim

# Builds the editor, which needs the development packages. Only its dist/ goes on.
FROM ${NODE_IMAGE} AS editor
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
COPY preview-protocol/package.json preview-protocol/
COPY preview-contract/package.json preview-contract/
COPY cms-contract/package.json cms-contract/
COPY preview-render-server/package.json preview-render-server/
COPY cms-server/package.json cms-server/
COPY cms-editor/package.json cms-editor/
COPY sample-site/package.json sample-site/
RUN npm ci
COPY preview-protocol preview-protocol
COPY preview-contract preview-contract
COPY cms-contract cms-contract
COPY cms-editor cms-editor
COPY scripts scripts
RUN NO_BUNDLE_CACHE=1 npm run build:editor

FROM ${NODE_IMAGE}
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates git openssh-client tini \
    && rm -rf /var/lib/apt/lists/*
# The user that the site's code runs as: each build and the preview. The server hands it a folder by the folder's
# group, so `node` is in that group too. Git refuses the clone of another user unless it is told that it is safe.
RUN useradd --create-home --shell /usr/sbin/nologin site \
    && usermod --append --groups site node \
    && git config --system --add safe.directory '/app/data/*'
# The workspace. A clone under DATA_DIR finds the packages in /app/node_modules, by the normal walk up.
WORKDIR /app
COPY package.json package-lock.json .npmrc LICENSE ./
COPY preview-protocol/package.json preview-protocol/
COPY preview-contract/package.json preview-contract/
COPY cms-contract/package.json cms-contract/
COPY preview-render-server/package.json preview-render-server/
COPY cms-server/package.json cms-server/
COPY cms-editor/package.json cms-editor/
# The sample site's packages are the ones a site can import without adding them itself.
COPY sample-site/package.json sample-site/
RUN npm ci --omit=dev && npm cache clean --force
COPY preview-protocol preview-protocol
COPY preview-contract preview-contract
COPY cms-contract cms-contract
COPY preview-render-server preview-render-server
COPY cms-server cms-server
# For `npm run site:deps`, which a site's image runs.
COPY scripts scripts
COPY --from=editor /app/cms-editor/dist cms-editor/dist
# The development packages leave the manifests, after the sources that carry them. Otherwise a later install
# that omits development packages also omits one that a site names, such as typescript or happy-dom, because a
# workspace names it as one, and npm still says that it installed it.
RUN npm pkg delete devDependencies --workspaces --include-workspace-root
COPY --chmod=755 docker/entrypoint.sh /usr/local/bin/cms-entrypoint

# An install in a site's image must not bring the workspace's development packages back.
ENV NPM_CONFIG_OMIT=dev
# The volume goes here: inside the workspace, so that the clone finds the packages. The folder is not made and
# no VOLUME is declared, on purpose: with no volume mounted, the start stops instead of keeping the work in a
# container that the next deploy replaces.
ENV DATA_DIR=/app/data
# Tells the server that this system has a second user, and its name.
ENV CMS_SITE_USER=site

# /healthz says the process answers. Not /readyz: it is not ready during a build or while the site does not
# build, and that is when the editor must stay reachable, since it says why.
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
    CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT || 4400}/healthz`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]

# tini reaps the processes the preview starts and passes the signals on. The script then leaves root.
ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/cms-entrypoint"]
CMD ["node", "cms-server/src/main.ts", "cms.config.ts"]
