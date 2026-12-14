// Finds forbidden internal references in source comments.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { extname, resolve } from 'node:path';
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

const CODE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs']);
const JSON_EXTENSIONS = new Set(['.json', '.jsonc']);
const HASH_EXTENSIONS = new Set(['.yml', '.yaml', '.toml', '.sh', '.env']);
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
  /\b(?:D|R|U|A)\d{1,2}\b/,
  /\bF(?!2\b)\d{1,2}\b/,
];

const TASK_CANDIDATE =
  /(?<![\w./-])([0-3]\.\d{1,2})([a-z])?(?:-[0-9A-Za-z]+)?(?![\w]|\.\d|:(?=\d))/g;
const REFERENCE_WORDS =
  /\b(?:WORKPLAN|tasks?|steps?|design|phase|items?|review|gaps?|open from|moved to|spike decision)\s*$/i;
const UNIT_WORDS = /^\s*(?:MiB|GiB|KiB|MB|GB|KB|ms|px|s|m|%|bytes?)\b/i;
const SECTION_WORDS = /\b(?:section|RFC|HTTP|version|v)\s*$/i;

function lineOf(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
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

function blockComments(text: string): CommentRange[] {
  const comments: CommentRange[] = [];
  const re = /\/\*[\s\S]*?\*\//g;
  for (const match of text.matchAll(re)) {
    const start = match.index ?? 0;
    comments.push({
      start,
      end: start + match[0].length,
      line: lineOf(text, start),
      text: match[0],
    });
  }
  return comments;
}

function hashComments(text: string): CommentRange[] {
  const comments: CommentRange[] = [];
  let offset = 0;
  for (const lineText of text.split('\n')) {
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
      if (ch === '"' || ch === "'") {
        quote = ch;
        continue;
      }
      if (ch === '#' && (j === 0 || /\s/.test(lineText[j - 1] ?? ''))) {
        const start = offset + j;
        comments.push({
          start,
          end: offset + lineText.length,
          line: lineOf(text, start),
          text: lineText.slice(j),
        });
        break;
      }
    }
    offset += lineText.length + 1;
  }
  return comments;
}

function astroComments(text: string): CommentRange[] {
  const comments: CommentRange[] = [];
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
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
  }
  for (const comment of blockComments(text)) {
    if (frontmatter !== null && comment.start < frontmatter[0].length) continue;
    comments.push(comment);
  }
  for (const match of text.matchAll(/<!--[\s\S]*?-->/g)) {
    const start = match.index ?? 0;
    comments.push({
      start,
      end: start + match[0].length,
      line: lineOf(text, start),
      text: match[0],
    });
  }
  return comments.sort((a, b) => a.start - b.start);
}

function commentsOf(path: string, text: string): CommentRange[] {
  const ext = extname(path);
  if (CODE_EXTENSIONS.has(ext)) return astComments(path, text);
  if (JSON_EXTENSIONS.has(ext)) return scannerComments(text);
  if (ext === '.astro') return astroComments(text);
  if (ext === '.css') return blockComments(text);
  if (
    HASH_EXTENSIONS.has(ext) ||
    HASH_FILES.has(path) ||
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

function taskIdsIn(comment: string): string[] {
  const found: string[] = [];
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
    if (SECTION_WORDS.test(before)) continue;
    if (suffix === 'x' && /^\s/.test(after)) continue;
    if (suffix !== undefined) {
      found.push(token);
      continue;
    }
    if (insideParens(comment, index) || REFERENCE_WORDS.test(before)) {
      found.push(token);
    }
  }
  return found;
}

function matchesIn(comment: string): string[] {
  const found: string[] = [];
  for (const pattern of NAMED_PATTERNS) {
    for (const match of comment.matchAll(
      new RegExp(
        pattern.source,
        pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`,
      ),
    )) {
      found.push(match[0]);
    }
  }
  found.push(...taskIdsIn(comment));
  return found;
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

export function findViolations(files: readonly TextFile[]): Violation[] {
  const violations: Violation[] = [];
  for (const file of files) {
    if (!isScannedPath(file.path)) continue;
    if (BINARY_EXTENSIONS.test(file.path)) continue;
    for (const comment of commentsOf(file.path, file.text)) {
      const seen = new Set<string>();
      for (const match of matchesIn(comment.text)) {
        if (seen.has(match)) continue;
        seen.add(match);
        violations.push({ path: file.path, line: comment.line, match });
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
  const violations = findViolations(trackedTextFiles(root));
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
