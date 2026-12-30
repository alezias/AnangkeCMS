# Container image

One image holds the CMS and is the same for every site. A site builds its own image from it, with its extra packages and its config. No image is published: build it from this repo.

**There is no sign-in yet, and the server listens on `127.0.0.1` only, inside the container too.** Publishing a port does not reach it. Until sign-in exists, the image can be built and checked (`docker exec`), not used from a browser.

## Build the two images

In this repo:

```sh
docker build -t anangkecms:local .
```

In the site's repo, add a `cms/` folder like [sample-site/cms](../sample-site/cms):

| File | What it is |
| --- | --- |
| `cms/Dockerfile` | `FROM` the CMS image: installs the site's extra packages and copies the two config files to `/app` |
| `cms/cms.config.ts` | The [config](configuration.md), without the repo and the public addresses, which come from the environment |
| `cms/site.config.ts` | The [preview config](preview-render-server.md) (`previewSiteConfig: 'site.config.ts'`) |

Then, from the site's root folder:

```sh
docker build -f cms/Dockerfile --build-arg CMS_IMAGE=anangkecms:local -t my-site-cms .
```

The CMS image alone has no config: it stops and says so.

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
- The volume may be owned by root. The start gives it to the `node` user and drops to that user.
- The [deployment variables](configuration.md#deployment-variables-hosted-mode) set the rest. The container gets no git credentials of its own: give it one with `GIT_SSH_KEY` or `GIT_TOKEN` ([Git access](configuration.md#2-git-access)).
- The health check of the image asks `/healthz`. Do not restart on `/readyz`: it answers `503` while a build runs or when the site does not build, and the editor is what says why.

## Packages of a site

The image has the packages of `sample-site`. A site's image adds the others with `npm run site:deps`, which reads the `dependencies` of the site's `package.json`; with `--dev` it reads the `devDependencies` too. No package is installed on a running server: **a new package needs a new image and a deploy.** A build that fails for that reason logs the names of the missing packages.

Known limits:

- `npm run site:report` does not run in the image: run it in a checkout of this repository.
- The versions come from the ranges in `package.json`, not from the site's lockfile.
- A package the image already has keeps the image's version, whatever range the site names.
- A package at a local path (`file:`, `link:`, `workspace:`, a folder) is refused.
- Call `site:deps` in the site's Dockerfile, with `--dev` when the build needs a devDependency. A later `npm install --no-save` in the same image that does not name a package an earlier one added removes it.

## The smoke test

`npm run image:smoke` builds both images from a copy of the sample site with one package more, starts the server on a local bare repo with a volume, saves a document and checks the commit. It needs Docker and the npm registry, and removes what it made. CI runs it when what goes into the image changes, and every night.

It also renders a page again and again while a new build replaces the served one, and prints the status codes. A few renders in that moment answer `503` ("The preview is not available yet"). The editor shows that in its status bar until a render passes again.
