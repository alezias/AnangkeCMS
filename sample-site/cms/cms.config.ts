// The CMS config of this site. Its image copies it to /app. The repo and the two public addresses come from
// the deployment variables (SITE_REPO, CMS_PUBLIC_URL, PREVIEW_PUBLIC_URL), so they are not here. The fields
// are in docs/configuration.md of the CMS.
export default {
  site: 'sample-site',
  // Beside this file, in the image as here.
  previewSiteConfig: 'site.config.ts',
  collections: { blog: { permalink: '/blog/{id}' } },
};
