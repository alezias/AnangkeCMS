// The values of JSON data files a probe leaves alone. No schema says what such a value is for, and site code computes with
// some of them: an image is looked up by its path, a size goes into arithmetic or a style, a color into a style. A token in
// one of these breaks the render, or places nothing.

/** One word, or a path or URL (which may hold spaces), that ends in an image extension; or an inline image. */
const IMAGE_PATH =
  /^(?:data:image\/|(?=\S+$|\.{0,2}\/|https?:).*\.(?:avif|bmp|gif|ico|jpe?g|png|svg|tiff?|webp)(?:[?#].*)?$)/i;

/** A number, alone or with a unit of https://www.w3.org/TR/css-values-4/. */
const NUMBER_OR_SIZE =
  /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(?:%|r?em|r?ex|r?cap|r?ch|r?ic|r?lh|[sld]?v(?:w|h|i|b|min|max)|cm|mm|q|in|pc|pt|px|deg|grad|rad|turn|m?s|k?hz|dpi|dpcm|dppx|x|fr)?$/i;

const HEX_COLOR = /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i;

/** Whether a text is the path or the URL of an image, or an inline image. */
export function isImagePath(value: string): boolean {
  return IMAGE_PATH.test(value.trim());
}

/** Whether a text is an image path, a number or size, or a hex color. */
export function isStaticSkip(value: string): boolean {
  const text = value.trim();
  return (
    IMAGE_PATH.test(text) || NUMBER_OR_SIZE.test(text) || HEX_COLOR.test(text)
  );
}

/** Whether build code reads the field at `path` (`site.base_url`, `items[].title`): the site lists it, lists a value it is
 *  part of, or lists the whole file. */
export function isBuildTimePath(
  listed: readonly string[],
  path: string,
): boolean {
  return listed.some(
    (entry) =>
      entry === '*' ||
      path === entry ||
      path.startsWith(`${entry}.`) ||
      path.startsWith(`${entry}[]`),
  );
}
