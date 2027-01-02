# Container image

One image holds the CMS and is the same for every site. A site builds its own image from it, with its own packages and its config. No image is published: build it from this repo.

**There is no sign-in yet, and the server listens on `127.0.0.1` only, inside the container too.** Publishing a port does not reach it. Until sign-in exists, the image can be built and checked (`docker exec`), not used from a browser.

## Build the two images

In this repo:

```sh
docker build -t anangkecms:local .
```

In the site's repo, add a `cms/` folder like [sample-site/cms](../sample-site/cms):

| File | What it is |
| --- | --- |
| `cms/Dockerfile` | `FROM` the CMS image: installs the site's own packages into `/app/node_modules` and copies the two config files to `/app` |
| `cms/cms.config.ts` | The [config](configuration.md), without the repo and the public addresses, which come from the environment |
| `cms/site.config.ts` | The [preview config](preview-render-server.md) (`previewSiteConfig: 'site.config.ts'`) |

Then, from the site's root folder:

```sh
docker build -f cms/Dockerfile --build-arg CMS_IMAGE=anangkecms:local -t my-site-cms .
```

The CMS image alone has no config: it stops and says so.

## What is where

| Folder | What it holds |
| --- | --- |
| `/cms` | The CMS and its packages. Root owns it: no user of the server writes there |
| `/app` | The site's folder: `cms.config.ts`, `site.config.ts`, and a `package.json` of the image, which makes the two config files modules |
| `/app/node_modules` | The site's packages, its Astro among them. Root owns it too |
| `/app/data` | The volume |

## Run

```sh
docker run -d \
  -v my-site-cms-data:/app/data \
  -e CMS_PUBLIC_URL=https://cms.example.com \
  -e PREVIEW_PUBLIC_URL=https://cms-preview.example.com \
  -e SITE_REPO=<the site's remote> \
  my-site-cms
```

- **The volume goes at `/app/data`** (`DATA_DIR`). It holds the clone, the unpublished work and the secrets. With no volume there, the start stops: the image does not make the folder, so that work is never kept in a container that the next deploy replaces.
- One container per volume. A second one waits up to 10 s for the first to stop, then ends with exit code 1 ([one server per data folder](configuration.md#deployment-variables-hosted-mode)).
- The volume may be owned by root. The start gives it to the `node` user and drops to that user. Do not set `--user`: see [the two users](#the-two-users).
- The [deployment variables](configuration.md#deployment-variables-hosted-mode) set the rest. The container gets no git credentials of its own: give it one with `GIT_SSH_KEY` or `GIT_TOKEN` ([Git access](configuration.md#2-git-access)).
- `docker stop` lets the server [stop cleanly](cms-server.md#stopping): it ends the save that runs and takes at most 8 s. Give it the default 10 s or more.
- The health check of the image asks `/healthz`. Do not restart on `/readyz`: it answers `503` while a build runs or when the site does not build, and the editor is what says why.

## The two users

The server runs as `node`. The site's code, which is each build and the preview, runs as `site`:

| | `node` (the server) | `site` (the site's code) |
| --- | --- | --- |
| The server's environment, its key file, `secrets.json`, `state.json`, `media.json`, `lock.db`, `staging/`, `logs/` | reads and writes | no access |
| The clone | reads and writes | reads |
| `bundles/` and `worktrees/` | makes and removes the folders in them | writes only in the folders of a build, which the server made for it |
| The other user's processes | can stop them | cannot send them a signal |

`site` has no capabilities and cannot gain any. When a build ends, the server stops every process it left, then deletes the worktree as `site`, so a link in it never leads the server to files of its own.

This is not a sandbox. The site's code can still read the clone, use the network, and use the memory and the processor of the container. It holds the two preview secrets, which the preview needs. A bundle stays writable for `site` as long as it is there, so one build can change the bundle of another.

**The site's code can also call the CMS API**, on `127.0.0.1` inside the container. There is no sign-in yet, so a build or a page can save and publish, and the server then pushes with the git credential that `site` cannot read. Run only a site whose code you trust.

**The rights it takes.** The container starts as root, as Docker does by default, and the start keeps three capabilities for the server: `SETUID`, `SETGID` and `KILL`. It takes all others away for good, which needs `SETPCAP`. Docker gives all of them by default; `--cap-drop=ALL --cap-add=SETUID --cap-add=SETGID --cap-add=KILL` works too, on a volume that `node` already owns. With `SETUID` the server's own process could still become root in the container; nothing it starts can.

**With fewer rights** (`--user`, or `--cap-drop=KILL`), or with `CMS_SITE_USER` emptied, the server still starts, and the site's code runs as the server's user, as it does outside the image. It has no capabilities there either. The log says so once, and the doctor (`docker exec <container> node /cms/scripts/doctor.ts`) says which of the two it is. With `--user`, a volume that was used with two users before keeps old bundles that the server cannot delete. A start without `--user` can.

## Packages of a site

A site's image installs the site's own packages, from the site's own lockfile, development packages too ([`site:install`](own-site.md#install-your-sites-own-packages)). The build and the preview use them, the site's Astro included, which must be in `>=7.3.1 <8.0.0`. The CMS image holds only what the CMS's own code loads. No package is installed on a running server: **a changed package needs a new image and a deploy.** A build that fails after such a change says so, and logs the names of the packages that are missing.

The install is a stage of its own in [the site's Dockerfile](../sample-site/cms/Dockerfile), so a changed config does not install again, and an `.npmrc` with a token stays out of the image. A token written in the `.npmrc` itself is still in the build cache, so have the `.npmrc` read it from a variable (`${NPM_TOKEN}`) and give the variable to the build as a secret. A build argument would not do: its value stays in the build history and in the provenance of the image. In the `packages` stage:

```dockerfile
RUN --mount=type=secret,id=NPM_TOKEN,env=NPM_TOKEN npm --prefix /cms run site:install -- /tmp/site --to /app
```

and at the build, with the variable set:

```sh
docker build --secret id=NPM_TOKEN,env=NPM_TOKEN -f cms/Dockerfile --build-arg CMS_IMAGE=anangkecms:local -t my-site-cms .
```

The `env` option of a secret mount needs Dockerfile syntax 1.10 or newer.

Known limits:

- A site with no `package-lock.json` is installed from the ranges in `package.json`, so its versions can differ from those of the site's own build.
- Install scripts are off. Add `--allow-scripts` to the command in the Dockerfile for a site with a package that needs its own.
- A package from another folder (`file:`, `link:`, `workspace:`, a monorepo) is refused.
- `npm run site:report` does not run in the image: run it in a checkout of this repository.

## The smoke test

`npm run image:smoke` builds both images from a copy of the sample site with one package more, starts the server on a local bare repo with a volume, saves a document, checks the commit and publishes it. It also checks that the CMS image holds no package of a site, and that the volume's folder is never one of `/cms`, `/app` or `/app/node_modules`. It needs Docker and the npm registry, and removes what it made. CI runs it when what goes into the image changes, and every night.

It then starts a second site, which has its own lockfile and an Astro that differs from the CMS's, through its own image: it serves the home page, saves, and renders a draft.

The test site attacks the server ([the attacks](../scripts/image-smoke-attack.ts)). Its build and one of its pages try to read what is closed to them, to write in the clone, the CMS and the site's packages, and to signal the server. Its build also leaves a process and a link to the clone, and points the `.git` file of its worktree at a repository whose config runs a command. The test checks that every try is refused and that the server never runs the command. It also ends the server in the middle of a build and checks that the next start cleans up, and it starts the server with fewer rights.

It also renders a page again and again while a new build replaces the served one, and prints the status codes. A few renders in that moment answer `503` ("The preview is not available yet"). The editor shows that in its status bar until a render passes again.
