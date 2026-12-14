// The form of a text that search and typeahead compare: no accents, no case. 'Ábaco' and 'abaco' are the same.

/** Case- and accent-insensitive form of a text: the canonical decomposition with the combining marks taken off, lower-cased. */
export function foldText(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}
