/** Names the field a click on an element opens. The attribute is written in a preview build only, so the live pages do
 *  not show the names of the site's files. Use it as `<span {...cmsMark("products/tea#price")}>`. */
export const cmsMark = (mark: string): { "data-cms"?: string } =>
  import.meta.env.CMS_PREVIEW ? { "data-cms": mark } : {};
