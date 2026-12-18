import { readdirSync } from "node:fs";
import { unified } from "@astrojs/markdown-remark";
import mdx from "@astrojs/mdx";
import react from "@astrojs/react";
import sitemap from "@astrojs/sitemap";
import tailwindcss from "@tailwindcss/vite";
import AutoImport from "astro-auto-import";
import { defineConfig, sharpImageService, fontProviders } from "astro/config";
import remarkCollapse from "remark-collapse";
import remarkToc from "remark-toc";
import config from "./src/config/config.json";
import theme from "./src/config/theme.json";

// Test-only pages (src/fixture-pages) are routes under /fixtures only when the build has SAMPLE_SITE_FIXTURES=1.
// Without the flag the demo has no fixture page.
const fixturePages = {
  name: "sample-site-fixtures",
  hooks: {
    "astro:config:setup": ({ injectRoute, updateConfig }) => {
      const fixtures = process.env.SAMPLE_SITE_FIXTURES === "1";
      // The preview node runs with no such variable, so the content config must not read it at run time: the build
      // writes its value into the code instead.
      updateConfig({
        vite: {
          define: {
            "process.env.SAMPLE_SITE_FIXTURES": JSON.stringify(fixtures ? "1" : ""),
          },
        },
        // Each flag keeps its own content store. Astro does not drop the fixture entries of a store when the flag changes,
        // so a build reading a store that the other flag wrote would list the fixture documents.
        cacheDir: new URL(
          fixtures ? "./node_modules/.astro-fixtures/" : "./node_modules/.astro-demo/",
          import.meta.url,
        ),
      });
      if (!fixtures) return;
      const folder = new URL("./src/fixture-pages/", import.meta.url);
      for (const file of readdirSync(folder)) {
        if (!file.endsWith(".astro")) continue;
        injectRoute({
          pattern: `/fixtures/${file.slice(0, -".astro".length)}`,
          entrypoint: new URL(file, folder),
        });
      }
    },
  },
};

// Helper to parse font string format: "FontName:wght@400;500;600;700"
function parseFontString(fontStr) {
  const [name, weightPart] = fontStr.split(":");
  let weights = [400]; // default weight

  if (weightPart) {
    // Extract weights from wght@400;500;600 format
    const weightMatch = weightPart.match(/wght@?([\d;]+)/);
    if (weightMatch) {
      weights = weightMatch[1].split(";").map((w) => parseInt(w, 10));
    }
  }

  // remove + from font name and add space
  const cleanName = name.replace(/\+/g, " ");
  return { name: cleanName, weights };
}

// Build fonts configuration from theme.json
const fontsConfig = Object.entries(theme.fonts.font_family)
  .filter(([key]) => !key.includes("_type")) // Filter out type entries
  .map(([key, fontStr]) => {
    const { name, weights } = parseFontString(fontStr);
    const typeKey = `${key}_type`;
    const fallback = theme.fonts.font_family[typeKey] || "sans-serif";

    return {
      name,
      cssVariable: `--font-${key}`,
      provider: fontProviders.google(),
      weights,
      display: "swap",
      fallbacks: [fallback],
    };
  });

// https://astro.build/config
export default defineConfig({
  site: config.site.base_url ? config.site.base_url : "http://examplesite.com",
  base: config.site.base_path ? config.site.base_path : "/",
  trailingSlash: config.site.trailing_slash ? "always" : "never",
  image: { service: sharpImageService() },
  vite: { plugins: [tailwindcss()] },
  fonts: fontsConfig,
  integrations: [
    fixturePages,
    react(),
    sitemap(),
    AutoImport({
      imports: [
        "@/shortcodes/Button",
        "@/shortcodes/Accordion",
        "@/shortcodes/Notice",
        "@/shortcodes/Video",
        "@/shortcodes/Youtube",
        "@/shortcodes/Tabs",
        "@/shortcodes/Tab",
      ],
    }),
    mdx(),
  ],
  markdown: {
    processor: unified(),
    remarkPlugins: [remarkToc, [remarkCollapse, { test: "Table of contents" }]],
    shikiConfig: { theme: "one-dark-pro", wrap: true },
  },
});
