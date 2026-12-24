# The CMS image of this site: the CMS image with this site's extra packages and its config. A new package or
# a changed config needs a new build and a deploy.
#
# Build it from the site's root folder:
#   docker build -f cms/Dockerfile --build-arg CMS_IMAGE=<the CMS image> .
# In a site's own repo, write the version the site is pinned to as the default below.
ARG CMS_IMAGE=anangkecms:local
FROM ${CMS_IMAGE}

# The packages of this package.json that the CMS image lacks. The ranges are read from package.json, not from
# the site's lockfile.
COPY package.json /tmp/site/package.json
RUN npm run site:deps -- /tmp/site && rm -rf /tmp/site && npm cache clean --force

COPY cms/cms.config.ts cms/site.config.ts /app/
