# Configuration reference: run cms-server against your site

The walk-through for your own site is in [run the CMS on your own site](own-site.md). This page is the reference behind it: the fields of `cms.config.ts`, git access, the publish build check, the logs and state, what a site must satisfy, and the browsers and systems.

How the server works inside is in [cms-server.md](cms-server.md).

## 1. The config (`cms.config.ts`)

The file's default export is the config. Unknown keys are an error, so a typo fails at start.

The file must sit inside the workspace (the repo root does). The clone of the site is made under the config's folder, and `astro` must resolve from there: a config outside the workspace stops the start with `dependencies-missing`. The root `npm start` builds the editor first; `npm start -w cms-server` and `dev:remote` do not, and refuse to start without `cms-editor/dist/`.

Another config file: from `cms-server`, run `node src/main.ts path/to/cms.config.ts`. The path is relative to `cms-server`. Do not add `-- ../cms.config.ts` to `npm start`: the config would be given twice, and the start refuses the second argument.

| Field | Required | Default | Meaning |
| --- | --- | --- | --- |
| `site` | yes | | Lower-case letters, digits and hyphens. It names the folder `.cms/<site>/`. |
| `remote` | yes | | The repo URL, for example `https://github.com/OWNER/REPO.git` or `git@github.com:OWNER/REPO.git`. |
| `branch` | no | `main` | The branch the CMS reads from and publishes to (`origin/<branch>`). |
| `siteDir` | no | `.` | The site's folder inside the repo. A relative path. |
| `previewSiteConfig` | yes | | The preview's site config, relative to the config file's folder (for example `preview-render-server/sites/sample-site.config.ts`). |
| `origins.cms`, `origins.preview` | yes | | Each an `http` or `https` origin with an explicit port (for example `http://cms.localhost:4400` and `http://preview.localhost:4401`). They must differ, and should use two host names: cookies ignore the port, so one host shares them (start-up warns). |
| `previewSiteConfig` file: `reload` | no | none | In the preview's site config (not this file): the URL paths of pages that reload after an edit instead of being patched (see [preview-render-server.md](preview-render-server.md), "Reload mode"). |
| `publish.buildCheck` | no | `auto` | `always`, `auto` or `never`. See section 3. |
| `media.folder` | no | `src/assets/uploads` | Where the uploads of `image()` fields go, inside the site. |
| `media.publicFolder` | no | `images` | Where the uploads of public-image fields go, inside the site's `public/`, when the field's current value names no existing folder there. A relative path; `.` is `public/` itself. |
| `syncIntervalSeconds` | no | `60` | Seconds between syncs with the remote, while an editor session is open (a session lasts five minutes). At most 299. |
| `collections` | no | `{}` | Per collection: `{ newEntryFormat?: "json" \| "md" \| "mdx" \| "yaml", permalink?: string, label?: string }`. `label` is what the editor calls the collection in its content tree (some text on one line, at most 80 characters); without it the editor reads the collection's name as words (`homepage` is "Homepage", `data:src/config` is "Config"). `permalink` is the path of a document's page, with `{id}` where the document id goes (for example `/blog/{id}`). Write it without the site's `base`: the editor adds it, also to a permalink that happens to start with the same text. It must start with a single `/`, have no scheme, `..`, `?` or `#`, and contain `{id}` exactly once; a bad value stops the start-up. With it, opening a document of that collection from **All site content** also shows its page in the preview, and a switch on top of the form takes the preview between that page and the one you were on. Each segment of a nested id is percent-encoded. |
| `git.author` | no | `AnangkeCMS <cms@localhost>` | The identity of the CMS in git, in the form `Name <email>`: the committer of every commit, and its author when nobody is signed in. |

### Deployment variables (hosted mode)

**Hosted mode has no sign-in yet:** anyone who can reach the server can edit and publish, and the start logs a warning that says so. The server listens on `127.0.0.1` only, in hosted mode too.

An install sets these in its environment. Setting either public URL turns on hosted mode, and then both are required. An empty variable counts as unset. A variable wins over the config file: it replaces the field before the config is checked, so the file may leave that field out. The config file still comes from the start argument.

| Variable | Replaces | Default | Rule |
| --- | --- | --- | --- |
| `CMS_PUBLIC_URL` | `origins.cms` | | An origin (no path, query or sign-in), such as `https://cms.example.com`. |
| `PREVIEW_PUBLIC_URL` | `origins.preview` | | The same, such as `https://cms-preview.example.com`. |
| `SITE_REPO` | `remote` | the file's | A remote URL git can use, with no quotes and no space around it (`docker --env-file` keeps quotes), and no password in it: set `GIT_TOKEN` instead. |
| `SITE_BRANCH` | `branch` | the file's | A branch name. |
| `SITE_ID` | `site` | the file's | The same rule as `site`. A changed `SITE_ID` leaves the old clone and the browser drafts behind. |
| `DATA_DIR` | | `/data` | An absolute path to a folder that exists and that the server can write into. The server never creates it. The state goes to `<DATA_DIR>/.cms/<site>/`. Paths in the config file stay relative to the file. |
| `PORT` | | `4400` | The public port, 1 to 65535. Not 4401, where the preview node listens. |
| `GIT_SSH_KEY` | | | The private key for an SSH remote, or the absolute path of a file that holds it ([Git access](#2-git-access)). |
| `GIT_TOKEN` | | | A token for an `https` remote, or the absolute path of a file that holds it. |
| `GIT_KNOWN_HOSTS` | | GitHub's keys | With `GIT_SSH_KEY`: `known_hosts` lines, or the absolute path of a file that holds them. |

Rules for the two URLs:

- `https`, except for `localhost` names, where `http` passes.
- Two different host names, and no IP address.
- The same registrable domain, or the browser drops the preview cookie: `cms.example.com` with `cms-preview.example.com` passes, `example.com` with `example.org` does not. A shared host suffix counts as a public suffix, so two names under `fly.dev` are two domains. `localhost` names pass.

In hosted mode both hosts are served on one port, `PORT`, and the `Host` header says which one a request is for. A proxy in front of the server must pass that header on as the browser sent it.

**Known limit:** the clone under `DATA_DIR` must find the site's packages in the `node_modules` folders above it. So `DATA_DIR` must be a folder below the one that holds them, and the default `/data` rarely is. In the [container image](docker.md) a site's image installs the site's packages into `/app/node_modules`, and `DATA_DIR` is `/app/data`. A `DATA_DIR` with no packages above it stops the start with `dependencies-missing`, unless the start is given a ready bundle with `--bundle`. A `node_modules` link from above `DATA_DIR` to the packages works only when the two share a parent folder: from `/data` to `/app` the start passes and the build fails.

- The host of `CMS_PUBLIC_URL` gets the editor and its API.
- The host of `PREVIEW_PUBLIC_URL` is passed on to the preview node on port 4401: the pages of the site, and of the routes under `/__preview/` only `render` and `config`. An `Authorization` header is not passed on. While the preview is not ready, it answers `503` with `Retry-After`.
- Any other `Host` answers `421`, except for the health checks below on a loopback name. Upgrade requests are refused.

Health checks, in both modes, on the CMS host and on `localhost`, `127.0.0.1` or `[::1]`:

- `GET /healthz`: the process is up (`200`).
- `GET /readyz`: the preview node is ready (`200`), else `503`. The server listens only after the clone is there. A swap to a new build answers `503` for a moment.

A start with a problem in the variables or in the config stops and lists every problem it found.

**One server per data folder.** In hosted mode the server locks `<DATA_DIR>/.cms/<site>/lock.db` before it reads or writes the folder, and holds the lock until its [stop](cms-server.md#stopping) has ended, or, when a backup push or a request still runs then, until its process has. A second start waits up to 10 s, for a server that is still stopping, then ends with exit code 1 and names the holder's start time and host (from `lock.json` beside the lock). The system frees the lock when the process dies, so a crash leaves nothing to remove: do not delete `lock.db`.

**Git lock files.** A server that dies during a git write leaves a lock file such as `.git/index.lock` in the clone. A hosted start removes `.git/*.lock` and `.git/refs/**/*.lock` once it holds the lock of the data folder, and logs each name. Outside hosted mode it removes none: a start that git cannot finish because of a lock file, such as `.git/index.lock`, stops and names the file. Another git may be running in that clone, or one was stopped before it finished. Remove the file only when no other git runs in that clone.

**The saved work is backed up to the repository.** In hosted mode the server pushes `cms/work` to `refs/cms/<SITE_ID>/work` on the remote after each change, and a start with an empty data folder gets the unpublished saves back from it ([how it works](cms-server.md#the-backup-of-the-saved-work-hosted-mode)). The credential must be able to push that ref, and anyone who can read the repository can read the unpublished saves. Give each install that writes to one repository its own `SITE_ID`.

Outside hosted mode, `SITE_REPO`, `SITE_BRANCH`, `SITE_ID`, `DATA_DIR`, `PORT`, `GIT_SSH_KEY`, `GIT_TOKEN` and `GIT_KNOWN_HOSTS` are ignored, and one start line names the ones that are set. `PREVIEW_TOKEN_SECRET` and `PREVIEW_INTERNAL_SECRET` work the same in both modes (section 4). No start message and no doctor line prints a secret or the value of `SITE_REPO`.

A site can also keep some settings in its own repository, in [`anangke.json`](own-site.md#settings-the-site-keeps-itself-anangkejson). Where both set the same thing, this file and the preview site config win. The site's file cannot set any other field of this table than `collections`.

## 2. Git access

The server runs git without prompts (`GIT_TERMINAL_PROMPT=0`, `GCM_INTERACTIVE=never`, an empty `GIT_ASKPASS`). Unless one of the two variables below is set, sign-in must already work on the machine:

- **HTTPS:** the credential helper (for example Git Credential Manager) must already hold a token for the remote. Check first with `git ls-remote` on that remote. If it asks for a password, fix the helper before you start.
- **SSH:** the key must be loaded in the SSH agent with no passphrase prompt. The server uses `ssh -o BatchMode=yes`, unless `GIT_SSH_COMMAND` is set in the environment. Check with `ssh -T git@github.com` (or your host).

### A credential from the environment (hosted mode)

Set one of `GIT_SSH_KEY` or `GIT_TOKEN`; both is an error. The clone, the fetch and the push use it, and `npm run doctor` then also checks that it can push, with `git push --dry-run` to a branch name that nothing is written to. A dry run does not ask branch protection rules or server hooks.

- **`GIT_SSH_KEY`** (for example a deploy key with write access): for a remote such as `git@github.com:owner/repo.git` or `ssh://…`. A value that starts with `-----BEGIN` is the key itself; any other value is the absolute path of a file. The key must have no passphrase. The server copies it to a file only its user can read, in the temp folder, and removes it when it stops. SSH uses this key only: no agent, no SSH config, and `GIT_SSH_COMMAND` is ignored.
- **Host keys:** the server always checks the host key of the remote. It ships the keys GitHub publishes, for `github.com` and `ssh.github.com:443`. For any other host, set `GIT_KNOWN_HOSTS` to its `known_hosts` lines, which then replace the shipped ones; for a port other than 22 the host is written `[host]:port`. Take the keys from the host's own documentation: `ssh-keyscan` prints whatever answers.
- **`GIT_TOKEN`** (for example a fine-grained token with "contents: write" on one repository): for an `https://` remote with no password in it (`http://` only on a loopback address). A value that is an absolute path is read as a file. It is sent with the user name `x-access-token`, or with the remote's own user name when it has one (`https://oauth2@gitlab.example/owner/repo.git`), and only to the remote's host. Credential helpers of the machine are not used.

Neither value is put on a command line, in the clone's config, in a log or in the problem report, and git and ssh do not inherit the variables.

In hosted mode a remote with a password in its address is refused, in `SITE_REPO` and in the config file: the clone's config keeps the address, and the site's code can read the clone. A user name in an `http(s)` address can be a token, so it is refused too when `GIT_TOKEN` is not set, and always when it starts like a GitHub or GitLab token (`ghp_`, `github_pat_`, `glpat-` and the like).

**The site's code can read the credential when it runs as the server's user.** The key file and the server's environment are then open to it, and so are the preview secrets. In the [container image](docker.md#the-two-users) it runs as a user of its own and cannot. Everywhere else, and in a container without the rights for it, it runs as the server's user. In both cases, give the credential access to this one repository only, and run only a site whose code you trust.

The account must be able to push to the branch. For a GitHub remote, a failed sign-in is reported as: `Git could not sign in to <remote>. Check the machine's git credential helper or SSH key.` With `GIT_SSH_KEY` or `GIT_TOKEN` set, the message ends with `Check GIT_SSH_KEY.` or `Check GIT_TOKEN.`

## 3. `publish.buildCheck`

Before a publish pushes, it may build the candidate commit.

- `always`: builds every time.
- `never`: never builds before the push.
- `auto` (default): builds when the changeset needs it: an MDX body changed, a build-time field changed, a schema refinement threw, code changed upstream, a page that reads a changed document failed to render in the editor, or a document (or an entry of a shared file) was created or deleted. So a publish that adds or removes a document takes one build longer than one with edits only. A changeset the check cannot judge (a failed sync, a broken file, a document that cannot be read) also builds. Otherwise nothing is built.

## 4. Logs and state

- **Log:** one JSON line per event. `info` goes to stdout, `warn` and `error` to stderr. There is no log file: redirect the output if you want one (for example `npm start > cms.log 2>&1`).
- **Request lines:** each request to the CMS writes one `info` line with the message `Request`: `requestId` (made by the server), `method`, `route` (the pattern, such as `/media/staging/:file`, or `none` when no route answers), `status`, `ms`, and `user` (the id of the account) when there is a session. It holds no path, query, header or body. Not logged: `/healthz`, `/readyz`, `GET /api/status` unless it fails with a `500` (the editor asks every second), and the requests for the preview's public address.

  ```json
  {"requestId":"73ad2b84-a733-4d12-ba90-53a574adbb09","method":"PUT","route":"/api/changes","status":200,"ms":1707,"user":"<account id>","time":"2027-01-02T11:55:10.029Z","level":"info","message":"Request"}
  ```
- **Build logs:** `.cms/<site>/logs/<bundleId>.log`, one per build.
- **Why a build failed:** `/api/status` (`build.error`) names the first error, with the lines under it when it has no file: a thrown error's lines up to its stack line (at most 10 lines and 1,000 characters). The `Build finished` line of the log names its first line. The full output is in the build log above.
- **Secrets:** `PREVIEW_TOKEN_SECRET` and `PREVIEW_INTERNAL_SECRET` (64 hex digits each) come from the environment when set. Otherwise they are created once in `.cms/<site>/secrets.json`, so a restart keeps the sessions.
- **`.cms/<site>/`:** in the folder of `cms.config.ts` (the repo root), gitignored. In hosted mode it is under `DATA_DIR` instead.
  - `repo/`: the clone. Saves are commits on the `cms/work` branch here, not yet published.
  - `worktrees/`: the build worktrees.
  - `bundles/<bundleId>/`: the built sites (and `<bundleId>-regions/`, generated wrappers).
  - `state.json`: which bundle is served (`current`) and the last good one (`lastGood`).
  - `staging/`: uploaded images, until a save moves them into the site.
  - `media.json`: the image metadata cache.
  - `secrets.json`: the preview secrets, when they are not in the environment.
  - `lock.db`, `lock.json` (hosted mode): the lock of the one server that uses the folder, and who holds it. SQLite may keep a `lock.db-journal` beside them.

  On Linux and macOS only the server's user can read `state.json`, `media.json`, `lock.db`, and `staging/` and `logs/` when the server made them. The same holds for `secrets.json`.

Deleting `.cms/<site>/` also deletes the unpublished saves on `cms/work`. Publish or copy them first. In hosted mode the next start gets back what was [backed up](cms-server.md#the-backup-of-the-saved-work-hosted-mode).

## 5. What a site must satisfy today

**How a site gets its packages.** `npm run site:install` installs the site's own, from the site's lockfile, into `.cms/<site>/node_modules`, above the clone and the bundles ([the command](own-site.md#install-your-sites-own-packages)). The CMS installs nothing by itself. For a site with no packages there, every package that the site imports (its Astro config, pages, layouts, components) must resolve from the workspace's `node_modules`, which means what `sample-site`'s dependencies bring (the bigspring template). The build and the render use the Astro that the site's folder resolves, from the site's own packages when they are installed and the workspace's otherwise. That Astro must be in `>=7.3.1 <8.0.0`. The build refuses a site with no Astro in reach, or one outside that range, and the log names the site's version and the range.

Consequences:

- **A site without its own packages that imports one the workspace lacks fails to build** (the first build fails and the log names the import). The official Astro blog template needs `@astrojs/rss`, which the workspace does not have. AstroWind needed 16 packages the workspace lacks: `@astrojs/rss`, `@astrojs/partytown`, `@astro-community/astro-embed-twitter`, `@astro-community/astro-embed-vimeo`, `@astro-community/astro-embed-youtube`, `astro-icon`, `astro-seo`, `astro-compress`, `@iconify-json/flat-color-icons`, `@iconify-json/tabler`, `limax`, `lodash.merge`, `unpic`, `js-yaml`, `reading-time` and `tailwind-merge`. AstroWind's build also uses its `devDependencies`, so its list needs `--dev`. `npm run site:install` gives a site its own packages, and that is the way to add them. `npm run site:deps -- <site folder>`, which goes away in the next version, installs, in **one** `npm install --no-save` command at the repo root, the packages that the site's `dependencies` name and the workspace lacks (`--dev` adds its `devDependencies`). It names the packages the workspace already has (at their versions, or at the site's own spec for a git repository, a tarball or an alias), so a second run keeps them. A `--no-save` install removes the packages it does not name, and `npm ci` resets the workspace. A site's [container image](docker.md) does the same when it is built.
- **A site that reads its files by a relative path works** (`src/config.yaml`): the build runs in the site's folder.
- The site's preview config lives inside the workspace (`previewSiteConfig`). Its `buildTimeFields` may name only files the site has, its `readOnlyCollections` and `fixedCollections` only collections the site has, and its `body` hints (`'shown'` or `'hidden'`: whether a collection's page shows its Markdown body) and `visibility` entries ([how a document is hidden](own-site.md#say-how-a-document-is-hidden)) only collections the site has. A name that is no collection is a build warning, and `npm run doctor` fails on it once a bundle exists (for `fixedCollections`; the doctor also warns about a name that `readOnlyCollections` lists too, and about a fixed collection with no documents). `fixedCollections` names collections whose files are a fixed set, such as the pages a site needs each of to build: their documents are edited in the CMS, but cannot be created or deleted, and a save cannot change a document's id or the discriminator of a schema whose root is a union (`fixed-collection`, 422). A collection that is read-only too stays read-only. A `buildTimeFields` file that does not exist fails the build with `documents.json not written: <cause>`.
- The site's content collections load through `astro:content` with glob (or file) loaders; Markdown and MDX documents both list in the editor.
- **A collection whose root is a discriminated union is supported** (a `z.discriminatedUnion` on a key as the collection's schema). Each document's discriminator picks its form: the editor shows the fields of the branch its value names, and not the discriminator. A new document of such a collection asks for its type first, and its type cannot be changed in the form; a save writes the discriminator as it is. A document whose value names no type (the key is missing, or its value matches no branch) is shown as one JSON field, with a note that names the key. Limits: the discriminator is a string literal in every branch; every branch is an object; a branch that is itself a union is not supported at the root.
- **`Astro.site`** reaches the render container from the site's Astro config (recorded in `bundle.json`), so layouts that read it render. It has been tested with a fixture; no real site that reads it has been tried yet.
- A build that cannot write `documents.json` fails with the cause, and a restart rebuilds a bundle whose files are invalid.
- The site's remote has the branch named in `branch` (`main` by default); see section 2 for credentials.
- Node: a template's `engines.node` must accept the workspace's Node (26).

### Known issues

- A 401 on the first editor load after a start: reload the page. Not reproduced yet.

**Middleware is not fully supported.** The site's middleware, its own or one an integration adds, runs when a page is first loaded, but the preview of unsaved changes is drawn without it: that render has no `locals`, so a page that reads `Astro.locals` can look wrong or fail. The render address of the preview is a route of the built site too, so a middleware that redirects or refuses requests by path or method can block it, and then nothing can be edited. The build logs one warning line when it finds middleware.

## 6. Browsers and systems

- **Browser:** the editor and its preview are tested in Chromium (the preview cookie, a partitioned `SameSite=None` cookie, was checked in Chromium 156). Firefox works in a manual check on Windows (version 162), but the automated tests do not cover it. WebKit (a Playwright smoke on Windows) dropped the cookie in every variant, so Safari is expected not to show the preview. Serving both origins from one registrable site might fix that; it has not been tried.
- **Systems:** developed and run on Windows 11 (Node 26). CI runs the main jobs on Linux, a weekly Windows job, and a weekly macOS smoke job that starts `cms-server`.
- **Network:** the server binds to `127.0.0.1` and has no login. Run it on a machine you trust, not on an open address.
