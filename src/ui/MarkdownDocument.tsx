import {
  ArrowSquareOut,
  CaretDown,
  CaretRight,
  Check,
  Code,
  Copy,
  DownloadSimple,
  Eye,
  Info,
  Lightbulb,
  ListNumbers,
  Rows,
  Table as TableIcon,
  TextAlignLeft,
  TreeStructure,
  Warning,
  WarningOctagon,
} from '@phosphor-icons/react';
import { Children, isValidElement, memo, type ReactNode, useCallback, useMemo, useRef, useState } from 'react';
import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { toSafeHref } from '@/shared/runtime';
import {
  buildSafePreviewDocument,
  detectStructuredTextKind,
  downloadTextFile,
  getCodeFileExtension,
  getLanguageDisplayName,
  normalizeCodeLanguage,
  parseCsvRows,
  slugifyHeading,
  tokenizeCode,
} from './textWorkspaceUtils';

type PreviewCapability = 'html' | 'svg' | 'markdown' | 'json' | 'csv' | 'tsv' | null;

function getPreviewCapability(language?: string, source = ''): PreviewCapability {
  const lang = normalizeCodeLanguage(language);
  if (lang === 'html') return 'html';
  if (lang === 'svg') return 'svg';
  if (lang === 'markdown') return 'markdown';
  if (lang === 'json') return 'json';
  if (lang === 'csv') return 'csv';
  if (lang === 'tsv') return 'tsv';
  if (!lang) {
    const trimmed = source.trim();
    if (/^<svg[\s>][\s\S]*<\/svg>$/i.test(trimmed)) return 'svg';
  }
  return null;
}

function getPreviewButtonMeta(capability: PreviewCapability): { label: string; icon: ReactNode } {
  switch (capability) {
    case 'json':
      return { label: '树形', icon: <TreeStructure size={12} aria-hidden="true" /> };
    case 'csv':
    case 'tsv':
      return { label: '表格', icon: <TableIcon size={12} aria-hidden="true" /> };
    default:
      return { label: '预览', icon: <Eye size={12} aria-hidden="true" /> };
  }
}

function extractNodeText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractNodeText).join('');
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return extractNodeText(node.props.children);
  }
  return '';
}

function detectDocumentTheme(): 'dark' | 'light' {
  if (typeof document === 'undefined') return 'dark';
  const rootTheme =
    document.documentElement.getAttribute('data-theme') ||
    document.body.getAttribute('data-theme') ||
    document.querySelector('[data-theme]')?.getAttribute('data-theme');
  return rootTheme === 'light' ? 'light' : 'dark';
}

function SyntaxHighlightedCode({
  source,
  language,
  showLineNumbers,
  wrap,
}: {
  source: string;
  language?: string;
  showLineNumbers: boolean;
  wrap: boolean;
}) {
  const lines = useMemo(() => {
    const rawLines = source.split(/\r\n|\r|\n/);
    return rawLines.map((line) => tokenizeCode(line, language));
  }, [source, language]);

  return (
    <pre
      className={['ui-md__code', wrap ? 'ui-md__code--wrap' : '', showLineNumbers ? 'ui-md__code--numbered' : '']
        .filter(Boolean)
        .join(' ')}
    >
      <code>
        {lines.map((lineTokens, lineIndex) => (
          <span key={lineIndex} className="ui-md__code-line">
            {showLineNumbers && (
              <span className="ui-md__line-number" aria-hidden="true">
                {lineIndex + 1}
              </span>
            )}
            <span className="ui-md__code-line-content">
              {lineTokens.length > 0
                ? lineTokens.map((token, tokenIndex) =>
                    token.type === 'plain' ? (
                      token.text
                    ) : (
                      <span key={tokenIndex} className={`ui-md__tok ui-md__tok--${token.type}`}>
                        {token.text}
                      </span>
                    ),
                  )
                : '\u200B'}
            </span>
          </span>
        ))}
      </code>
    </pre>
  );
}

function JsonTreeNode({ name, value, depth }: { name?: string; value: unknown; depth: number }) {
  const [expanded, setExpanded] = useState(depth < 2);
  const isArray = Array.isArray(value);
  const isObject = value !== null && typeof value === 'object';

  if (!isObject) {
    let valueClass = 'ui-md__tok--plain';
    let display = String(value);
    if (typeof value === 'string') {
      valueClass = 'ui-md__tok--string';
      display = JSON.stringify(value);
    } else if (typeof value === 'number') {
      valueClass = 'ui-md__tok--number';
    } else if (typeof value === 'boolean' || value === null) {
      valueClass = 'ui-md__tok--keyword';
      display = value === null ? 'null' : String(value);
    }
    return (
      <div className="ui-md__json-leaf">
        {name !== undefined && (
          <>
            <span className="ui-md__tok--property">"{name}"</span>
            <span className="ui-md__tok--punctuation">: </span>
          </>
        )}
        <span className={valueClass}>{display}</span>
      </div>
    );
  }

  const entries = isArray
    ? (value as unknown[]).map((item, idx) => [String(idx), item] as const)
    : Object.entries(value as Record<string, unknown>);
  const openBracket = isArray ? '[' : '{';
  const closeBracket = isArray ? ']' : '}';

  if (entries.length === 0) {
    return (
      <div className="ui-md__json-leaf">
        {name !== undefined && (
          <>
            <span className="ui-md__tok--property">"{name}"</span>
            <span className="ui-md__tok--punctuation">: </span>
          </>
        )}
        <span className="ui-md__tok--punctuation">
          {openBracket}
          {closeBracket}
        </span>
      </div>
    );
  }

  return (
    <div className="ui-md__json-branch">
      <button
        type="button"
        className="ui-md__json-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
      >
        {expanded ? <CaretDown size={11} aria-hidden="true" /> : <CaretRight size={11} aria-hidden="true" />}
        {name !== undefined && (
          <>
            <span className="ui-md__tok--property">"{name}"</span>
            <span className="ui-md__tok--punctuation">: </span>
          </>
        )}
        <span className="ui-md__tok--punctuation">{openBracket}</span>
        {!expanded && (
          <span className="ui-md__json-summary">
            {isArray ? `${entries.length} 项` : `${entries.length} 个键`}
            {closeBracket}
          </span>
        )}
      </button>
      {expanded && (
        <>
          <div className="ui-md__json-children">
            {entries.map(([key, child]) => (
              <JsonTreeNode key={key} name={isArray ? undefined : key} value={child} depth={depth + 1} />
            ))}
          </div>
          <div className="ui-md__json-close">
            <span className="ui-md__tok--punctuation">{closeBracket}</span>
          </div>
        </>
      )}
    </div>
  );
}

function JsonPreview({ source }: { source: string }) {
  const parsed = useMemo(() => {
    try {
      return { ok: true as const, data: JSON.parse(source) as unknown };
    } catch (error) {
      return { ok: false as const, message: error instanceof Error ? error.message : 'JSON 解析失败' };
    }
  }, [source]);

  if (!parsed.ok) {
    return (
      <div className="ui-md__preview-notice" role="status">
        <span>JSON 格式无法解析：{parsed.message}</span>
      </div>
    );
  }

  return (
    <div className="ui-md__json-tree">
      <JsonTreeNode value={parsed.data} depth={0} />
    </div>
  );
}

function CsvTablePreview({ source, delimiter }: { source: string; delimiter: ',' | '\t' }) {
  const rows = useMemo(() => parseCsvRows(source, delimiter), [source, delimiter]);
  if (rows.length === 0) {
    return <div className="ui-md__preview-notice">暂无可预览的数据行</div>;
  }

  const [header, ...body] = rows;
  const colCount = Math.max(...rows.map((row) => row.length));

  return (
    <div className="ui-md__table-wrap ui-md__table-wrap--embedded">
      <table>
        <thead>
          <tr>
            {Array.from({ length: colCount }, (_, colIdx) => (
              <th key={colIdx}>{header[colIdx] ?? ''}</th>
            ))}
          </tr>
        </thead>
        {body.length > 0 && (
          <tbody>
            {body.map((row, rowIdx) => (
              <tr key={rowIdx}>
                {Array.from({ length: colCount }, (_, colIdx) => (
                  <td key={colIdx}>{row[colIdx] ?? ''}</td>
                ))}
              </tr>
            ))}
          </tbody>
        )}
      </table>
    </div>
  );
}

function CodeBlockCard({
  source,
  language,
  defaultPreview = false,
}: {
  source: string;
  language?: string;
  defaultPreview?: boolean;
}) {
  const capability = useMemo(() => getPreviewCapability(language, source), [language, source]);
  const isMarkdown = capability === 'markdown';
  const [viewMode, setViewMode] = useState<'code' | 'preview'>(
    defaultPreview && capability ? 'preview' : isMarkdown ? 'preview' : 'code',
  );
  const [showLineNumbers, setShowLineNumbers] = useState(() => source.split(/\r\n|\r|\n/).length >= 4);
  const [wrap, setWrap] = useState(true);
  const [expandedFrame, setExpandedFrame] = useState(false);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');

  const lineCount = useMemo(() => (source ? source.split(/\r\n|\r|\n/).length : 0), [source]);
  const displayLang = getLanguageDisplayName(language || (capability ?? undefined));
  const previewMeta = getPreviewButtonMeta(capability);

  const handleCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(source);
      setCopyState('copied');
    } catch {
      setCopyState('failed');
    }
    window.setTimeout(() => setCopyState('idle'), 1600);
  }, [source]);

  const handleDownload = useCallback(() => {
    const ext = getCodeFileExtension(language || (capability ?? undefined));
    const mime =
      ext === 'md'
        ? 'text/markdown;charset=utf-8'
        : ext === 'json'
          ? 'application/json;charset=utf-8'
          : ext === 'html'
            ? 'text/html;charset=utf-8'
            : ext === 'svg'
              ? 'image/svg+xml;charset=utf-8'
              : 'text/plain;charset=utf-8';
    downloadTextFile(source, `snippet.${ext}`, mime);
  }, [source, language, capability]);

  const iframeDoc = useMemo(() => {
    if (viewMode !== 'preview' || (capability !== 'html' && capability !== 'svg')) return '';
    return buildSafePreviewDocument(source, capability, detectDocumentTheme());
  }, [viewMode, capability, source]);

  return (
    <div className="ui-md__code-block">
      <div className="ui-md__code-header">
        <span className="ui-md__code-lang">
          <Code size={12} aria-hidden="true" />
          <span>{displayLang}</span>
          <span className="ui-md__code-lines">{lineCount} 行</span>
        </span>
        <div className="ui-md__code-actions">
          {capability && (
            <button
              type="button"
              className={`ui-md__code-btn ${viewMode === 'preview' ? 'is-active' : ''}`}
              onClick={() => setViewMode((mode) => (mode === 'preview' ? 'code' : 'preview'))}
              title={viewMode === 'preview' ? '切换到源码视图' : `切换到${previewMeta.label}视图`}
            >
              {viewMode === 'preview' ? <Code size={12} aria-hidden="true" /> : previewMeta.icon}
              <span>{viewMode === 'preview' ? '源码' : previewMeta.label}</span>
            </button>
          )}
          {viewMode === 'preview' && (capability === 'html' || capability === 'svg') && (
            <button
              type="button"
              className="ui-md__code-btn"
              onClick={() => setExpandedFrame((prev) => !prev)}
              title={expandedFrame ? '恢复标准高度' : '展开预览高度'}
            >
              <Rows size={12} aria-hidden="true" />
              <span>{expandedFrame ? '收起' : '展开'}</span>
            </button>
          )}
          {viewMode === 'code' && (
            <>
              <button
                type="button"
                className={`ui-md__code-btn ${showLineNumbers ? 'is-active' : ''}`}
                onClick={() => setShowLineNumbers((prev) => !prev)}
                title={showLineNumbers ? '隐藏行号' : '显示行号'}
              >
                <ListNumbers size={12} aria-hidden="true" />
                <span>行号</span>
              </button>
              <button
                type="button"
                className={`ui-md__code-btn ${wrap ? 'is-active' : ''}`}
                onClick={() => setWrap((prev) => !prev)}
                title={wrap ? '关闭自动换行' : '开启自动换行'}
              >
                <TextAlignLeft size={12} aria-hidden="true" />
                <span>{wrap ? '已换行' : '不换行'}</span>
              </button>
            </>
          )}
          <button type="button" className="ui-md__code-btn" onClick={() => void handleCopy()} title="复制代码">
            {copyState === 'copied' ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
            <span>{copyState === 'copied' ? '已复制' : copyState === 'failed' ? '失败' : '复制'}</span>
          </button>
          <button type="button" className="ui-md__code-btn" onClick={handleDownload} title="下载代码片段">
            <DownloadSimple size={12} aria-hidden="true" />
            <span>下载</span>
          </button>
        </div>
      </div>

      {viewMode === 'preview' && capability ? (
        <div className="ui-md__code-preview">
          {capability === 'markdown' && (
            <div className="ui-md__nested-markdown">
              <MarkdownInner source={source} />
            </div>
          )}
          {capability === 'json' && <JsonPreview source={source} />}
          {(capability === 'csv' || capability === 'tsv') && (
            <CsvTablePreview source={source} delimiter={capability === 'tsv' ? '\t' : ','} />
          )}
          {(capability === 'html' || capability === 'svg') && (
            <iframe
              title={`${displayLang} 预览`}
              className={`ui-md__sandbox-frame ${expandedFrame ? 'is-expanded' : ''}`}
              srcDoc={iframeDoc}
              sandbox={capability === 'html' ? 'allow-scripts' : ''}
              referrerPolicy="no-referrer"
            />
          )}
        </div>
      ) : (
        <SyntaxHighlightedCode
          source={source}
          language={language || (capability ?? undefined)}
          showLineNumbers={showLineNumbers}
          wrap={wrap}
        />
      )}
    </div>
  );
}

const CALLOUT_CONFIG: Record<string, { kind: string; label: string; icon: ReactNode }> = {
  NOTE: { kind: 'note', label: '说明', icon: <Info size={14} weight="bold" aria-hidden="true" /> },
  TIP: { kind: 'tip', label: '提示', icon: <Lightbulb size={14} weight="bold" aria-hidden="true" /> },
  IMPORTANT: { kind: 'important', label: '重要', icon: <Info size={14} weight="bold" aria-hidden="true" /> },
  WARNING: { kind: 'warning', label: '注意', icon: <Warning size={14} weight="bold" aria-hidden="true" /> },
  CAUTION: { kind: 'caution', label: '警告', icon: <WarningOctagon size={14} weight="bold" aria-hidden="true" /> },
};

function MarkdownBlockquote({ children }: { children?: ReactNode }) {
  const text = extractNodeText(children).trimStart();
  const match = text.match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/i);
  if (!match) {
    return <blockquote>{children}</blockquote>;
  }
  const key = match[1].toUpperCase();
  const config = CALLOUT_CONFIG[key];
  if (!config) return <blockquote>{children}</blockquote>;

  // Strip the `[!TYPE]` marker from the first paragraph child if present
  const childArray = Children.toArray(children);
  const cleanedChildren = childArray.map((child, index) => {
    if (index !== 0 || !isValidElement<{ children?: ReactNode }>(child)) return child;
    const inner = Children.toArray(child.props.children);
    if (inner.length > 0 && typeof inner[0] === 'string') {
      const stripped = inner[0].replace(/^\s*\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/i, '');
      const rest = [stripped, ...inner.slice(1)].filter((item) => item !== '');
      return rest.length > 0 ? <p key={index}>{rest}</p> : null;
    }
    return child;
  });

  return (
    <aside className={`ui-md__callout ui-md__callout--${config.kind}`}>
      <div className="ui-md__callout-title">
        {config.icon}
        <span>{config.label}</span>
      </div>
      <div className="ui-md__callout-body">{cleanedChildren}</div>
    </aside>
  );
}

function MarkdownTable({ children }: { children?: ReactNode }) {
  const tableRef = useRef<HTMLTableElement>(null);
  const [copied, setCopied] = useState(false);

  const handleCopyTable = useCallback(async () => {
    const table = tableRef.current;
    if (!table) return;
    const rows = Array.from(table.querySelectorAll('tr')).map((tr) =>
      Array.from(tr.querySelectorAll('th, td'))
        .map((cell) => (cell.textContent ?? '').replace(/\s+/g, ' ').trim())
        .join('\t'),
    );
    try {
      await navigator.clipboard.writeText(rows.join('\n'));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard unavailable
    }
  }, []);

  return (
    <div className="ui-md__table-shell">
      <div className="ui-md__table-actions">
        <button
          type="button"
          className="ui-md__code-btn"
          onClick={() => void handleCopyTable()}
          title="复制为制表符表格"
        >
          {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
          <span>{copied ? '已复制表格' : '复制表格'}</span>
        </button>
      </div>
      <div className="ui-md__table-wrap">
        <table ref={tableRef}>{children}</table>
      </div>
    </div>
  );
}

function createMarkdownComponents(headingIdPrefix?: string): Components {
  const seen = new Map<string, number>();

  const nextHeadingId = (children: ReactNode) => {
    const text = extractNodeText(children);
    const base = slugifyHeading(text);
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    const slug = count === 1 ? base : `${base}-${count}`;
    return headingIdPrefix ? `${headingIdPrefix}-${slug}` : slug;
  };

  return {
    h1: ({ children }) => <h1 id={nextHeadingId(children)}>{children}</h1>,
    h2: ({ children }) => <h2 id={nextHeadingId(children)}>{children}</h2>,
    h3: ({ children }) => <h3 id={nextHeadingId(children)}>{children}</h3>,
    h4: ({ children }) => <h4 id={nextHeadingId(children)}>{children}</h4>,
    h5: ({ children }) => <h5 id={nextHeadingId(children)}>{children}</h5>,
    h6: ({ children }) => <h6 id={nextHeadingId(children)}>{children}</h6>,
    pre({ node, children }) {
      const code = node?.children[0];
      if (code?.type !== 'element' || code.tagName !== 'code') return <pre>{children}</pre>;
      const classes = code.properties.className;
      const languageClass = Array.isArray(classes)
        ? classes.find((entry) => typeof entry === 'string' && entry.startsWith('language-'))
        : undefined;
      const source = code.children
        .map((child) => (child.type === 'text' ? child.value : ''))
        .join('')
        .replace(/\n$/, '');
      return (
        <CodeBlockCard
          source={source}
          language={typeof languageClass === 'string' ? languageClass.slice(9) : undefined}
        />
      );
    },
    blockquote: ({ children }) => <MarkdownBlockquote>{children}</MarkdownBlockquote>,
    table: ({ children }) => <MarkdownTable>{children}</MarkdownTable>,
    a({ href, children }) {
      if (!href || !/^https?:\/\//i.test(href)) return <>{children}</>;
      return (
        <a href={href} target="_blank" rel="noopener noreferrer" className="ui-md__link">
          <span>{children}</span>
          <ArrowSquareOut size={11} className="ui-md__link-icon" aria-hidden="true" />
        </a>
      );
    },
    img({ src, alt }) {
      const safeSrc = toSafeHref(src);
      if (!safeSrc) return alt ? <span className="ui-md__img-fallback">[{alt}]</span> : null;
      return <img src={safeSrc} alt={alt || ''} loading="lazy" decoding="async" className="ui-md__img" />;
    },
    input({ type, checked, ...rest }) {
      if (type === 'checkbox') {
        return (
          <input {...rest} type="checkbox" checked={Boolean(checked)} readOnly disabled className="ui-md__task-check" />
        );
      }
      return <input type={type} {...rest} />;
    },
  };
}

function MarkdownInner({ source, headingIdPrefix }: { source: string; headingIdPrefix?: string }) {
  const components = createMarkdownComponents(headingIdPrefix);
  return (
    <Markdown remarkPlugins={[remarkGfm]} components={components} skipHtml>
      {source}
    </Markdown>
  );
}

export const MarkdownDocument = memo(function MarkdownDocument({
  source,
  headingIdPrefix,
  emptyPlaceholder = '暂无内容',
}: {
  source: string;
  headingIdPrefix?: string;
  emptyPlaceholder?: string;
}) {
  const trimmed = (source || '').trim();
  const structuredKind = useMemo(() => detectStructuredTextKind(source), [source]);

  if (!trimmed) {
    return <div className="ui-md__empty">{emptyPlaceholder}</div>;
  }

  // Standalone raw JSON / HTML / SVG returned directly without markdown fences
  if (structuredKind === 'json' || structuredKind === 'html' || structuredKind === 'svg') {
    const formatted =
      structuredKind === 'json'
        ? (() => {
            try {
              return JSON.stringify(JSON.parse(trimmed), null, 2);
            } catch {
              return trimmed;
            }
          })()
        : trimmed;
    return (
      <div className="ui-md ui-md--structured">
        <CodeBlockCard source={formatted} language={structuredKind} defaultPreview={structuredKind !== 'json'} />
      </div>
    );
  }

  return (
    <div className="ui-md">
      <MarkdownInner source={source} headingIdPrefix={headingIdPrefix} />
    </div>
  );
});
