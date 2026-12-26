import { file, glob } from "astro/loaders";
import { defineCollection, reference } from "astro:content";
import { z } from "astro/zod";

// Homepage collection schema
const homepageCollection = defineCollection({
  loader: glob({ pattern: "**/-*.{md,mdx}", base: "src/content/homepage" }),
  schema: z.object({
    banner: z
      .object({
        title: z.string().optional(),
        content: z.string().optional(),
        image: z.string().optional(),
        button: z
          .object({
            label: z.string(),
            link: z.string().default("/contact"),
            enable: z.boolean().default(true),
          })
          .optional(),
      })
      .optional(),
    feature: z.object({
      title: z.string(),
      features: z.array(
        z.object({
          name: z.string(),
          icon: z.string().optional(),
          content: z.string().optional(),
        }),
      ),
    }),
    services: z
      .array(
        z.object({
          title: z.string().optional(),
          content: z.string().optional(),
          images: z.array(z.string()).optional(),
          button: z
            .object({
              label: z.string(),
              link: z.string().default("/contact"),
              enable: z.boolean().default(true),
            })
            .optional(),
        }),
      )
      .optional(),
    workflow: z
      .object({
        title: z.string().optional(),
        description: z.string().optional(),
        image: z.string(),
      })
      .optional(),
    call_to_action: z
      .object({
        title: z.string().optional(),
        content: z.string().optional(),
        image: z.string(),
        button: z
          .object({
            label: z.string(),
            link: z.string().default("/contact"),
            enable: z.boolean().default(true),
          })
          .optional(),
      })
      .optional(),
  }),
});

//Contact collection schema
const contactCollection = defineCollection({
  loader: glob({ pattern: "**/-*.{md,mdx}", base: "src/content/contact" }),
  schema: z.object({
    title: z.string(),
    description: z.string(),
    // This site builds the page whatever `draft` says.
    draft: z.boolean(),
    info: z.object({
      title: z.string(),
      description: z.string(),
      contacts: z.array(z.string()),
    }),
  }),
});

//pricing collection schema
const pricingCollection = defineCollection({
  loader: glob({ pattern: "**/-*.{md,mdx}", base: "src/content/pricing" }),
  schema: z.object({
    title: z.string(),
    description: z.string().optional(),
    // This site builds the page whatever `draft` says.
    draft: z.boolean(),
    plans: z
      .array(
        z.object({
          title: z.string(),
          subtitle: z.string().optional(),
          price: z.number(),
          price_yearly: z.number().optional(),
          type: z.string(),
          recommended: z.boolean().optional(),
          features: z.array(z.string()),
          button: z.object({
            label: z.string(),
            link: z.string().default("/contact"),
          }),
        }),
      )
      .optional(),

    call_to_action: z
      .object({
        title: z.string(),
        content: z.string(),
        image: z.string(),
        button: z
          .object({
            enable: z.boolean().default(true),
            label: z.string(),
            link: z.string().default("/contact"),
          })
          .optional(),
      })
      .optional(),
  }),
});

// FAQ collection schema
const faqCollection = defineCollection({
  loader: glob({ pattern: "**/-*.{md,mdx}", base: "src/content/faq" }),
  schema: z.object({
    title: z.string(),
    description: z.string(),
    // This site builds the page whatever `draft` says.
    draft: z.boolean(),
    faqs: z.array(
      z.object({
        title: z.string(),
        answer: z.string(),
      }),
    ),
  }),
});

// Authors collection schema (one JSON file per author, avatar through image())
const authorsCollection = defineCollection({
  loader: glob({ pattern: "**/*.{json,yaml}", base: "src/content/authors" }),
  schema: ({ image }) =>
    z.object({
      name: z.string(),
      role: z.string(),
      bio: z.string(),
      avatar: image(),
    }),
});

// Testimonials collection: many entries in ONE file (file() loader), so the
// document is the entry, not the file. Referenced by landing page blocks.
const testimonialsCollection = defineCollection({
  loader: file("src/content/testimonials.json"),
  schema: ({ image }) =>
    z.object({
      name: z.string(),
      role: z.string(),
      quote: z.string(),
      avatar: image().optional(),
    }),
});

// Partners: a YAML-only collection (one file each, dates unquoted in the YAML).
const partnersCollection = defineCollection({
  loader: glob({ pattern: "**/*.yaml", base: "src/content/partners" }),
  schema: ({ image }) =>
    z.object({
      name: z.string(),
      logo: image(),
      url: z.string().url(),
      order: z.number(),
      since: z.coerce.date(),
    }),
});

// Stats: many entries in ONE YAML file. "updated" is a plain z.date() on
// purpose (does the overlay's ISO string need reviving?).
const statsCollection = defineCollection({
  loader: file("src/content/stats.yaml"),
  schema: z.object({
    label: z.string(),
    value: z.string(),
    updated: z.date(),
  }),
});

// Landing pages: a page builder. `blocks` is a discriminated union on `type`;
// each type has a component in src/layouts/blocks/.
const button = z.object({
  label: z.string(),
  link: z.string().default("/contact"),
  enable: z.boolean().default(true),
});

const landingBlock = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("banner"),
    title: z.string(),
    content: z.string().optional(),
    image: z.string().optional(),
    button: button.optional(),
  }),
  z.object({
    type: z.literal("features"),
    title: z.string(),
    items: z.array(
      z.object({
        name: z.string(),
        icon: z.string().optional(),
        content: z.string().optional(),
      }),
    ),
  }),
  z.object({
    type: z.literal("services"),
    items: z.array(
      z.object({
        title: z.string(),
        content: z.string(),
        images: z.array(z.string()),
        button: button.optional(),
      }),
    ),
  }),
  z.object({
    type: z.literal("workflow"),
    title: z.string(),
    description: z.string().optional(),
    image: z.string(),
  }),
  z.object({
    type: z.literal("cta"),
    title: z.string(),
    content: z.string(),
    image: z.string(),
    button: button.optional(),
  }),
  z.object({
    type: z.literal("pricing"),
    title: z.string(),
    plans: z.array(
      z.object({
        title: z.string(),
        subtitle: z.string().optional(),
        price: z.number(),
        price_yearly: z.number().optional(),
        type: z.string(),
        recommended: z.boolean().optional(),
        features: z.array(z.string()),
        button: z.object({
          label: z.string(),
          link: z.string().default("/contact"),
        }),
      }),
    ),
  }),
  z.object({
    type: z.literal("faq"),
    title: z.string(),
    items: z.array(z.object({ question: z.string(), answer: z.string() })),
  }),
  z.object({
    type: z.literal("highlight"),
    title: z.string(),
    body: z.string(),
  }),
  z.object({
    type: z.literal("partners"),
    title: z.string(),
  }),
  z.object({
    type: z.literal("stats"),
    title: z.string(),
  }),
  z.object({
    type: z.literal("testimonials"),
    title: z.string(),
    items: z.array(reference("testimonials")),
  }),
]);

const landingCollection = defineCollection({
  loader: glob({ pattern: "**/*.json", base: "src/content/landing" }),
  schema: z.object({
    title: z.string(),
    description: z.string().optional(),
    blocks: z.array(landingBlock),
  }),
});

// Blog collection schema
const blogCollection = defineCollection({
  loader: glob({ pattern: "**/*.{md,mdx}", base: "src/content/blog" }),
  schema: ({ image }) =>
    z.object({
    title: z.string(),
    meta_title: z.string().optional(),
    description: z.string().optional(),
    date: z.coerce.date().optional(),
    image: z
      .string()
      .optional()
      .meta({ description: "Used when there is no Cover." }),
    cover: image()
      .optional()
      .meta({
        description:
          "Upload a picture for this post. It is shown instead of Image.",
      }),
    author: reference("authors").optional(),
    authors: z.array(z.string()).default(() => ["admin"]),
    categories: z.array(z.string()).default(() => ["others"]),
    tags: z.array(z.string()).default(() => ["others"]),
    draft: z.boolean().optional(),
  }),
});

// Pages collection schema
const pagesCollection = defineCollection({
  loader: glob({ pattern: "**/*.{md,mdx}", base: "src/content/pages" }),
  schema: z.object({
    title: z.string(),
    meta_title: z.string().optional(),
    description: z.string().optional(),
    image: z.string().optional(),
    draft: z.boolean().optional(),
  }),
});

// Test-only (browser suite): one entry rendered at
// /fixtures/define-vars. Not sample content.
const fixturesCollection = defineCollection({
  loader: glob({ pattern: "**/*.json", base: "src/content/fixtures" }),
  schema: z.object({
    title: z.string(),
    label: z.string(),
    name: z.string(),
    price: z.number().optional(),
    empty: z.string().optional(),
    entries: z
      .array(
        z.object({
          id: z.string(),
          title: z.string(),
          rank: z.number(),
          image: z.string(),
        }),
      )
      .optional(),
  }),
});

// Test-only (browser suite): a collection whose root is a discriminated union on `kind`, one file per type. Not sample
// content; its files are under the fixtures folder with the other test-only content.
const fixturesUnionCollection = defineCollection({
  loader: glob({ pattern: "**/*.yaml", base: "src/content/fixtures/union" }),
  schema: z.discriminatedUnion("kind", [
    z
      .object({
        kind: z.literal("text"),
        title: z.string(),
        body: z.string(),
      })
      .meta({ description: "A short note with a title and a text." }),
    z.object({
      kind: z.literal("count"),
      total: z.number(),
    }),
    z.object({
      kind: z.literal("link"),
      label: z.string(),
      url: z.string(),
    }),
  ]),
});

// Test-only (browser suite): field help text from the schema. A key written in camel case with only a description, a field
// with its own title and description, and a list of blocks whose types each name a field `buttonLabel` with their own text.
const fixturesHelpCollection = defineCollection({
  loader: glob({ pattern: "**/*.yaml", base: "src/content/fixtures/help" }),
  schema: z.object({
    greetingTemplate: z.string().meta({
      description:
        "Keep {store} and {qty} as they are: the page replaces them with the store name and the quantity.",
    }),
    headline: z.string().meta({
      title: "Main heading",
      description: "Shown at the top of the page.",
    }),
    blocks: z.array(
      z.discriminatedUnion("type", [
        z
          .object({
            type: z.literal("hero"),
            buttonLabel: z.string().meta({
              title: "Hero button",
              description: "The text on the banner button.",
            }),
          })
          .meta({ description: "A large banner at the top of the page." }),
        z
          .object({
            type: z.literal("cta"),
            buttonLabel: z.string().meta({
              title: "Closing button",
              description: "The text on the last button of the page.",
            }),
          })
          .meta({ description: "A closing call to action." }),
      ]),
    ),
  }),
});

// Test-only: the rules real sites have, which the other collections here lack. Minimum and maximum of lists, texts and
// numbers, a pattern, an address, a rule written in code, a required reference, choice, date and image, a list in a list
// and a section whose list has a minimum.
const fixturesStrictCollection = defineCollection({
  loader: glob({ pattern: "**/*.yaml", base: "src/content/fixtures/strict" }),
  schema: ({ image }) =>
    z.object({
      title: z.string().min(3).max(60),
      tags: z.array(z.string().min(2).max(20)).min(1).max(5),
      cards: z
        .array(
          z.object({
            name: z.string().min(2).max(40),
            badge: z.string().max(3),
            price: z.number().min(5).max(999),
            link: z.url(),
          }),
        )
        .min(1)
        .max(4),
      sections: z
        .array(
          z.discriminatedUnion("type", [
            z.object({
              type: z.literal("steps"),
              title: z.string().max(40),
              steps: z
                .array(
                  z.object({
                    name: z.string(),
                    notes: z.array(z.string()).min(2).max(4),
                  }),
                )
                .min(3)
                .max(6),
            }),
            z.object({
              type: z.literal("picture"),
              image: image(),
              author: reference("authors"),
              layout: z.enum(["left", "right"]),
              published: z.coerce.date(),
            }),
            z.object({
              type: z.literal("offer"),
              quantity: z.number().int().min(5).max(10),
              website: z.url(),
            }),
            z.object({
              type: z.literal("product"),
              sku: z.string().regex(/^[A-Z]{3}-\d{3}$/),
            }),
            z.object({
              type: z.literal("slogan"),
              slogan: z
                .string()
                .refine((text) => text.endsWith("!"), "End it with a !"),
            }),
          ]),
        )
        .min(1),
    }),
});

// The test-only collections exist only in a build with SAMPLE_SITE_FIXTURES=1, as their pages do.
const fixtureCollections =
  process.env.SAMPLE_SITE_FIXTURES === "1"
    ? {
        fixtures: fixturesCollection,
        "fixtures-union": fixturesUnionCollection,
        "fixtures-help": fixturesHelpCollection,
        "fixtures-strict": fixturesStrictCollection,
      }
    : {};

// Export collections
export const collections = {
  ...fixtureCollections,
  homepage: homepageCollection,
  authors: authorsCollection,
  testimonials: testimonialsCollection,
  partners: partnersCollection,
  stats: statsCollection,
  landing: landingCollection,
  blog: blogCollection,
  pages: pagesCollection,
  contact: contactCollection,
  pricing: pricingCollection,
  faq: faqCollection,
};
