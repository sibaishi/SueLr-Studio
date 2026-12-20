import { describe, expect, it } from 'vitest';
import {
  applyMarkdownFormat,
  buildSafePreviewDocument,
  computeTextStats,
  detectStructuredTextKind,
  extractMarkdownHeadings,
  findTextMatches,
  getCodeFileExtension,
  getLanguageDisplayName,
  parseCsvRows,
  tokenizeCode,
} from '@/ui/textWorkspaceUtils';

describe('textWorkspaceUtils', () => {
  it('extracts markdown headings while ignoring fenced code blocks and disambiguating duplicates', () => {
    const md = [
      '# 概览',
      '普通正文',
      '```md',
      '# 代码块中的标题不应提取',
      '```',
      '## 架构设计',
      '### 架构设计',
      '~~~\n## 波浪围栏内标题\n~~~',
      '## [接口说明](https://example.com) **v2**',
    ].join('\n');

    const headings = extractMarkdownHeadings(md);
    expect(headings).toEqual([
      { id: '概览', level: 1, text: '概览', line: 1 },
      { id: '架构设计', level: 2, text: '架构设计', line: 6 },
      { id: '架构设计-2', level: 3, text: '架构设计', line: 7 },
      { id: '接口说明-v2', level: 2, text: '接口说明 v2', line: 11 },
    ]);
  });

  it('computes accurate statistics for mixed Chinese and English markdown documents', () => {
    const sample = ['# 标题', '', '这是一段中文和 English words 混合内容。', '', '```ts', 'const a = 1;', '```'].join(
      '\n',
    );
    const stats = computeTextStats(sample);
    expect(stats.lines).toBe(7);
    expect(stats.paragraphs).toBe(3);
    expect(stats.codeBlocks).toBe(1);
    expect(stats.words).toBeGreaterThan(10);
    expect(stats.readingMinutes).toBe(1);
  });

  it('detects standalone json, html, svg, markdown, and plain text accurately', () => {
    expect(detectStructuredTextKind('{"shots": [1, 2, 3]}')).toBe('json');
    expect(detectStructuredTextKind('<!DOCTYPE html><html><body>hi</body></html>')).toBe('html');
    expect(detectStructuredTextKind('<svg viewBox="0 0 10 10"><circle r="4"/></svg>')).toBe('svg');
    expect(detectStructuredTextKind('# 标题\n\n- 列表项')).toBe('markdown');
    expect(detectStructuredTextKind('纯文本一行内容')).toBe('plain');
  });

  it('parses CSV and TSV with quoted commas and escaped quotes', () => {
    const csv = '名称,描述,分数\n"镜头 1","远景, 日落 ""黄金时刻""",9.5\n镜头 2,特写,8.8';
    expect(parseCsvRows(csv, ',')).toEqual([
      ['名称', '描述', '分数'],
      ['镜头 1', '远景, 日落 "黄金时刻"', '9.5'],
      ['镜头 2', '特写', '8.8'],
    ]);

    const tsv = 'A\tB\n1\t2';
    expect(parseCsvRows(tsv, '\t')).toEqual([
      ['A', 'B'],
      ['1', '2'],
    ]);
  });

  it('tokenizes code snippets across languages without losing characters', () => {
    const samples: Array<[string, string]> = [
      ['const sum = (a: number) => a + 1; // add', 'ts'],
      ['{"name": "SueLr", "count": 42, "ok": true}', 'json'],
      ['<div class="hero">Hello</div>', 'html'],
      ['.card { color: #ff9900; padding: 12px; }', 'css'],
      ['SELECT id, count(*) FROM nodes WHERE active = true;', 'sql'],
      ['@@ -1,2 +1,2 @@\n-old line\n+new line', 'diff'],
    ];

    for (const [code, lang] of samples) {
      const tokens = tokenizeCode(code, lang);
      expect(tokens.map((t) => t.text).join('')).toBe(code);
      expect(tokens.some((t) => t.type !== 'plain')).toBe(true);
    }

    expect(getLanguageDisplayName('tsx')).toBe('TSX');
    expect(getCodeFileExtension('python')).toBe('py');
  });

  it('wraps HTML and SVG previews with a strict CSP meta tag', () => {
    const htmlDoc = buildSafePreviewDocument('<h1>Hello</h1>', 'html', 'dark');
    expect(htmlDoc).toContain('Content-Security-Policy');
    expect(htmlDoc).toContain("default-src 'none'");
    expect(htmlDoc).toContain('<h1>Hello</h1>');

    const svgDoc = buildSafePreviewDocument('<svg><rect width="10" height="10"/></svg>', 'svg', 'light');
    expect(svgDoc).toContain('Content-Security-Policy');
    expect(svgDoc).toContain('<svg><rect width="10" height="10"/></svg>');
  });

  it('applies markdown formatting toolbar edits and preserves toggle behavior', () => {
    const bolded = applyMarkdownFormat('hello world', 6, 11, 'bold');
    expect(bolded.nextValue).toBe('hello **world**');
    expect(bolded.nextValue.slice(bolded.nextSelectionStart, bolded.nextSelectionEnd)).toBe('world');

    const unbolded = applyMarkdownFormat('hello **world**', 6, 15, 'bold');
    expect(unbolded.nextValue).toBe('hello world');

    const heading = applyMarkdownFormat('第二行标题', 0, 5, 'h2');
    expect(heading.nextValue).toBe('## 第二行标题');

    const table = applyMarkdownFormat('内容', 2, 2, 'table');
    expect(table.nextValue).toContain('| 列 1 | 列 2 | 列 3 |');
  });

  it('finds case-insensitive search matches', () => {
    const matches = findTextMatches('Markdown 与 markdown 代码段', 'markdown');
    expect(matches).toEqual([
      { start: 0, end: 8 },
      { start: 11, end: 19 },
    ]);
  });
});
