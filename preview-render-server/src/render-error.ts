/** Where the error of a failed page load is kept on the request's `locals`. The middleware is built with the site and the
 *  front server is not, so the key is one both find by its name. */
export const RENDER_ERROR = Symbol.for('preview.renderError');
