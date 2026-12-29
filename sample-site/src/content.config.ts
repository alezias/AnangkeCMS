import { file, glob } from "astro/loaders";
import { defineCollection, reference } from "astro:content";
import { z } from "astro/zod";

// Homepage collection schema
const homepageCollection = defineCollection({
  loader: glob({ pattern: "**/-*.{md,mdx}", base: "src/content/homepage" }),
  schema: z.object({
    banner: z
      .object({
        title: z.string().optional().meta({ title: "Title" }),
        content: z.string().optional().meta({ title: "Content" }),
        image: z.string().optional().meta({ title: "Image" }),
        button: z
          .object({
            label: z.string().meta({ title: "Label" }),
            link: z.string().default("/contact").meta({ title: "Link" }),
            enable: z.boolean().default(true).meta({ title: "Enable" }),
          })
          .optional().meta({ title: "Button" }),
      })
      .optional().meta({ title: "Banner" }),
    feature: z.object({
      title: z.string().meta({ title: "Title" }),
      features: z.array(
        z.object({
          name: z.string().meta({ title: "Name" }),
          icon: z.string().optional().meta({ title: "Icon" }),
          content: z.string().optional().meta({ title: "Content" }),
        }),
      ).meta({ title: "Features" }),
    }).meta({ title: "Feature" }),
    services: z
      .array(
        z.object({
          title: z.string().optional().meta({ title: "Title" }),
          content: z.string().optional().meta({ title: "Content" }),
          images: z.array(z.string()).optional().meta({ title: "Images" }),
          button: z
            .object({
              label: z.string().meta({ title: "Label" }),
              link: z.string().default("/contact").meta({ title: "Link" }),
              enable: z.boolean().default(true).meta({ title: "Enable" }),
            })
            .optional().meta({ title: "Button" }),
        }),
      )
      .optional().meta({ title: "Services" }),
    workflow: z
      .object({
        title: z.string().optional().meta({ title: "Title" }),
        description: z.string().optional().meta({ title: "Description" }),
        image: z.string().meta({ title: "Image" }),
      })
      .optional().meta({ title: "Workflow" }),
    call_to_action: z
      .object({
        title: z.string().optional().meta({ title: "Title" }),
        content: z.string().optional().meta({ title: "Content" }),
        image: z.string().meta({ title: "Image" }),
        button: z
          .object({
            label: z.string().meta({ title: "Label" }),
            link: z.string().default("/contact").meta({ title: "Link" }),
            enable: z.boolean().default(true).meta({ title: "Enable" }),
          })
          .optional().meta({ title: "Button" }),
      })
      .optional().meta({ title: "Call to action" }),
  }),
});

//Contact collection schema
const contactCollection = defineCollection({
  loader: glob({ pattern: "**/-*.{md,mdx}", base: "src/content/contact" }),
  schema: z.object({
    title: z.string().meta({ title: "Title" }),
    description: z.string().meta({ title: "Description" }),
    // This site builds the page whatever `draft` says.
    draft: z.boolean().meta({ title: "Draft" }),
    form: z.object({
      name_placeholder: z.string().meta({ title: "Name placeholder" }),
      email_placeholder: z.string().meta({ title: "Email placeholder" }),
      subject_placeholder: z.string().meta({ title: "Subject placeholder" }),
      message_placeholder: z.string().meta({ title: "Message placeholder" }),
      button_label: z.string().meta({ title: "Button" }),
    }).meta({ title: "Form" }),
    info: z.object({
      title: z.string().meta({ title: "Title" }),
      description: z.string().meta({ title: "Description" }),
      contacts: z.array(z.string()).meta({ title: "Contacts" }),
    }).meta({ title: "Info" }),
  }),
});

//pricing collection schema
const pricingCollection = defineCollection({
  loader: glob({ pattern: "**/-*.{md,mdx}", base: "src/content/pricing" }),
  schema: z.object({
    title: z.string().meta({ title: "Title" }),
    description: z.string().optional().meta({ title: "Description" }),
    // This site builds the page whatever `draft` says.
    draft: z.boolean().meta({ title: "Draft" }),
    billing: z.object({
      monthly: z.string().meta({ title: "Monthly button" }),
      yearly: z.string().meta({ title: "Yearly button" }),
      year: z.string().meta({ title: "Unit of a yearly price" }),
    }).meta({ title: "Billing switch" }),
    plans: z
      .array(
        z.object({
          title: z.string().meta({ title: "Title" }),
          subtitle: z.string().optional().meta({ title: "Subtitle" }),
          price: z.number().meta({ title: "Price" }),
          price_yearly: z.number().optional().meta({ title: "Yearly price" }),
          type: z.string().meta({ title: "Type" }),
          recommended: z.boolean().optional().meta({ title: "Recommended" }),
          features: z.array(z.string()).meta({ title: "Features" }),
          button: z.object({
            label: z.string().meta({ title: "Label" }),
            link: z.string().default("/contact").meta({ title: "Link" }),
          }).meta({ title: "Button" }),
        }),
      )
      .optional().meta({ title: "Plans" }),

    call_to_action: z
      .object({
        title: z.string().meta({ title: "Title" }),
        content: z.string().meta({ title: "Content" }),
        image: z.string().meta({ title: "Image" }),
        button: z
          .object({
            enable: z.boolean().default(true).meta({ title: "Enable" }),
            label: z.string().meta({ title: "Label" }),
            link: z.string().default("/contact").meta({ title: "Link" }),
          })
          .optional().meta({ title: "Button" }),
      })
      .optional().meta({ title: "Call to action" }),
  }),
});

// FAQ collection schema
const faqCollection = defineCollection({
  loader: glob({ pattern: "**/-*.{md,mdx}", base: "src/content/faq" }),
  schema: z.object({
    title: z.string().meta({ title: "Title" }),
    description: z.string().meta({ title: "Description" }),
    // This site builds the page whatever `draft` says.
    draft: z.boolean().meta({ title: "Draft" }),
    faqs: z.array(
      z.object({
        title: z.string().meta({ title: "Title" }),
        answer: z.string().meta({ title: "Answer" }),
      }),
    ).meta({ title: "Questions" }),
  }),
});

// Authors collection schema (one JSON file per author, avatar through image())
const authorsCollection = defineCollection({
  loader: glob({ pattern: "**/*.{json,yaml}", base: "src/content/authors" }),
  schema: ({ image }) =>
    z.object({
      name: z.string().meta({ title: "Name" }),
      role: z.string().meta({ title: "Role" }),
      bio: z.string().meta({ title: "Bio" }),
      avatar: image().meta({ title: "Avatar" }),
    }),
});

// Testimonials collection: many entries in ONE file (file() loader), so the
// document is the entry, not the file. Referenced by landing page blocks.
const testimonialsCollection = defineCollection({
  loader: file("src/content/testimonials.json"),
  schema: ({ image }) =>
    z.object({
      name: z.string().meta({ title: "Name" }),
      role: z.string().meta({ title: "Role" }),
      quote: z.string().meta({ title: "Quote" }),
      avatar: image().optional().meta({ title: "Avatar" }),
    }),
});

// Partners: a YAML-only collection (one file each, dates unquoted in the YAML).
const partnersCollection = defineCollection({
  loader: glob({ pattern: "**/*.yaml", base: "src/content/partners" }),
  schema: ({ image }) =>
    z.object({
      name: z.string().meta({ title: "Name" }),
      logo: image().meta({ title: "Logo" }),
      url: z.string().url().meta({ title: "URL" }),
      order: z.number().meta({ title: "Order" }),
      since: z.coerce.date().meta({ title: "Since" }),
    }),
});

// Stats: many entries in ONE YAML file. "updated" is a plain z.date() on
// purpose (does the overlay's ISO string need reviving?).
const statsCollection = defineCollection({
  loader: file("src/content/stats.yaml"),
  schema: z.object({
    label: z.string().meta({ title: "Label" }),
    value: z.string().meta({ title: "Value" }),
    updated: z.date().meta({ title: "Updated" }),
  }),
});

// Landing pages: a page builder. `blocks` is a discriminated union on `type`;
// each type has a component in src/layouts/blocks/.
const button = z.object({
  label: z.string().meta({ title: "Label" }),
  link: z.string().default("/contact").meta({ title: "Link" }),
  enable: z.boolean().default(true).meta({ title: "Enable" }),
});

const landingBlock = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("banner"),
    title: z.string().meta({ title: "Title" }),
    content: z.string().optional().meta({ title: "Content" }),
    image: z.string().optional().meta({ title: "Image" }),
    button: button.optional().meta({ title: "Button" }),
  }),
  z.object({
    type: z.literal("features"),
    title: z.string().meta({ title: "Title" }),
    items: z.array(
      z.object({
        name: z.string().meta({ title: "Name" }),
        icon: z.string().optional().meta({ title: "Icon" }),
        content: z.string().optional().meta({ title: "Content" }),
      }),
    ).meta({ title: "Items" }),
  }),
  z.object({
    type: z.literal("services"),
    items: z.array(
      z.object({
        title: z.string().meta({ title: "Title" }),
        content: z.string().meta({ title: "Content" }),
        images: z.array(z.string()).meta({ title: "Images" }),
        button: button.optional().meta({ title: "Button" }),
      }),
    ).meta({ title: "Items" }),
  }),
  z.object({
    type: z.literal("workflow"),
    title: z.string().meta({ title: "Title" }),
    description: z.string().optional().meta({ title: "Description" }),
    image: z.string().meta({ title: "Image" }),
  }),
  z.object({
    type: z.literal("cta"),
    title: z.string().meta({ title: "Title" }),
    content: z.string().meta({ title: "Content" }),
    image: z.string().meta({ title: "Image" }),
    button: button.optional().meta({ title: "Button" }),
  }),
  z.object({
    type: z.literal("pricing"),
    title: z.string().meta({ title: "Title" }),
    plans: z.array(
      z.object({
        title: z.string().meta({ title: "Title" }),
        subtitle: z.string().optional().meta({ title: "Subtitle" }),
        price: z.number().meta({ title: "Price" }),
        price_yearly: z.number().optional().meta({ title: "Yearly price" }),
        type: z.string().meta({ title: "Type" }),
        recommended: z.boolean().optional().meta({ title: "Recommended" }),
        features: z.array(z.string()).meta({ title: "Features" }),
        button: z.object({
          label: z.string().meta({ title: "Label" }),
          link: z.string().default("/contact").meta({ title: "Link" }),
        }).meta({ title: "Button" }),
      }),
    ).meta({ title: "Plans" }),
  }),
  z.object({
    type: z.literal("faq"),
    title: z.string().meta({ title: "Title" }),
    items: z.array(z.object({ question: z.string().meta({ title: "Question" }), answer: z.string().meta({ title: "Answer" }) })).meta({ title: "Items" }),
  }),
  z.object({
    type: z.literal("highlight"),
    title: z.string().meta({ title: "Title" }),
    body: z.string().meta({ title: "Body" }),
  }),
  z.object({
    type: z.literal("partners"),
    title: z.string().meta({ title: "Title" }),
  }),
  z.object({
    type: z.literal("stats"),
    title: z.string().meta({ title: "Title" }),
  }),
  z.object({
    type: z.literal("testimonials"),
    title: z.string().meta({ title: "Title" }),
    items: z.array(reference("testimonials")).meta({ title: "Items" }),
  }),
]);

const landingCollection = defineCollection({
  loader: glob({ pattern: "**/*.json", base: "src/content/landing" }),
  schema: z.object({
    title: z.string().meta({ title: "Title" }),
    description: z.string().optional().meta({ title: "Description" }),
    blocks: z.array(landingBlock).meta({ title: "Blocks" }),
  }),
});

// Blog collection schema
const blogCollection = defineCollection({
  loader: glob({ pattern: "**/*.{md,mdx}", base: "src/content/blog" }),
  schema: ({ image }) =>
    z.object({
    title: z.string().meta({ title: "Title" }),
    meta_title: z.string().optional().meta({ title: "Meta title" }),
    description: z.string().optional().meta({ title: "Description" }),
    date: z.coerce.date().optional().meta({ title: "Date" }),
    image: z
      .string()
      .optional()
      .meta({ title: "Image",
        description: "Used when there is no Cover." }),
    cover: image()
      .optional()
      .meta({
        title: "Cover",
        description:
          "Upload a picture for this post. It is shown instead of Image.",
      }),
    author: reference("authors").optional().meta({ title: "Author" }),
    categories: z.array(z.string()).default(() => ["others"]).meta({ title: "Categories" }),
    tags: z.array(z.string()).default(() => ["others"]).meta({ title: "Tags" }),
    draft: z.boolean().optional().meta({ title: "Draft" }),
  }),
});

// Pages collection schema
const pagesCollection = defineCollection({
  loader: glob({ pattern: "**/*.{md,mdx}", base: "src/content/pages" }),
  schema: z.object({
    title: z.string().meta({ title: "Title" }),
    meta_title: z.string().optional().meta({ title: "Meta title" }),
    description: z.string().optional().meta({ title: "Description" }),
    image: z.string().optional().meta({ title: "Image" }),
    draft: z.boolean().optional().meta({ title: "Draft" }),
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
    address: z.string().optional(),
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
// with its own title and description, a field with a long help text (three lines, so it folds), and a list of blocks whose
// types each name a field `buttonLabel` with their own text.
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
    intro: z.string().meta({
      title: "Intro",
      description:
        "The first words of the page, shown above the rest of its text. A visitor reads this sentence first, so keep it short and say plainly what the page is about, for the person who lands on it from a search engine.",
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
      weight: z.number().positive().optional(),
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

// Test-only (browser suite): sections of a dark and a light tone, each with an anchor and a switch. Neither field is shown
// as text, so the outline of either one surrounds its section. An anchor is lower case letters and hyphens, so a new
// section is refused until its anchor is written. The labels are Spanish, as the owner reads them.
const fixturesSectionsCollection = defineCollection({
  loader: glob({ pattern: "**/*.json", base: "src/content/fixtures-sections" }),
  schema: z.object({
    title: z.string(),
    sections: z
      .array(
        z.object({
          title: z.string().meta({ title: "Título" }),
          note: z.string().meta({ title: "Nota" }),
          anchor: z
            .string()
            .regex(/^[a-z-]+$/)
            .meta({ title: "Ancla" }),
          hidden: z.boolean().default(false).meta({ title: "Oculta" }),
          tone: z.enum(["dark", "light"]).meta({ title: "Tono" }),
        }),
      )
      .min(1),
  }),
});

// Test-only (browser suite): a meta title that the page shows only in its head, and a switch that it never shows. Neither
// field has a place on the page, so the tag of either one stands alone on the corner of the preview.
const fixturesMetaCollection = defineCollection({
  loader: glob({ pattern: "**/*.json", base: "src/content/fixtures-meta" }),
  schema: z.object({
    metaTitle: z.string().meta({ title: "Meta título" }),
    published: z.boolean().meta({ title: "Publicada" }),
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
        "fixtures-sections": fixturesSectionsCollection,
        "fixtures-meta": fixturesMetaCollection,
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
