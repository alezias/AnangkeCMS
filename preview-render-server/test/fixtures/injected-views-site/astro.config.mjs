import { defineConfig } from 'astro/config';

// One view, injected at two addresses. Astro passes routePattern to the view's getStaticPaths.
const injectedViews = {
  name: 'injected-views',
  hooks: {
    'astro:config:setup': ({ injectRoute }) => {
      for (const pattern of ['/notes/[slug]', '/memos/[slug]'])
        injectRoute({
          pattern,
          entrypoint: new URL('./src/views/entry.astro', import.meta.url),
        });
    },
  },
};

export default defineConfig({ integrations: [injectedViews] });
