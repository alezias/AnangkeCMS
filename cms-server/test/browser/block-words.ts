// The words a block row shows: its tag, or its name when the tag is left out. A tag is left out when it reads the same as
// the name, so a block whose name is its type shows only the name.
//
// These selectors avoid `:scope`: with it, Playwright does not read `:has(~ …)` as a following sibling.

/** The words of a row, relative to the row: use it inside `filter({ has })`, where the row is the outer element. */
export const ROW_WORDS =
  '.row-head .row-block, .row-head .row-title:not(:has(~ .row-extras .row-block))';

/**
 * The words of each block of a blocks list, one per block. Only the rows that are not inside another row count: the rows
 * inside a block are not blocks, and their words are left out.
 */
export const BLOCK_WORDS =
  '.list-row:not(.list-row .list-row) > .row-head .row-block, .list-row:not(.list-row .list-row) > .row-head .row-title:not(:has(~ .row-extras .row-block))';
