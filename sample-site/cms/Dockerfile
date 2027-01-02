# The CMS image of this site: the CMS image with this site's own packages and its config. A changed package or
# config needs a new build and a deploy.
#
# Build it from the site's root folder:
#   docker build -f cms/Dockerfile --build-arg CMS_IMAGE=<the CMS image> .
# In a site's own repo, write the version the site is pinned to as the default below.
ARG CMS_IMAGE=anangkecms:local

# The packages, from the site's own lockfile. They are installed in a stage of their own: an .npmrc can hold a
# token, and no layer of this stage is in the image. A changed config does not install them again. Add
# --allow-scripts to the command for a site with a package that needs its install script.
#
# A token written in the .npmrc itself is still in the build cache, so have the .npmrc read a variable
# (${NPM_TOKEN}) and give it as a build secret, never as a build argument:
#   RUN --mount=type=secret,id=NPM_TOKEN,env=NPM_TOKEN npm --prefix /cms run site:install -- /tmp/site --to /app
#   docker build --secret id=NPM_TOKEN,env=NPM_TOKEN ...
# The env option needs Dockerfile syntax 1.10 or newer.
FROM ${CMS_IMAGE} AS packages
COPY package.json package-lock.json* .npmrc* /tmp/site/
RUN npm --prefix /cms run site:install -- /tmp/site --to /app

FROM ${CMS_IMAGE}
COPY --from=packages /app/node_modules /app/node_modules
COPY cms/cms.config.ts cms/site.config.ts /app/
