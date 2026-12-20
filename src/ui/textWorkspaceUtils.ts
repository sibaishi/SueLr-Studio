export interface MarkdownHeading {
  id: string;
  level: number;
  text: string;
  line: number;
}

export interface TextStats {
  chars: number;
  lines: number;
  paragraphs: number;
  words: number;
  codeBlocks: number;
  readingMinutes: number;
}

export type StructuredTextKind = 'json' | 'html' | 'svg' | 'markdown' | 'plain';

export type CodeTokenType =
  | 'plain'
  | 'comment'
  | 'string'
  | 'number'
  | 'keyword'
  | 'type'
  | 'function'
  | 'property'
  | 'operator'
  | 'tag'
  | 'attr'
  | 'punctuation'
  | 'diff-add'
  | 'diff-del'
  | 'diff-meta';

export interface CodeToken {
  type: CodeTokenType;
  text: string;
}

export type MarkdownFormatAction =
  | 'h1'
  | 'h2'
  | 'h3'
  | 'bold'
  | 'italic'
  | 'strike'
  | 'inlineCode'
  | 'codeBlock'
  | 'quote'
  | 'ul'
  | 'ol'
  | 'task'
  | 'link'
  | 'table'
  | 'hr';

export interface TextMatchRange {
  start: number;
  end: number;
}

const LANGUAGE_ALIASES: Record<string, string> = {
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'jsx',
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  tsx: 'tsx',
  py: 'python',
  python3: 'python',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  yml: 'yaml',
  md: 'markdown',
  htm: 'html',
  xml: 'html',
  rs: 'rust',
  'c++': 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  cs: 'csharp',
  kt: 'kotlin',
  patch: 'diff',
  json5: 'json',
  jsonc: 'json',
};

const LANGUAGE_LABELS: Record<string, string> = {
  javascript: 'JavaScript',
  jsx: 'JSX',
  typescript: 'TypeScript',
  tsx: 'TSX',
  python: 'Python',
  json: 'JSON',
  html: 'HTML',
  svg: 'SVG',
  css: 'CSS',
  scss: 'SCSS',
  less: 'Less',
  sql: 'SQL',
  bash: 'Shell',
  yaml: 'YAML',
  markdown: 'Markdown',
  csv: 'CSV',
  tsv: 'TSV',
  diff: 'Diff',
  go: 'Go',
  rust: 'Rust',
  java: 'Java',
  c: 'C',
  cpp: 'C++',
  csharp: 'C#',
  swift: 'Swift',
  kotlin: 'Kotlin',
  mermaid: 'Mermaid',
  text: '文本',
  txt: '文本',
};

const LANGUAGE_EXTENSIONS: Record<string, string> = {
  javascript: 'js',
  jsx: 'jsx',
  typescript: 'ts',
  tsx: 'tsx',
  python: 'py',
  json: 'json',
  html: 'html',
  svg: 'svg',
  css: 'css',
  scss: 'scss',
  less: 'less',
  sql: 'sql',
  bash: 'sh',
  yaml: 'yaml',
  markdown: 'md',
  csv: 'csv',
  tsv: 'tsv',
  diff: 'diff',
  go: 'go',
  rust: 'rs',
  java: 'java',
  c: 'c',
  cpp: 'cpp',
  csharp: 'cs',
  swift: 'swift',
  kotlin: 'kt',
  mermaid: 'mmd',
};

export function normalizeCodeLanguage(language?: string): string {
  const raw = String(language || '')
    .trim()
    .toLowerCase()
    .split(/\s+/)[0];
  if (!raw) return '';
  return LANGUAGE_ALIASES[raw] ?? raw;
}

export function getLanguageDisplayName(language?: string): string {
  const normalized = normalizeCodeLanguage(language);
  if (!normalized) return '代码';
  return LANGUAGE_LABELS[normalized] ?? normalized.toUpperCase();
}

export function getCodeFileExtension(language?: string): string {
  const normalized = normalizeCodeLanguage(language);
  return LANGUAGE_EXTENSIONS[normalized] ?? 'txt';
}

export function slugifyHeading(text: string): string {
  const cleaned = text
    .trim()
    .toLowerCase()
    .replace(/[`*_~[\]()#<>!]/g, '')
    .replace(/[^\p{L}\p{N}\s_-]+/gu, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return cleaned || 'section';
}

function stripInlineMarkdownForHeading(raw: string): string {
  return raw
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/(\*|_)(.*?)\1/g, '$2')
    .replace(/~~(.*?)~~/g, '$1')
    .replace(/\s+#+\s*$/, '')
    .trim();
}

export function extractMarkdownHeadings(source: string): MarkdownHeading[] {
  if (!source) return [];
  const lines = source.split(/\r\n|\r|\n/);
  const headings: MarkdownHeading[] = [];
  const seen = new Map<string, number>();
  let fenceChar: '`' | '~' | null = null;
  let fenceLength = 0;

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const fenceMatch = line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      const char = marker[0] as '`' | '~';
      if (!fenceChar) {
        fenceChar = char;
        fenceLength = marker.length;
      } else if (fenceChar === char && marker.length >= fenceLength) {
        fenceChar = null;
        fenceLength = 0;
      }
      continue;
    }
    if (fenceChar) continue;

    const match = line.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*$/);
    if (!match) continue;
    const level = match[1].length;
    const text = stripInlineMarkdownForHeading(match[2]);
    if (!text) continue;
    const base = slugifyHeading(text);
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    const id = count === 1 ? base : `${base}-${count}`;
    headings.push({ id, level, text, line: index + 1 });
  }

  return headings;
}

export function computeTextStats(source: string): TextStats {
  const text = source || '';
  if (!text) {
    return { chars: 0, lines: 0, paragraphs: 0, words: 0, codeBlocks: 0, readingMinutes: 0 };
  }

  const chars = [...text].length;
  const lines = text.split(/\r\n|\r|\n/).length;
  const paragraphs =
    text.split(/\r?\n\s*\r?\n/).filter((part) => part.trim().length > 0).length || (text.trim() ? 1 : 0);

  const cjkMatches = text.match(/[\u3400-\u9fff\uf900-\ufaff]/g);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;
  const nonCjk = text.replace(/[\u3400-\u9fff\uf900-\ufaff]/g, ' ');
  const latinWords = nonCjk.match(/[A-Za-z0-9_]+(?:['’-][A-Za-z0-9_]+)*/g);
  const words = cjkCount + (latinWords ? latinWords.length : 0);

  const codeBlockMatches = text.match(/(?:^|\r?\n)\s{0,3}(?:```|~~~)/g);
  const codeBlocks = codeBlockMatches ? Math.floor(codeBlockMatches.length / 2) : 0;

  // Approximate reading speed: ~320 CJK chars/min or ~220 Latin words/min
  const minutesRaw = cjkCount / 320 + (latinWords ? latinWords.length : 0) / 220;
  const readingMinutes = words > 0 ? Math.max(1, Math.round(minutesRaw)) : 0;

  return { chars, lines, paragraphs, words, codeBlocks, readingMinutes };
}

export function detectStructuredTextKind(source: string): StructuredTextKind {
  const trimmed = (source || '').trim();
  if (!trimmed) return 'plain';

  // Standalone SVG document
  if (/^<svg[\s>][\s\S]*<\/svg>\s*$/i.test(trimmed)) {
    return 'svg';
  }

  // Standalone HTML document
  if (/^(?:<!doctype\s+html>|<html[\s>])[\s\S]*$/i.test(trimmed)) {
    return 'html';
  }

  // Standalone JSON object or array
  if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
    try {
      JSON.parse(trimmed);
      return 'json';
    } catch {
      // Fall through to markdown/plain detection
    }
  }

  // Markdown signals: headings, fenced code, tables, lists, blockquotes, links, emphasis
  const markdownSignals = [
    /(?:^|\n)\s{0,3}#{1,6}\s+\S/,
    /(?:^|\n)\s{0,3}(?:```|~~~)/,
    /(?:^|\n)\s{0,3}(?:[-*+]|\d+\.)\s+\S/,
    /(?:^|\n)\s{0,3}>\s+\S/,
    /(?:^|\n)\|.+\|\s*\n\|[\s:|-]+\|/,
    /\[[^\]]+\]\(https?:\/\/[^)]+\)/,
    /\*\*[^*\n]+\*\*/,
    /`[^`\n]+`/,
  ];
  if (markdownSignals.some((pattern) => pattern.test(trimmed))) {
    return 'markdown';
  }

  return 'plain';
}

export function parseCsvRows(source: string, delimiter: ',' | '\t' = ','): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (inQuotes) {
      if (ch === '"') {
        if (source[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\r') {
      if (source[i + 1] === '\n') i++;
      row.push(cell.trim());
      if (row.some((item) => item !== '')) rows.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell.trim());
      if (row.some((item) => item !== '')) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  row.push(cell.trim());
  if (row.some((item) => item !== '')) rows.push(row);
  return rows;
}

const JS_KEYWORDS = new Set([
  'as',
  'async',
  'await',
  'break',
  'case',
  'catch',
  'class',
  'const',
  'continue',
  'debugger',
  'default',
  'delete',
  'do',
  'else',
  'enum',
  'export',
  'extends',
  'false',
  'finally',
  'for',
  'from',
  'function',
  'if',
  'implements',
  'import',
  'in',
  'instanceof',
  'interface',
  'let',
  'new',
  'null',
  'of',
  'private',
  'protected',
  'public',
  'readonly',
  'return',
  'static',
  'super',
  'switch',
  'this',
  'throw',
  'true',
  'try',
  'type',
  'typeof',
  'undefined',
  'var',
  'void',
  'while',
  'with',
  'yield',
]);

const PY_KEYWORDS = new Set([
  'False',
  'None',
  'True',
  'and',
  'as',
  'assert',
  'async',
  'await',
  'break',
  'class',
  'continue',
  'def',
  'del',
  'elif',
  'else',
  'except',
  'finally',
  'for',
  'from',
  'global',
  'if',
  'import',
  'in',
  'is',
  'lambda',
  'nonlocal',
  'not',
  'or',
  'pass',
  'raise',
  'return',
  'try',
  'while',
  'with',
  'yield',
  'match',
  'case',
]);

const SQL_KEYWORDS = new Set([
  'select',
  'from',
  'where',
  'insert',
  'into',
  'values',
  'update',
  'set',
  'delete',
  'create',
  'table',
  'alter',
  'drop',
  'index',
  'view',
  'join',
  'inner',
  'left',
  'right',
  'outer',
  'full',
  'on',
  'as',
  'and',
  'or',
  'not',
  'in',
  'is',
  'null',
  'like',
  'between',
  'order',
  'by',
  'group',
  'having',
  'limit',
  'offset',
  'distinct',
  'union',
  'all',
  'case',
  'when',
  'then',
  'else',
  'end',
  'primary',
  'key',
  'foreign',
  'references',
  'default',
  'constraint',
  'asc',
  'desc',
  'count',
  'sum',
  'avg',
  'min',
  'max',
  'true',
  'false',
  'with',
  'exists',
]);

const BASH_KEYWORDS = new Set([
  'if',
  'then',
  'else',
  'elif',
  'fi',
  'for',
  'in',
  'do',
  'done',
  'while',
  'until',
  'case',
  'esac',
  'function',
  'return',
  'exit',
  'export',
  'local',
  'readonly',
  'unset',
  'shift',
  'echo',
  'printf',
  'cd',
  'ls',
  'cat',
  'grep',
  'sed',
  'awk',
  'curl',
  'git',
  'npm',
  'npx',
  'node',
  'python',
  'python3',
  'docker',
  'sudo',
  'true',
  'false',
]);

const C_LIKE_KEYWORDS = new Set([
  'auto',
  'bool',
  'break',
  'case',
  'catch',
  'char',
  'class',
  'const',
  'continue',
  'default',
  'defer',
  'do',
  'double',
  'else',
  'enum',
  'extern',
  'false',
  'final',
  'finally',
  'float',
  'fn',
  'for',
  'func',
  'go',
  'goto',
  'if',
  'impl',
  'import',
  'in',
  'inline',
  'int',
  'interface',
  'let',
  'long',
  'loop',
  'map',
  'match',
  'mod',
  'mut',
  'namespace',
  'new',
  'nil',
  'null',
  'override',
  'package',
  'private',
  'protected',
  'pub',
  'public',
  'range',
  'ref',
  'return',
  'self',
  'short',
  'signed',
  'sizeof',
  'static',
  'struct',
  'super',
  'switch',
  'template',
  'this',
  'throw',
  'trait',
  'true',
  'try',
  'type',
  'typedef',
  'typename',
  'unsigned',
  'use',
  'using',
  'val',
  'var',
  'virtual',
  'void',
  'volatile',
  'where',
  'while',
]);

const JSON_LITERALS = new Set(['true', 'false', 'null']);

function tokenizeDiff(source: string): CodeToken[] {
  const tokens: CodeToken[] = [];
  const lines = source.split(/(\r?\n)/);
  for (const segment of lines) {
    if (segment === '\n' || segment === '\r\n') {
      tokens.push({ type: 'plain', text: segment });
      continue;
    }
    if (!segment) continue;
    if (
      segment.startsWith('+++') ||
      segment.startsWith('---') ||
      segment.startsWith('@@') ||
      segment.startsWith('diff ')
    ) {
      tokens.push({ type: 'diff-meta', text: segment });
    } else if (segment.startsWith('+')) {
      tokens.push({ type: 'diff-add', text: segment });
    } else if (segment.startsWith('-')) {
      tokens.push({ type: 'diff-del', text: segment });
    } else {
      tokens.push({ type: 'plain', text: segment });
    }
  }
  return tokens;
}

function tokenizeMarkup(source: string): CodeToken[] {
  const tokens: CodeToken[] = [];
  const regex =
    /(<!--[\s\S]*?-->)|(<!DOCTYPE[^>]*>)|(<\/?[A-Za-z][\w:-]*)|(\/?>)|([A-Za-z_:][\w:.-]*)(?=\s*=)|("[^"]*"|'[^']*')/gi;
  let lastIndex = 0;

  for (const match of source.matchAll(regex)) {
    const index = match.index ?? 0;
    if (index > lastIndex) {
      tokens.push({ type: 'plain', text: source.slice(lastIndex, index) });
    }
    const [full, comment, doctype, tagOpen, tagClose, attrName, attrVal] = match;
    if (comment) tokens.push({ type: 'comment', text: full });
    else if (doctype) tokens.push({ type: 'keyword', text: full });
    else if (tagOpen) tokens.push({ type: 'tag', text: full });
    else if (tagClose) tokens.push({ type: 'punctuation', text: full });
    else if (attrName) tokens.push({ type: 'attr', text: full });
    else if (attrVal) tokens.push({ type: 'string', text: full });
    else tokens.push({ type: 'plain', text: full });
    lastIndex = index + full.length;
  }

  if (lastIndex < source.length) {
    tokens.push({ type: 'plain', text: source.slice(lastIndex) });
  }
  return tokens;
}

function tokenizeCss(source: string): CodeToken[] {
  const tokens: CodeToken[] = [];
  const regex =
    /(\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(@[a-zA-Z-]+)|(--[a-zA-Z0-9-]+)|([a-zA-Z-]+)(?=\s*:)|(#[0-9a-fA-F]{3,8}\b|\b\d+(?:\.\d+)?(?:px|rem|em|vh|vw|%|ms|s|deg|fr)?\b)|([{}();:,])/g;
  let lastIndex = 0;

  for (const match of source.matchAll(regex)) {
    const index = match.index ?? 0;
    if (index > lastIndex) {
      tokens.push({ type: 'plain', text: source.slice(lastIndex, index) });
    }
    const [full, comment, str, atRule, cssVar, prop, num, punct] = match;
    if (comment) tokens.push({ type: 'comment', text: full });
    else if (str) tokens.push({ type: 'string', text: full });
    else if (atRule) tokens.push({ type: 'keyword', text: full });
    else if (cssVar) tokens.push({ type: 'attr', text: full });
    else if (prop) tokens.push({ type: 'property', text: full });
    else if (num) tokens.push({ type: 'number', text: full });
    else if (punct) tokens.push({ type: 'punctuation', text: full });
    else tokens.push({ type: 'plain', text: full });
    lastIndex = index + full.length;
  }

  if (lastIndex < source.length) {
    tokens.push({ type: 'plain', text: source.slice(lastIndex) });
  }
  return tokens;
}

function tokenizeJson(source: string): CodeToken[] {
  const tokens: CodeToken[] = [];
  const regex =
    /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\])*")(\s*:)?|(-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b)|\b(true|false|null)\b|([{}[\],:])/g;
  let lastIndex = 0;

  for (const match of source.matchAll(regex)) {
    const index = match.index ?? 0;
    if (index > lastIndex) {
      tokens.push({ type: 'plain', text: source.slice(lastIndex, index) });
    }
    const [full, comment, str, colon, num, literal, punct] = match;
    if (comment) {
      tokens.push({ type: 'comment', text: full });
    } else if (str) {
      tokens.push({ type: colon ? 'property' : 'string', text: str });
      if (colon) tokens.push({ type: 'punctuation', text: colon });
    } else if (num) {
      tokens.push({ type: 'number', text: full });
    } else if (literal && JSON_LITERALS.has(literal)) {
      tokens.push({ type: 'keyword', text: full });
    } else if (punct) {
      tokens.push({ type: 'punctuation', text: full });
    } else {
      tokens.push({ type: 'plain', text: full });
    }
    lastIndex = index + full.length;
  }

  if (lastIndex < source.length) {
    tokens.push({ type: 'plain', text: source.slice(lastIndex) });
  }
  return tokens;
}

function tokenizeYaml(source: string): CodeToken[] {
  const tokens: CodeToken[] = [];
  const regex =
    /(#[^\n]*)|^(\s*[\w.-]+)(?=\s*:)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|\b(true|false|null|yes|no)\b|(-?\b\d+(?:\.\d+)?\b)/gm;
  let lastIndex = 0;

  for (const match of source.matchAll(regex)) {
    const index = match.index ?? 0;
    if (index > lastIndex) {
      tokens.push({ type: 'plain', text: source.slice(lastIndex, index) });
    }
    const [full, comment, key, str, bool, num] = match;
    if (comment) tokens.push({ type: 'comment', text: full });
    else if (key) tokens.push({ type: 'property', text: full });
    else if (str) tokens.push({ type: 'string', text: full });
    else if (bool) tokens.push({ type: 'keyword', text: full });
    else if (num) tokens.push({ type: 'number', text: full });
    else tokens.push({ type: 'plain', text: full });
    lastIndex = index + full.length;
  }

  if (lastIndex < source.length) {
    tokens.push({ type: 'plain', text: source.slice(lastIndex) });
  }
  return tokens;
}

export function tokenizeCode(source: string, language?: string): CodeToken[] {
  if (!source) return [];
  const lang = normalizeCodeLanguage(language);

  if (lang === 'diff') return tokenizeDiff(source);
  if (lang === 'html' || lang === 'svg') return tokenizeMarkup(source);
  if (lang === 'css' || lang === 'scss' || lang === 'less') return tokenizeCss(source);
  if (lang === 'json') return tokenizeJson(source);
  if (lang === 'yaml') return tokenizeYaml(source);

  const isPython = lang === 'python';
  const isSql = lang === 'sql';
  const isBash = lang === 'bash';
  const isJsLike = lang === 'javascript' || lang === 'jsx' || lang === 'typescript' || lang === 'tsx' || lang === '';
  const keywords = isPython
    ? PY_KEYWORDS
    : isSql
      ? SQL_KEYWORDS
      : isBash
        ? BASH_KEYWORDS
        : isJsLike
          ? JS_KEYWORDS
          : C_LIKE_KEYWORDS;

  const commentPattern =
    isPython || isBash
      ? '#[^\\n]*'
      : isSql
        ? '--[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/'
        : '\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/';
  const tokenRegex = new RegExp(
    `(${commentPattern})|(\`(?:\\\\.|[^\`\\\\])*\`|"(?:\\\\.|[^"\\\\])*"|'(?:\\\\.|[^'\\\\])*')|(\\b0x[0-9a-fA-F]+\\b|\\b\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?\\b)|(@[A-Za-z_]\\w*|\\$\\{?[A-Za-z_]\\w*\\}?)|(\\b[A-Za-z_]\\w*\\b)(?=\\s*\\()|(\\b[A-Za-z_]\\w*\\b)|([{}()[\\].,;:])|([=+\\-*/<>!&|^~?:]+)`,
    'g',
  );

  const tokens: CodeToken[] = [];
  let lastIndex = 0;

  for (const match of source.matchAll(tokenRegex)) {
    const index = match.index ?? 0;
    if (index > lastIndex) {
      tokens.push({ type: 'plain', text: source.slice(lastIndex, index) });
    }
    const [full, comment, str, num, special, fnCall, ident, punct, op] = match;
    if (comment) {
      tokens.push({ type: 'comment', text: full });
    } else if (str) {
      tokens.push({ type: 'string', text: full });
    } else if (num) {
      tokens.push({ type: 'number', text: full });
    } else if (special) {
      tokens.push({ type: 'attr', text: full });
    } else if (fnCall) {
      const lookup = isSql ? fnCall.toLowerCase() : fnCall;
      tokens.push({ type: keywords.has(lookup) ? 'keyword' : 'function', text: full });
    } else if (ident) {
      const lookup = isSql ? ident.toLowerCase() : ident;
      if (keywords.has(lookup)) {
        tokens.push({ type: 'keyword', text: full });
      } else if (/^[A-Z][A-Za-z0-9_]*$/.test(ident) && ident.length > 1) {
        tokens.push({ type: 'type', text: full });
      } else {
        tokens.push({ type: 'plain', text: full });
      }
    } else if (punct) {
      tokens.push({ type: 'punctuation', text: full });
    } else if (op) {
      tokens.push({ type: 'operator', text: full });
    } else {
      tokens.push({ type: 'plain', text: full });
    }
    lastIndex = index + full.length;
  }

  if (lastIndex < source.length) {
    tokens.push({ type: 'plain', text: source.slice(lastIndex) });
  }
  return tokens;
}

const PREVIEW_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; font-src data:;";

export function buildSafePreviewDocument(
  source: string,
  kind: 'html' | 'svg',
  theme: 'dark' | 'light' = 'dark',
): string {
  const cspTag = `<meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}">`;
  const baseBg = theme === 'light' ? '#ffffff' : '#18181b';
  const baseFg = theme === 'light' ? '#18181b' : '#f4f4f5';

  if (kind === 'svg') {
    const checkerA = theme === 'light' ? 'rgba(15, 23, 42, 0.05)' : 'rgba(255, 255, 255, 0.06)';
    return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
${cspTag}
<style>
  html, body {
    margin: 0;
    padding: 16px;
    min-height: 100%;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    justify-content: center;
    background-color: ${baseBg};
    background-image:
      linear-gradient(45deg, ${checkerA} 25%, transparent 25%),
      linear-gradient(-45deg, ${checkerA} 25%, transparent 25%),
      linear-gradient(45deg, transparent 75%, ${checkerA} 75%),
      linear-gradient(-45deg, transparent 75%, ${checkerA} 75%);
    background-size: 16px 16px;
    background-position: 0 0, 0 8px, 8px -8px, -8px 0;
  }
  svg {
    max-width: 100%;
    max-height: 420px;
    height: auto;
  }
</style>
</head>
<body>${source}</body>
</html>`;
  }

  const hasHtmlShell = /<html[\s>]|<!doctype\s+html>/i.test(source);
  if (hasHtmlShell) {
    if (/<head[\s>]/i.test(source)) {
      return source.replace(/<head([^>]*)>/i, `<head$1><meta charset="utf-8">${cspTag}`);
    }
    return source.replace(/<html([^>]*)>/i, `<html$1><head><meta charset="utf-8">${cspTag}</head>`);
  }

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
${cspTag}
<style>
  :root { color-scheme: ${theme}; }
  body {
    margin: 0;
    padding: 16px;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    font-size: 14px;
    line-height: 1.6;
    color: ${baseFg};
    background: ${baseBg};
  }
</style>
</head>
<body>${source}</body>
</html>`;
}

export function applyMarkdownFormat(
  value: string,
  selectionStart: number,
  selectionEnd: number,
  action: MarkdownFormatAction,
): { nextValue: string; nextSelectionStart: number; nextSelectionEnd: number } {
  const start = Math.max(0, Math.min(selectionStart, value.length));
  const end = Math.max(start, Math.min(selectionEnd, value.length));
  const selected = value.slice(start, end);
  const before = value.slice(0, start);
  const after = value.slice(end);

  const wrapInline = (prefix: string, suffix: string, placeholder: string) => {
    if (selected.startsWith(prefix) && selected.endsWith(suffix) && selected.length >= prefix.length + suffix.length) {
      const unwrapped = selected.slice(prefix.length, selected.length - suffix.length);
      return {
        nextValue: `${before}${unwrapped}${after}`,
        nextSelectionStart: start,
        nextSelectionEnd: start + unwrapped.length,
      };
    }
    const content = selected || placeholder;
    const inserted = `${prefix}${content}${suffix}`;
    return {
      nextValue: `${before}${inserted}${after}`,
      nextSelectionStart: start + prefix.length,
      nextSelectionEnd: start + prefix.length + content.length,
    };
  };

  const prefixLines = (prefixFactory: (lineIndex: number) => string, placeholder: string) => {
    const lineStart = value.lastIndexOf('\n', start - 1) + 1;
    const lineEndRaw = value.indexOf('\n', end);
    const lineEnd = lineEndRaw === -1 ? value.length : lineEndRaw;
    const targetBlock = value.slice(lineStart, lineEnd);
    const lines = targetBlock ? targetBlock.split('\n') : [placeholder];
    const formatted = lines.map((line, idx) => `${prefixFactory(idx)}${line}`).join('\n');
    return {
      nextValue: `${value.slice(0, lineStart)}${formatted}${value.slice(lineEnd)}`,
      nextSelectionStart: lineStart,
      nextSelectionEnd: lineStart + formatted.length,
    };
  };

  switch (action) {
    case 'h1':
      return prefixLines(() => '# ', '一级标题');
    case 'h2':
      return prefixLines(() => '## ', '二级标题');
    case 'h3':
      return prefixLines(() => '### ', '三级标题');
    case 'bold':
      return wrapInline('**', '**', '加粗文本');
    case 'italic':
      return wrapInline('*', '*', '斜体文本');
    case 'strike':
      return wrapInline('~~', '~~', '删除线文本');
    case 'inlineCode':
      return wrapInline('`', '`', 'code');
    case 'quote':
      return prefixLines(() => '> ', '引用内容');
    case 'ul':
      return prefixLines(() => '- ', '列表项');
    case 'ol':
      return prefixLines((idx) => `${idx + 1}. `, '列表项');
    case 'task':
      return prefixLines(() => '- [ ] ', '待办事项');
    case 'codeBlock': {
      const needsLeadingNewline = before.length > 0 && !before.endsWith('\n');
      const needsTrailingNewline = after.length > 0 && !after.startsWith('\n');
      const lead = needsLeadingNewline ? '\n' : '';
      const trail = needsTrailingNewline ? '\n' : '';
      const body = selected || '// 在此输入代码';
      const opening = `${lead}\`\`\`ts\n`;
      const inserted = `${opening}${body}\n\`\`\`${trail}`;
      return {
        nextValue: `${before}${inserted}${after}`,
        nextSelectionStart: start + opening.length,
        nextSelectionEnd: start + opening.length + body.length,
      };
    }
    case 'link': {
      const label = selected || '链接文本';
      const url = 'https://';
      const inserted = `[${label}](${url})`;
      const urlStart = start + label.length + 3;
      return {
        nextValue: `${before}${inserted}${after}`,
        nextSelectionStart: urlStart,
        nextSelectionEnd: urlStart + url.length,
      };
    }
    case 'table': {
      const needsLeadingNewline = before.length > 0 && !before.endsWith('\n');
      const lead = needsLeadingNewline ? '\n\n' : '';
      const snippet = '| 列 1 | 列 2 | 列 3 |\n| --- | --- | --- |\n| 内容 | 内容 | 内容 |\n';
      const inserted = `${lead}${snippet}`;
      return {
        nextValue: `${before}${inserted}${after}`,
        nextSelectionStart: start + lead.length + 2,
        nextSelectionEnd: start + lead.length + 5,
      };
    }
    case 'hr': {
      const needsLeadingNewline = before.length > 0 && !before.endsWith('\n');
      const lead = needsLeadingNewline ? '\n\n' : '';
      const inserted = `${lead}---\n\n`;
      const cursor = start + inserted.length;
      return {
        nextValue: `${before}${inserted}${after}`,
        nextSelectionStart: cursor,
        nextSelectionEnd: cursor,
      };
    }
  }
}

export function findTextMatches(source: string, query: string): TextMatchRange[] {
  const needle = query.trim().toLowerCase();
  if (!source || !needle) return [];
  const haystack = source.toLowerCase();
  const matches: TextMatchRange[] = [];
  let cursor = 0;

  while (cursor <= haystack.length - needle.length) {
    const found = haystack.indexOf(needle, cursor);
    if (found === -1) break;
    matches.push({ start: found, end: found + needle.length });
    cursor = found + Math.max(1, needle.length);
  }

  return matches;
}

export function sanitizeFilename(raw: string, fallback = '文档'): string {
  const cleaned = (raw || '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 80);
  return cleaned || fallback;
}

export function downloadTextFile(content: string, filename: string, mimeType = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
