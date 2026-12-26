// Finds forbidden internal references in source comments: task and design ids, internal document names, provenance
// notes and internal decision labels. A decision label whose number is a numbered list entry of docs/decisions.md is
// allowed. Tracked files outside docs/, tests, fixtures and sample-site content are scanned, with string-aware
// readers for JavaScript/TypeScript, Astro script and template blocks, CSS, YAML block scalars and root Markdown HTML
// comments.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { basename, extname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

export interface TextFile {
  readonly path: string;
  readonly text: string;
}

export interface Violation {
  readonly path: string;
  readonly line: number;
  readonly match: string;
}

interface CommentRange {
  readonly start: number;
  readonly end: number;
  readonly line: number;
  readonly text: string;
}

interface Match {
  readonly match: string;
  readonly index: number;
}

const CODE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs']);
const JSON_EXTENSIONS = new Set(['.json', '.jsonc']);
const YAML_EXTENSIONS = new Set(['.yml', '.yaml']);
const HASH_EXTENSIONS = new Set(['.toml', '.sh', '.env']);
const MARKDOWN_EXTENSIONS = new Set(['.md', '.mdx']);
const HASH_FILES = new Set([
  '.gitignore',
  '.npmrc',
  '.editorconfig',
  '.gitattributes',
  '.env',
]);
const BINARY_EXTENSIONS =
  /\.(?:png|jpe?g|gif|webp|svg|ico|woff2?|ttf|pdf|zip|gz|tgz)$/i;

const NAMED_PATTERNS: readonly RegExp[] = [
  /\bWORKPLAN(?:-PHASE-\d+)?\b/,
  /\bPHASE-\d+(?:-[A-Z0-9]+)*-DESIGN\b/,
  /\bPHASE-\d+\s+images\s+design\b/i,
  /\bHandoffs?\b/,
  /\bDesigns\//,
  /\breview amendment\b/i,
  /\bArchitect ruling\b/i,
  /\buser decision(?:\s+\d{4}-\d{2}-\d{2})?\b/i,
  /\bSYSTEM[- ]DESIGN(?:\.md)?\b/,
  /\bCI-PIPELINE(?:\.md)?\b/,
  /\bQUALITY-TOOLING-PLAN(?:\.md)?\b/,
  /\b[A-Za-z0-9]+-STATE-TABLE\b/,
  /\bIMPLEMENTATION-RECOMMENDATIONS\b/,
  /\b(?:Codex|Claude)\b/,
  /\bamended(?:\s+on)?\s+\d{4}-\d{2}-\d{2}\b/i,
  /\b(?:R|U|A)\d{1,2}\b/,
  /\bF(?!2\b|12\b)\d{1,2}\b/,
];

const DECISION_LABEL = /\bD(\d{1,2})\b/g;
const TASK_CANDIDATE =
  /(?<![\w.-])([0-3]\.\d{1,2})([a-z])?(?:-[0-9A-Za-z]+)?(?![\w]|\.\d|:(?=\d))/g;
const REFERENCE_WORDS =
  /\b(?:WORKPLAN|tasks?|steps?|design|phase|items?|review|gaps?|open from|moved to|spike decision)\s*$/i;
const UNIT_WORDS =
  /^\s*(?:MiB|GiB|KiB|MB|GB|KB|ms|px|seconds?|secs?|minutes?|mins?|hours?|days?|s|m|%|bytes?)\b/i;
const SECTION_WORDS = /\b(?:section|RFC|HTTP|version|v)\s*$/i;

function lineOf(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

function skipQuoted(text: string, start: number, quote: string): number {
  let i = start + 1;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    i++;
    if (ch === quote) break;
  }
  return i;
}

function astComments(path: string, text: string): CommentRange[] {
  const kind = path.endsWith('.tsx')
    ? ts.ScriptKind.TSX
    : path.endsWith('.jsx')
      ? ts.ScriptKind.JSX
      : path.endsWith('.js')
        ? ts.ScriptKind.JS
        : ts.ScriptKind.TS;
  const source = ts.createSourceFile(
    path,
    text,
    ts.ScriptTarget.Latest,
    true,
    kind,
  );
  const ranges = new Map<number, CommentRange>();
  const add = (range: ts.CommentRange): void => {
    if (ranges.has(range.pos)) return;
    ranges.set(range.pos, {
      start: range.pos,
      end: range.end,
      line: lineOf(text, range.pos),
      text: text.slice(range.pos, range.end),
    });
  };
  const visit = (node: ts.Node): void => {
    for (const range of ts.getLeadingCommentRanges(text, node.getFullStart()) ??
      []) {
      add(range);
    }
    for (const range of ts.getTrailingCommentRanges(text, node.getEnd()) ??
      []) {
      add(range);
    }
    for (const child of node.getChildren(source)) visit(child);
  };
  visit(source);
  return [...ranges.values()].sort((a, b) => a.start - b.start);
}

function scannerComments(text: string): CommentRange[] {
  const scanner = ts.createScanner(
    ts.ScriptTarget.Latest,
    false,
    ts.LanguageVariant.Standard,
    text,
  );
  const comments: CommentRange[] = [];
  let token = scanner.scan();
  while (token !== ts.SyntaxKind.EndOfFileToken) {
    if (
      token === ts.SyntaxKind.SingleLineCommentTrivia ||
      token === ts.SyntaxKind.MultiLineCommentTrivia
    ) {
      const start = scanner.getTokenStart();
      const end = scanner.getTextPos();
      comments.push({
        start,
        end,
        line: lineOf(text, start),
        text: text.slice(start, end),
      });
    }
    token = scanner.scan();
  }
  return comments;
}

function cssComments(text: string): CommentRange[] {
  const comments: CommentRange[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"' || ch === "'") {
      i = skipQuoted(text, i, ch);
      continue;
    }
    if (ch === '/' && text[i + 1] === '*') {
      const close = text.indexOf('*/', i + 2);
      const end = close === -1 ? text.length : close + 2;
      comments.push({
        start: i,
        end,
        line: lineOf(text, i),
        text: text.slice(i, end),
      });
      i = end;
      continue;
    }
    i++;
  }
  return comments;
}

function hashIndex(lineText: string): number {
  let quote: string | undefined;
  let escaped = false;
  for (let j = 0; j < lineText.length; j++) {
    const ch = lineText[j];
    if (quote !== undefined) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quote) quote = undefined;
      continue;
    }
    // A quote opens a string only at the start of a token, so an apostrophe inside a plain word is not one.
    if (
      (ch === '"' || ch === "'") &&
      (j === 0 || /[\s[{,:=(]/.test(lineText[j - 1] ?? ''))
    ) {
      quote = ch;
      continue;
    }
    if (ch === '#' && (j === 0 || /\s/.test(lineText[j - 1] ?? ''))) {
      return j;
    }
  }
  return -1;
}

function hashComments(text: string): CommentRange[] {
  const comments: CommentRange[] = [];
  let offset = 0;
  for (const lineText of text.split('\n')) {
    const index = hashIndex(lineText);
    if (index !== -1) {
      const start = offset + index;
      comments.push({
        start,
        end: offset + lineText.length,
        line: lineOf(text, start),
        text: lineText.slice(index),
      });
    }
    offset += lineText.length + 1;
  }
  return comments;
}

function yamlComments(text: string): CommentRange[] {
  const comments: CommentRange[] = [];
  let offset = 0;
  let blockIndent: number | null = null;
  for (const lineText of text.split('\n')) {
    const indent = /^[ \t]*/.exec(lineText)?.[0].length ?? 0;
    if (blockIndent !== null) {
      if (lineText.trim() === '' || indent > blockIndent) {
        offset += lineText.length + 1;
        continue;
      }
      blockIndent = null;
    }
    const index = hashIndex(lineText);
    if (index !== -1) {
      const start = offset + index;
      comments.push({
        start,
        end: offset + lineText.length,
        line: lineOf(text, start),
        text: lineText.slice(index),
      });
    }
    const codePart = index === -1 ? lineText : lineText.slice(0, index);
    if (/[|>][+-]?\d?\s*$/.test(codePart)) blockIndent = indent;
    offset += lineText.length + 1;
  }
  return comments;
}

function markdownComments(text: string): CommentRange[] {
  const fenceRanges: Array<readonly [number, number]> = [];
  let inFence = false;
  let fenceStart = 0;
  let offset = 0;
  for (const lineText of text.split('\n')) {
    const fence = /^\s*(`{3,}|~{3,})/.exec(lineText);
    if (fence !== null) {
      if (!inFence) {
        inFence = true;
        fenceStart = offset;
      } else {
        inFence = false;
        fenceRanges.push([fenceStart, offset + lineText.length]);
      }
    }
    offset += lineText.length + 1;
  }
  if (inFence) fenceRanges.push([fenceStart, text.length]);
  const comments: CommentRange[] = [];
  for (const match of text.matchAll(/<!--[\s\S]*?-->/g)) {
    const start = match.index ?? 0;
    if (fenceRanges.some(([from, to]) => start >= from && start < to)) continue;
    comments.push({
      start,
      end: start + match[0].length,
      line: lineOf(text, start),
      text: match[0],
    });
  }
  return comments;
}

function findTagEnd(text: string, start: number): number {
  let quote: string | undefined;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (quote !== undefined) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = undefined;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '>') return i;
  }
  return text.length - 1;
}

function skipAstroExpression(text: string, start: number): number {
  let i = start;
  let depth = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"' || ch === "'" || ch === '`') {
      i = skipQuoted(text, i, ch);
      continue;
    }
    if (ch === '{') {
      depth++;
      i++;
      continue;
    }
    if (ch === '}') {
      depth--;
      i++;
      if (depth === 0) return i;
      continue;
    }
    i++;
  }
  return i;
}

function astroComments(text: string): CommentRange[] {
  const comments: CommentRange[] = [];
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  let templateStart = 0;
  if (frontmatter !== null && frontmatter[1] !== undefined) {
    const base = frontmatter.index + frontmatter[0].indexOf(frontmatter[1]);
    for (const comment of astComments('x.ts', frontmatter[1])) {
      comments.push({
        ...comment,
        start: base + comment.start,
        end: base + comment.end,
        line: lineOf(text, base + comment.start),
      });
    }
    templateStart = frontmatter.index + frontmatter[0].length;
  }
  let i = templateStart;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '{') {
      i = skipAstroExpression(text, i);
      continue;
    }
    if (ch === '<') {
      if (text.startsWith('<!--', i)) {
        const close = text.indexOf('-->', i + 4);
        const end = close === -1 ? text.length : close + 3;
        comments.push({
          start: i,
          end,
          line: lineOf(text, i),
          text: text.slice(i, end),
        });
        i = end;
        continue;
      }
      const script = /^<script\b/i.exec(text.slice(i, i + 7));
      if (script !== null) {
        const tagEnd = findTagEnd(text, i + 7);
        const contentStart = tagEnd + 1;
        const rest = text.slice(contentStart);
        const close = /<\/script\s*>/i.exec(rest);
        const contentEnd =
          close === null ? text.length : contentStart + close.index;
        const content = text.slice(contentStart, contentEnd);
        for (const comment of astComments('x.ts', content)) {
          comments.push({
            ...comment,
            start: contentStart + comment.start,
            end: contentStart + comment.end,
            line: lineOf(text, contentStart + comment.start),
          });
        }
        i = close === null ? text.length : contentEnd + close[0].length;
        continue;
      }
      const style = /^<style\b/i.exec(text.slice(i, i + 7));
      if (style !== null) {
        const tagEnd = findTagEnd(text, i + 6);
        const contentStart = tagEnd + 1;
        const rest = text.slice(contentStart);
        const close = /<\/style\s*>/i.exec(rest);
        const contentEnd =
          close === null ? text.length : contentStart + close.index;
        const content = text.slice(contentStart, contentEnd);
        for (const comment of cssComments(content)) {
          comments.push({
            ...comment,
            start: contentStart + comment.start,
            end: contentStart + comment.end,
            line: lineOf(text, contentStart + comment.start),
          });
        }
        i = close === null ? text.length : contentEnd + close[0].length;
        continue;
      }
      if (/^<\/?[A-Za-z!]/.test(text.slice(i, i + 3))) {
        i = findTagEnd(text, i + 1) + 1;
        continue;
      }
    }
    i++;
  }
  return comments.sort((a, b) => a.start - b.start);
}

function commentsOf(path: string, text: string): CommentRange[] {
  const ext = extname(path);
  if (CODE_EXTENSIONS.has(ext)) return astComments(path, text);
  if (JSON_EXTENSIONS.has(ext)) return scannerComments(text);
  if (ext === '.astro') return astroComments(text);
  if (ext === '.css') return cssComments(text);
  if (YAML_EXTENSIONS.has(ext)) return yamlComments(text);
  if (MARKDOWN_EXTENSIONS.has(ext)) return markdownComments(text);
  if (
    HASH_EXTENSIONS.has(ext) ||
    HASH_FILES.has(basename(path)) ||
    path.startsWith('.githooks/')
  ) {
    return hashComments(text);
  }
  return [];
}

function insideParens(comment: string, index: number): boolean {
  const open = comment.lastIndexOf('(', index);
  if (open === -1) return false;
  const closeBefore = comment.lastIndexOf(')', index);
  const closeAfter = comment.indexOf(')', index);
  return open > closeBefore && closeAfter !== -1;
}

function taskIdsIn(comment: string): Match[] {
  const found: Match[] = [];
  for (const match of comment.matchAll(TASK_CANDIDATE)) {
    const token = match[0];
    const suffix = match[2];
    const index = match.index ?? 0;
    const before = comment.slice(Math.max(0, index - 32), index);
    const after = comment.slice(
      index + token.length,
      index + token.length + 24,
    );
    if (UNIT_WORDS.test(after)) continue;
    if (suffix === undefined && SECTION_WORDS.test(before)) continue;
    if (suffix === 'x') continue;
    if (suffix !== undefined) {
      found.push({ match: token, index });
      continue;
    }
    if (insideParens(comment, index) || REFERENCE_WORDS.test(before)) {
      found.push({ match: token, index });
    }
  }
  return found;
}

function matchesIn(
  comment: string,
  allowedDecisions: ReadonlySet<number>,
): Match[] {
  const found: Match[] = [];
  for (const pattern of NAMED_PATTERNS) {
    for (const match of comment.matchAll(
      new RegExp(
        pattern.source,
        pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`,
      ),
    )) {
      found.push({ match: match[0], index: match.index ?? 0 });
    }
  }
  for (const match of comment.matchAll(DECISION_LABEL)) {
    const number = Number(match[1]);
    if (!allowedDecisions.has(number)) {
      found.push({ match: match[0], index: match.index ?? 0 });
    }
  }
  found.push(...taskIdsIn(comment));
  return found;
}

export function decisionNumbersIn(markdown: string): ReadonlySet<number> {
  const numbers = new Set<number>();
  for (const match of markdown.matchAll(/^(\d+)\.\s+\*\*/gm)) {
    numbers.add(Number(match[1]));
  }
  return numbers;
}

export function isScannedPath(path: string): boolean {
  const normalized = path.replaceAll('\\', '/');
  if (
    normalized.startsWith('docs/') ||
    normalized.startsWith('internal/') ||
    normalized.startsWith('node_modules/') ||
    normalized.startsWith('sample-site/src/content/') ||
    normalized.startsWith('sample-site/public/')
  ) {
    return false;
  }
  if (/\.(?:test|spec)\.[^/]+$/i.test(normalized)) return false;
  const parts = normalized.split('/');
  return !parts.some(
    (part) =>
      part === 'test' ||
      part === 'tests' ||
      part === '__tests__' ||
      part === 'fixtures' ||
      part === 'node_modules',
  );
}

export function findViolations(
  files: readonly TextFile[],
  allowedDecisions: ReadonlySet<number> = new Set<number>(),
): Violation[] {
  const violations: Violation[] = [];
  for (const file of files) {
    if (!isScannedPath(file.path)) continue;
    if (BINARY_EXTENSIONS.test(file.path)) continue;
    for (const comment of commentsOf(file.path, file.text)) {
      for (const match of matchesIn(comment.text, allowedDecisions)) {
        const newlines =
          comment.text.slice(0, match.index).split('\n').length - 1;
        violations.push({
          path: file.path,
          line: comment.line + newlines,
          match: match.match,
        });
      }
    }
  }
  return violations;
}

export function trackedTextFiles(
  root: string,
  list: () => string[] = () =>
    execFileSync('git', ['ls-files', '-z'], {
      cwd: root,
      encoding: 'utf8',
      // Every tracked file is listed, so the output grows with the repository; Node's default limit is 1 MB.
      maxBuffer: 64 * 1024 * 1024,
    })
      .split('\0')
      .filter(Boolean),
  read: (path: string) => string = (path) => readFileSync(path, 'utf8'),
): TextFile[] {
  const files: TextFile[] = [];
  for (const path of list()) {
    if (!isScannedPath(path) || BINARY_EXTENSIONS.test(path)) continue;
    try {
      files.push({ path, text: read(`${root}/${path}`) });
    } catch {
      // A tracked file that is not on disk is not scanned.
    }
  }
  return files;
}

function main(root: string = resolve(import.meta.dirname, '..')): number {
  const decisionsPath = resolve(root, 'docs/decisions.md');
  const allowedDecisions = existsSync(decisionsPath)
    ? decisionNumbersIn(readFileSync(decisionsPath, 'utf8'))
    : new Set<number>();
  const violations = findViolations(trackedTextFiles(root), allowedDecisions);
  for (const violation of violations) {
    console.log(
      `${violation.path}:${violation.line}: forbidden reference: ${violation.match}`,
    );
  }
  if (violations.length > 0) {
    console.log(`${violations.length} forbidden comment reference(s) found.`);
    return 1;
  }
  return 0;
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  process.exitCode = main();
}
