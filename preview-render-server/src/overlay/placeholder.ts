// The placeholder of a draft image in a render: an empty or unresolved image shows the bundle's smallest
// image, so that the render succeeds and the render's limits say so. A save's check never uses it (the flag is off there).
import type { ImageMetadata } from 'astro';
import type { OverlayContext } from './context.ts';

/** The formats no placeholder takes: an SVG is a component, which a copy of its metadata is not; browsers do not show a
 *  TIFF; and Astro's `<Image>` refuses an APNG. */
const NOT_A_PLACEHOLDER: ReadonlySet<string> = new Set(['svg', 'tiff', 'apng']);

/** The bundle's smallest image by its area; on a tie, the first path in order. Undefined when the bundle has none that
 *  can stand in. */
export function placeholderOf(
  images: Readonly<Record<string, ImageMetadata>>,
): ImageMetadata | undefined {
  let smallest: ImageMetadata | undefined;
  for (const path of Object.keys(images).sort()) {
    const image = images[path];
    if (image === undefined || NOT_A_PLACEHOLDER.has(image.format)) continue;
    if (
      smallest === undefined ||
      image.width * image.height < smallest.width * smallest.height
    )
      smallest = image;
  }
  return smallest;
}

/**
 * Records an image placeholder of the render: the `src` the image service or the schema hook received (`""` for an empty
 * image), once per value. Nothing here names a document: the render does not know which document an empty image
 * belongs to.
 */
export function addPlaceholder(context: OverlayContext, src: string): void {
  if (!context.placeholders.some((item) => item.src === src))
    context.placeholders.push({ src });
}
